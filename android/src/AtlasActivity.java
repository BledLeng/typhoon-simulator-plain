package com.bledleng.circling.atlas;

import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import org.openwebview.ValueCallback;
import org.openwebview.WebChromeClient;
import org.openwebview.WebResourceRequest;
import org.openwebview.WebSettings;
import org.openwebview.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;

public final class AtlasActivity extends Activity {
    private static final int IMPORT = 100, EXPORT = 101;
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private FrameLayout root;
    private final Exports exports = new Exports(this);
    private Insets safe = Insets.NONE;
    private int imeBottom;
    private long lastFeedback;
    private boolean ready, backPending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff020610);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            // Keep Chromium full-size behind the IME. Only the active sheet needs its height.
            imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom;
            safe = bars;
            updateInsets();
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        web = createSurface();
        root.addView(web);
        web.addJavascriptInterface(exports,"CirclingAndroid");
        web.setWebViewClient(new LocalWeb(getAssets()) {
            @Override public void onPageFinished(WebView view, String url) {
                ready = true;
                updateInsets();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (req.isForMainFrame() && local(uri) && "/credits.html".equals(uri.getPath()))
                    showCredits();
                else if (req.isForMainFrame() && req.hasGesture() && isSupportPage(uri)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException e) { notice("未找到浏览器","No browser available."); }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                pickPlugin();
                return true;
            }
        });
        web.loadUrl(LocalWeb.ORIGIN + "/index.html");
    }
    private static boolean isSupportPage(Uri uri) {
        return uri.toString().matches("https://(ifdian[.]net/a/[A-Za-z0-9_-]{1,80}|paypal[.]me/[A-Za-z0-9]{1,20}/(2|5|10)USD)");
    }
    private WebView createSurface() {
        WebView view = new WebView(this);
        view.setBackgroundColor(0xff020610);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        return view;
    }

    private void updateInsets() {
        if (!ready || isDestroyed()) return;
        web.evaluateJavascript("window.circlingInsets?.(" + safe.left + "," + safe.top + ","
                + safe.right + "," + safe.bottom + "," + imeBottom + ")",null);
    }
    void feedback(boolean hold) {
        runOnUiThread(() -> {
            long now = android.os.SystemClock.uptimeMillis();
            if (isDestroyed() || !hasWindowFocus() || now-lastFeedback < 60) return;
            lastFeedback = now;
            root.performHapticFeedback(hold ? android.view.HapticFeedbackConstants.LONG_PRESS
                    : android.view.HapticFeedbackConstants.CLOCK_TICK);
        });
    }
    @Override public void onBackPressed() { handleBack(); }
    private void handleBack() {
        if (backPending) return;
        if(!ready){moveTaskToBack(true);return;}
        backPending = true;
        web.evaluateJavascript("window.circlingBack?.() === true", handled -> {
            backPending = false;
            if (!"true".equals(handled) && !isDestroyed()) moveTaskToBack(true);
        });
    }
    private void showCredits() {
        Uri uri=Uri.parse(LocalWeb.ORIGIN+"/credits.html");
        Dialog page = new Dialog(this,android.R.style.Theme_Material_NoActionBar);
        WebView info = createSurface();
        info.setWebViewClient(new LocalWeb(getAssets()) {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri target = req.getUrl();
                if (local(target)) page.dismiss();
                else if (req.hasGesture() && "https".equals(target.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,target)); }
                    catch (ActivityNotFoundException ignored) {}
                }
                return true;
            }
        });
        page.setContentView(info);
        page.setOnDismissListener(d -> info.destroy());
        page.show();
        info.loadUrl(uri.toString());
    }

    private void pickPlugin(){
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true).setType("*/*"), IMPORT);
        } catch(ActivityNotFoundException e){
            if(picker!=null){picker.onReceiveValue(null);picker=null;}
            notice("没有可用的文件选择器","File picker not available.");
        }
    }
    void chooseDestination(String name) {
        if (isDestroyed() || isFinishing()) { exports.reset(); return; }
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(name.endsWith(".png") ? "image/png" : name.endsWith(".csv") ? "text/csv" : "application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE,name),EXPORT);
        } catch (ActivityNotFoundException e) {
            exports.reset();
            notice("无法打开保存窗口", "Save dialog unavailable.");
        }
    }
    private void notice(String zh, String en) {
        boolean chinese = getResources().getConfiguration().getLocales().get(0).getLanguage().equals("zh");
        Toast.makeText(this,chinese ? zh : en, Toast.LENGTH_SHORT).show();
    }
    @Override protected void onActivityResult(int request,int code,Intent data) {
        super.onActivityResult(request,code,data);
        Uri uri = code == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (request == IMPORT && picker != null) {
            java.util.ArrayList<Uri> files = new java.util.ArrayList<>();
            if (code == RESULT_OK && data != null && data.getClipData() != null) {
                android.content.ClipData clip = data.getClipData();
                for (int n=0; n<Math.min(32,clip.getItemCount()); n++) {
                    Uri item = clip.getItemAt(n).getUri();
                    if (item != null && "content".equals(item.getScheme())) files.add(item);
                }
            } else if (uri != null) files.add(uri);
            picker.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
            picker = null;
        } else if (request == EXPORT) {
            File file = exports.take();
            if (file == null) return;
            if (uri == null) { file.delete(); return; }
            Uri target = uri;
            new Thread(() -> {
                try {
                    try (OutputStream output = getContentResolver().openOutputStream(target,"w")) {
                        if (output == null) throw new IOException("No stream");
                        Files.copy(file.toPath(),output);
                    }
                    runOnUiThread(() -> notice("已保存", "Saved"));
                } catch (IOException | SecurityException e) {
                    runOnUiThread(() -> notice("保存失败", "Save failed."));
                } finally { file.delete(); }
            }, "Circling-export").start();
        }
    }

    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        android.view.Display panel=getDisplay();
        if(panel==null)return;
        android.view.Display.Mode current=panel.getMode();
        float refresh=0f;
        if(focused)for(android.view.Display.Mode mode:panel.getSupportedModes()){
            if(mode.getPhysicalWidth()==current.getPhysicalWidth()
                    && mode.getPhysicalHeight()==current.getPhysicalHeight())
                refresh=Math.max(refresh,mode.getRefreshRate());
        }
        var attributes=getWindow().getAttributes();
        if(attributes.preferredRefreshRate!=refresh){
            attributes.preferredRefreshRate=refresh;
            getWindow().setAttributes(attributes);
        }
    }
    @Override protected void onPause() {
        web.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }
    @Override protected void onDestroy() {
        if (picker != null) picker.onReceiveValue(null);
        exports.reset();
        web.removeJavascriptInterface("CirclingAndroid");
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
