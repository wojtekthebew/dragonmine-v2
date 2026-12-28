# DragonMine v2 — Project Spec & Invariants

- **Repo:** `wojtekthebew/dragonmine-v2` on GitHub (`main` branch, baseline tag `v2.0-m1`, current `versionCode 21` / `versionName "2.0-m2"`).
- **Package:** `com.nara.dragonmine.v2` (`app_name`: `DragonMine v2`, FileProvider authority: `com.nara.dragonmine.v2.files`).
- **SDK:** `minSdkVersion="23"`, `targetSdkVersion="33"`.
- **Keystore:** Never commit or zip `*.jks`, `*.keystore`, `*.p12`, or `*.pem`.

## 1. Workflow Rules
- **Single flat Android root layout:** `AndroidManifest.xml`, `src/`, `res/`, `assets/www/` (matching `wojtekthebew/opening-reps`).
- **No automatic zipping:** Do **not** cut a `.zip` after every edit. Only run `./scripts/release.sh <tag>` when explicitly asked to cut a release source archive.
- **No `.apk` in Git:** Built APKs and release archives are ignored via `.gitignore`.
- **Verification mandatory before claiming done:**
  - `node tests/verify.js` (JS syntax for standalone + inline HTML scripts, `aapt2` + `javac` + `d8` build check, hygiene & invariant checks, `ocr-helper.js` VM check, and `v2-store.js` / backup unit tests).
  - `python3 tests/e2e_chrome.py` (headless Chromium E2E at `360x800` & `390x844` under `MainActivity`'s exact CSP).

## 2. Web Assets & 3-Module v2 Architecture (`assets/www/`)
- `index.html` — UI shell, Quick Mine (`#mineLocalOnlyChk` + draft hooks), Shot Editor/Carousel dialogs, card storage (`dragonmine_cards_v1`, `dragonmine_stats_v1`, `dragonmine_settings_v1`), Anki export, and v1/v2 JSON backup/restore.
- `pinyin_dict.js` — offline Simplified Chinese phrase/character pinyin dictionary.
- `ocr-helper.js` — offline Tesseract WASM wrapper exposing `window.runDragonOcr`.
- `ocr/` — bundled `chi_sim.traineddata.gz`, `tesseract-core-lstm.wasm`, `tesseract-core-lstm.wasm.js`, `tesseract.min.js`, `worker.min.js`.
- `v2-store.js` — shared data store (`dragonmine_meta_v2` `schemaVersion: 3`, `dragonmine_draft_v2` recovery), Pinyin search normalizer (tone-marked, ASCII, `v`/`ü`, tone numbers), live word index, duplicate detection, reversible `mergeWords`/`unmergeWord`, and collections foundation.
- `v2-words.js` — Milestone 2 Words destination (`#tab-words`) and Word Detail overlay (`#wordDetailOverlay`): Hanzi/Pinyin/meaning/notes search, familiarity status (`New`/`Learning`/`Familiar`/`Known`), encounter stats, collection membership, duplicate suggestions, and merge/unmerge controls.
- `v2-shell.js` — 5-section navigation shell (`home`, `scenes`, `words`, `sentences`, `collections`), unified `navStack` & `_handleAndroidBack()`, Home overview, Scene Library, Scene Detail with full v1.18 editing parity (HMM, context mode, front hint, inline cloze add/edit/delete), Sentences, Collections buckets, Global Search, and delegated click handlers.
- `shot-editor.js` — screenshot crop, cover/blur/draw editor, `Btm strip`, undo stack.
- `migrate.html` — one-shot `file://` → `https://appassets.local` localStorage bridge.

## 3. Android Security & Migration Invariants (Don't Break These)
- **`AndroidManifest.xml`:**
  - `android:allowBackup="false"`
  - `ReminderReceiver` `android:exported="false"`
  - `ApkgFileProvider` `android:authorities="com.nara.dragonmine.v2.files"`, `android:exported="false"`, `android:grantUriPermissions="true"`.
- **`MainActivity.java`:**
  - Virtual HTTPS origin: `https://appassets.local/www/index.html` with `Content-Security-Policy` and `X-Content-Type-Options: nosniff`.
  - Keep `setAllowFileAccess(false)`, `setBlockNetworkLoads(true)`, `setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`.
  - `onPageFinished` calls `view.clearHistory()` on `APP_URL`, and `onBackPressed()` exits directly when `_handleAndroidBack()` returns `'0'` (no `webView.goBack()` into `migrate.html`).
  - One-shot migration flag `fileMigrated_v116` and temp pref key `pendingMigrationJson`.
  - Omit `@Override` above `shouldOverrideUrlLoading(WebView, WebResourceRequest)` for `android-23` SDK compatibility.
  - Asset path allowlist (`validAsset`) and `readAssetBase64` restricted to `ocr/` prefix.
  - `onActivityResult` supports multi-pick (`ClipData`, max `30`) and enforces `content://` scheme on every URI.
- **`ApkgFileProvider.java`:**
  - Read-only (`"r"` only), single-segment filename matching `DragonMine_[A-Za-z0-9_-]+\.(?:apkg|json)` inside `files/exports/`.

## 4. Anki `.apkg` Schema & Compatibility Invariants (`ApkgBuilder.java`)
- **Fixed IDs:** `DECK_ID = 1734620001001L`, `MODEL_CLOZE_ID = 1734620002001L`, `MODEL_DYN_ID = 1734620003001L`.
- **v1 GUID compatibility:** Deterministic UUIDv3 namespace stays `"com.nara.dragonmine/" + mode + "/" + cardId + "/" + sentId` (not `.v2`) so Anki updates match v1 exports.
- **10-field `DragonMine Cloze` note type:** `Text`, `Image`, `Pinyin`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`, `WordTTS`, `BackContext`.
- **7-field `DragonMine Dynamic` note type:** `SentencesJson`, `Image`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`.
- **Security & dedup:** `SAFE_TAG` markup sanitizer, SHA-256 media filenames (`dm_<sha256>.<ext>`), image dimension/MIME validation, atomic `.partial` → `.apkg` rename, 14-day `pruneExports`.
- **`notes` table:** `guid text not null unique`.

## 5. Verification & Release Commands
Run from the repo root:
- `node tests/verify.js`
- `python3 tests/e2e_chrome.py`
- `./scripts/release.sh <tag>` (opt-in only)
