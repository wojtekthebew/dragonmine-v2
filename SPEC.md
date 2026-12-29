# DragonMine v2 — Project Spec & Invariants

- **Repo:** `wojtekthebew/dragonmine-v2` on GitHub (`main` branch, baseline tag `v2.0-m1`, current `versionCode 21` / `versionName "2.0-m2"`).
- **Package:** `com.nara.dragonmine.v2` (`app_name`: `DragonMine v2`, FileProvider authority: `com.nara.dragonmine.v2.files`).
- **SDK:** `minSdkVersion="23"`, `targetSdkVersion="33"`.
- **Keystore:** Never commit or zip `*.jks`, `*.keystore`, `*.p12`, or `*.pem`.
- **Core Principles:** [PRINCIPLES.md](PRINCIPLES.md) — non-negotiable product, learning (strict `i+1` & 3-deck skill separation), editorial UI, and engineering charter.
- **Roadmap:** [ROADMAP.md](ROADMAP.md) — locked milestone order (3-Deck Export + Batch Paste → Offline `i+1` Reader → Native Audio Looper & `[sound:...]` → HMM Studio) and explicit non-goals.

## 1. Workflow Rules
- **Single flat Android root layout:** `AndroidManifest.xml`, `src/`, `res/`, `assets/www/` (matching `wojtekthebew/opening-reps`).
- **No automatic zipping:** Do **not** cut a `.zip` after every edit. Only run `./scripts/release.sh <tag>` when explicitly asked to cut a release source archive.
- **No `.apk` in Git:** Built APKs and release archives are ignored via `.gitignore`.
- **Verification mandatory before claiming done:**
  - `node tests/verify.js` (JS syntax for standalone + inline HTML scripts, `aapt2` + `javac` + `d8` build check, hygiene & invariant checks, `ocr-helper.js` / `dm-media.js` / `v2-store.js` / backup / race-condition unit tests).
  - `python3 tests/e2e_chrome.py` (headless Chromium E2E at `360x800`, `390x844`, `820x1180`, and `800x360` under `MainActivity`'s exact CSP).

## 2. Web Assets & Modular v2 Architecture (`assets/www/`)
- `index.html` — UI shell, Quick Mine (2-col tablet layout when `#mineFormWrap:not([hidden])`, 2-row `#imgClearRow`, sticky `.mine-save-dock`, `#mineLocalOnlyChk`, draft hooks), Shot Editor & Carousel dialogs (`role="dialog" aria-modal="true"`, full CSS layout), card storage (`dragonmine_cards_v1`, `dragonmine_stats_v1`, `dragonmine_settings_v1` with persistent export options and corrupt-JSON backup), Anki export, v1/v2 JSON backup/restore (strict cloze + prototype-key guards, `:MISSING=<n>` native toast), and `data-theme` sync alongside `<meta name="color-scheme">`.
- `dm-theme.css` — unified Xuan archival paper (Light default) / Dark Ink tokens, paired `:root[data-theme="dark"]` fallback for WebView `< 105` + `:root:has(...)`, compact sticky ledger (`48px` banner, `52px` nav, `12px` pad-x, `640px` phone / `1080px` wide container), real `>=44px` hit boxes, `.danger-zone`, distinct `.wd-chop--*` marks, `env(safe-area-inset-*, 0px)` + cutout padding, `100dvh`/`44dvh`/`58dvh` dialogs, and `>=768px` / `>=1024px` adaptive layouts.
- `dm-icons.js` — offline monochrome SVG icon library (`window.DMIcon`, `hasOwnProperty` + escaped attrs, zero emojis).
- `dm-media.js` — content-addressed media store (`media:<sha256>.<ext>`) with native bridge + IndexedDB fallback, unified WHATWG `media:` scheme guard, real `Set` brand check in `gc()`, and storage-fallback warnings.
- `pinyin_dict.js` — offline Simplified Chinese phrase/character pinyin dictionary.
- `ocr-helper.js` — offline Tesseract WASM wrapper exposing `window.runDragonOcr` (`subtitleOnly` preprocessing + clean-canvas passthrough).
- `ocr/` — bundled `chi_sim.traineddata.gz`, `tesseract-core-lstm.wasm`, `tesseract-core-lstm.wasm.js`, `tesseract.min.js`, `worker.min.js`.
- `v2-store.js` — shared data store (`dragonmine_meta_v2` `schemaVersion: 4`: `sceneMeta.lastExportedAt`, `wordMeta.lexiconUpdatedAt`, `charMeta`, `hmmCast`, `dismissedDupPairs`, `rewrittenScenes` snapshots; corrupt-meta backup + `consumeCorruptMetaWarning()`, `dragonmine_draft_v2` recovery), `_storeRev` + raw-storage memoization on `getWordsIndex()`/`getCharIndex()`, segmented ambient encounters, O(N) hash-bucketed duplicate detection (`typo` vs `homophone` + `dismissDuplicatePair`), reversible `mergeWords(..., { rewriteScenes })`/`unmergeWord` with conflict detection, non-mutating `enrichCardsForAnkiExport()`, drift/re-export helpers, `extractClozeOrdinals()`/`validateExportCards()`, and collections CRUD (`toggleCollectionItemResult(colId, type, rawId)`, sentence/scene pruning).
- `v2-words.js` — Words ledger (`#tab-words`, 2-row sticky toolbar, no dim fade mask), reading-first Word Detail (`#wordDetailOverlay`, Character Breakdown Strip, Lexicon→Anki drift banner + `Queue Re-Export`, segmented ambient sightings, `Paste Gloss` + `parseGlossText()`, `copyTextSafe()`, native `openPleco`, smart dup triage with `Not a dup` & opt-in scene-rewrite merge, `#wdPinyinIn` placeholder vs `value` + dirty draft preservation, `0.75×/1×` TTS toggle), and Character Studio (`openCharDetail`, Shared-Character Word Graph, keyword/pinyin/notes/HMM editor, ambient sightings).
- `v2-shell.js` — 5-section navigation shell (`home`, `scenes`, `words`, `sentences`, `collections`), unified `navStack` (`tab`/`scene`/`word`/`char`) & `_handleAndroidBack()` (Carousel -> Shot Editor -> overlays -> Edit -> stack), Home `.home-grid`, Scenes sticky toolbar + `88px` horizontal ledger rows, reading-first Scene Detail (`Ctx:` + `Front hint` metadata, `0.75×/1×` TTS toggle, `data-sd-*` actions, `.danger-zone`), Sentences sticky toolbar + `data-scene-id` matching, Collections deduped counts + `.col-custom-grid`, Export preflight `data-preflight-fix` handoff, and Global Search parity.
- `shot-editor.js` — screenshot crop, cover/blur/draw editor (`#101510` mask fill, `fitCanvas()` padding + `visualViewport` `0.44`/`0.58` ratio, zero-rect guard, no backing-store realloc on `pointermove`), `Btm strip`, clean-canvas OCR, undo stack.
- `migrate.html` — one-shot `file://` → `https://appassets.local` localStorage bridge.

## 3. Android Security & Migration Invariants (Don't Break These)
- **`AndroidManifest.xml`:**
  - `android:allowBackup="false"`
  - `ReminderReceiver` `android:exported="false"`
  - `ApkgFileProvider` `android:authorities="com.nara.dragonmine.v2.files"`, `android:exported="false"`, `android:grantUriPermissions="true"`.
  - `<queries>` declares `android.intent.action.TTS_SERVICE` and `ACTION_VIEW` (`android:scheme="plecoapi"`) for Android 11–15 package visibility.
  - `ACTION_PROCESS_TEXT` (`text/plain`, label `"Mine in DragonMine"`) on `MainActivity` feeds selected text into Quick Mine without calling `setResult()`.
- **`MainActivity.java`:**
  - Virtual HTTPS origin: `https://appassets.local/www/index.html` with `Content-Security-Policy` and `X-Content-Type-Options: nosniff`.
  - Keep `setAllowFileAccess(false)`, `setBlockNetworkLoads(true)`, `setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`.
  - `onPageFinished` calls `view.clearHistory()` on `APP_URL`, and `onBackPressed()` exits directly when `_handleAndroidBack()` returns `'0'` (no `webView.goBack()` into `migrate.html`).
  - One-shot migration flag `fileMigrated_v116` backed by private file `files/pending_migration.json` (with legacy `pendingMigrationJson` pref fallback).
  - Native backup `exportBackupJson` streams `media:` refs from disk and appends `:MISSING=<n>` to `OK:<filename>` when any image is absent.
  - Bridge methods (guarded by `!migrationPage`): `openPleco(query)`, `copyText(text)`, `readClipboardText()` (user-tap, `<=4000` chars), `speakWithRate(text, rate)` (clamped `[0.5f, 1.75f]`, `ttsLock`; `speak()` resets `1.0f`), and `stopSpeaking()`.
  - Omit `@Override` above `shouldOverrideUrlLoading(WebView, WebResourceRequest)` for `android-23` SDK compatibility.
  - Asset path allowlist (`validAsset`) and `readAssetBase64` restricted to `ocr/` prefix.
  - `onActivityResult` supports multi-pick (`ClipData`, max `30`) and enforces `content://` scheme on every URI.
- **`ApkgFileProvider.java`:**
  - Read-only (`"r"` only), single-segment filename matching `DragonMine_[A-Za-z0-9_-]+\.(?:apkg|json)` inside `files/exports/`.

## 4. Anki `.apkg` Schema & Compatibility Invariants (`ApkgBuilder.java`)
- **Fixed IDs:** `DECK_ID = 1734620001001L`, `MODEL_CLOZE_ID = 1734620002001L`, `MODEL_DYN_ID = 1734620003001L`.
- **v1 GUID compatibility:** Deterministic UUIDv3 namespace stays `"com.nara.dragonmine/" + mode + "/" + cardId + "/" + sentId` (not `.v2`) so Anki updates match v1 exports.
- **10-field `DragonMine Cloze` note type:** `Text`, `Image`, `Pinyin`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`, `WordTTS`, `BackContext` (`cTmpl` `afmt` builds Pleco links via JS `encodeURIComponent` instead of single-quoted template interpolation).
- **7-field `DragonMine Dynamic` note type:** `SentencesJson`, `Image`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`.
- **Security & dedup:** `SafeMarkup` / `SAFE_TAG` markup normalization & sanitizer, trimmed non-empty cloze answer validation in `clozeOrdinals()`, SHA-256 media filenames (`dm_<sha256>.<ext>`), image dimension/MIME validation, atomic `.partial` → `.apkg` rename, 14-day `pruneExports`.
- **`notes` table:** `guid text not null unique`.

## 5. Verification & Release Commands
Run from the repo root:
- `node tests/verify.js`
- `python3 tests/e2e_chrome.py`
- `./scripts/release.sh <tag>` (opt-in only)
