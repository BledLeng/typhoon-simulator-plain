package com.bledleng.circling.atlas;

import android.content.res.AssetManager;
import android.net.Uri;
import org.openwebview.WebResourceRequest;
import org.openwebview.WebResourceResponse;
import org.openwebview.WebView;
import org.openwebview.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

class LocalWeb extends WebViewClient {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private final AssetManager assets;

    LocalWeb(AssetManager assets) { this.assets = assets; }

    static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getAuthority());
    }

    static String mime(String path) {
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".wav")) return "audio/wav";
        if (path.endsWith(".wasm")) return "application/wasm";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".webp")) return "image/webp";
        if (path.endsWith(".webmanifest")) return "application/manifest+json";
        if (path.endsWith(".json") || path.endsWith(".geojson") || path.endsWith(".tmod")) return "application/json";
        return "application/octet-stream";
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
        Uri url = req.getUrl();
        String path = url.getPath();
        Map<String,String> headers = new HashMap<>();
        headers.put("X-Content-Type-Options","nosniff");
        headers.put("Cross-Origin-Opener-Policy","same-origin");
        headers.put("Cross-Origin-Embedder-Policy","require-corp");
        headers.put("Cross-Origin-Resource-Policy","same-origin");
        headers.put("Cache-Control","no-store");
        if (local(url) && "GET".equals(req.getMethod()) && path != null
                && path.startsWith("/") && !path.contains("..") && path.indexOf('\\') < 0 && path.indexOf(0) < 0) {
            String file = path.length()==1 ? "index.html" : path.substring(1);
            try {
                InputStream data = assets.open(file, AssetManager.ACCESS_STREAMING);
                String type = mime(file);
                return new WebResourceResponse(type, type.startsWith("text/") ? "UTF-8" : null,
                        200, "OK", headers, data);
            } catch (IOException ignored) { /* no fallback to network */ }
        }
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",headers,new ByteArrayInputStream(new byte[0]));
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true;
    }
}
