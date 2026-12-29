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
- `index.html` — UI shell, Quick Mine with 3-way `.seg-inline` mode bar (`Scene` | `Reading` | `Batch`; no 6th bottom tab), 2-col tablet layout when `#mineFormWrap:not([hidden])`, 2-row `#imgClearRow`, sticky `.mine-save-dock`, `#mineLocalOnlyChk`, 12-line cap (`MAX_SCENE_LINES = 12`), draft hooks, Reading Pack (`#mineReadingPane`, 1 multi-line card, default `sourceType: 'ai'`, optional Listening emit, `"Already studied — mark Ready"`), Batch Paste (`#mineBatchPane`, default `sourceType: 'native'`, Speaking/Listening toggles, AI-in-Speaking guard `#bpAiSpeakWarn`, live preview), Shot Editor & Carousel dialogs (`role="dialog" aria-modal="true"`, full CSS layout), Export 3-deck UI (`#exportDeckReadingChk`, `#exportDeckListeningChk`, `#exportDeckSpeakingChk`, `#exportDeckLegacyChk`, live ready/AI-blocked/held counts, durable `#exportRevertBar` / `#exportRevertBtn`), card storage (`dragonmine_cards_v1` with optional additive `exportedDecks: { reading, listening, speaking }`, `sourceType`, `sentence.sourceType`, `targetWord`, `studied`, `targetDecks`; `dragonmine_stats_v1`; `dragonmine_settings_v1` with persistent export options & `exportDecks: { reading: false, listening: false, speaking: false, legacy: true }` outside `DEFAULT_MINE_PREFS`; corrupt-JSON backup; persistent `dragonmine_last_export_v1` reload-safe undo batch), Anki export, v1/v2 JSON backup/restore (strict cloze for `v1` & untagged/`speaking`/`legacy`, cloze-less allowed only for `localOnly` or v2 `reading`/`listening`-only, strict additive field & prototype-key guards, `:MISSING=<n>` native toast), and `data-theme` sync alongside `<meta name="color-scheme">`.
- `dm-theme.css` — unified Xuan archival paper (Light default) / Dark Ink tokens, paired `:root[data-theme="dark"]` fallback for WebView `< 105` + `:root:has(...)`, compact sticky ledger (`48px` banner, `52px` nav, `12px` pad-x, `640px` phone / `1080px` wide container), real `>=44px` hit boxes, `.danger-zone`, distinct `.wd-chop--*` marks, `env(safe-area-inset-*, 0px)` + cutout padding, `100dvh`/`44dvh`/`58dvh` dialogs, and `>=768px` / `>=1024px` adaptive layouts (including 2-col sticky-preview grids for Reading Pack & Batch Paste, `.mine-mode-seg`, `.sc-micro*`, `.export-decks-*`, and `unstudied` status square).
- `dm-icons.js` — offline monochrome SVG icon library (`window.DMIcon`, `hasOwnProperty` + escaped attrs, zero emojis).
- `dm-media.js` — content-addressed media store (`media:<sha256>.<ext>`) with native bridge + IndexedDB fallback, unified WHATWG `media:` scheme guard, real `Set` brand check in `gc()`, and storage-fallback warnings.
- `dm-batch.js` — pure JS LLM-resilient Reading Pack & Batch Paste parser (`window.DMBatch`, zero DOM deps, API-23-safe syntax, zero emojis): `MAX_READING_LINES = 12`, `MAX_BATCH_ROWS = 100`, iterative `cleanLinePrefix` (numbering, circled digits, bullets, checkboxes, preserving decimals/times/Chinese numerals), balanced `stripMarkdownInline` (`**`, `__`, `` ` ``, preserving identifiers), `sanitizeClozePart`, `buildSpeakingCloze` (0/1/multi match + `{}`/`::`/`\u001f` sanitization), `parseReadingPack` (dedupe, cross-realm `Set` library check, `nonHanziLines`, >12 truncation warning), and `parseBatchRows` (ASCII `|` & full-width `｜`, outer table pipes & separator row skip, max-3-col split preserving pipes in hints, duplicate rows retained with `duplicateInPaste: true, canListen: false, canSpeak: false`, fail-closed AI block on Speaking).
- `pinyin_dict.js` — offline Simplified Chinese phrase/character pinyin dictionary.
- `ocr-helper.js` — offline Tesseract WASM wrapper exposing `window.runDragonOcr` (`subtitleOnly` preprocessing + clean-canvas passthrough).
- `ocr/` — bundled `chi_sim.traineddata.gz`, `tesseract-core-lstm.wasm`, `tesseract-core-lstm.wasm.js`, `tesseract.min.js`, `worker.min.js`.
- `v2-store.js` — shared data store (`dragonmine_meta_v2` `schemaVersion: 4`: `sceneMeta.lastExportedAt`, `wordMeta.lexiconUpdatedAt`, `charMeta`, `hmmCast`, `dismissedDupPairs`, `rewrittenScenes` snapshots; corrupt-meta backup + `consumeCorruptMetaWarning()`, `dragonmine_draft_v2` recovery with 12-slot cap), `MAX_SCENE_LINES = 12`, `VALID_DECKS`, `EVILDEA_DECKS`, fail-closed `getEffectiveSourceType()`, `isCardStudied()`, `normalizeExportedDecks()`, `normalizeTargetDecks()`, `cardNeedsCloze()`, `cardAllowsDeck()`, `isCardExportedForDeck()`, `isCardFullyExportedForTargets()` (partial Evildea exports stay `exported: false`), `getCardTargetWords()` & `getEffectiveSentenceTargetWords()` (Reading Pack `targetWord` indexed once per card in `getWordsIndex()` with zero ambient double-count), single-transaction `setScenesLastExportedAt()`, `getStagedDeckCounts()`, deck-aware `validateExportCards()` (legacy shape untouched; Evildea `ai_speaking` block vs mixed skip), `_storeRev` + raw-storage memoization on `getWordsIndex()`/`getCharIndex()`, segmented ambient encounters, O(N) hash-bucketed duplicate detection (`typo` vs `homophone` + `dismissDuplicatePair`), reversible `mergeWords(..., { rewriteScenes })`/`unmergeWord` with conflict detection (clearing `exportedDecks`), non-mutating `enrichCardsForAnkiExport()` (preserving additive provenance/target fields verbatim), drift/re-export helpers (`getLexiconDriftForWord` checks `exportedDecks`; `queueLexiconReExport` clears `exportedDecks`), `extractClozeOrdinals()`, and collections CRUD (`toggleCollectionItemResult(colId, type, rawId)`, sentence/scene pruning).
- `v2-words.js` — Words ledger (`#tab-words`, 2-row sticky toolbar, no dim fade mask, copy `"from your mined targets"`), reading-first Word Detail (`#wordDetailOverlay`, `"Seen N×"` count supporting Reading Pack targets without clozes, Character Breakdown Strip, Lexicon→Anki drift banner + `Queue Re-Export`, segmented ambient sightings, `Paste Gloss` + `parseGlossText()`, `copyTextSafe()`, native `openPleco`, smart dup triage with `Not a dup` & opt-in scene-rewrite merge, `#wdPinyinIn` placeholder vs `value` + dirty draft preservation, `0.75×/1×` TTS toggle), and Character Studio (`openCharDetail`, Shared-Character Word Graph, keyword/pinyin/notes/HMM editor, ambient sightings).
- `v2-shell.js` — 5-section navigation shell (`home`, `scenes`, `words`, `sentences`, `collections`), unified `navStack` (`tab`/`scene`/`word`/`char`) & `_handleAndroidBack()` (Carousel -> Shot Editor -> overlays -> Edit -> stack), Home `.home-grid`, Scenes sticky toolbar + `unstudied` (`To Study`) filter tab + `88px` horizontal ledger rows + quiet monochrome micro-marks (`AI`, `R·L·S`), reading-first Scene Detail (`Ctx:` + `Front hint` metadata, `AI` micro-mark, 1-tap `[data-sd-mark-ready]` button, `#sdSourceSel` / `#sdDeck*Chk` / `#sdAiSpeakWarn` / `#sdStudiedChk` in Edit mode, deck-aware cloze checks, `exportedDecks` reset on edits, `0.75×/1×` TTS toggle, `data-sd-*` actions, `.danger-zone`), Sentences sticky toolbar + `data-scene-id` matching, Collections deduped counts + `.col-custom-grid`, Export preflight `data-preflight-fix` handoff, and Global Search parity (including `targetWord`).
- `shot-editor.js` — screenshot crop, cover/blur/draw editor (`#101510` mask fill, `fitCanvas()` padding + `visualViewport` `0.44`/`0.58` ratio, zero-rect guard, no backing-store realloc on `pointermove`), `Btm strip`, clean-canvas OCR, undo stack, `applyNoteToSentences` lifted to `MAX_SCENE_LINES` (12) using `getMinePrefs()`.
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
- **Legacy path (untouched when `payload.decks` omitted or empty):**
  - **Fixed IDs:** `DECK_ID = 1734620001001L`, `MODEL_CLOZE_ID = 1734620002001L`, `MODEL_DYN_ID = 1734620003001L`, shared `dconf "1"` (`DEFAULT_DCONF_JSON`: `autoplay: true, replayq: true, new.perDay: 20`).
  - **v1 GUID compatibility:** Deterministic UUIDv3 namespace stays `"com.nara.dragonmine/" + mode + "/" + cardId + "/" + sentId` (not `.v2`) so Anki updates match v1 exports.
  - **10-field `DragonMine Cloze` note type:** `Text`, `Image`, `Pinyin`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`, `WordTTS`, `BackContext` (`cTmpl` `afmt` builds Pleco links via JS `encodeURIComponent` instead of single-quoted template interpolation).
  - **7-field `DragonMine Dynamic` note type:** `SentencesJson`, `Image`, `Meaning`, `HMM`, `TTS`, `BackImage`, `TargetWord`.
- **Evildea 3-deck multi-deck path (when `payload.decks` is a non-empty subset of `["reading", "listening", "speaking", "legacy"]`):**
  - **Dedicated Deck IDs:** `DECK_READING_ID = 1734620001002L` (`"1. Chinese Reading"`), `DECK_LISTENING_ID = 1734620001003L` (`"2. Chinese Listening"`), `DECK_SPEAKING_ID = 1734620001004L` (`"3. Chinese Speaking"`).
  - **Dedicated Model IDs (zero `<script>` in all 3 Evildea models, `sortf: 0`):** `MODEL_READING_ID = 1734620002002L` (`type: 0`), `MODEL_LISTENING_ID = 1734620002003L` (`type: 0`), `MODEL_SPEAKING_ID = 1734620002004L` (`type: 1` Cloze).
  - **Dedicated `dconf` IDs (leaving shared `"1"` untouched):** `DCONF_READING_ID = 1734620004002L` (`new.perDay: 12, autoplay: false, replayq: false`), `DCONF_LISTENING_ID = 1734620004003L` (`new.perDay: 20, autoplay: true, replayq: false`), `DCONF_SPEAKING_ID = 1734620004004L` (`new.perDay: 20, autoplay: true, replayq: true`).
  - **Namespaced per-deck GUIDs (same `guid(mode, cardId, sentId)` helper):** `guid("reading", cardId, "")`, `guid("listening", cardId, sentId)`, `guid("speaking", cardId, sentId)` — zero cross-deck collisions when one sentence emits to multiple decks.
  - **Note model fields & templates:**
    - `1. Chinese Reading`: `["Sentences", "Meaning"]`, `<br>`-joined cloze-stripped Chinese-only Front (zero pinyin/English), English `Meaning` Back (with `sent.hint` fallback), tags `" dragonmine reading "`.
    - `2. Chinese Listening`: `["Sentence"]`, audio-only `{{tts zh_CN:Sentence}}` Front (zero text/img/hint), `{{Sentence}}` ONLY Back (no `{{FrontSide}}`, no pinyin/English/HMM/Pleco), tags `" dragonmine listening "`.
    - `3. Chinese Speaking`: `["Text", "TTS", "Image", "BackImage"]`, `{{cloze:Text}}` + optional masked `Image` Front (zero Front audio), completed `{{cloze:Text}}` + optional clean `BackImage` + plain `{{tts zh_CN:TTS}}` Back, tags `" dragonmine speaking "`.
  - **Fail-closed AI guard & mixed routing:** `emitSpeakingCard` skips any card or sentence where `sourceType` equals `"ai"` (case-insensitive trim). Per-card `targetDecks` intersects `payload.decks`. Lazy `CardMediaHolder` packs media only when referenced by emitted Speaking/Legacy notes. Mixed `legacy` skips cloze-less cards in `separate` mode. Empty decks are omitted from `col.decks`/`col.models`/`col.dconf`; throws `IllegalArgumentException` if total emitted notes == 0.
- **Security & dedup:** `SafeMarkup` / `SAFE_TAG` markup normalization & sanitizer, `stripClozeMarkup()` & `escHtml()` on Evildea text fields, trimmed non-empty cloze answer validation in `clozeOrdinals()`, SHA-256 media filenames (`dm_<sha256>.<ext>`), image dimension/MIME validation, atomic `.partial` → `.apkg` rename, 14-day `pruneExports`.
- **`notes` table:** `guid text not null unique`.

## 5. Verification & Release Commands
Run from the repo root:
- `node tests/verify.js`
- `python3 tests/e2e_chrome.py`
- `/home/antigravity/.gemini/skills/build-apk/scripts/apk_checklist.sh --repo /home/antigravity/wojtekthebew/dragonmine-v2 --mode audit`
- `./scripts/release.sh <tag>` (opt-in only)
