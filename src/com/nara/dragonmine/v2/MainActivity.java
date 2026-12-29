package com.nara.dragonmine.v2;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.util.Base64OutputStream;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final int NOTIF_PERM_REQ = 1002;
    private static final String APP_URL = "https://appassets.local/www/index.html";
    private static final String MIGRATE_URL = "file:///android_asset/www/migrate.html";
    private static final String PENDING_MIGRATION_FILE = "pending_migration.json";
    private static final String LEGACY_PENDING_MIGRATION_KEY = "pendingMigrationJson";
    static final String MIGRATION_ERROR_SENTINEL = "__DM_MIGRATION_ERROR__";
    private static final int MAX_MIGRATION_CHARS = 33554432;
    private static final long MAX_MIGRATION_FILE_BYTES = 100_663_296L;
    private static final int MAX_BACKUP_BYTES = 33554432;
    private static final Pattern MEDIA_SCHEME_PREFIX = Pattern.compile("^[\\s\\u0000-\\u001f\\u180e\\u200b-\\u200d\\ufeff]*m[\\t\\n\\r]*e[\\t\\n\\r]*d[\\t\\n\\r]*i[\\t\\n\\r]*a[\\t\\n\\r]*:", Pattern.CASE_INSENSITIVE);

    private WebView webView;
    private TextToSpeech tts;
    private ClipboardManager clipboardManager;
    private volatile boolean ttsReady = false;
    private ValueCallback<Uri[]> filePathCallback;

    private final Object launchLock = new Object();
    private final Object ttsLock = new Object();
    private final Object migrationLock = new Object();
    private String pendingTab = "";
    private String pendingCardId = "";
    private String pendingSharedText = "";
    private String pendingSharedImage = "";
    private volatile boolean migrationPage = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        clipboardManager = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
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
                    if (path.startsWith("/media/")) {
                        if (migrationPage) {
                            return denied();
                        }
                        String fname = path.substring(7);
                        if (fname.startsWith("media:")) {
                            return denied();
                        }
                        String mime = ApkgBuilder.mimeForMediaExt(fname);
                        File f = (mime != null) ? ApkgBuilder.resolveMediaFile(MainActivity.this, fname) : null;
                        FileInputStream fis = (f != null) ? ApkgBuilder.openMediaInputStream(MainActivity.this, fname) : null;
                        if (fis == null) {
                            return denied();
                        }
                        Map<String, String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options", "nosniff");
                        headers.put("Cache-Control", "private, max-age=31536000, immutable");
                        return new WebResourceResponse(mime, null, 200, "OK", headers, fis);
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
                        String encoding = isBinaryAsset(assetPath) ? null : "UTF-8";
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
                Uri reqUrl = request.getUrl();
                return !request.isForMainFrame() || reqUrl == null || shouldOverrideUrlLoading(view, reqUrl.toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (APP_URL.equals(url) || (migrationPage && MIGRATE_URL.equals(url))) {
                    return false;
                }
                if (!migrationPage && url != null) {
                    Uri uri = Uri.parse(url);
                    if ("plecoapi".equalsIgnoreCase(uri.getScheme())) {
                        if (uri.isHierarchical()
                            && "x-callback-url".equalsIgnoreCase(uri.getHost())
                            && "/s".equals(uri.getPath())) {
                            openPlecoQuery(uri.getQueryParameter("q"));
                        }
                        return true;
                    }
                }
                return true;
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
                    FileChooserIntentSpec spec = resolveFileChooserIntentSpec(accepts);
                    intent.setType(spec.mimeType);
                    if (spec.extraMimeTypes != null && spec.extraMimeTypes.length > 0) {
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, spec.extraMimeTypes);
                    }
                    if (fileChooserParams != null && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(Intent.createChooser(intent, spec.title), FILE_CHOOSER_REQ);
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
                    synchronized (ttsLock) {
                        if (tts != null) {
                            int r = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                            ttsReady = (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED);
                        }
                    }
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

    private static boolean isBinaryAsset(String assetPath) {
        return assetPath.endsWith(".gz")
            || assetPath.endsWith(".wasm")
            || assetPath.endsWith(".woff2")
            || assetPath.endsWith(".png")
            || assetPath.endsWith(".jpg")
            || assetPath.endsWith(".jpeg")
            || assetPath.endsWith(".webp")
            || assetPath.endsWith(".gif");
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
        if (path.endsWith(".webp")) return "image/webp";
        if (path.endsWith(".gif")) return "image/gif";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".woff2")) return "font/woff2";
        if (path.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    static final class FileChooserIntentSpec {
        final String mimeType;
        final String title;
        final String[] extraMimeTypes;

        FileChooserIntentSpec(String mimeType, String title, String[] extraMimeTypes) {
            this.mimeType = mimeType;
            this.title = title;
            this.extraMimeTypes = extraMimeTypes;
        }
    }

    static FileChooserIntentSpec resolveFileChooserIntentSpec(String[] accepts) {
        boolean hasJson = false;
        boolean hasText = false;
        boolean hasAudio = false;
        boolean hasAudioExt = false;
        boolean hasImage = false;
        if (accepts != null) {
            for (String raw : accepts) {
                if (raw == null) continue;
                for (String part : raw.split(",")) {
                    String tok = part.trim().toLowerCase(Locale.ROOT);
                    if (tok.isEmpty()) continue;
                    if ("application/json".equals(tok) || ".json".equals(tok)) {
                        hasJson = true;
                    } else if (".srt".equals(tok) || ".vtt".equals(tok) || ".txt".equals(tok)
                        || "text/*".equals(tok) || "text/plain".equals(tok)
                        || "text/vtt".equals(tok) || "application/x-subrip".equals(tok)) {
                        hasText = true;
                    } else if (tok.startsWith("audio/")) {
                        hasAudio = true;
                    } else if (".mp3".equals(tok) || ".m4a".equals(tok) || ".wav".equals(tok) || ".ogg".equals(tok)) {
                        hasAudio = true;
                        hasAudioExt = true;
                    } else if (tok.startsWith("image/") || ".jpg".equals(tok) || ".jpeg".equals(tok)
                        || ".png".equals(tok) || ".webp".equals(tok) || ".gif".equals(tok)) {
                        hasImage = true;
                    }
                }
            }
        }
        if (hasJson) {
            return new FileChooserIntentSpec("*/*", "Pick Backup JSON", null);
        }
        if (hasText && !hasImage && !hasAudio) {
            return new FileChooserIntentSpec("*/*", "Pick Transcript / Subtitle", null);
        }
        if (hasAudio && !hasImage && !hasText) {
            return new FileChooserIntentSpec(hasAudioExt ? "*/*" : "audio/*", "Pick Audio Clip", null);
        }
        if (hasImage && !hasText && !hasAudio) {
            return new FileChooserIntentSpec("image/*", "Pick Screenshot", null);
        }
        if (hasText || hasAudio || hasImage) {
            return new FileChooserIntentSpec("*/*", "Pick File", null);
        }
        return new FileChooserIntentSpec("image/*", "Pick Screenshot", null);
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

    private void openPlecoQuery(final String rawQuery) {
        if (rawQuery == null) return;
        final String q = rawQuery.trim();
        if (q.isEmpty() || q.length() > 200) return;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (isFinishing() || isDestroyed()) return;
                Uri safeUri = new Uri.Builder()
                    .scheme("plecoapi")
                    .authority("x-callback-url")
                    .path("/s")
                    .appendQueryParameter("q", q)
                    .build();
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, safeUri));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "Pleco is not installed", Toast.LENGTH_SHORT).show();
                } catch (SecurityException e) {
                    Toast.makeText(MainActivity.this, "Unable to open Pleco", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String tab = intent.getStringExtra("open_tab");
        boolean hasValidTab = ("mine".equals(tab) || "review".equals(tab) || "export".equals(tab)
            || "home".equals(tab) || "scenes".equals(tab) || "words".equals(tab)
            || "sentences".equals(tab) || "collections".equals(tab));
        String cid = intent.getStringExtra("card_id");
        boolean hasValidCid = (cid != null && cid.matches("[A-Za-z0-9_-]{1,100}"));

        String action = intent.getAction();
        String type = intent.getType();
        String newSharedText = null;
        String newSharedImage = null;
        if (Intent.ACTION_SEND.equals(action) && type != null) {
            if (type.startsWith("text/")) {
                String txt = intent.getStringExtra(Intent.EXTRA_TEXT);
                if (txt != null) {
                    newSharedText = txt.substring(0, Math.min(100000, txt.length()));
                }
            } else if (type.startsWith("image/")) {
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null && "content".equals(uri.getScheme())) {
                    newSharedImage = readCompressedDataUrl(uri);
                }
            }
        } else if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
            if (cs != null) {
                String txt = cs.toString().trim();
                if (!txt.isEmpty()) {
                    newSharedText = txt.substring(0, Math.min(5000, txt.length()));
                }
            }
        }

        synchronized (launchLock) {
            if (hasValidTab) {
                pendingTab = tab;
                pendingCardId = hasValidCid ? cid : "";
            } else if (hasValidCid) {
                pendingCardId = cid;
            }
            if (newSharedText != null) {
                pendingSharedText = newSharedText;
                pendingTab = "mine";
                pendingCardId = "";
            } else if (newSharedImage != null) {
                pendingSharedImage = newSharedImage;
                pendingTab = "mine";
                pendingCardId = "";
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
                            if (!isFinishing() && !isDestroyed()) {
                                MainActivity.super.onBackPressed();
                            }
                        }
                    }
                });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        synchronized (ttsLock) {
            ttsReady = false;
            if (tts != null) {
                try {
                    tts.stop();
                    tts.shutdown();
                } catch (Exception ignored) {
                }
                tts = null;
            }
        }
        super.onDestroy();
    }

    public class AndroidBridge {
        @JavascriptInterface
        public void finishFileMigration(String json) {
            synchronized (migrationLock) {
                if (!migrationPage) return;
                String errorToast = null;
                if (json == null || MIGRATION_ERROR_SENTINEL.equals(json)) {
                    errorToast = "Legacy migration could not read staged data; retrying on next launch";
                } else if (json.length() > MAX_MIGRATION_CHARS) {
                    errorToast = "Legacy data exceeds 32 MB migration cap; export a backup from v1.16 if needed";
                } else {
                    File migFile = new File(getFilesDir(), PENDING_MIGRATION_FILE);
                    File tmp = null;
                    boolean fileReady = false;
                    try {
                        if (json.isEmpty() || "{}".equals(json)) {
                            if (migFile.exists()) migFile.delete();
                            fileReady = true;
                        } else {
                            tmp = File.createTempFile("dm_mig_", ".tmp", getFilesDir());
                            try (FileOutputStream fos = new FileOutputStream(tmp);
                                 BufferedOutputStream bos = new BufferedOutputStream(fos, 16384)) {
                                writeUtf8Chunked(json, 0, json.length(), bos);
                                bos.flush();
                                fos.getFD().sync();
                            }
                            if (!tmp.renameTo(migFile)) {
                                if (migFile.exists()) {
                                    migFile.delete();
                                }
                                if (!tmp.renameTo(migFile)) {
                                    throw new IOException("Cannot finalize migration file");
                                }
                            }
                            fileReady = true;
                        }
                    } catch (Exception e) {
                        errorToast = "Legacy migration failed to save; retrying on next launch";
                    } finally {
                        if (tmp != null && !fileReady) {
                            tmp.delete();
                        }
                    }
                    if (fileReady) {
                        boolean ok = WidgetState.prefs(MainActivity.this).edit()
                            .putBoolean("fileMigrated_v116", true)
                            .remove(LEGACY_PENDING_MIGRATION_KEY)
                            .commit();
                        if (!ok) {
                            errorToast = "Could not record migration status; will retry on next launch";
                        }
                    }
                }
                migrationPage = false;
                final String toastMsg = errorToast;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (toastMsg != null && !isFinishing() && !isDestroyed()) {
                            Toast.makeText(MainActivity.this, toastMsg, Toast.LENGTH_LONG).show();
                        }
                        if (webView != null && !isFinishing() && !isDestroyed()) {
                            webView.getSettings().setAllowFileAccessFromFileURLs(false);
                            webView.loadUrl(APP_URL);
                        }
                    }
                });
            }
        }

        @JavascriptInterface
        public String consumeMigrationJson() {
            if (migrationPage) return "";
            synchronized (migrationLock) {
                File migFile = new File(getFilesDir(), PENDING_MIGRATION_FILE);
                if (migFile.isFile() && migFile.length() > 0 && migFile.length() <= MAX_MIGRATION_FILE_BYTES) {
                    try (FileInputStream fis = new FileInputStream(migFile)) {
                        ByteArrayOutputStream bos = new ByteArrayOutputStream((int) Math.min(migFile.length(), 1048576L));
                        byte[] buf = new byte[16384];
                        long total = 0L;
                        int n;
                        while ((n = fis.read(buf)) > 0) {
                            total += n;
                            if (total > MAX_MIGRATION_FILE_BYTES) {
                                return "";
                            }
                            bos.write(buf, 0, n);
                        }
                        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
                    } catch (IOException | OutOfMemoryError e) {
                        return "";
                    }
                }
                String raw = WidgetState.prefs(MainActivity.this).getString(LEGACY_PENDING_MIGRATION_KEY, "");
                return raw == null ? "" : raw;
            }
        }

        @JavascriptInterface
        public void acknowledgeMigration() {
            if (migrationPage) return;
            synchronized (migrationLock) {
                File migFile = new File(getFilesDir(), PENDING_MIGRATION_FILE);
                if (migFile.exists()) {
                    migFile.delete();
                }
                if (WidgetState.prefs(MainActivity.this).contains(LEGACY_PENDING_MIGRATION_KEY)) {
                    WidgetState.prefs(MainActivity.this).edit().remove(LEGACY_PENDING_MIGRATION_KEY).apply();
                }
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
        public void openPleco(String query) {
            if (migrationPage || query == null) return;
            openPlecoQuery(query);
        }

        @JavascriptInterface
        public boolean copyText(String text) {
            if (migrationPage || text == null || text.length() > 8000 || clipboardManager == null) return false;
            try {
                clipboardManager.setPrimaryClip(ClipData.newPlainText("DragonMine", text));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String readClipboardText() {
            if (migrationPage || clipboardManager == null) return "";
            try {
                ClipData clip = clipboardManager.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return "";
                ClipData.Item item = clip.getItemAt(0);
                if (item == null) return "";
                CharSequence cs = item.coerceToText(MainActivity.this);
                if (cs == null) return "";
                String s = cs.toString();
                return s.length() > 4000 ? s.substring(0, 4000) : s;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void speak(String text) {
            speakWithRate(text, 1.0f);
        }

        @JavascriptInterface
        public void speakWithRate(String text, float rate) {
            if (migrationPage || text == null || text.length() > 4000) return;
            float safeRate = Float.isNaN(rate) ? 1.0f : Math.max(0.5f, Math.min(1.75f, rate));
            boolean spoke = false;
            if (!text.trim().isEmpty()) {
                synchronized (ttsLock) {
                    if (tts != null && ttsReady) {
                        tts.setSpeechRate(safeRate);
                        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "dm_tts");
                        spoke = true;
                    }
                }
            }
            if (!spoke) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (!isFinishing() && !isDestroyed()) {
                            Toast.makeText(MainActivity.this, "Install Chinese (zh-CN) TTS voice in Android Settings if silent", Toast.LENGTH_SHORT).show();
                        }
                    }
                });
            }
        }

        @JavascriptInterface
        public void stopSpeaking() {
            if (migrationPage) return;
            synchronized (ttsLock) {
                if (tts != null) {
                    try {
                        tts.stop();
                    } catch (Exception ignored) {
                    }
                }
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
                synchronized (launchLock) {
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
                }
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String saveMedia(String dataUrl) {
            JSONObject res = new JSONObject();
            try {
                if (migrationPage) {
                    res.put("error", "Migration in progress");
                    return res.toString();
                }
                String[] saved = ApkgBuilder.saveMediaFromDataUrl(MainActivity.this, dataUrl);
                res.put("ref", saved[0]);
                res.put("sizeBytes", Long.parseLong(saved[1]));
                return res.toString();
            } catch (Exception e) {
                try {
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Failed to save media");
                    return res.toString();
                } catch (Exception ignored) {
                    return "{\"error\":\"Failed to save media\"}";
                }
            }
        }

        @JavascriptInterface
        public int pruneUnusedMedia(String keepRefsJsonArray) {
            if (migrationPage) return 0;
            return ApkgBuilder.pruneUnusedMedia(MainActivity.this, keepRefsJsonArray);
        }

        @JavascriptInterface
        public long getMediaSize(String refOrName) {
            if (migrationPage) return 0L;
            return ApkgBuilder.getMediaSize(MainActivity.this, refOrName);
        }

        @JavascriptInterface
        public String exportBackupJson(String backupJson) {
            if (migrationPage) return "ERR: Migration in progress";
            if (backupJson == null || backupJson.isEmpty()) return "ERR: Empty backup";
            if (backupJson.length() > MAX_BACKUP_BYTES) return "ERR:Backup exceeds 32 MB restore limit";
            File tmp = null;
            boolean finalized = false;
            try {
                JSONObject root = new JSONObject(backupJson);
                File exportsDir = new File(getFilesDir(), "exports");
                if (!exportsDir.exists() && !exportsDir.mkdirs()) {
                    return "ERR: Cannot create exports dir";
                }
                ApkgBuilder.pruneExports(exportsDir);
                String ts = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                String rand = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
                tmp = File.createTempFile("dm_bak_", ".tmp", exportsDir);
                File out = new File(exportsDir, "DragonMine_backup_" + ts + "_" + rand + ".json");
                int[] missingImages = new int[]{0};
                try (LimitedOutputStream los = new LimitedOutputStream(new BufferedOutputStream(new FileOutputStream(tmp), 16384), MAX_BACKUP_BYTES)) {
                    writeJsonObject(root, los, MainActivity.this, false, true, missingImages);
                    los.flush();
                }
                if (!tmp.renameTo(out)) {
                    return "ERR: Could not finalize backup file";
                }
                finalized = true;
                final Uri contentUri = Uri.parse("content://" + ApkgFileProvider.AUTHORITY + "/" + out.getName());
                shareExportUri(contentUri, "application/json", "Save DragonMine Backup", "No app available to save backup");
                return missingImages[0] > 0
                    ? ("OK:" + out.getName() + ":MISSING=" + missingImages[0])
                    : ("OK:" + out.getName());
            } catch (BackupTooLargeException e) {
                return "ERR:Backup exceeds 32 MB restore limit";
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            } finally {
                if (tmp != null && !finalized) {
                    tmp.delete();
                }
            }
        }

        @JavascriptInterface
        public String exportApkg(String payloadJson) {
            if (migrationPage) return "ERR: Migration in progress";
            try {
                File out = ApkgBuilder.build(MainActivity.this, payloadJson);
                final Uri contentUri = Uri.parse("content://" + ApkgFileProvider.AUTHORITY + "/" + out.getName());
                shareExportUri(contentUri, "application/octet-stream", "Open with AnkiDroid", "No app available to open Anki package");
                return "OK:" + out.getName();
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }
    }

    private void shareExportUri(final Uri contentUri, final String mimeType, final String title, final String fallbackMsg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (isFinishing() || isDestroyed()) return;
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mimeType);
                    send.putExtra(Intent.EXTRA_STREAM, contentUri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, title));
                } catch (ActivityNotFoundException | SecurityException e) {
                    Toast.makeText(MainActivity.this, fallbackMsg, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private static final class BackupTooLargeException extends IOException {
        BackupTooLargeException() {
            super("Backup exceeds 32 MB restore limit");
        }
    }

    private static final class LimitedOutputStream extends OutputStream {
        private final OutputStream delegate;
        private final long maxBytes;
        private long count = 0L;

        LimitedOutputStream(OutputStream delegate, long maxBytes) {
            this.delegate = delegate;
            this.maxBytes = maxBytes;
        }

        @Override
        public void write(int b) throws IOException {
            if (count + 1 > maxBytes) throw new BackupTooLargeException();
            delegate.write(b);
            count++;
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            if (len <= 0) return;
            if (count + len > maxBytes) throw new BackupTooLargeException();
            delegate.write(b, off, len);
            count += len;
        }

        @Override
        public void flush() throws IOException {
            delegate.flush();
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }

    private static void writeJsonObject(JSONObject obj, OutputStream out, Context ctx, boolean isCardObject, boolean isRoot, int[] missingImages) throws IOException {
        out.write('{');
        Iterator<String> it = obj.keys();
        boolean first = true;
        while (it.hasNext()) {
            String key = it.next();
            if (!first) {
                out.write(',');
            }
            first = false;
            writeJsonString(key, out);
            out.write(':');
            Object v = obj.opt(key);
            boolean fieldIsCardImage = isCardObject && ("image".equals(key) || "backImage".equals(key));
            boolean fieldIsCardsArray = isRoot && "cards".equals(key) && (v instanceof JSONArray);
            writeJsonValue(v, out, ctx, fieldIsCardImage, fieldIsCardsArray, false, missingImages);
        }
        out.write('}');
    }

    private static void writeJsonArray(JSONArray arr, OutputStream out, Context ctx, boolean isCardsArray, int[] missingImages) throws IOException {
        out.write('[');
        int len = arr.length();
        for (int i = 0; i < len; i++) {
            if (i > 0) {
                out.write(',');
            }
            Object item = arr.opt(i);
            boolean elemIsCardObj = isCardsArray && (item instanceof JSONObject);
            writeJsonValue(item, out, ctx, false, elemIsCardObj, false, missingImages);
        }
        out.write(']');
    }

    private static void writeJsonValue(Object val, OutputStream out, Context ctx, boolean isCardImageField, boolean isCardsOrCardObj, boolean isRoot, int[] missingImages) throws IOException {
        if (val == null || val == JSONObject.NULL) {
            out.write("null".getBytes(StandardCharsets.US_ASCII));
        } else if (val instanceof Boolean) {
            out.write((((Boolean) val) ? "true" : "false").getBytes(StandardCharsets.US_ASCII));
        } else if (val instanceof Number) {
            try {
                out.write(JSONObject.numberToString((Number) val).getBytes(StandardCharsets.US_ASCII));
            } catch (Exception e) {
                throw new IOException("Invalid numeric value in backup JSON", e);
            }
        } else if (val instanceof JSONObject) {
            writeJsonObject((JSONObject) val, out, ctx, isCardsOrCardObj, isRoot, missingImages);
        } else if (val instanceof JSONArray) {
            writeJsonArray((JSONArray) val, out, ctx, isCardsOrCardObj, missingImages);
        } else if (val instanceof String) {
            String str = (String) val;
            if (isCardImageField && MEDIA_SCHEME_PREFIX.matcher(str).find()) {
                String mime = ApkgBuilder.mimeForMediaExt(str);
                FileInputStream fis = (mime != null) ? ApkgBuilder.openMediaInputStream(ctx, str) : null;
                if (fis != null) {
                    try (FileInputStream in = fis) {
                        out.write(("\"data:" + mime + ";base64,").getBytes(StandardCharsets.US_ASCII));
                        try (Base64OutputStream b64 = new Base64OutputStream(out, Base64.NO_WRAP | Base64.NO_CLOSE)) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                b64.write(buf, 0, n);
                            }
                        }
                        out.write('"');
                    }
                } else {
                    if (missingImages != null) missingImages[0]++;
                    writeJsonString("", out);
                }
            } else {
                writeJsonString(str, out);
            }
        } else {
            writeJsonString(val.toString(), out);
        }
    }

    private static void writeJsonString(String s, OutputStream out) throws IOException {
        out.write('"');
        int len = s.length();
        int runStart = 0;
        for (int i = 0; i < len; i++) {
            char c = s.charAt(i);
            String esc = null;
            if (c == '"') {
                esc = "\\\"";
            } else if (c == '\\') {
                esc = "\\\\";
            } else if (c == '\b') {
                esc = "\\b";
            } else if (c == '\f') {
                esc = "\\f";
            } else if (c == '\n') {
                esc = "\\n";
            } else if (c == '\r') {
                esc = "\\r";
            } else if (c == '\t') {
                esc = "\\t";
            } else if (c < 0x20) {
                esc = String.format(Locale.ROOT, "\\u%04x", (int) c);
            }
            if (esc != null) {
                if (i > runStart) {
                    writeUtf8Chunked(s, runStart, i, out);
                }
                out.write(esc.getBytes(StandardCharsets.US_ASCII));
                runStart = i + 1;
            }
        }
        if (len > runStart) {
            writeUtf8Chunked(s, runStart, len, out);
        }
        out.write('"');
    }

    private static void writeUtf8Chunked(String s, int start, int end, OutputStream out) throws IOException {
        int pos = start;
        while (pos < end) {
            int chunkEnd = Math.min(pos + 16384, end);
            if (chunkEnd < end && Character.isHighSurrogate(s.charAt(chunkEnd - 1))) {
                chunkEnd--;
                if (chunkEnd == pos) {
                    chunkEnd = Math.min(pos + 2, end);
                }
            }
            out.write(s.substring(pos, chunkEnd).getBytes(StandardCharsets.UTF_8));
            pos = chunkEnd;
        }
    }
}
