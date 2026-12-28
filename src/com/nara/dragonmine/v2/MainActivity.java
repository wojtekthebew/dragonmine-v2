package com.nara.dragonmine.v2;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final int NOTIF_PERM_REQ = 1002;
    private static final String APP_URL = "https://appassets.local/www/index.html";
    private static final String MIGRATE_URL = "file:///android_asset/www/migrate.html";

    private WebView webView;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private ValueCallback<Uri[]> filePathCallback;

    private String pendingTab = "";
    private String pendingCardId = "";
    private String pendingSharedText = "";
    private String pendingSharedImage = "";
    private boolean migrationPage = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setBlockNetworkLoads(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && "appassets.local".equals(url.getEncodedAuthority()) && "GET".equals(request.getMethod())) {
                    String path = url.getPath();
                    if (path == null || "/".equals(path)) {
                        path = "/www/index.html";
                    }
                    if (!path.startsWith("/www/") || !validAsset(path.substring(5))) {
                        return denied();
                    }
                    String assetPath = path.substring(1);
                    try {
                        InputStream is = getAssets().open(assetPath);
                        String mime = guessMime(assetPath);
                        Map<String, String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options", "nosniff");
                        headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: content:; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
                        String encoding = assetPath.endsWith(".gz") ? null : "UTF-8";
                        return new WebResourceResponse(mime, encoding, 200, "OK", headers, is);
                    } catch (Exception e) {
                        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
                    }
                }
                if (migrationPage && MIGRATE_URL.equals(url.toString())) {
                    return null;
                }
                return denied();
            }

            // Omit @Override for android-23 SDK compatibility
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || shouldOverrideUrlLoading(view, request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !(APP_URL.equals(url) || (migrationPage && MIGRATE_URL.equals(url)));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (APP_URL.equals(url)) {
                    view.clearHistory();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams fileChooserParams) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    String[] accepts = fileChooserParams == null ? new String[0] : fileChooserParams.getAcceptTypes();
                    boolean isJson = accepts != null && (Arrays.asList(accepts).contains("application/json") || Arrays.asList(accepts).contains(".json"));
                    intent.setType(isJson ? "*/*" : "image/*");
                    if (fileChooserParams != null && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(Intent.createChooser(intent, "Pick Screenshot"), FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                if (status == TextToSpeech.SUCCESS) {
                    int r = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                    ttsReady = (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED);
                }
            }
        });

        handleIntent(getIntent());
        requestNotifPermissionIfNeeded();
        ReminderReceiver.schedule(this,
            WidgetState.prefs(this).getInt("remHour", 20),
            WidgetState.prefs(this).getInt("remMinute", 0),
            WidgetState.prefs(this).getBoolean("remEnabled", true));

        migrationPage = !WidgetState.prefs(this).getBoolean("fileMigrated_v116", false);
        if (migrationPage) {
            webView.loadUrl(MIGRATE_URL);
        } else {
            webView.loadUrl(APP_URL);
        }
    }

    private static boolean validAsset(String rel) {
        return rel != null && rel.matches("(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)+");
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
    }

    private static String guessMime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "application/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".wasm")) return "application/wasm";
        if (path.endsWith(".gz")) return "application/gzip";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".woff2")) return "font/woff2";
        if (path.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        if (webView != null) {
            webView.evaluateJavascript("window.onNativeLaunch && window.onNativeLaunch();", null);
        }
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String tab = intent.getStringExtra("open_tab");
        if ("mine".equals(tab) || "review".equals(tab) || "export".equals(tab)
            || "home".equals(tab) || "scenes".equals(tab) || "words".equals(tab)
            || "sentences".equals(tab) || "collections".equals(tab)) {
            pendingTab = tab;
        }
        String cid = intent.getStringExtra("card_id");
        if (cid != null && cid.matches("[A-Za-z0-9_-]{1,100}")) {
            pendingCardId = cid;
        }

        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null) {
            if (type.startsWith("text/")) {
                String txt = intent.getStringExtra(Intent.EXTRA_TEXT);
                if (txt != null) {
                    pendingSharedText = txt.substring(0, Math.min(100000, txt.length()));
                    pendingTab = "mine";
                }
            } else if (type.startsWith("image/")) {
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null && "content".equals(uri.getScheme())) {
                    pendingSharedImage = readCompressedDataUrl(uri);
                    pendingTab = "mine";
                }
            }
        }
    }

    private String readCompressedDataUrl(Uri uri) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream is1 = getContentResolver().openInputStream(uri)) {
                BitmapFactory.decodeStream(is1, null, bounds);
            }
            int maxDim = 960;
            int bw = bounds.outWidth;
            int bh = bounds.outHeight;
            if (bw <= 0 || bh <= 0 || bw > 32768 || bh > 32768 || (long) bw * bh > 100000000L) {
                return "";
            }
            int sample = 1;
            while (bw / sample > 1920 || bh / sample > 1920) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp;
            try (InputStream is2 = getContentResolver().openInputStream(uri)) {
                bmp = BitmapFactory.decodeStream(is2, null, opts);
            }
            if (bmp == null) return "";
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (w > maxDim || h > maxDim) {
                float scale = Math.min((float) maxDim / w, (float) maxDim / h);
                int nw = Math.max(1, Math.round(w * scale));
                int nh = Math.max(1, Math.round(h * scale));
                Bitmap scaled = Bitmap.createScaledBitmap(bmp, nw, nh, true);
                if (scaled != bmp) bmp.recycle();
                bmp = scaled;
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            boolean ok = bmp.compress(Bitmap.CompressFormat.JPEG, 78, baos);
            bmp.recycle();
            if (!ok) return "";
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }

    private void requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0) {
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, NOTIF_PERM_REQ);
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    int n = Math.min(30, clip.getItemCount());
                    results = new Uri[n];
                    for (int i = 0; i < n; i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            if (results != null) {
                for (Uri u : results) {
                    if (u == null || !"content".equals(u.getScheme())) {
                        results = null;
                        break;
                    }
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        } else {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                "(window._handleAndroidBack ? window._handleAndroidBack() : (window._closeModalIfOpen ? window._closeModalIfOpen() : (window._closeShotIfOpen && window._closeShotIfOpen()))) ? '1' : '0'",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String val) {
                        if (!"1".equals(val == null ? "" : val.replace("\"", ""))) {
                            MainActivity.super.onBackPressed();
                        }
                    }
                });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
        super.onDestroy();
    }

    public class AndroidBridge {
        @JavascriptInterface
        public synchronized void finishFileMigration(String json) {
            if (!migrationPage || json == null || json.length() > 33554432) return;
            boolean ok = WidgetState.prefs(MainActivity.this).edit()
                .putString("pendingMigrationJson", json == null ? "" : json)
                .putBoolean("fileMigrated_v116", true)
                .commit();
            if (ok) {
                migrationPage = false;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (webView != null) {
                            webView.getSettings().setAllowFileAccessFromFileURLs(false);
                            webView.loadUrl(APP_URL);
                        }
                    }
                });
            }
        }

        @JavascriptInterface
        public String consumeMigrationJson() {
            String raw = WidgetState.prefs(MainActivity.this).getString("pendingMigrationJson", "");
            if (migrationPage) return "";
            return raw == null ? "" : raw;
        }

        @JavascriptInterface
        public void acknowledgeMigration() {
            if (!migrationPage) {
                WidgetState.prefs(MainActivity.this).edit().remove("pendingMigrationJson").apply();
            }
        }

        @JavascriptInterface
        public String readAssetBase64(String relPath) {
            if (migrationPage || !validAsset(relPath) || !relPath.startsWith("ocr/")) return "";
            try (InputStream is = getAssets().open("www/" + relPath)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void speak(String text) {
            if (migrationPage || text == null || text.length() > 4000) return;
            if (tts != null && ttsReady && text != null && !text.trim().isEmpty()) {
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "dm_tts");
            } else {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(MainActivity.this, "Install Chinese (zh-CN) TTS voice in Android Settings if silent", Toast.LENGTH_SHORT).show();
                    }
                });
            }
        }

        @JavascriptInterface
        public void syncWidgetState(String json) {
            if (migrationPage || json == null || json.length() > 20000) return;
            WidgetState.updateFromJson(MainActivity.this, json);
        }

        @JavascriptInterface
        public void scheduleReminder(int hour, int minute, boolean enabled) {
            if (migrationPage || hour < 0 || hour > 23 || minute < 0 || minute > 59) return;
            ReminderReceiver.schedule(MainActivity.this, hour, minute, enabled);
        }

        @JavascriptInterface
        public String consumeLaunchPayload() {
            if (migrationPage) return "{}";
            try {
                JSONObject obj = new JSONObject();
                obj.put("tab", pendingTab);
                obj.put("cardId", pendingCardId);
                obj.put("sharedText", pendingSharedText);
                obj.put("sharedImage", pendingSharedImage);
                pendingTab = "";
                pendingCardId = "";
                pendingSharedText = "";
                pendingSharedImage = "";
                return obj.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String exportBackupJson(String backupJson) {
            if (migrationPage) return "ERR: Migration in progress";
            if (backupJson == null || backupJson.isEmpty()) return "ERR: Empty backup";
            if (backupJson.length() > 33554432) return "ERR: Backup too large";
            try {
                File exportsDir = new File(getFilesDir(), "exports");
                if (!exportsDir.exists() && !exportsDir.mkdirs()) {
                    return "ERR: Cannot create exports dir";
                }
                String ts = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                File tmp = File.createTempFile("dm_bak_", ".tmp", exportsDir);
                File out = new File(exportsDir, "DragonMine_backup_" + ts + ".json");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(backupJson.getBytes("UTF-8"));
                    fos.flush();
                }
                if (out.exists()) out.delete();
                if (!tmp.renameTo(out)) {
                    tmp.delete();
                    return "ERR: Could not finalize backup file";
                }
                final Uri contentUri = Uri.parse("content://" + ApkgFileProvider.AUTHORITY + "/" + out.getName());
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType("application/json");
                        send.putExtra(Intent.EXTRA_STREAM, contentUri);
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(send, "Save DragonMine Backup"));
                    }
                });
                return "OK:" + out.getName();
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String exportApkg(String payloadJson) {
            if (migrationPage) return "ERR: Migration in progress";
            try {
                File out = ApkgBuilder.build(MainActivity.this, payloadJson);
                final Uri contentUri = Uri.parse("content://" + ApkgFileProvider.AUTHORITY + "/" + out.getName());
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType("application/octet-stream");
                        send.putExtra(Intent.EXTRA_STREAM, contentUri);
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(send, "Open with AnkiDroid"));
                    }
                });
                return "OK:" + out.getName();
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }
    }
}
