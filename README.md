# DragonMine v2

Offline Simplified Chinese sentence-mining Android app for immersion learning — with offline Tesseract Chinese OCR, 5-section navigation (Home, Scenes, Words, Sentences, Collections), screenshot crop/mask editor, Home Screen widgets, and direct `.apkg` export to AnkiDroid.

## Structure
- `AndroidManifest.xml` — package `com.nara.dragonmine.v2` (`versionCode 20`, `versionName "2.0-m1"`).
- `src/com/nara/dragonmine/v2/` — native Android WebView shell (`MainActivity`), SQLite `.apkg` builder (`ApkgBuilder`), export `ContentProvider` (`ApkgFileProvider`), 4×2 / 4×1 Home Screen widgets, and daily reminder receiver.
- `res/` — widget layouts, drawables, icons, colors, styles, strings, and widget provider metadata.
- `assets/www/` — web UI (`index.html`, `v2-m1.js`, `shot-editor.js`, `pinyin_dict.js`, `ocr-helper.js`, `migrate.html`, bundled `ocr/` Tesseract WASM + `chi_sim` model).
- `tests/verify.js` — zero-dependency JS, Android build (`aapt2` + `javac` + `d8`), hygiene, and invariant verification suite.
- `scripts/release.sh` — opt-in clean source zip exporter (`git archive`).

## Verification
```bash
node tests/verify.js
```

## Cutting a Source Zip (Opt-In)
```bash
./scripts/release.sh v2.0-m2
```
Creates an annotated tag (if absent) and exports `/home/antigravity/dragonmine-v2-<tag>-source.zip` honoring `.gitattributes`. Keystores (`*.jks`, `*.keystore`) and APKs are never committed or included.
