# DragonMine v2 — Project Spec & Invariants

- **Repo:** `wojtekthebew/dragonmine-v2` on GitHub (`main` branch, baseline tag `v2.0-m1` = `versionCode 20` / `versionName "2.0-m1"`, imported from `DragonMine-v2.0-m1-vv1404.apk`).
- **Package:** `com.nara.dragonmine.v2` (`app_name`: `DragonMine v2`, FileProvider authority: `com.nara.dragonmine.v2.files`).
- **SDK:** `minSdkVersion="23"`, `targetSdkVersion="33"`.
- **Keystore:** Never commit or zip `*.jks`, `*.keystore`, `*.p12`, or `*.pem`.

## 1. Workflow Rules
- **Single flat Android root layout:** `AndroidManifest.xml`, `src/`, `res/`, `assets/www/` (matching `wojtekthebew/opening-reps`).
- **No automatic zipping:** Do **not** cut a `.zip` after every edit. Only run `./scripts/release.sh <tag>` when explicitly asked to cut a release source archive.
- **No `.apk` in Git:** Built APKs and release archives are ignored via `.gitignore`.
- **Verification mandatory before claiming done:** Run `node tests/verify.js` (syntax checks for JS + inline HTML scripts, `aapt2` + `javac` + `d8` build check, hygiene & invariant checks, and `ocr-helper.js` VM smoke test).

## 2. Web Assets Layout (`assets/www/`)
- `index.html` — main UI shell, card storage/migration (`dragonmine_cards_v1`, `dragonmine_stats_v1`, `dragonmine_settings_v1`), export & settings handlers.
- `v2-m1.js` — Milestone 1 navigation & views (`dragonmine_meta_v2`, 5 sections: `home`, `scenes`, `words`, `sentences`, `collections`, scene detail, cross-nav).
- `shot-editor.js` — screenshot crop, cover/blur/draw editor, undo stack.
- `pinyin_dict.js` — offline Simplified Chinese phrase/character pinyin dictionary.
- `ocr-helper.js` — offline Tesseract WASM wrapper exposing `window.runDragonOcr`.
- `ocr/` — bundled `chi_sim.traineddata.gz`, `tesseract-core-lstm.wasm`, `tesseract-core-lstm.wasm.js`, `tesseract.min.js`, `worker.min.js`.
- `migrate.html` — one-shot `file://` → `https://appassets.local` localStorage bridge.
- `dragon_bg.jpg`, `editor-test.html`.

## 3. Android Security & Migration Invariants (Don't Break These)
- **`AndroidManifest.xml`:**
  - `android:allowBackup="false"`
  - `ReminderReceiver` `android:exported="false"`
  - `ApkgFileProvider` `android:authorities="com.nara.dragonmine.v2.files"`, `android:exported="false"`, `android:grantUriPermissions="true"`.
- **`MainActivity.java`:**
  - Virtual HTTPS origin: `https://appassets.local/www/index.html` with `Content-Security-Policy` and `X-Content-Type-Options: nosniff`.
  - Keep `setAllowFileAccess(false)`, `setBlockNetworkLoads(true)`, `setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`.
  - One-shot migration flag `fileMigrated_v116` and temp pref key `pendingMigrationJson` (`migrate.html` → `finishFileMigration` → `consumeMigrationJson` → `acknowledgeMigration`).
  - Omit `@Override` above `shouldOverrideUrlLoading(WebView, WebResourceRequest)` for `android-23` SDK compatibility.
  - Asset path allowlist (`validAsset`) and `readAssetBase64` restricted to `ocr/` prefix.
  - `onActivityResult` supports multi-pick (`ClipData`, max `30`) and enforces `content://` scheme on every URI.
- **`ApkgFileProvider.java`:**
  - Read-only (`"r"` only), single-segment filename matching `DragonMine_[A-Za-z0-9_-]+\.(?:apkg|json)` inside `files/exports/`.

## 4. Anki `.apkg` Schema & Compatibility Invariants (`ApkgBuilder.java`)
- **Fixed IDs:** `DECK_ID = 1734620001001L`, `MODEL_CLOZE_ID = 1734620002001L`, `MODEL_DYN_ID = 1734620003001L`.
- **v1 GUID compatibility:** Deterministic UUIDv3 namespace stays `"com.nara.dragonmine/" + mode + "/" + cardId + "/" + sentId` (not `.v2`) so Anki updates match v1 exports.
- **10-field `DragonMine Cloze` note type:** `Text`, `Image`, `Pinyin`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`, `WordTTS`, `BackContext`.
- **7-field `DragonMine Dynamic` note type:** `SentencesJson`, `Image`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord` (uses DOM-safe `createElement('a')` for Pleco links).
- **Security & dedup:** `SAFE_TAG` markup sanitizer, SHA-256 media filenames (`dm_<sha256>.<ext>`), image dimension/MIME validation, atomic `.partial` → `.apkg` rename, 14-day `pruneExports`.
- **`notes` table:** `guid text not null unique`.

## 5. Verification & Release Commands
Run from the repo root:
- **Verify JS, Android build (`aapt2` + `javac` + `d8`), hygiene, and invariants:** `node tests/verify.js`
- **Cut a release source zip (opt-in only):** `./scripts/release.sh <tag>`
