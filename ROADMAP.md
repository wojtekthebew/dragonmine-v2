# DragonMine v2 — Product Roadmap

Prioritized build order and explicit non-goals, governed by [PRINCIPLES.md](PRINCIPLES.md) and [SPEC.md](SPEC.md).

---

## Shipped Baseline (`main`)

- Five-section navigation (`Home`, `Scenes`, `Words`, `Sentences`, `Collections`) with floating Quick Mine and preserved per-tab state.
- Xuan Archival Paper (Light default) / Dark Ink editorial theme, bundled offline fonts, monochrome SVG icons (`assets/www/dm-icons.js`), zero UI emojis.
- Offline Tesseract `chi_sim` WASM OCR (`Subtitle | Full`), Shot Editor (`crop`, `cover`, `blur`, `draw`, `Btm strip`), multi-screenshot Carousel + Notepad, draft auto-recovery, and `dm-media.js` content-addressed media store (`media:<sha256>`).
- Shared schema v4 store (`assets/www/v2-store.js`), Character Breakdown Strip & Character Studio, segmented ambient encounters, O(N) duplicate triage, and reversible merge/unmerge (with optional scene cloze rewrites and conflict detection).
- Native Pleco round-trip (`plecoapi://` + `Paste Gloss`), Android `ACTION_PROCESS_TEXT` (*"Mine in DragonMine"*), `0.75× / 1×` TTS playback, Quick Mine chip familiarity badges with 1-tap gloss autofill, Export Preflight cloze validation, and post-export *"Revert to New"* undo bar.
- Single-deck Cloze and Dynamic `.apkg` export (`DECK_ID = 1734620001001L`).

---

## Milestone A — Evildea 3-Deck Export Engine + Batch Paste *(Next)*

Unlocks clean skill separation (`1. Chinese Reading`, `2. Chinese Listening`, `3. Chinese Speaking`) without colliding with legacy exports.

### 1. Multi-Deck Engine (`src/com/nara/dragonmine/v2/ApkgBuilder.java`)
- **Backward compatibility:** Leave legacy `DECK_ID` (`1734620001001L`), `MODEL_CLOZE_ID` (`1734620002001L`), `MODEL_DYN_ID` (`1734620003001L`), shared `dconf "1"`, and `"com.nara.dragonmine/"` GUIDs completely untouched.
- **Deterministic IDs, `dconf` & GUIDs:** Add dedicated deterministic Deck IDs, dedicated `dconf` groups (do not mutate shared `"1"`), and namespaced per-deck GUIDs (`/reading/`, `/listening/`, `/speaking/`) so one mined sentence can emit cards to multiple decks without colliding on import in AnkiDroid.
- **3 bare-bones, zero-JS Note Models:**
  - **`1. Chinese Reading`** *(Basic)*: Multi-sentence Chinese-only Front (up to 10–12 `<br>`-separated lines; zero pinyin, zero English); English `Meaning` Back; `perDay: 12`.
  - **`2. Chinese Listening`** *(Basic)*: `Sentence` as non-empty `flds[0]` Sort Field; audio-only `{{tts zh_CN:Sentence}}` Front (zero Chinese text, zero images, zero hints); target-language Chinese `{{Sentence}}` **only** Back (strictly no pinyin, no English, no HMM/Pleco clutter); `autoplay: true`, `replayq: false` for fast ~4-second reps.
  - **`3. Chinese Speaking`** *(Native Cloze)*: Real native sentences only; `{{cloze:Text}}` preserving `{{c1::word::hint}}` + optional masked `Image` on Front (zero Front audio); completed sentence + optional clean `BackImage` + sentence-only `{{tts zh_CN:TTS}}` on Back; `autoplay: true`, `replayq: true` for shadowing.

### 2. Store, Provenance & Staging (`v2-store.js`, `v2-words.js`, `index.html`)
- Track per-deck export state (`exportedDecks: { reading, listening, speaking }`) while keeping legacy `exported` intact.
- Add optional additive fields: `sourceType` (`'native' | 'ai'`), `targetWord`, and `studied` (boolean). Block or warn when `'ai'`-tagged lines target `3. Chinese Speaking`.
- Index Reading packs' explicit `targetWord` inside `getWordsIndex()` even when no `{{c1::...}}` cloze exists.

### 3. Quick Mine Batch Paste (`index.html`, `shot-editor.js`)
- Lift the 4-line cap across Quick Mine / OCR / Share / Shot Editor to **10–12 lines** and allow Reading/Listening entries to save without mandatory clozes or screenshots.
- **Reading Pack mode:** Input `Target Word`, English `Meaning`, and ~6–12 lines to emit **1 Reading card + optional N Listening cards** in one shot.
- **Speaking / Listening Batch mode:** Paste `Chinese sentence | target word | English hint` rows to emit **Speaking** (if `sourceType === 'native'`) and/or **Listening** cards.
- **LLM-resilient parser:** Auto-strip leading numbering/bullets (`1. `, `1) `, `- `, `• `) and markdown bolding (`**...**`), accept both ASCII `|` and full-width `｜`, ignore blank lines, show a live summary preview before saving, and include an `"Already studied — mark Ready"` toggle.

*Audio scope for Milestone A: AnkiDroid `{{tts zh_CN:...}}`. Native `.mp3` / `[sound:...]` packing lands in Milestone C.*

---

## Milestone B — Offline `i+1` Transcript & `.srt` Reader *(Inside Quick Mine)*

Operationalizes Principle #3 (Strict `i+1` Discipline) 100% offline without adding a 6th navigation tab.

- **Lives inside Quick Mine:** A *Paste Text / Transcript* mode (no new bottom nav destination).
- **Transcript & subtitle parsing:** Accepts pasted articles, YouTube transcripts, `.srt`, and `.vtt` files; strips timestamps cleanly and records provenance (`native` vs `ai`).
- **Live offline `i+1` scanner:** Reuses existing Chinese segmentation + `getWordsIndex()` to highlight tokens quietly in Xuan/Celadon ink and bucket sentences by exact unknown count (`i+0`, **`i+1` sweet spot**, and `i+2+` collapsed/dimmed by default).
- **Cold-start usability:**
  - 1-tap **"Mark Known"** directly inside the reader (recalculates `i+1` live across the entire transcript).
  - Optional offline frequency/HSK baseline toggle stored in `dragonmine_meta_v2` so new learners aren't flooded with false `i+5` labels on Day 1.
- **Offline lookup & 1-tap mining:** Tap any unknown word for local DragonMine gloss + `字` breakdown + 1-tap Pleco round-trip / `Paste Gloss`. Tap `+ Mine` to pre-cloze the single unknown word and save directly into Scenes (`Local only` for dissection, or queued for Milestone A 3-Deck export).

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
