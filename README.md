# DragonMine v2

Offline Simplified Chinese sentence-mining Android app for immersion learning — with offline Tesseract Chinese OCR, 5-section navigation (Home, Scenes, Words, Sentences, Collections), Word Detail with Pinyin search & reversible duplicate merging, screenshot crop/mask editor, Home Screen widgets, and direct `.apkg` export to AnkiDroid.

## Structure
- `AndroidManifest.xml` — package `com.nara.dragonmine.v2` (`versionCode 21`, `versionName "2.0-m2"`).
- `src/com/nara/dragonmine/v2/` — native Android WebView shell (`MainActivity`), SQLite `.apkg` builder (`ApkgBuilder`), export `ContentProvider` (`ApkgFileProvider`), 4×2 / 4×1 Home Screen widgets, and daily reminder receiver.
- `res/` — widget layouts, drawables, icons, colors, styles, strings, and widget provider metadata.
- `assets/www/` — modular web UI (`index.html`, `v2-store.js`, `v2-words.js`, `v2-shell.js`, `shot-editor.js`, `pinyin_dict.js`, `ocr-helper.js`, `migrate.html`, bundled `ocr/` Tesseract WASM + `chi_sim` model).
- `tests/verify.js` — zero-dependency JS, Android build (`aapt2` + `javac` + `d8`), hygiene, invariant, and unit test suite.
- `tests/e2e_chrome.py` — headless Chromium Playwright E2E suite (`360×800` & `390×844` under `MainActivity`'s exact CSP).
- `scripts/release.sh` — opt-in clean source zip exporter (`git archive`).
- `PRINCIPLES.md` — 8 core product, learning (strict `i+1` & 3-deck skill separation), design, and engineering principles.
- `ROADMAP.md` — prioritized milestones (3-Deck Export, Offline `i+1` Reader, Native Audio Looper, HMM Studio) and explicit non-goals.
- `SPEC.md` — architecture overview, Android security/migration invariants, and Anki `.apkg` schema contract.

## Verification
```bash
node tests/verify.js
python3 tests/e2e_chrome.py
```

## Cutting a Source Zip (Opt-In)
```bash
./scripts/release.sh v2.0-m2
```
Creates an annotated tag (if absent) and exports `/home/antigravity/dragonmine-v2-<tag>-source.zip` honoring `.gitattributes`. Keystores (`*.jks`, `*.keystore`) and APKs are never committed or included.
