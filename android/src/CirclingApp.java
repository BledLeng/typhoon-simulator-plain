package com.bledleng.circling.atlas;

import android.app.Application;
import org.openwebview.OpenWebViewConfig;
import org.openwebview.OpenWebViewSdk;

public final class CirclingApp extends Application {
    @Override public void onCreate() {
        super.onCreate();
        OpenWebViewSdk.preInit(new OpenWebViewConfig.Builder()
                .dataDirectorySuffix("circling_chromium")
                .initialBackgroundColor(0xff050c16)
                .renderStrategy(OpenWebViewConfig.RenderStrategy.SURFACEVIEW)
                .build());
    }
}
