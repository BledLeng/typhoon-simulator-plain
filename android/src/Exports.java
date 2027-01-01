package com.bledleng.circling.atlas;

import android.util.Base64;
import org.openwebview.JavascriptInterface;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

// The page can stage only its own generated images, numeric tables and data-only plugins.
// It gets neither a filesystem path nor the URI selected by the user.
public final class Exports {
    private final AtlasActivity owner;
    private File file;
    private FileOutputStream out;
    private String name;
    private int left;
    private boolean pending;
    Exports(AtlasActivity owner) { this.owner = owner; }

    @JavascriptInterface public void feedback(boolean hold) { owner.feedback(hold); }

    @JavascriptInterface public synchronized boolean begin(String title, int bytes) {
        if (file != null || title == null || !title.matches("[A-Za-z0-9_.-]{1,140}\\.(png|tmod|csv)")
                || bytes < 1 || bytes > 256*1024*1024) return false;
        try {
            name = title;
            left = bytes;
            file = File.createTempFile("circling-", ".export", owner.getCacheDir());
            out = new FileOutputStream(file);
            return true;
        } catch (IOException e) { reset(); return false; }
    }
    @JavascriptInterface public synchronized boolean append(String chunk) {
        if (out == null || pending || chunk == null || chunk.length() > 131072) return false;
        try {
            byte[] data = Base64.decode(chunk,Base64.NO_WRAP);
            if (data.length > left) return false;
            out.write(data);
            left -= data.length;
            return true;
        } catch (IllegalArgumentException | IOException e) { reset(); return false; }
    }
    @JavascriptInterface public synchronized boolean finish() {
        if (pending || out == null || left != 0) return false;
        try { out.close(); } catch (IOException e) { reset(); return false; }
        out = null;
        pending = true;
        owner.runOnUiThread(() -> owner.chooseDestination(name));
        return true;
    }
    @JavascriptInterface public synchronized void abort() { if (!pending) reset(); }
    synchronized File take() {
        if (!pending) return null;
        File result = file;
        file = null;
        pending = false;
        return result;
    }
    synchronized void reset() {
        if (out != null) try { out.close(); } catch (IOException ignored) {}
        out = null;
        if (file != null) file.delete();
        file = null;
        pending = false;
    }
}
