# DragonMine v2 — Product Roadmap

Prioritized build order and explicit non-goals, governed by [PRINCIPLES.md](PRINCIPLES.md) and [SPEC.md](SPEC.md).

---

## Shipped Baseline (`main`)

- Five-section navigation (`Home`, `Scenes`, `Words`, `Sentences`, `Collections`) with floating Quick Mine (4-way `Scene | Pack | Batch | Read` mode bar; no 6th bottom tab) and preserved per-tab state.
- Xuan Archival Paper (Light default) / Dark Ink editorial theme, bundled offline fonts, monochrome SVG icons (`assets/www/dm-icons.js`), zero UI emojis, paired `:root[data-theme="dark"]` fallback for WebView `< 105`.
- Offline Tesseract `chi_sim` WASM OCR (`Subtitle | Full`, 45s timeout + mid-`recognize` deadlock recovery), Shot Editor (`crop`, `cover`, `blur`, `draw`, `Btm strip`), multi-screenshot Carousel + Notepad, draft auto-recovery (quota-preserving + corrupt-JSON backup), and `dm-media.js` content-addressed media store (`media:<sha256>`, retaining corrupt-backup refs during GC).
- Shared **schema v5** store (`assets/www/v2-store.js` with `readerPrefs`), Character Breakdown Strip & Character Studio, segmented ambient encounters (`len = 6` + `hasOwn`), O(N) duplicate triage, and reversible merge/unmerge (multi-line rollback safe + optional scene cloze rewrites and conflict detection).
- Native Pleco round-trip (`plecoapi://` + `Paste Gloss` with async race guard), Android `ACTION_PROCESS_TEXT` (*"Mine in DragonMine"*), `0.75× / 1×` TTS playback, Quick Mine chip familiarity badges with 1-tap gloss autofill, Export Preflight cloze validation, and durable reload-safe post-export *"Revert to New"* undo bar.
- **Milestone A (Shipped) — Evildea 3-Deck Export Engine + Batch Paste:**
  - Legacy single-deck Cloze/Dynamic `.apkg` export (`DECK_ID = 1734620001001L`, `MODEL_CLOZE_ID`, `MODEL_DYN_ID`, `"com.nara.dragonmine/"` GUIDs, shared `dconf "1"`) preserved intact.
  - Dedicated Evildea decks (`1. Chinese Reading` `1734620001002L`, `2. Chinese Listening` `1734620001003L`, `3. Chinese Speaking` `1734620001004L`), zero-`<script>` note models (`1734620002002L..1734620002004L`), dedicated `dconf` IDs (`1734620004002L..1734620004004L`), namespaced `/reading/`, `/listening/`, `/speaking/` GUIDs, fail-closed `isAllowedSpeakingSource` allowlist (rejects non-string, `'ai'`, `'synthetic'`, `'llm'`, ZWSP/full-width variants), balanced `stripClozeMarkup`, `includeTts: false` clearing Speaking `TTS`, and lazy media loading.
  - LLM-resilient `assets/www/dm-batch.js` (`DMBatch`), 12-line cap (`MAX_SCENE_LINES = 12`), Reading Pack (`Pack`) + Batch Paste (`Batch`), `"Already studied — mark Ready"`, provenance preservation across Scene Detail edits (card `AI -> Native` never strips sentence-level `'ai'` tags), and `exportedDecks` tracking.
- **Milestone B Phase 1 (Shipped) — Offline `i+1` Transcript & `.srt` Reader:**
  - Pure offline frequency/segmentation baseline (`assets/www/dm-freq.js`, `DMFreq`: BMP-only `hsk1` 305, `hsk2` 747, `hsk3` 1,676, `SEG_PATCH` `getSegSet()` 1,728) healing `pinyin_dict.js`'s alphabetical truncation at `夜`.
  - Pure parser & incremental `i+1` engine (`assets/www/dm-reader.js`, `DMReader`): `.srt`, `.vtt` (`WEBVTT`/`NOTE`/`STYLE`/tags), YouTube timestamps (`endMs = nextStartMs`), and `'article'` mode; surrogate-safe 250k/2,000-cue caps; HTML kept inert plain text; CP4 non-vocab token filter (`2026年`, `50块`, `三点半`, `第2集`, `哈利·波特`); CP3 already-mined suppression; `Int32Array` posting-list session (`<10ms` incremental `markTokenKnown`, zero `localStorage` reads); fail-closed `buildMinePayload`.
  - Bookplate Reader UI inside Quick Mine (`#mineReaderPane`, `#readerTokenSheet` bottom sheet on phone / sticky `340px` split-pane on tablet & `800x360` landscape, `i+2+` collapsed by default, two-tier `readerPrefs.knownWords` / `ignoredTokens` isolation with `wordMeta` demotion override, Undo bar, `dragonmine_reader_session_v1` ephemeral persistence without setting `fabQuickMine.has-draft`, `MainActivity.resolveFileChooserIntentSpec` transcript picker, `MIGRATION_ERROR_SENTINEL`).

---

## Milestone B Phase 2 — Reader Ergonomics & Share Polish *(Next)*

- **`EXTRA_STREAM` file sharing:** Handle `content://` UTF-8 `.srt`/`.vtt`/`.txt` URIs in `MainActivity.handleIntent()`.
- **Shared `segmentChinese` opt-in:** Optionally feed `DMFreq.hasSegWord` into Quick Mine / `v2-store.js` segmentation to unify post-`夜` word boundaries across Scene slots and Reader.
- **Boundary editing & batch queue:** In-sheet `← Extend / Split →` token boundary overrides saved to `wordMeta`, multi-select `i+1` queue handoff into `Pack`/`Batch`, in-transcript search & jump-to-next-`i+1`, and `ignoredTokens` count/reset UI in Settings.

---

## Milestone C — Native Audio Clips, `0.75×` Sentence Looper & `[sound:...]` `.apkg` Packing

Upgrades Decks 2 & 3 from TTS to authentic native speaker audio without fragile DSP or mic permissions.

- **Content-addressed audio storage:** Attach local audio clips (`.mp3`, `.m4a`, `.wav`, `.ogg`) via `assets/www/dm-media.js` (`media:<sha256>.<ext>`) and pack them as `[sound:dm_<sha256>.<ext>]` inside `ApkgBuilder.java` for Decks 2 & 3 (falling back cleanly to `{{tts zh_CN}}` when no clip is attached).
- **Reading-first Sentence Audio Looper:** Calm `Play`, `Loop`, and `0.75× / 1×` speed toggle inside Scene Detail and Sentence views, matching existing TTS speed ergonomics.
- **Deterministic offline slicing:** Support **`.srt` + audio clip pairing** using exact subtitle timestamps for sentence boundaries, plus lightweight manual start/end trim handles for standalone clips (audio counterpart to Shot Editor).

---

## Milestone D — Lexicon & HMM Studio Continuation *(Blueprint Phases 2–3)*

- **V1.5 — Structured HMM Memory Palace Studio:**
  - Mandarin-accurate `parseHmmSyllable(syl)` preserving `ü` before tone stripping and normalizing Mandarin abbreviations.
  - 3-mode Words Studio (`Words | Chars | HMM Palace`) with Casting Table (`Initials → Actors`, `Finals → Sets`, `Tones → Rooms`, `Components → Props`).
  - One-tap `HMM Assist` in Quick Mine / Scene Detail, non-SRS `Ready to Promote` nudges (`>=3` distinct scenes), Global Search `Characters & HMM` results, and sanitized `extraTags` in `ApkgBuilder.java`.
- **V2 — Compound Discovery & Offline IDS:**
  - On-demand `PINYIN_PHRASES` compound discovery behind a 24-entry `(ch, _storeRev)` LRU cache.
  - Compact offline IDS radical table (`assets/www/hanzi_ids.js`, ~3,500 chars) for automatic HMM prop suggestions and confusables.
  - Batch Lexicon Audit drawer (missing glosses, OCR typo clusters, bulk re-export queueing).

---

## Explicit Non-Goals (Permanently Cut / Out of Scope)

- **In-App 1-Minute Daily Output Journal / AI Native Rewriter:** Requires cloud LLM APIs (violates Principle #8), risks synthetic lines sneaking into `3. Chinese Speaking` (violates Principle #3), and turns a mining studio into a habit tracker (violates Principle #1). Use an external LLM/tutor plus Android *"Mine in DragonMine"* (`ACTION_PROCESS_TEXT`) or Batch Paste instead.
- **Cloud AI Grammar Breakdowns:** Breaks 100% offline guarantees (Principle #8). Rely on local lexicon, Character Studio, and Pleco round-trip.
- **Built-In SRS Review Engine:** AnkiDroid owns spaced repetition; DragonMine owns capture, dissection, lexicon intelligence, and clean `.apkg` export (Principles #2 & #7).
- **Mic Recording (`RECORD_AUDIO`), Silence-VAD Auto-Splitter & Pitch/Intonation Waveforms:** Adds invasive permissions, fragile WebView audio latency across SDK 23–33, unreliable DSP on real media with music/SFX, and visual clutter (Principles #5 & #8). `.srt` timestamps + `0.75×` looping cover 95% of shadowing needs.
- **Non-Language Decks (Programming Type-In Cloze / Generic Memory):** Keep DragonMine focused on Simplified Chinese immersion.
- **6th Bottom Navigation Tab:** Quick Mine, Batch Paste, and the Offline `i+1` Reader stay inside the floating Quick Mine surface.

---

## Carryover Guardrails

Every milestone must uphold all 8 principles in [PRINCIPLES.md](PRINCIPLES.md), preserve all Android/CSP/Anki invariants in [SPEC.md](SPEC.md), and pass:
- `node tests/verify.js`
- `python3 tests/e2e_chrome.py`
- `/home/antigravity/.gemini/skills/build-apk/scripts/apk_checklist.sh --mode audit`
