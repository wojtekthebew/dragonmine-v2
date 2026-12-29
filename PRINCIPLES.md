# DragonMine v2 — Core Principles

A decision charter for product, design, and engineering. Every feature, screen, and PR should hold up against these eight principles.

---

## Learning Philosophy

### 1. Living Context Over Isolated Cards
**Sentence and scene come first; vocabulary is derived from real immersion, never divorced from it.**
- Every word lives inside real dialogue, screenshots, and characters — connected as one graph (**Scenes ↔ Sentences ↔ Words `词` ↔ Characters `字` ↔ Collections**).
- A mined Scene is a first-class study artifact even when it is never exported to Anki (`Local only` archive).
- **Litmus test:** Never lead a screen with KPI counters, gamified streaks-as-hero, or bare word tables stripped of context. Lead with living Chinese.

### 2. Learn Before You Review — Zero Recall Spoilers
**Dissect, read, and listen inside DragonMine; drill fast, unspoiled recall inside AnkiDroid.**
- Detail screens (Scene Detail, Word Detail, Character Studio) open as calm reading views first — with `Hide targets` recall checks, `0.75× / 1×` TTS listening, Pleco round-trip (`plecoapi://` + `Paste Gloss`), and one-tap familiarity grading (`新 / 学 / 熟 / 知`) — keeping editing behind an explicit `Edit / Done` toggle.
- Exported Anki cards stay bare-bones, fast to grade, and strictly spoiler-free: mask target words in sibling front context (`contextMode="front"`), keep screenshots masked on the front and clean on the back, and never leak answers onto the question side.
- **Litmus test:** If an Anki card forces mid-review dictionary lookups or spoils recall from unmasked subtitles/context, the pipeline is broken.

### 3. Strict `i+1` Discipline & 3-Deck Skill Separation
**Filter ruthlessly for `i+1`, separate cognitive skills into dedicated decks, and keep provenance clean.**
- **Strict `i+1` filter:** Only mine and queue sentences where every other word is already known automatically; drop or hold sentences with 2+ unknown words in `Local only` until their parts are learned. Surface lexicon familiarity signals (Quick Mine token badges and the live Words index) so `i+1` violations are obvious before export.
- **Separate Reading, Listening, and Speaking by design (Evildea 3-Deck contract):** Never collapse three distinct cognitive skills into one noisy card template or allow deck IDs to collide on import in AnkiDroid:
  - **`1. Chinese Reading`** *(Basic)* — Multiple (`~6–12`) `i+1` context sentences covering literal and figurative uses on the Front (Chinese text only; no pinyin, no English); English meanings/definitions on the Back; built for batched AI/variation sets with disciplined daily new-card caps (`~6–15/day`).
  - **`2. Chinese Listening`** *(Basic)* — Audio-only Front (zero Chinese text, zero subtitles, zero hints); target-language Chinese sentence **only** on the Back (strictly no pinyin, no English, no HMM/Pleco clutter) for ~4-second instant-reactivity reps.
  - **`3. Chinese Speaking`** *(Cloze)* — **Real native sentences only** (never AI-generated lines) with the target word blanked + short English hint (`{{c1::word::hint}}`) + optional masked screenshot on the Front; completed Chinese sentence + sentence audio for shadowing/chorusing (+ optional clean screenshot) on the Back.
- **Provenance & language hygiene:** Never interleave multiple languages in one review deck; distinguish native-mined lines from AI-generated variations so AI sentences never leak into `3. Chinese Speaking`.
- **Current status:** DragonMine ships both the legacy single-deck Cloze/Dynamic `.apkg` export (`DECK_ID 1734620001001`) and Milestone A Evildea 3-deck export (`1. Chinese Reading` / `2. Chinese Listening` / `3. Chinese Speaking` with fail-closed `native` vs `ai` allowlist, dedicated `dconf` IDs, namespaced GUIDs, Reading Pack, and Batch Paste), alongside Milestone B Phase 1 (offline `i+1` transcript/`.srt`/`.vtt`/YouTube/article reader inside Quick Mine with `dm-freq.js` HSK 1–3 + `SEG_PATCH` baseline and two-tier known/ignored isolation). Milestone B Phase 2 (`EXTRA_STREAM`, shared `segmentChinese` opt-in) and Milestone C native audio clips remain upcoming.
- **Litmus test:** If a Listening card leaks pinyin or English, a Speaking card sneaks in an AI sentence, or a queued sentence contains two unknown words, reject or hold it before it reaches Anki.

---

## Product & Visual Craft

### 4. Capture at Immersion Speed
**Mining should take seconds from whatever you are already watching or reading — without interrupting flow.**
- **Quick Mine** floats cleanly across all five permanent destinations (**Home, Scenes, Words, Sentences, Collections**) — always one thumb away, never stealing a sixth navigation tab.
- Meet real immersion where it happens: Android Share intents, system-wide `ACTION_PROCESS_TEXT` (*"Mine in DragonMine"*), multi-screenshot Carousel + Notepad, Shot Editor (`crop`, `cover`, `blur`, `draw`, `Btm strip`), offline Tesseract `chi_sim` OCR (`Subtitle | Full`), lexicon-aware token chips with 1-tap gloss autofill, and automatic draft recovery.
- Progressive disclosure (`#mineAdvDetails`) keeps the default capture path lean and fast while keeping power controls reachable; future text-only batch capture must never force screenshots or repetitive per-line forms.
- **Litmus test:** Never require a multi-screen wizard or mandatory Anki export just to capture a great sentence mid-immersion.

### 5. Editorial Craft, Not AI UI Slop
**The interface should feel like a calm, tactile East-Asian study ledger — never a generic SaaS dashboard.**
- **Light first, Dark Ink optional:** Warm Xuan archival paper (`#F5F1E8`) paired with Forest-Celadon (`#214F3E`), Ochre (`#B87D20`), and surgical Cinnabar (`#A63327`) for daily reading comfort, plus Dark Ink (`#131815`) for night study.
- **Architecture over plaques:** Create hierarchy through typography (`Cormorant`, `Plus Jakarta Sans`, Chinese serif/sans pairing, tone-colored Pinyin), alignment, negative space, crisp `0–2px` edges, single ink hairlines, full-bleed scene plates, and square seal chops — not rounded-rectangle plaques inside boxes, pill clutter, or decorative filler.
- **One unmistakable primary action per screen** and monochrome geometric SVGs (`assets/www/dm-icons.js`) — strictly zero cartoon emojis in UI chrome.
- **Litmus test:** If a border, badge, or label can be deleted without losing clarity, delete it.

### 6. One-Thumb Phone Ergonomics That Scale Cleanly
**Designed for daily study on a `360px` phone and adaptively scaling up to landscape and tablets (`820×1180`, `800×360`).**
- Real `>=44px` touch targets, `0px` horizontal overflow, safe-area & soft-keyboard (`visualViewport` / `100dvh`) resilience, and one predictable Android back-stack order (Carousel → Shot Editor → overlays → Edit mode → `navStack` → exit).
- Every top-level section preserves its own scroll position, search query, and active filters across tab switches and deep cross-navigation (`Scene → Sentence → Word → Character → Related Scenes`).
- **Litmus test:** Never lose scroll position, trap the user in a dead-end modal, or put frequent study actions out of thumb reach.

---

## Data & Systems Engineering

### 7. One Source of Truth, Non-Destructive & Reversible
**User study data is sacred: never duplicate blobs, never silently destroy linked work, and always leave an undo path.**
- All five sections read from the same persistent records (`dragonmine_cards_v1` + content-addressed `media:<sha256>` in `assets/www/dm-media.js` + lightweight `dragonmine_meta_v2` `schemaVersion: 4` in `assets/www/v2-store.js`) with explicit non-destructive migrations and corrupt-JSON backups.
- High-impact actions are guarded or reversible: reversible word merge/unmerge (even with opt-in scene cloze rewrites and conflict checks), delete impact warnings, Export Preflight cloze validation, and a post-export *"Revert to New"* undo bar.
- **Respect AnkiDroid's SRS history:** Stable deterministic v1-compatible GUIDs (`"com.nara.dragonmine/..."`) ensure lexicon refinements (`多音字` pinyin fixes, gloss updates, character HMM cues) update existing AnkiDroid notes **in-place** without resetting review intervals (and future multi-deck exports namespace per-deck GUIDs so one sentence can safely populate multiple decks without colliding).
- **Litmus test:** A user should be able to refine a word six months later and re-export without duplicating notes, breaking images, or wiping review history.

### 8. 100% Offline, Private & Built to Last
**Zero accounts, zero cloud lock-in, zero external CDNs/fonts, zero telemetry, zero framework bloat.**
- Everything — Tesseract `chi_sim` WASM OCR, Pinyin dictionaries, fonts, icons, and native SQLite `.apkg` generation (`src/com/nara/dragonmine/v2/ApkgBuilder.java`) — ships and runs offline on-device.
- Defense-in-depth Android WebView security: virtual HTTPS origin (`https://appassets.local`), strict CSP, `allowBackup="false"`, read-only scoped `ApkgFileProvider`, strict `SAFE_TAG` allowlisting, and SDK 23+ (`minSdkVersion="23"`) compatibility inside a clean, flat, auditable repository.
- **Litmus test:** Turn on Airplane Mode on an older Android phone — 100% of DragonMine must still work at full speed.
