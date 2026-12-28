// DragonMine v2 — Shared Data Store, Schema v3 Migration, Pinyin Search, Word Index & Draft Recovery
(function(global) {
  'use strict';

  const META_KEY = 'dragonmine_meta_v2';
  const DRAFT_KEY = 'dragonmine_draft_v2';
  const SCHEMA_VERSION = 3;
  const WORD_STATUSES = ['new', 'learning', 'familiar', 'known'];
  const WORD_STATUS_LABELS = {
    new: 'New',
    learning: 'Learning',
    familiar: 'Familiar',
    known: 'Known'
  };
  const STATUS_RANK = { new: 0, learning: 1, familiar: 2, known: 3 };

  const TONE_CHAR_MAP = {
    'ā': ['a', '1'], 'á': ['a', '2'], 'ǎ': ['a', '3'], 'à': ['a', '4'],
    'ē': ['e', '1'], 'é': ['e', '2'], 'ě': ['e', '3'], 'è': ['e', '4'],
    'ī': ['i', '1'], 'í': ['i', '2'], 'ǐ': ['i', '3'], 'ì': ['i', '4'],
    'ō': ['o', '1'], 'ó': ['o', '2'], 'ǒ': ['o', '3'], 'ò': ['o', '4'],
    'ū': ['u', '1'], 'ú': ['u', '2'], 'ǔ': ['u', '3'], 'ù': ['u', '4'],
    'ǖ': ['u', '1'], 'ǘ': ['u', '2'], 'ǚ': ['u', '3'], 'ǜ': ['u', '4'],
    'ü': ['u', '']
  };
  const TONE_MARKS_RE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;

  function escHtmlSafe(s) {
    if (typeof global.escHtml === 'function') return global.escHtml(s);
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function escAttr(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function toastSafe(msg) {
    if (typeof global.toast === 'function') global.toast(msg);
  }

  function loadCardsSafe() {
    return typeof global.loadCards === 'function' ? global.loadCards() : [];
  }

  function saveCardsSafe(cards) {
    return typeof global.saveCards === 'function' ? global.saveCards(cards) : false;
  }

  function autoPinyinSafe(text) {
    return typeof global.autoPinyin === 'function' ? global.autoPinyin(text) : '';
  }

  function colorPinyinSafe(py, set) {
    return typeof global.colorPinyinHtml === 'function' ? global.colorPinyinHtml(py, set) : escHtmlSafe(py);
  }

  function freshIdSafe() {
    if (typeof global.freshId === 'function') return global.freshId();
    return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function fmtDate(ts) {
    if (!ts) return '—';
    try { return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return '—'; }
  }

  function fmtDateFull(ts) {
    if (!ts) return '—';
    try { return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return '—'; }
  }

  // ===== PINYIN SEARCH NORMALIZATION =====
  function parseSyllable(syl) {
    const lower = String(syl || '').toLowerCase().trim();
    if (!lower) return { plain: '', num: '' };
    let plain = '';
    let tone = '';
    for (const ch of Array.from(lower)) {
      const m = TONE_CHAR_MAP[ch];
      if (m) {
        plain += m[0];
        if (m[1]) tone = m[1];
      } else {
        plain += ch;
      }
    }
    const digitMatch = plain.match(/^([a-z:]+)([1-5])$/);
    if (digitMatch) {
      return { plain: digitMatch[1].replace(/v/g, 'u'), num: digitMatch[1].replace(/v/g, 'u') + digitMatch[2] };
    }
    const normPlain = plain.replace(/v/g, 'u');
    return { plain: normPlain, num: tone ? (normPlain + tone) : normPlain };
  }

  function normalizePinyinSearch(py) {
    const raw = String(py || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!raw) return { raw: '', plainSpaced: '', plainCompact: '', numSpaced: '', numCompact: '', index: '' };
    const parts = raw.split(/\s+/).filter(Boolean).map(parseSyllable);
    const rawCompact = raw.replace(/\s+/g, '');
    const plainSpaced = parts.map(p => p.plain).join(' ');
    const plainCompact = parts.map(p => p.plain).join('');
    const numSpaced = parts.map(p => p.num).join(' ');
    const numCompact = parts.map(p => p.num).join('');
    const index = [raw, rawCompact, plainSpaced, plainCompact, numSpaced, numCompact].join(' | ');
    return { raw, plainSpaced, plainCompact, numSpaced, numCompact, index };
  }

  function matchesPinyinQuery(pinyinOrNorm, rawQuery) {
    const q = String(rawQuery || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!q) return true;
    const norm = (pinyinOrNorm && typeof pinyinOrNorm === 'object' && 'index' in pinyinOrNorm)
      ? pinyinOrNorm
      : normalizePinyinSearch(pinyinOrNorm);
    if (!norm.index) return false;
    const qCompact = q.replace(/\s+/g, '');
    if (TONE_MARKS_RE.test(q)) {
      return norm.raw.includes(q) || norm.raw.replace(/\s+/g, '').includes(qCompact);
    }
    const qNorm = q.replace(/ü/g, 'u').replace(/v/g, 'u');
    const qNormCompact = qNorm.replace(/\s+/g, '');
    return norm.index.includes(q)
      || norm.index.includes(qCompact)
      || norm.index.includes(qNorm)
      || norm.index.includes(qNormCompact);
  }

  // ===== META STORAGE & MIGRATION (SCHEMA v3) =====
  function emptyMeta(version) {
    return {
      schemaVersion: version || 0,
      sceneMeta: {},
      wordMeta: {},
      collections: [],
      activity: []
    };
  }

  function normalizeWordMetaEntry(hw, raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const status = WORD_STATUSES.includes(m.status) ? m.status : 'new';
    const aliases = Array.isArray(m.aliases)
      ? Array.from(new Set(m.aliases.map(a => String(a || '').trim()).filter(a => a && a !== hw)))
      : [];
    const snapshots = (m.mergedSnapshots && typeof m.mergedSnapshots === 'object' && !Array.isArray(m.mergedSnapshots))
      ? Object.assign({}, m.mergedSnapshots)
      : {};
    return {
      headword: hw,
      pinyin: typeof m.pinyin === 'string' ? m.pinyin : '',
      meaning: typeof m.meaning === 'string' ? m.meaning : '',
      notes: typeof m.notes === 'string' ? m.notes : '',
      status: status,
      aliases: aliases,
      mergedSnapshots: snapshots,
      createdAt: Number.isFinite(m.createdAt) ? m.createdAt : 0,
      updatedAt: Number.isFinite(m.updatedAt) ? m.updatedAt : 0
    };
  }

  function normalizeCollectionEntry(raw, idx) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    const id = (typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(raw.id)) ? raw.id : ('col_' + freshIdSafe() + '_' + (idx || 0));
    const items = [];
    const seen = new Set();
    (Array.isArray(raw.items) ? raw.items : []).forEach(it => {
      if (!it || typeof it !== 'object') return;
      if (!['word', 'sentence', 'scene'].includes(it.type)) return;
      const iid = String(it.id || '').trim();
      if (!iid) return;
      const key = it.type + ':' + iid;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ type: it.type, id: iid, addedAt: Number.isFinite(it.addedAt) ? it.addedAt : Date.now() });
    });
    return {
      id: id,
      name: name,
      description: typeof raw.description === 'string' ? raw.description : '',
      tags: Array.isArray(raw.tags) ? raw.tags.map(t => String(t || '').trim()).filter(Boolean) : [],
      favorite: raw.favorite === true,
      items: items,
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()
    };
  }

  function loadMeta() {
    try {
      const raw = global.localStorage.getItem(META_KEY);
      if (!raw) return emptyMeta(0);
      const m = JSON.parse(raw);
      const wordMeta = {};
      if (m.wordMeta && typeof m.wordMeta === 'object' && !Array.isArray(m.wordMeta)) {
        Object.keys(m.wordMeta).forEach(k => {
          const hw = String(k || '').trim();
          if (hw) wordMeta[hw] = normalizeWordMetaEntry(hw, m.wordMeta[k]);
        });
      }
      const collections = Array.isArray(m.collections)
        ? m.collections.map((c, i) => normalizeCollectionEntry(c, i)).filter(Boolean)
        : [];
      return {
        schemaVersion: Number(m.schemaVersion || 0),
        sceneMeta: (m.sceneMeta && typeof m.sceneMeta === 'object' && !Array.isArray(m.sceneMeta)) ? m.sceneMeta : {},
        wordMeta: wordMeta,
        collections: collections,
        activity: Array.isArray(m.activity) ? m.activity : []
      };
    } catch (e) {
      return emptyMeta(0);
    }
  }

  function saveMeta(m) {
    try {
      global.localStorage.setItem(META_KEY, JSON.stringify(m));
      return true;
    } catch (e) {
      toastSafe('Storage full! Clear exported cards or backup JSON.');
      return false;
    }
  }

  function migrateToV2() {
    const cards = loadCardsSafe();
    let changed = false;
    cards.forEach((c, idx) => {
      if (!c.id) { c.id = 'dm_' + (c.createdAt || Date.now()) + '_' + idx; changed = true; }
      if (!c.createdAt) { c.createdAt = Date.now(); changed = true; }
      if (!Array.isArray(c.sentences)) { c.sentences = []; changed = true; }
      c.sentences.forEach((s, si) => {
        if (s && !s.id) { s.id = 'legacy-' + si; changed = true; }
      });
    });
    if (changed) saveCardsSafe(cards);

    const meta = loadMeta();
    let metaChanged = false;
    if (meta.schemaVersion < 2) {
      cards.forEach(c => {
        if (!meta.sceneMeta[c.id]) {
          meta.sceneMeta[c.id] = {
            title: (c.meaning || '').trim(),
            notes: '',
            archived: false,
            localOnly: false,
            updatedAt: c.createdAt || Date.now()
          };
        }
      });
      meta.schemaVersion = 2;
      metaChanged = true;
    }
    if (meta.schemaVersion < 3) {
      if (!meta.wordMeta || typeof meta.wordMeta !== 'object') meta.wordMeta = {};
      if (!Array.isArray(meta.collections)) meta.collections = [];
      meta.schemaVersion = SCHEMA_VERSION;
      metaChanged = true;
    }
    if (metaChanged) saveMeta(meta);
    return meta;
  }

  function recordActivity(text) {
    const meta = loadMeta();
    meta.activity.unshift({ text: String(text || ''), ts: Date.now() });
    meta.activity = meta.activity.slice(0, 20);
    saveMeta(meta);
  }

  // ===== SCENE META =====
  function getSceneMeta(id) {
    const meta = loadMeta();
    return meta.sceneMeta[id] || { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
  }

  function setSceneMeta(id, patch) {
    const meta = loadMeta();
    const cur = meta.sceneMeta[id] || { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
    meta.sceneMeta[id] = Object.assign({}, cur, patch, { updatedAt: Date.now() });
    return saveMeta(meta);
  }

  function initNewSceneMeta(card, opts) {
    if (!card || !card.id) return false;
    opts = opts || {};
    return setSceneMeta(card.id, {
      title: (card.meaning || '').trim(),
      notes: opts.notes || '',
      archived: false,
      localOnly: !!opts.localOnly
    });
  }

  function deleteSceneMeta(sceneId) {
    const meta = loadMeta();
    let changed = false;
    if (meta.sceneMeta[sceneId]) { delete meta.sceneMeta[sceneId]; changed = true; }
    meta.collections.forEach(col => {
      const before = col.items.length;
      col.items = col.items.filter(it => !(it.type === 'scene' && it.id === sceneId));
      if (col.items.length !== before) { col.updatedAt = Date.now(); changed = true; }
    });
    if (changed) return saveMeta(meta);
    return true;
  }

  function pruneMissingSceneMeta(validSceneIds) {
    const keep = new Set(validSceneIds);
    const meta = loadMeta();
    let changed = false;
    Object.keys(meta.sceneMeta).forEach(id => {
      if (!keep.has(id)) { delete meta.sceneMeta[id]; changed = true; }
    });
    meta.collections.forEach(col => {
      const before = col.items.length;
      col.items = col.items.filter(it => !(it.type === 'scene' && !keep.has(it.id)));
      if (col.items.length !== before) { col.updatedAt = Date.now(); changed = true; }
    });
    if (changed) saveMeta(meta);
  }

  function isSceneArchived(c) { return !!(c && getSceneMeta(c.id).archived); }
  function isSceneLocalOnly(c) { return !!(c && getSceneMeta(c.id).localOnly); }

  function sceneHasAllClozes(sc) {
    if (!sc || !Array.isArray(sc.sentences) || !sc.sentences.length) return false;
    return sc.sentences.every(s => s && /\{\{c[1-9][0-9]{0,2}::(?=.)[^}]*\}\}/.test(s.ankiCloze || ''));
  }

  function sceneBadgeHtml(sc) {
    if (sc._archived) return '<span class="tag tag-muted">ARCHIVED</span>';
    if (sc._localOnly) return '<span class="tag">LOCAL</span>';
    return sc.exported ? '<span class="tag">EXPORTED</span>' : '<span class="tag tag-gold">NEW</span>';
  }

  // ===== SHARED RECORD SELECTORS =====
  function getScenes() {
    const cards = loadCardsSafe();
    const sm = loadMeta().sceneMeta;
    return cards.map(c => {
      const m = sm[c.id] || {};
      return Object.assign({}, c, {
        _title: (m.title || c.meaning || '').trim() || (c.sentences && c.sentences[0] && c.sentences[0].plain ? c.sentences[0].plain.slice(0, 20) : 'Untitled Scene'),
        _notes: m.notes || '',
        _archived: !!m.archived,
        _localOnly: !!m.localOnly,
        _updatedAt: Number(m.updatedAt || c.createdAt || 0)
      });
    }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function extractSentenceWords(s) {
    if (!s || !s.targetWord) return [];
    const rawTokens = String(s.targetWord).trim().split(/\s+/);
    const out = [];
    const seen = new Set();
    rawTokens.forEach(tok => {
      const cleaned = tok.replace(/^[\s.,!?;:，。！？；：、"'“”‘’()（）\[\]【】《》「」『』]+|[\s.,!?;:，。！？；：、"'“”‘’()（）\[\]【】《》「」『』]+$/g, '');
      if (!cleaned || seen.has(cleaned)) return;
      seen.add(cleaned);
      out.push(cleaned);
    });
    return out;
  }

  function getAllSentences() {
    const out = [];
    getScenes().forEach(sc => {
      (sc.sentences || []).forEach((s, idx) => {
        const plain = s.plain || '';
        const pinyin = s.pinyin || autoPinyinSafe(plain);
        out.push({
          sentenceId: s.id || (sc.id + '_s' + idx),
          sceneId: sc.id,
          sceneTitle: sc._title,
          sceneMeaning: sc.meaning || '',
          plain: plain,
          pinyin: pinyin,
          pinyinHtml: s.pinyinHtml || colorPinyinSafe(pinyin, null),
          ankiCloze: s.ankiCloze || '',
          maskedHtml: s.maskedHtml || escHtmlSafe(plain),
          revealHtml: s.revealHtml || escHtmlSafe(plain),
          targetWord: s.targetWord || '',
          targetWords: extractSentenceWords(s),
          targetPinyinHtml: s.targetPinyinHtml || '',
          hint: s.hint || '',
          frontHint: !!s.frontHint,
          charMode: !!s.charMode,
          exported: !!sc.exported,
          archived: sc._archived,
          localOnly: sc._localOnly,
          createdAt: sc.createdAt || 0
        });
      });
    });
    return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  // ===== WORD META, ALIAS RESOLUTION & INDEX =====
  function buildAliasMap(wordMeta) {
    const map = new Map();
    const wm = wordMeta || loadMeta().wordMeta;
    Object.keys(wm).forEach(hw => {
      const entry = wm[hw];
      if (!entry || !Array.isArray(entry.aliases)) return;
      entry.aliases.forEach(a => {
        const alias = String(a || '').trim();
        if (alias && alias !== hw) map.set(alias, hw);
      });
    });
    return map;
  }

  function resolveHeadword(rawWord, metaOpt) {
    const w = String(rawWord || '').trim();
    if (!w) return '';
    const map = buildAliasMap((metaOpt && metaOpt.wordMeta) || loadMeta().wordMeta);
    let cur = w;
    for (let i = 0; i < 6 && map.has(cur); i++) {
      const next = map.get(cur);
      if (next === cur) break;
      cur = next;
    }
    return cur;
  }

  function hasMeaningfulUserMeta(entry, collectionIds) {
    if (!entry) return !!(collectionIds && collectionIds.length);
    return !!(
      (entry.pinyin && entry.pinyin.trim()) ||
      (entry.meaning && entry.meaning.trim()) ||
      (entry.notes && entry.notes.trim()) ||
      (entry.status && entry.status !== 'new') ||
      (entry.aliases && entry.aliases.length > 0) ||
      (collectionIds && collectionIds.length > 0)
    );
  }

  function getWordMeta(rawWord) {
    const meta = loadMeta();
    const hw = resolveHeadword(rawWord, meta);
    return normalizeWordMetaEntry(hw, meta.wordMeta[hw]);
  }

  function setWordMeta(rawWord, patch) {
    const meta = loadMeta();
    const hw = resolveHeadword(rawWord, meta);
    if (!hw) return false;
    const cur = normalizeWordMetaEntry(hw, meta.wordMeta[hw]);
    const now = Date.now();
    const next = normalizeWordMetaEntry(hw, Object.assign({}, cur, patch, {
      headword: hw,
      createdAt: cur.createdAt || now,
      updatedAt: now
    }));
    meta.wordMeta[hw] = next;
    return saveMeta(meta);
  }

  function deleteWordMeta(rawWord) {
    const meta = loadMeta();
    const hw = resolveHeadword(rawWord, meta);
    if (!hw) return false;
    delete meta.wordMeta[hw];
    meta.collections.forEach(col => {
      col.items = col.items.filter(it => !(it.type === 'word' && it.id === hw));
    });
    return saveMeta(meta);
  }

  function getWordsIndex(opts) {
    opts = opts || {};
    const includeArchived = !!opts.includeArchived;
    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const scenes = getScenes();
    const sceneById = new Map(scenes.map(sc => [sc.id, sc]));
    const wordCols = new Map();
    meta.collections.forEach(col => {
      col.items.forEach(it => {
        if (it.type !== 'word') return;
        const hw = resolveHeadword(it.id, meta);
        if (!wordCols.has(hw)) wordCols.set(hw, new Set());
        wordCols.get(hw).add(col.id);
      });
    });

    const map = new Map();
    function ensure(hw) {
      if (!map.has(hw)) {
        const wm = normalizeWordMetaEntry(hw, meta.wordMeta[hw]);
        map.set(hw, {
          headword: hw,
          aliases: wm.aliases.slice(),
          mergedSnapshots: wm.mergedSnapshots,
          status: wm.status,
          customPinyin: wm.pinyin,
          customMeaning: wm.meaning,
          notes: wm.notes,
          pinyin: '',
          pinyinHtml: '',
          pinyinPlain: '',
          pinyinSearch: null,
          meaning: '',
          sampleMeaning: '',
          samplePlain: '',
          encounterCount: 0,
          archivedEncounterCount: 0,
          firstSeen: wm.createdAt || 0,
          lastSeen: 0,
          _sentIds: new Set(),
          _sceneIds: new Set(),
          relatedSentences: [],
          relatedScenes: [],
          collectionIds: Array.from(wordCols.get(hw) || []),
          hasUserMeta: hasMeaningfulUserMeta(wm, wordCols.get(hw) ? Array.from(wordCols.get(hw)) : [])
        });
      }
      return map.get(hw);
    }

    // Seed all entries that have persisted user metadata so nothing is silently lost
    Object.keys(meta.wordMeta).forEach(hw => {
      if (aliasMap.has(hw)) return;
      ensure(hw);
    });
    wordCols.forEach((cids, hw) => ensure(hw));

    scenes.forEach(sc => {
      (sc.sentences || []).forEach((s, sIdx) => {
        const tokens = extractSentenceWords(s);
        if (!tokens.length) return;
        const sentId = s.id || (sc.id + '_s' + sIdx);
        const touched = new Set();
        tokens.forEach(tok => {
          let hw = tok;
          for (let i = 0; i < 6 && aliasMap.has(hw); i++) hw = aliasMap.get(hw);
          if (touched.has(hw)) return;
          touched.add(hw);

          const entry = ensure(hw);
          if (sc._archived && !includeArchived) {
            entry.archivedEncounterCount++;
            return;
          }
          entry.encounterCount++;
          const ts = sc.createdAt || 0;
          if (ts > 0 && (!entry.firstSeen || ts < entry.firstSeen)) entry.firstSeen = ts;
          if (ts >= entry.lastSeen) {
            entry.lastSeen = ts;
            if (s.hint || sc.meaning) entry.sampleMeaning = (s.hint || sc.meaning).trim();
            if (s.plain) entry.samplePlain = s.plain;
          } else {
            if (!entry.sampleMeaning && (s.hint || sc.meaning)) entry.sampleMeaning = (s.hint || sc.meaning).trim();
            if (!entry.samplePlain && s.plain) entry.samplePlain = s.plain;
          }
          if (!entry._sentIds.has(sentId)) {
            entry._sentIds.add(sentId);
            const sPy = s.pinyin || autoPinyinSafe(s.plain || '');
            entry.relatedSentences.push({
              sentenceId: sentId,
              sceneId: sc.id,
              sceneTitle: sc._title,
              matchedForm: tok,
              plain: s.plain || '',
              pinyin: sPy,
              pinyinHtml: s.pinyinHtml || colorPinyinSafe(sPy, null),
              maskedHtml: s.maskedHtml || escHtmlSafe(s.plain || ''),
              revealHtml: s.revealHtml || escHtmlSafe(s.plain || ''),
              hint: s.hint || '',
              exported: !!sc.exported,
              localOnly: sc._localOnly,
              archived: sc._archived,
              createdAt: ts
            });
          }
          if (!entry._sceneIds.has(sc.id)) {
            entry._sceneIds.add(sc.id);
            entry.relatedScenes.push(sceneById.get(sc.id));
          }
        });
      });
    });

    const out = [];
    map.forEach(entry => {
      if (entry.encounterCount === 0 && !entry.hasUserMeta) return;
      const effPy = (entry.customPinyin || '').trim() || autoPinyinSafe(entry.headword);
      const normPy = normalizePinyinSearch(effPy);
      entry.pinyin = effPy;
      entry.pinyinHtml = effPy ? colorPinyinSafe(effPy, null) : '';
      entry.pinyinPlain = normPy.plainCompact;
      entry.pinyinSearch = normPy;
      entry.meaning = (entry.customMeaning || '').trim() || entry.sampleMeaning || '';
      entry.relatedSentences.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      entry.relatedScenes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      delete entry._sentIds;
      delete entry._sceneIds;
      out.push(entry);
    });

    return out.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0) || a.headword.localeCompare(b.headword));
  }

  // ===== DUPLICATE DETECTION & REVERSIBLE MERGE / UNMERGE =====
  function normHanziKey(w) {
    return String(w || '').replace(/[\s.,!?;:，。！？；：、"'“”‘’·•\-—_（）()\[\]【】]/g, '').toLowerCase();
  }

  function detectWordDuplicates(wordsList) {
    const list = Array.isArray(wordsList) ? wordsList : getWordsIndex();
    const byWord = new Map();
    const pairs = [];
    const addCandidate = (w1, w2, reason) => {
      if (!byWord.has(w1)) byWord.set(w1, []);
      if (!byWord.has(w2)) byWord.set(w2, []);
      if (!byWord.get(w1).some(x => x.word === w2)) byWord.get(w1).push({ word: w2, reason });
      if (!byWord.get(w2).some(x => x.word === w1)) byWord.get(w2).push({ word: w1, reason });
      pairs.push({ a: w1, b: w2, reason });
    };

    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i], B = list[j];
        const aKey = normHanziKey(A.headword);
        const bKey = normHanziKey(B.headword);
        const aLen = Array.from(aKey).length;
        const bLen = Array.from(bKey).length;
        if (!aKey || !bKey) continue;

        if (aKey === bKey) {
          addCandidate(A.headword, B.headword, 'Same normalized text');
          continue;
        }
        const aNoEr = aLen >= 2 ? aKey.replace(/儿$/, '') : aKey;
        const bNoEr = bLen >= 2 ? bKey.replace(/儿$/, '') : bKey;
        if (aNoEr === bNoEr && aNoEr.length >= 1) {
          addCandidate(A.headword, B.headword, 'Erhua variant');
          continue;
        }
        const sylCountA = (A.pinyinSearch && A.pinyinSearch.plainSpaced) ? A.pinyinSearch.plainSpaced.split(/\s+/).filter(Boolean).length : 0;
        const sylCountB = (B.pinyinSearch && B.pinyinSearch.plainSpaced) ? B.pinyinSearch.plainSpaced.split(/\s+/).filter(Boolean).length : 0;
        if (sylCountA >= 2 && sylCountA === sylCountB && A.pinyinPlain && A.pinyinPlain === B.pinyinPlain) {
          addCandidate(A.headword, B.headword, 'Same Pinyin (' + A.pinyin + ')');
          continue;
        }
        const minLen = Math.min(aLen, bLen);
        if (minLen >= 2 && (aKey.includes(bKey) || bKey.includes(aKey))) {
          addCandidate(A.headword, B.headword, 'Substring overlap');
          continue;
        }
        if (minLen === 1 && (aKey.includes(bKey) || bKey.includes(aKey))) {
          const scenesA = new Set((A.relatedScenes || []).map(s => s.id));
          const sharedScene = (B.relatedScenes || []).some(s => scenesA.has(s.id));
          const sameMeaning = A.meaning && B.meaning && A.meaning.toLowerCase() === B.meaning.toLowerCase();
          if (sharedScene && sameMeaning) {
            addCandidate(A.headword, B.headword, 'Shared scene & meaning');
          }
        }
      }
    }
    return { byWord, pairs };
  }

  function mergeWords(targetRaw, sourceRaw) {
    const meta = loadMeta();
    const target = resolveHeadword(targetRaw, meta);
    const source = resolveHeadword(sourceRaw, meta);
    if (!target || !source || target === source) return { ok: false, error: 'Choose two different words.' };

    const now = Date.now();
    const tMeta = normalizeWordMetaEntry(target, meta.wordMeta[target]);
    const sMeta = normalizeWordMetaEntry(source, meta.wordMeta[source]);

    // Capture collections that contain source (for reversible unmerge)
    const sourceColIds = [];
    meta.collections.forEach(col => {
      if (col.items.some(it => it.type === 'word' && it.id === source)) {
        sourceColIds.push(col.id);
        if (!col.items.some(it => it.type === 'word' && it.id === target)) {
          col.items.push({ type: 'word', id: target, addedAt: now });
        }
        col.items = col.items.filter(it => !(it.type === 'word' && it.id === source));
        col.updatedAt = now;
      }
    });

    // Snapshot source metadata before folding it into target
    tMeta.mergedSnapshots[source] = {
      meta: {
        pinyin: sMeta.pinyin,
        meaning: sMeta.meaning,
        notes: sMeta.notes,
        status: sMeta.status,
        createdAt: sMeta.createdAt || now
      },
      collectionIds: sourceColIds,
      mergedAt: now
    };

    // Preserve any existing transitive snapshots from source
    Object.keys(sMeta.mergedSnapshots || {}).forEach(k => {
      if (k !== target && !tMeta.mergedSnapshots[k]) {
        tMeta.mergedSnapshots[k] = sMeta.mergedSnapshots[k];
      }
    });

    const aliasSet = new Set(tMeta.aliases);
    aliasSet.add(source);
    (sMeta.aliases || []).forEach(a => { if (a && a !== target) aliasSet.add(a); });
    aliasSet.delete(target);
    tMeta.aliases = Array.from(aliasSet);

    if (!tMeta.pinyin.trim() && sMeta.pinyin.trim()) tMeta.pinyin = sMeta.pinyin.trim();
    if (!tMeta.meaning.trim() && sMeta.meaning.trim()) tMeta.meaning = sMeta.meaning.trim();
    if (sMeta.notes.trim()) {
      const curN = tMeta.notes.trim();
      const srcN = sMeta.notes.trim();
      if (!curN) tMeta.notes = srcN;
      else if (!curN.includes(srcN)) tMeta.notes = curN + '\n' + srcN;
    }
    if ((STATUS_RANK[sMeta.status] || 0) > (STATUS_RANK[tMeta.status] || 0)) {
      tMeta.status = sMeta.status;
    }
    tMeta.createdAt = (tMeta.createdAt && sMeta.createdAt)
      ? Math.min(tMeta.createdAt, sMeta.createdAt)
      : (tMeta.createdAt || sMeta.createdAt || now);
    tMeta.updatedAt = now;

    meta.wordMeta[target] = tMeta;
    delete meta.wordMeta[source];
    meta.activity.unshift({ text: 'Merged "' + source + '" into "' + target + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not save merge.' };
    return { ok: true, target: target, merged: source };
  }

  function unmergeWord(targetRaw, aliasRaw) {
    const meta = loadMeta();
    const target = resolveHeadword(targetRaw, meta);
    const alias = String(aliasRaw || '').trim();
    if (!target || !alias || !meta.wordMeta[target]) return { ok: false, error: 'Alias not found.' };

    const tMeta = normalizeWordMetaEntry(target, meta.wordMeta[target]);
    if (!tMeta.aliases.includes(alias)) return { ok: false, error: 'Alias not linked to this word.' };

    const now = Date.now();
    tMeta.aliases = tMeta.aliases.filter(a => a !== alias);
    const snap = tMeta.mergedSnapshots[alias] || null;
    delete tMeta.mergedSnapshots[alias];
    tMeta.updatedAt = now;
    meta.wordMeta[target] = tMeta;

    if (snap && snap.meta) {
      const restored = normalizeWordMetaEntry(alias, Object.assign({}, snap.meta, {
        headword: alias,
        aliases: [],
        mergedSnapshots: {},
        updatedAt: now
      }));
      if (hasMeaningfulUserMeta(restored, snap.collectionIds)) {
        meta.wordMeta[alias] = restored;
      }
    }
    if (snap && Array.isArray(snap.collectionIds)) {
      snap.collectionIds.forEach(colId => {
        const col = meta.collections.find(c => c.id === colId);
        if (col && !col.items.some(it => it.type === 'word' && it.id === alias)) {
          col.items.push({ type: 'word', id: alias, addedAt: now });
          col.updatedAt = now;
        }
      });
    }

    meta.activity.unshift({ text: 'Unmerged "' + alias + '" from "' + target + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not save unmerge.' };
    return { ok: true, target: target, unmerged: alias };
  }

  // ===== COLLECTIONS (SHARED FOUNDATION) =====
  function getCollections() {
    return loadMeta().collections.slice().sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function createCollection(name) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const meta = loadMeta();
    const existing = meta.collections.find(c => c.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const now = Date.now();
    const col = normalizeCollectionEntry({
      id: 'col_' + freshIdSafe(),
      name: clean,
      description: '',
      tags: [],
      favorite: false,
      items: [],
      createdAt: now,
      updatedAt: now
    });
    meta.collections.push(col);
    meta.activity.unshift({ text: 'Created collection "' + clean + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    return saveMeta(meta) ? col : null;
  }

  function toggleCollectionItem(colId, type, rawId) {
    if (!['word', 'sentence', 'scene'].includes(type)) return false;
    const meta = loadMeta();
    const col = meta.collections.find(c => c.id === colId);
    if (!col) return false;
    const id = type === 'word' ? resolveHeadword(rawId, meta) : String(rawId || '').trim();
    if (!id) return false;
    const idx = col.items.findIndex(it => it.type === type && it.id === id);
    let added = false;
    if (idx >= 0) col.items.splice(idx, 1);
    else { col.items.push({ type: type, id: id, addedAt: Date.now() }); added = true; }
    col.updatedAt = Date.now();
    return saveMeta(meta) ? added : false;
  }

  // ===== BACKUP EXPORT / IMPORT HELPERS =====
  function exportMeta() {
    return loadMeta();
  }

  function importMeta(incoming) {
    if (!incoming || typeof incoming !== 'object') return false;
    const meta = loadMeta();
    if (incoming.sceneMeta && typeof incoming.sceneMeta === 'object' && !Array.isArray(incoming.sceneMeta)) {
      Object.keys(incoming.sceneMeta).forEach(sid => {
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(sid)) return;
        const sm = incoming.sceneMeta[sid];
        if (!sm || typeof sm !== 'object') return;
        if (!meta.sceneMeta[sid]) {
          meta.sceneMeta[sid] = {
            title: typeof sm.title === 'string' ? sm.title.slice(0, 10000) : '',
            notes: typeof sm.notes === 'string' ? sm.notes.slice(0, 100000) : '',
            archived: sm.archived === true,
            localOnly: sm.localOnly === true,
            updatedAt: Number.isFinite(sm.updatedAt) ? sm.updatedAt : Date.now()
          };
        }
      });
    }
    if (incoming.wordMeta && typeof incoming.wordMeta === 'object' && !Array.isArray(incoming.wordMeta)) {
      Object.keys(incoming.wordMeta).forEach(hw => {
        const cleanHw = String(hw || '').trim();
        if (!cleanHw || cleanHw.length > 200) return;
        if (!meta.wordMeta[cleanHw]) {
          meta.wordMeta[cleanHw] = normalizeWordMetaEntry(cleanHw, incoming.wordMeta[hw]);
        }
      });
    }
    if (Array.isArray(incoming.collections)) {
      const colIds = new Set(meta.collections.map(c => c.id));
      incoming.collections.forEach((raw, i) => {
        const col = normalizeCollectionEntry(raw, i);
        if (col && !colIds.has(col.id)) {
          meta.collections.push(col);
          colIds.add(col.id);
        }
      });
    }
    meta.schemaVersion = SCHEMA_VERSION;
    return saveMeta(meta);
  }

  // ===== QUICK MINE DRAFT RECOVERY =====
  let _draftTimer = null;
  function collectMineDraft(includeImages) {
    if (typeof document === 'undefined') return null;
    const meaningEl = document.getElementById('meaningInput');
    const hmmEl = document.getElementById('hmmInput');
    const ctxEl = document.getElementById('sceneContextSelect');
    const fhEl = document.getElementById('sceneFrontHintChk');
    const locEl = document.getElementById('mineLocalOnlyChk');
    const draftVars = (typeof global._getMineDraftVars === 'function')
      ? global._getMineDraftVars()
      : { currentImageData: global.currentImageData || '', currentBackImageData: global.currentBackImageData || '', sentenceSlots: global.sentenceSlots || [] };
    const slots = Array.isArray(draftVars.sentenceSlots)
      ? draftVars.sentenceSlots.map(s => ({
          text: s.text || '',
          clozeGroups: s.clozeGroups || {},
          activeGroup: s.activeGroup || 1,
          charMode: !!s.charMode,
          pinyin: s.pinyin || '',
          pinyinEdited: !!s.pinyinEdited,
          splitClozes: !!s.splitClozes,
          mergeAdjacent: s.mergeAdjacent !== false,
          hint: s.hint || '',
          frontHint: !!s.frontHint
        }))
      : [];
    const img = includeImages && !global._editingCardImgId ? (draftVars.currentImageData || '') : '';
    const backImg = includeImages && !global._editingCardImgId ? (draftVars.currentBackImageData || '') : '';
    const draft = {
      image: img,
      backImage: backImg,
      meaning: meaningEl ? meaningEl.value : '',
      hmm: hmmEl ? hmmEl.value : '',
      contextMode: ctxEl ? ctxEl.value : 'off',
      sceneFrontHint: !!(fhEl && fhEl.checked),
      localOnly: !!(locEl && locEl.checked),
      slots: slots,
      savedAt: Date.now()
    };
    const hasContent = !!(draft.image || draft.meaning.trim() || draft.hmm.trim() || slots.some(s => (s.text || '').trim()));
    return hasContent ? draft : null;
  }

  function saveMineDraftNow() {
    if (global._editingCardImgId) return;
    try {
      const full = collectMineDraft(true);
      if (!full) {
        global.localStorage.removeItem(DRAFT_KEY);
        return;
      }
      try {
        global.localStorage.setItem(DRAFT_KEY, JSON.stringify(full));
      } catch (quotaErr) {
        const textOnly = collectMineDraft(false);
        if (textOnly) global.localStorage.setItem(DRAFT_KEY, JSON.stringify(textOnly));
      }
    } catch (e) {}
  }

  function saveMineDraft() {
    clearTimeout(_draftTimer);
    _draftTimer = setTimeout(saveMineDraftNow, 220);
  }

  function restoreMineDraft() {
    try {
      const raw = global.localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return false;
      const nextImg = (d.image && /^data:image\//i.test(d.image)) ? d.image : '';
      const nextBack = (nextImg && d.backImage && d.backImage !== nextImg && /^data:image\//i.test(d.backImage)) ? d.backImage : '';
      const nextSlots = (Array.isArray(d.slots) && d.slots.length)
        ? d.slots.slice(0, 4).map(s => ({
            text: s.text || '',
            clozedIdx: [],
            clozeGroups: (s.clozeGroups && typeof s.clozeGroups === 'object') ? s.clozeGroups : {},
            activeGroup: s.activeGroup || 1,
            charMode: !!s.charMode,
            pinyin: s.pinyin || '',
            pinyinEdited: !!s.pinyinEdited,
            splitClozes: !!s.splitClozes,
            mergeAdjacent: s.mergeAdjacent !== false,
            hint: s.hint || '',
            frontHint: !!s.frontHint
          }))
        : null;
      if (typeof global._setMineDraftVars === 'function') {
        global._setMineDraftVars({ currentImageData: nextImg || undefined, currentBackImageData: nextImg ? nextBack : undefined, sentenceSlots: nextSlots });
      } else {
        if (nextImg) { global.currentImageData = nextImg; global.currentBackImageData = nextBack; }
        if (nextSlots) global.sentenceSlots = nextSlots;
      }
      if (nextImg && typeof global.updateImagePreview === 'function') global.updateImagePreview();
      const meaningEl = document.getElementById('meaningInput');
      const hmmEl = document.getElementById('hmmInput');
      const ctxEl = document.getElementById('sceneContextSelect');
      const fhEl = document.getElementById('sceneFrontHintChk');
      const locEl = document.getElementById('mineLocalOnlyChk');
      if (meaningEl && typeof d.meaning === 'string') meaningEl.value = d.meaning;
      if (hmmEl && typeof d.hmm === 'string') hmmEl.value = d.hmm;
      if (ctxEl && ['off', 'front', 'back'].includes(d.contextMode)) ctxEl.value = d.contextMode;
      if (fhEl) fhEl.checked = !!d.sceneFrontHint;
      if (locEl) locEl.checked = !!d.localOnly;
      if (nextSlots && typeof global.renderSentences === 'function') global.renderSentences();
      return true;
    } catch (e) {
      return false;
    }
  }

  function clearMineDraft() {
    clearTimeout(_draftTimer);
    try { global.localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }

  function hasMineDraft() {
    if (global._editingCardImgId) return false;
    return !!(collectMineDraft(true));
  }

  const DM2 = {
    META_KEY,
    DRAFT_KEY,
    SCHEMA_VERSION,
    WORD_STATUSES,
    WORD_STATUS_LABELS,
    escAttr,
    fmtDate,
    fmtDateFull,
    normalizePinyinSearch,
    matchesPinyinQuery,
    loadMeta,
    saveMeta,
    migrateToV2,
    recordActivity,
    getSceneMeta,
    setSceneMeta,
    initNewSceneMeta,
    deleteSceneMeta,
    pruneMissingSceneMeta,
    isSceneArchived,
    isSceneLocalOnly,
    sceneHasAllClozes,
    sceneBadgeHtml,
    getScenes,
    extractSentenceWords,
    getAllSentences,
    buildAliasMap,
    resolveHeadword,
    getWordMeta,
    setWordMeta,
    deleteWordMeta,
    getWordsIndex,
    detectWordDuplicates,
    mergeWords,
    unmergeWord,
    getCollections,
    createCollection,
    toggleCollectionItem,
    exportMeta,
    importMeta,
    saveMineDraft,
    saveMineDraftNow,
    restoreMineDraft,
    clearMineDraft,
    hasMineDraft
  };

  global.DM2 = DM2;
  global.isSceneArchived = isSceneArchived;
  global.isSceneLocalOnly = isSceneLocalOnly;
  global.v2RecordActivity = recordActivity;
  global.v2SaveMineDraft = saveMineDraft;
  global.v2ClearMineDraft = clearMineDraft;
  global.v2InitNewSceneMeta = initNewSceneMeta;
  global.v2DeleteSceneMeta = deleteSceneMeta;
  global.v2PruneMissingSceneMeta = pruneMissingSceneMeta;
  global.v2ExportMeta = exportMeta;
  global.v2ImportMeta = importMeta;
})(typeof window !== 'undefined' ? window : globalThis);
