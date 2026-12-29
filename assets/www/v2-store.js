// DragonMine v2 — Shared Data Store, Schema v3 Migration, Pinyin Search, Word Index & Draft Recovery
(function(global) {
  'use strict';

  const META_KEY = 'dragonmine_meta_v2';
  const META_CORRUPT_BACKUP_KEY = 'dragonmine_meta_v2_corrupt_backup';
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
  const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  let _lastCorruptBackup = false;
  let _corruptWarned = false;
  let _lastDraftError = '';

  function hasOwn(obj, key) {
    return !!(obj && Object.prototype.hasOwnProperty.call(obj, key));
  }

  function isSafeKey(key) {
    return typeof key === 'string' && key.length > 0 && !RESERVED_KEYS.has(key);
  }

  function isPlainObject(val) {
    return !!(val && typeof val === 'object' && !Array.isArray(val));
  }

  function isValidSceneId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) && isSafeKey(id);
  }

  const TONE_CHAR_MAP = {
    'ā': ['a', '1'], 'á': ['a', '2'], 'ǎ': ['a', '3'], 'à': ['a', '4'],
    'ē': ['e', '1'], 'é': ['e', '2'], 'ě': ['e', '3'], 'è': ['e', '4'],
    'ī': ['i', '1'], 'í': ['i', '2'], 'ǐ': ['i', '3'], 'ì': ['i', '4'],
    'ō': ['o', '1'], 'ó': ['o', '2'], 'ǒ': ['o', '3'], 'ò': ['o', '4'],
    'ū': ['u', '1'], 'ú': ['u', '2'], 'ǔ': ['u', '3'], 'ù': ['u', '4'],
    'ǖ': ['u', '1'], 'ǘ': ['u', '2'], 'ǚ': ['u', '3'], 'ǜ': ['u', '4'],
    'ü': ['u', ''],
    'ń': ['n', '2'], 'ň': ['n', '3'], 'ǹ': ['n', '4'],
    'ḿ': ['m', '2'],
    'ê': ['e', ''], 'ế': ['e', '2'], 'ề': ['e', '4']
  };
  const COMBINING_TONE_MAP = {
    '\u0304': '1',
    '\u0301': '2',
    '\u030c': '3',
    '\u0300': '4'
  };
  const TONE_MARKS_RE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿếề\u0304\u0301\u030c\u0300]/;
  const PINYIN_PUNCT_RE = /[.,!?;:，。！？；：、"'“”‘’()（）\[\]【】《》「」『』·•\-—_~〜～\/\\]+/g;
  const MANDARIN_SYLLABLES = new Set((
    'a ai an ang ao ' +
    'ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ' +
    'ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo ' +
    'da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo ' +
    'e ei en eng er ' +
    'fa fan fang fei fen feng fiao fo fou fu ' +
    'ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ' +
    'ha hai han hang hao he hei hen heng hm hng hong hou hu hua huai huan huang hui hun huo ' +
    'ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ' +
    'ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo ' +
    'la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lue lun luo ' +
    'm ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu ' +
    'n na nai nan nang nao ne nei nen neng ng ni nia nian niang niao nie nin ning niu nong nou nu nuan nue nuo ' +
    'o ou ' +
    'pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu ' +
    'qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ' +
    'r ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo ' +
    'sa sai san sang sao se sei sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ' +
    'ta tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu tuan tui tun tuo ' +
    'wa wai wan wang wei wen weng wo wu ' +
    'xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ' +
    'ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun ' +
    'za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo'
  ).split(' '));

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
  function nfcLower(s) {
    const str = String(s || '');
    const norm = typeof str.normalize === 'function' ? str.normalize('NFC') : str;
    return norm.toLowerCase();
  }

  function stripToneChars(token) {
    const lowered = nfcLower(token).replace(/u:/g, 'u');
    let plain = '';
    const tonesAt = [];
    const chars = Array.from(lowered);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (hasOwn(TONE_CHAR_MAP, ch)) {
        const m = TONE_CHAR_MAP[ch];
        plain += m[0];
        if (m[1]) tonesAt.push({ idx: plain.length - 1, tone: m[1] });
      } else if (hasOwn(COMBINING_TONE_MAP, ch)) {
        tonesAt.push({ idx: Math.max(0, plain.length - 1), tone: COMBINING_TONE_MAP[ch] });
      } else if (ch === '\u0308') {
        continue;
      } else if (ch === 'v') {
        plain += 'u';
      } else {
        plain += ch;
      }
    }
    return { plain: plain, tonesAt: tonesAt };
  }

  function normalizeToneDigit(d) {
    if (d === '0' || d === '5') return '5';
    return d || '';
  }

  function splitPinyinPlain(plain, tonesAt) {
    const n = plain.length;
    if (!n) return [];
    if (!/^[a-z]+$/.test(plain)) {
      const fallbackTone = tonesAt.length ? normalizeToneDigit(tonesAt[tonesAt.length - 1].tone) : '';
      return [{ plain: plain, tone: fallbackTone }];
    }
    if (n === 1) {
      const t = tonesAt.length ? normalizeToneDigit(tonesAt[0].tone) : '';
      return [{ plain: plain, tone: t }];
    }
    const maxLen = Math.min(6, n);
    const dp = new Array(n + 1).fill(null);
    dp[n] = [];
    for (let i = n - 1; i >= 0; i--) {
      let best = null;
      for (let len = Math.min(maxLen, n - i); len >= 1; len--) {
        const end = i + len;
        const part = plain.slice(i, end);
        if (!MANDARIN_SYLLABLES.has(part)) continue;
        if (!dp[end]) continue;
        let tone = '';
        let toneCount = 0;
        for (let t = 0; t < tonesAt.length; t++) {
          const ti = tonesAt[t].idx;
          if (ti >= i && ti < end) {
            toneCount++;
            tone = normalizeToneDigit(tonesAt[t].tone);
          }
        }
        if (toneCount > 1) continue;
        // Prefer fewer syllables; on ties prefer longer current syllable (standard maximal-munch e.g. chang+an)
        const candLen = 1 + dp[end].length;
        if (!best || candLen < best.len || (candLen === best.len && len > best.firstLen)) {
          best = { len: candLen, firstLen: len, segs: [{ plain: part, tone: tone }].concat(dp[end]) };
        }
      }
      if (best) dp[i] = best.segs;
    }
    if (dp[0]) return dp[0];
    // Partial/prefix fallback when splitting fails (e.g., incomplete typing or non-Mandarin token)
    const fallbackTone = tonesAt.length ? normalizeToneDigit(tonesAt[tonesAt.length - 1].tone) : '';
    return [{ plain: plain, tone: fallbackTone }];
  }

  function parseSyllableToken(tok) {
    const cleaned = String(tok || '').trim();
    if (!cleaned) return [];
    const stripped = stripToneChars(cleaned);
    const plain = stripped.plain;
    if (!plain) return [];
    // Split on explicit tone digits (0-5) when attached to letter chunks (e.g. hao3ba0, xi1an1, lu4se4)
    if (/[a-z][0-5]/i.test(plain)) {
      const out = [];
      let m;
      const re = /([a-z]+)([0-5])?/g;
      let matchedAny = false;
      while ((m = re.exec(plain)) !== null) {
        matchedAny = true;
        const subPlain = m[1];
        const digitTone = m[2] ? normalizeToneDigit(m[2]) : '';
        if (digitTone) {
          out.push({ plain: subPlain, tone: digitTone });
        } else {
          // Remainder without digit may contain tone-marked glued syllables
          const offsetStart = m.index;
          const offsetEnd = m.index + subPlain.length;
          const subTones = stripped.tonesAt
            .filter(function(t) { return t.idx >= offsetStart && t.idx < offsetEnd; })
            .map(function(t) { return { idx: t.idx - offsetStart, tone: t.tone }; });
          const segs = splitPinyinPlain(subPlain, subTones);
          for (let k = 0; k < segs.length; k++) out.push(segs[k]);
        }
      }
      if (matchedAny && out.length) return out;
    }
    if (stripped.tonesAt.length > 0 || (plain.length > 6 && /^[a-z]+$/.test(plain))) {
      return splitPinyinPlain(plain, stripped.tonesAt);
    }
    if (/^[a-z]+$/.test(plain) && !MANDARIN_SYLLABLES.has(plain)) {
      const splitTry = splitPinyinPlain(plain, stripped.tonesAt);
      if (splitTry.length > 1) return splitTry;
    }
    return [{ plain: plain, tone: '' }];
  }

  function tokenizePinyinParts(py) {
    const raw = nfcLower(py).replace(/\s+/g, ' ').trim();
    if (!raw) return { raw: '', rawClean: '', parts: [] };
    const rawClean = raw
      .replace(/['’ʼ`]/g, ' ')
      .replace(PINYIN_PUNCT_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawClean) return { raw: raw, rawClean: '', parts: [] };
    const tokens = rawClean.split(' ').filter(Boolean);
    const parts = [];
    for (let i = 0; i < tokens.length; i++) {
      const segs = parseSyllableToken(tokens[i]);
      for (let j = 0; j < segs.length; j++) {
        if (segs[j].plain) parts.push(segs[j]);
      }
    }
    return { raw: raw, rawClean: rawClean, parts: parts };
  }

  function normalizePinyinSearch(py) {
    const tok = tokenizePinyinParts(py);
    if (!tok.raw || !tok.parts.length) {
      return { raw: tok.raw, rawClean: tok.rawClean, plainSpaced: '', plainCompact: '', numSpaced: '', numCompact: '', index: '', syllables: [] };
    }
    const parts = tok.parts;
    const rawCompact = tok.raw.replace(/\s+/g, '');
    const rawCleanCompact = tok.rawClean.replace(/\s+/g, '');
    const plainArr = parts.map(function(p) { return p.plain; });
    const numArr = parts.map(function(p) { return p.plain + p.tone; });
    const numNo5Arr = parts.map(function(p) { return p.plain + (p.tone && p.tone !== '5' ? p.tone : ''); });
    const num5Arr = parts.map(function(p) { return p.plain + (p.tone ? p.tone : '5'); });
    const num0Arr = parts.map(function(p) { return p.plain + ((!p.tone || p.tone === '5') ? '0' : p.tone); });

    const plainSpaced = plainArr.join(' ');
    const plainCompact = plainArr.join('');
    const numSpaced = numArr.join(' ');
    const numCompact = numArr.join('');
    const index = [
      tok.raw, rawCompact,
      tok.rawClean, rawCleanCompact,
      plainSpaced, plainCompact,
      numSpaced, numCompact,
      numNo5Arr.join(' '), numNo5Arr.join(''),
      num5Arr.join(' '), num5Arr.join(''),
      num0Arr.join(' '), num0Arr.join('')
    ].join(' | ');
    return {
      raw: tok.raw,
      rawClean: tok.rawClean,
      plainSpaced: plainSpaced,
      plainCompact: plainCompact,
      numSpaced: numSpaced,
      numCompact: numCompact,
      index: index,
      syllables: parts
    };
  }

  function syllablesMatchSlice(srcSyls, qSyls, allowLastPrefix) {
    if (!qSyls.length || qSyls.length > srcSyls.length) return false;
    for (let start = 0; start <= srcSyls.length - qSyls.length; start++) {
      let ok = true;
      for (let j = 0; j < qSyls.length; j++) {
        const s = srcSyls[start + j];
        const q = qSyls[j];
        const isLast = (j === qSyls.length - 1);
        const plainOk = (s.plain === q.plain) || (allowLastPrefix && isLast && !q.tone && s.plain.indexOf(q.plain) === 0);
        if (!plainOk) { ok = false; break; }
        if (q.tone) {
          const sNormTone = s.tone || '5';
          if (sNormTone !== q.tone) { ok = false; break; }
        }
      }
      if (ok) return true;
    }
    return false;
  }

  function matchesPinyinQuery(pinyinOrNorm, rawQuery) {
    const qRaw = nfcLower(rawQuery).replace(/\s+/g, ' ').trim();
    if (!qRaw) return true;
    const norm = (pinyinOrNorm && typeof pinyinOrNorm === 'object' && hasOwn(pinyinOrNorm, 'index'))
      ? pinyinOrNorm
      : normalizePinyinSearch(pinyinOrNorm);
    if (!norm.index) return false;
    const qTok = tokenizePinyinParts(qRaw);
    const srcSyls = Array.isArray(norm.syllables) ? norm.syllables : normalizePinyinSearch(norm.raw).syllables;
    if (TONE_MARKS_RE.test(qRaw)) {
      if (qTok.parts.length && srcSyls.length && syllablesMatchSlice(srcSyls, qTok.parts, true)) {
        return true;
      }
      // Single-syllable partial tone-mark typing fallback (e.g. "zhá" matching "zháo jí")
      if (qTok.parts.length === 1 && qTok.rawClean) {
        const rClean = typeof norm.rawClean === 'string' ? norm.rawClean : nfcLower(norm.raw);
        return rClean.indexOf(qTok.rawClean) !== -1 || rClean.replace(/\s+/g, '').indexOf(qTok.rawClean.replace(/\s+/g, '')) !== -1;
      }
      return false;
    }
    if (qTok.parts.length && srcSyls.length && syllablesMatchSlice(srcSyls, qTok.parts, true)) {
      return true;
    }
    const qCompact = qRaw.replace(/\s+/g, '');
    const qNorm = qRaw.replace(/u:/g, 'u').replace(/ü/g, 'u').replace(/v/g, 'u')
      .replace(/['’ʼ`]/g, ' ').replace(PINYIN_PUNCT_RE, ' ').replace(/\s+/g, ' ').trim();
    const qNormCompact = qNorm.replace(/\s+/g, '');
    return norm.index.indexOf(qRaw) !== -1
      || norm.index.indexOf(qCompact) !== -1
      || (qNorm && norm.index.indexOf(qNorm) !== -1)
      || (qNormCompact && norm.index.indexOf(qNormCompact) !== -1);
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

  function cloneBaseMetaFields(m) {
    const src = isPlainObject(m) ? m : {};
    return {
      pinyin: typeof src.pinyin === 'string' ? src.pinyin : '',
      meaning: typeof src.meaning === 'string' ? src.meaning : '',
      notes: typeof src.notes === 'string' ? src.notes : '',
      status: WORD_STATUSES.includes(src.status) ? src.status : 'new',
      createdAt: Number.isFinite(src.createdAt) ? src.createdAt : 0
    };
  }

  function cloneMergeBase(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.meta)) return null;
    const cols = Array.isArray(raw.collectionIds)
      ? Array.from(new Set(raw.collectionIds.map(function(c) { return String(c || '').trim(); }).filter(isSafeKey)))
      : [];
    return {
      meta: cloneBaseMetaFields(raw.meta),
      collectionIds: cols
    };
  }

  function sanitizeSnapshots(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    Object.keys(raw).forEach(function(k) {
      if (!isSafeKey(k)) return;
      const snap = raw[k];
      if (!isPlainObject(snap)) return;
      const colIds = Array.isArray(snap.collectionIds)
        ? Array.from(new Set(snap.collectionIds.map(function(c) { return String(c || '').trim(); }).filter(isSafeKey)))
        : [];
      out[k] = {
        meta: cloneBaseMetaFields(snap.meta),
        collectionIds: colIds,
        mergedAt: Number.isFinite(snap.mergedAt) ? snap.mergedAt : 0
      };
    });
    return out;
  }

  function normalizeWordMetaEntry(hw, raw) {
    const m = isPlainObject(raw) ? raw : {};
    const status = WORD_STATUSES.includes(m.status) ? m.status : 'new';
    const aliases = Array.isArray(m.aliases)
      ? Array.from(new Set(m.aliases.map(function(a) { return String(a || '').trim(); }).filter(function(a) { return isSafeKey(a) && a !== hw; })))
      : [];
    const snapshots = sanitizeSnapshots(m.mergedSnapshots);
    const out = {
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
    const mergeBase = cloneMergeBase(m.mergeBase);
    if (mergeBase && aliases.length > 0) out.mergeBase = mergeBase;
    return out;
  }

  function normalizeCollectionEntry(raw, idx) {
    if (!isPlainObject(raw)) return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    const id = (typeof raw.id === 'string' && isValidSceneId(raw.id)) ? raw.id : ('col_' + freshIdSafe() + '_' + (idx || 0));
    const items = [];
    const seen = new Set();
    (Array.isArray(raw.items) ? raw.items : []).forEach(function(it) {
      if (!isPlainObject(it)) return;
      if (!['word', 'sentence', 'scene'].includes(it.type)) return;
      const iid = String(it.id || '').trim();
      if (!iid || (it.type === 'word' && !isSafeKey(iid))) return;
      const scId = (it.type === 'sentence' && typeof it.sceneId === 'string' && isValidSceneId(it.sceneId.trim()))
        ? it.sceneId.trim()
        : '';
      const key = it.type + ':' + (scId ? scId + ':' : '') + iid;
      if (seen.has(key)) return;
      seen.add(key);
      const normItem = { type: it.type, id: iid, addedAt: Number.isFinite(it.addedAt) ? it.addedAt : Date.now() };
      if (scId) normItem.sceneId = scId;
      items.push(normItem);
    });
    return {
      id: id,
      name: name,
      description: typeof raw.description === 'string' ? raw.description : '',
      tags: Array.isArray(raw.tags) ? raw.tags.map(function(t) { return String(t || '').trim(); }).filter(Boolean) : [],
      favorite: raw.favorite === true,
      items: items,
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()
    };
  }

  function sanitizeSceneMetaMap(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    Object.keys(raw).forEach(function(k) {
      if (!isSafeKey(k)) return;
      const v = raw[k];
      if (!isPlainObject(v)) return;
      out[k] = Object.assign({}, v);
    });
    return out;
  }

  function loadMeta() {
    let raw = null;
    try {
      raw = global.localStorage.getItem(META_KEY);
      if (!raw) return emptyMeta(0);
      const m = JSON.parse(raw);
      if (!isPlainObject(m)) {
        throw new Error('Invalid meta root');
      }
      const wordMeta = {};
      if (isPlainObject(m.wordMeta)) {
        Object.keys(m.wordMeta).forEach(function(k) {
          const hw = String(k || '').trim();
          if (isSafeKey(hw)) wordMeta[hw] = normalizeWordMetaEntry(hw, m.wordMeta[k]);
        });
        breakAliasCycles(wordMeta);
      }
      const collections = Array.isArray(m.collections)
        ? m.collections.map(function(c, i) { return normalizeCollectionEntry(c, i); }).filter(Boolean)
        : [];
      return {
        schemaVersion: Number(m.schemaVersion || 0),
        sceneMeta: sanitizeSceneMetaMap(m.sceneMeta),
        wordMeta: wordMeta,
        collections: collections,
        activity: Array.isArray(m.activity) ? m.activity : []
      };
    } catch (e) {
      if (raw && String(raw).trim()) {
        _lastCorruptBackup = true;
        try {
          if (!global.localStorage.getItem(META_CORRUPT_BACKUP_KEY)) {
            global.localStorage.setItem(META_CORRUPT_BACKUP_KEY, raw);
          }
        } catch (be) {}
        if (!_corruptWarned) {
          _corruptWarned = true;
          try {
            if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
              console.warn('DragonMine: Corrupt metadata backed up to ' + META_CORRUPT_BACKUP_KEY);
            }
          } catch (ce) {}
        }
      }
      return emptyMeta(0);
    }
  }

  function consumeCorruptMetaWarning() {
    const had = _lastCorruptBackup;
    _lastCorruptBackup = false;
    return had;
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
    cards.forEach(function(c, idx) {
      if (!c.id) { c.id = 'dm_' + (c.createdAt || Date.now()) + '_' + idx; changed = true; }
      if (!c.createdAt) { c.createdAt = Date.now(); changed = true; }
      if (!Array.isArray(c.sentences)) { c.sentences = []; changed = true; }
      c.sentences.forEach(function(s, si) {
        if (s && !s.id) { s.id = 'legacy-' + si; changed = true; }
      });
    });
    if (changed) saveCardsSafe(cards);

    const meta = loadMeta();
    let metaChanged = false;
    if (meta.schemaVersion < 2) {
      cards.forEach(function(c) {
        if (isSafeKey(c.id) && !hasOwn(meta.sceneMeta, c.id)) {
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
      if (!isPlainObject(meta.wordMeta)) meta.wordMeta = {};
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
    return (isSafeKey(id) && hasOwn(meta.sceneMeta, id))
      ? meta.sceneMeta[id]
      : { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
  }

  function setSceneMeta(id, patch) {
    if (!isSafeKey(id)) return false;
    const meta = loadMeta();
    const cur = hasOwn(meta.sceneMeta, id)
      ? meta.sceneMeta[id]
      : { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
    meta.sceneMeta[id] = Object.assign({}, cur, isPlainObject(patch) ? patch : {}, { updatedAt: Date.now() });
    return saveMeta(meta);
  }

  function initNewSceneMeta(card, opts) {
    if (!card || !isSafeKey(card.id)) return false;
    opts = opts || {};
    return setSceneMeta(card.id, {
      title: (card.meaning || '').trim(),
      notes: opts.notes || '',
      archived: false,
      localOnly: !!opts.localOnly
    });
  }

  function toStringSet(input) {
    const out = new Set();
    if (Array.isArray(input)) {
      input.forEach(function(v) {
        const s = String(v || '').trim();
        if (s) out.add(s);
      });
    } else if (input instanceof Set) {
      input.forEach(function(v) {
        const s = String(v || '').trim();
        if (s) out.add(s);
      });
    }
    return out;
  }

  function deleteSceneMeta(sceneId, removedSentenceIds) {
    const meta = loadMeta();
    let changed = false;
    if (isSafeKey(sceneId) && hasOwn(meta.sceneMeta, sceneId)) {
      delete meta.sceneMeta[sceneId];
      changed = true;
    }
    const rmSents = toStringSet(removedSentenceIds);
    meta.collections.forEach(function(col) {
      const before = col.items.length;
      col.items = col.items.filter(function(it) {
        if (it.type === 'scene' && it.id === sceneId) return false;
        if (it.type === 'sentence') {
          if (it.sceneId && it.sceneId === sceneId) return false;
          if (!it.sceneId && rmSents.size > 0 && rmSents.has(it.id)) return false;
        }
        return true;
      });
      if (col.items.length !== before) { col.updatedAt = Date.now(); changed = true; }
    });
    if (changed) return saveMeta(meta);
    return true;
  }

  function pruneMissingSceneMeta(validSceneIds, validSentenceIds) {
    const keep = toStringSet(validSceneIds);
    const hasValidSents = (validSentenceIds !== undefined && validSentenceIds !== null);
    const keepSents = hasValidSents ? toStringSet(validSentenceIds) : null;
    const meta = loadMeta();
    let changed = false;
    Object.keys(meta.sceneMeta).forEach(function(id) {
      if (!keep.has(id)) { delete meta.sceneMeta[id]; changed = true; }
    });
    meta.collections.forEach(function(col) {
      const before = col.items.length;
      col.items = col.items.filter(function(it) {
        if (it.type === 'scene' && !keep.has(it.id)) return false;
        if (it.type === 'sentence') {
          if (it.sceneId && !keep.has(it.sceneId)) return false;
          if (hasValidSents) {
            const fullKey = it.sceneId ? (it.sceneId + ':' + it.id) : '';
            if (!keepSents.has(it.id) && !(fullKey && keepSents.has(fullKey))) return false;
          }
        }
        return true;
      });
      if (col.items.length !== before) { col.updatedAt = Date.now(); changed = true; }
    });
    if (changed) return saveMeta(meta);
    return true;
  }

  function isSceneArchived(c) { return !!(c && getSceneMeta(c.id).archived); }
  function isSceneLocalOnly(c) { return !!(c && getSceneMeta(c.id).localOnly); }

  function sceneHasAllClozes(sc) {
    if (!sc || !Array.isArray(sc.sentences) || !sc.sentences.length) return false;
    return sc.sentences.every(function(s) { return s && /\{\{c[1-9][0-9]{0,2}::(?=.)[^}]*\}\}/.test(s.ankiCloze || ''); });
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
    return cards.map(function(c) {
      const m = (isSafeKey(c.id) && hasOwn(sm, c.id)) ? sm[c.id] : {};
      return Object.assign({}, c, {
        _title: (m.title || c.meaning || '').trim() || (c.sentences && c.sentences[0] && c.sentences[0].plain ? c.sentences[0].plain.slice(0, 20) : 'Untitled Scene'),
        _notes: m.notes || '',
        _archived: !!m.archived,
        _localOnly: !!m.localOnly,
        _updatedAt: Number(m.updatedAt || c.createdAt || 0)
      });
    }).sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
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
    const wm = isPlainObject(wordMeta) ? wordMeta : loadMeta().wordMeta;
    const hws = Object.keys(wm).sort();
    for (let i = 0; i < hws.length; i++) {
      const hw = hws[i];
      if (!isSafeKey(hw) || !hasOwn(wm, hw)) continue;
      const entry = wm[hw];
      if (!entry || !Array.isArray(entry.aliases)) continue;
      for (let j = 0; j < entry.aliases.length; j++) {
        const alias = String(entry.aliases[j] || '').trim();
        if (isSafeKey(alias) && alias !== hw && !map.has(alias)) {
          map.set(alias, hw);
        }
      }
    }
    return map;
  }

  function breakAliasCycles(wordMeta) {
    if (!isPlainObject(wordMeta)) return false;
    let changed = false;
    const claimed = new Map();
    const hws = Object.keys(wordMeta).sort();
    for (let i = 0; i < hws.length; i++) {
      const hw = hws[i];
      if (!isSafeKey(hw) || !hasOwn(wordMeta, hw)) continue;
      const entry = wordMeta[hw];
      if (!entry || !Array.isArray(entry.aliases)) continue;
      const kept = [];
      const seen = new Set();
      for (let j = 0; j < entry.aliases.length; j++) {
        const a = String(entry.aliases[j] || '').trim();
        if (!isSafeKey(a) || a === hw || seen.has(a) || claimed.has(a)) {
          changed = true;
          continue;
        }
        seen.add(a);
        claimed.set(a, hw);
        kept.push(a);
      }
      if (kept.length !== entry.aliases.length) {
        entry.aliases = kept;
        changed = true;
      }
    }
    let safety = claimed.size + 1;
    while (safety-- > 0) {
      let broke = false;
      const keys = Array.from(claimed.keys()).sort();
      for (let i = 0; i < keys.length; i++) {
        const start = keys[i];
        const path = [];
        const idxByNode = new Map();
        let cur = start;
        while (claimed.has(cur)) {
          if (idxByNode.has(cur)) {
            const cycleNodes = path.slice(idxByNode.get(cur));
            cycleNodes.sort();
            const root = cycleNodes[0];
            const owner = claimed.get(root);
            if (owner && hasOwn(wordMeta, owner) && Array.isArray(wordMeta[owner].aliases)) {
              wordMeta[owner].aliases = wordMeta[owner].aliases.filter(function(a) { return a !== root; });
            }
            claimed.delete(root);
            changed = true;
            broke = true;
            break;
          }
          idxByNode.set(cur, path.length);
          path.push(cur);
          cur = claimed.get(cur);
        }
        if (broke) break;
      }
      if (!broke) break;
    }
    return changed;
  }

  function resolveFromAliasMap(rawWord, map) {
    const w = String(rawWord || '').trim();
    if (!isSafeKey(w)) return '';
    let cur = w;
    const visited = new Set([cur]);
    while (map.has(cur)) {
      const next = map.get(cur);
      if (!isSafeKey(next) || next === cur) break;
      if (visited.has(next)) {
        const cycle = [next];
        let p = map.get(next);
        while (p && p !== next && isSafeKey(p)) {
          cycle.push(p);
          if (cycle.length > visited.size) break;
          p = map.get(p);
        }
        cycle.sort();
        return cycle[0];
      }
      visited.add(next);
      cur = next;
    }
    return cur;
  }

  function resolveHeadword(rawWord, metaOpt) {
    const w = String(rawWord || '').trim();
    if (!isSafeKey(w)) return '';
    const map = buildAliasMap((metaOpt && isPlainObject(metaOpt.wordMeta)) ? metaOpt.wordMeta : loadMeta().wordMeta);
    return resolveFromAliasMap(w, map);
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
    if (!isSafeKey(hw)) return normalizeWordMetaEntry('', null);
    return normalizeWordMetaEntry(hw, hasOwn(meta.wordMeta, hw) ? meta.wordMeta[hw] : null);
  }

  function setWordMeta(rawWord, patch) {
    const meta = loadMeta();
    const hw = resolveHeadword(rawWord, meta);
    if (!isSafeKey(hw)) return false;
    const p = isPlainObject(patch) ? patch : {};
    const cur = normalizeWordMetaEntry(hw, hasOwn(meta.wordMeta, hw) ? meta.wordMeta[hw] : null);
    const now = Date.now();
    const next = normalizeWordMetaEntry(hw, Object.assign({}, cur, p, {
      headword: hw,
      createdAt: cur.createdAt || now,
      updatedAt: now
    }));
    // Keep mergeBase synced only for fields actually modified while merged
    if (cur.mergeBase && next.aliases.length > 0) {
      const mb = cloneMergeBase(cur.mergeBase);
      if (mb) {
        ['pinyin', 'meaning', 'notes', 'status'].forEach(function(field) {
          if (hasOwn(p, field) && next[field] !== cur[field]) {
            mb.meta[field] = next[field];
          }
        });
        next.mergeBase = mb;
      }
    }
    meta.wordMeta[hw] = next;
    breakAliasCycles(meta.wordMeta);
    return saveMeta(meta);
  }

  function deleteWordMeta(rawWord) {
    const meta = loadMeta();
    const hw = resolveHeadword(rawWord, meta);
    if (!isSafeKey(hw)) return false;
    const now = Date.now();
    const entry = hasOwn(meta.wordMeta, hw) ? normalizeWordMetaEntry(hw, meta.wordMeta[hw]) : null;
    const aliases = entry ? entry.aliases.slice() : [];
    const snapMap = entry ? entry.mergedSnapshots : {};
    const preAliasMap = buildAliasMap(meta.wordMeta);
    const restoredColsByAlias = new Map();
    if (aliases.length > 0) {
      aliases.forEach(function(alias) {
        if (!isSafeKey(alias)) return;
        const snap = hasOwn(snapMap, alias) ? snapMap[alias] : null;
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
        if (snap && Array.isArray(snap.collectionIds) && snap.collectionIds.length) {
          const cSet = new Set();
          snap.collectionIds.forEach(function(colId) {
            const col = meta.collections.find(function(c) { return c.id === colId; });
            if (col) {
              cSet.add(colId);
              if (!col.items.some(function(it) { return it.type === 'word' && it.id === alias; })) {
                col.items.push({ type: 'word', id: alias, addedAt: now });
                col.updatedAt = now;
              }
            }
          });
          if (cSet.size) restoredColsByAlias.set(alias, cSet);
        }
      });
    }
    delete meta.wordMeta[hw];
    meta.collections.forEach(function(col) {
      const before = col.items.length;
      col.items = col.items.filter(function(it) {
        if (it.type !== 'word') return true;
        if (restoredColsByAlias.has(it.id) && restoredColsByAlias.get(it.id).has(col.id)) return true;
        return resolveFromAliasMap(it.id, preAliasMap) !== hw;
      });
      if (col.items.length !== before) col.updatedAt = now;
    });
    return saveMeta(meta);
  }

  function getWordsIndex(opts) {
    opts = opts || {};
    const includeArchived = !!opts.includeArchived;
    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const scenes = getScenes();
    const sceneById = new Map(scenes.map(function(sc) { return [sc.id, sc]; }));
    const wordCols = new Map();
    meta.collections.forEach(function(col) {
      col.items.forEach(function(it) {
        if (it.type !== 'word') return;
        const hw = resolveFromAliasMap(it.id, aliasMap);
        if (!isSafeKey(hw)) return;
        if (!wordCols.has(hw)) wordCols.set(hw, new Set());
        wordCols.get(hw).add(col.id);
      });
    });

    const map = new Map();
    function ensure(hw) {
      if (!map.has(hw)) {
        const wm = normalizeWordMetaEntry(hw, hasOwn(meta.wordMeta, hw) ? meta.wordMeta[hw] : null);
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

    // Seed all canonical entries that have persisted user metadata so nothing is silently lost
    Object.keys(meta.wordMeta).forEach(function(rawHw) {
      const hw = resolveFromAliasMap(rawHw, aliasMap);
      if (!isSafeKey(hw)) return;
      ensure(hw);
    });
    wordCols.forEach(function(cids, hw) { ensure(hw); });

    scenes.forEach(function(sc) {
      (sc.sentences || []).forEach(function(s, sIdx) {
        const tokens = extractSentenceWords(s);
        if (!tokens.length) return;
        const sentId = s.id || (sc.id + '_s' + sIdx);
        const sentKey = sc.id + ':' + sentId;
        const touched = new Set();
        tokens.forEach(function(tok) {
          const hw = resolveFromAliasMap(tok, aliasMap);
          if (!isSafeKey(hw) || touched.has(hw)) return;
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
          if (!entry._sentIds.has(sentKey)) {
            entry._sentIds.add(sentKey);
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
    map.forEach(function(entry) {
      if (entry.encounterCount === 0 && !entry.hasUserMeta) return;
      const effPy = (entry.customPinyin || '').trim() || autoPinyinSafe(entry.headword);
      const normPy = normalizePinyinSearch(effPy);
      entry.pinyin = effPy;
      entry.pinyinHtml = effPy ? colorPinyinSafe(effPy, null) : '';
      entry.pinyinPlain = normPy.plainCompact;
      entry.pinyinSearch = normPy;
      entry.meaning = (entry.customMeaning || '').trim() || entry.sampleMeaning || '';
      entry.relatedSentences.sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      entry.relatedScenes.sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      delete entry._sentIds;
      delete entry._sceneIds;
      out.push(entry);
    });

    return out.sort(function(a, b) { return (b.lastSeen || 0) - (a.lastSeen || 0) || a.headword.localeCompare(b.headword); });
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

  function collectWordColIds(meta, headword, aliasMap) {
    const out = [];
    meta.collections.forEach(function(col) {
      const hit = col.items.some(function(it) {
        return it.type === 'word' && resolveFromAliasMap(it.id, aliasMap) === headword;
      });
      if (hit && !out.includes(col.id)) out.push(col.id);
    });
    return out;
  }

  function recomputeMergedFields(baseMeta, snapshots, aliasList) {
    const out = cloneBaseMetaFields(baseMeta);
    for (let i = 0; i < aliasList.length; i++) {
      const alias = aliasList[i];
      if (!isSafeKey(alias) || !hasOwn(snapshots, alias)) continue;
      const snap = snapshots[alias];
      if (!snap || !snap.meta) continue;
      const s = cloneBaseMetaFields(snap.meta);
      if (!out.pinyin.trim() && s.pinyin.trim()) out.pinyin = s.pinyin.trim();
      if (!out.meaning.trim() && s.meaning.trim()) out.meaning = s.meaning.trim();
      if (s.notes.trim()) {
        const curN = out.notes.trim();
        const srcN = s.notes.trim();
        if (!curN) out.notes = srcN;
        else if (!curN.includes(srcN)) out.notes = curN + '\n' + srcN;
      }
      if ((STATUS_RANK[s.status] || 0) > (STATUS_RANK[out.status] || 0)) {
        out.status = s.status;
      }
      if (s.createdAt > 0) {
        out.createdAt = out.createdAt > 0 ? Math.min(out.createdAt, s.createdAt) : s.createdAt;
      }
    }
    return out;
  }

  function mergeWords(targetRaw, sourceRaw) {
    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const target = resolveFromAliasMap(targetRaw, aliasMap);
    const source = resolveFromAliasMap(sourceRaw, aliasMap);
    if (!isSafeKey(target) || !isSafeKey(source) || target === source) {
      return { ok: false, error: 'Choose two different words.' };
    }

    const now = Date.now();
    const tMeta = normalizeWordMetaEntry(target, hasOwn(meta.wordMeta, target) ? meta.wordMeta[target] : null);
    const sMeta = normalizeWordMetaEntry(source, hasOwn(meta.wordMeta, source) ? meta.wordMeta[source] : null);

    const targetColIdsBefore = collectWordColIds(meta, target, aliasMap);
    const sourceColIdsBefore = collectWordColIds(meta, source, aliasMap);

    // Ensure target captures its own unmerged baseline before absorbing any alias
    if (!tMeta.mergeBase) {
      tMeta.mergeBase = {
        meta: cloneBaseMetaFields(tMeta),
        collectionIds: targetColIdsBefore
      };
    }

    // Extract source's own unmerged metadata/collections so chained merges (B->A then A->C) stay reversible
    const sourceOwnMeta = sMeta.mergeBase ? cloneBaseMetaFields(sMeta.mergeBase.meta) : cloneBaseMetaFields(sMeta);
    const sourceOwnColIds = sMeta.mergeBase ? sMeta.mergeBase.collectionIds.slice() : sourceColIdsBefore.slice();

    // Move source (and any alias resolving to source) in collections over to target without duplicating target
    meta.collections.forEach(function(col) {
      const hasSource = col.items.some(function(it) {
        return it.type === 'word' && resolveFromAliasMap(it.id, aliasMap) === source;
      });
      if (!hasSource) return;
      const hasTarget = col.items.some(function(it) {
        return it.type === 'word' && resolveFromAliasMap(it.id, aliasMap) === target;
      });
      if (!hasTarget) {
        col.items.push({ type: 'word', id: target, addedAt: now });
      }
      col.items = col.items.filter(function(it) {
        return !(it.type === 'word' && resolveFromAliasMap(it.id, aliasMap) === source);
      });
      col.updatedAt = now;
    });

    // Snapshot source's own baseline (never flattened with transitive aliases)
    tMeta.mergedSnapshots[source] = {
      meta: sourceOwnMeta,
      collectionIds: sourceOwnColIds,
      mergedAt: now
    };

    // Preserve any existing transitive snapshots from source verbatim
    Object.keys(sMeta.mergedSnapshots || {}).forEach(function(k) {
      if (isSafeKey(k) && k !== target && !hasOwn(tMeta.mergedSnapshots, k)) {
        tMeta.mergedSnapshots[k] = sMeta.mergedSnapshots[k];
      }
    });

    const aliasSet = new Set(tMeta.aliases);
    aliasSet.add(source);
    (sMeta.aliases || []).forEach(function(a) { if (isSafeKey(a) && a !== target) aliasSet.add(a); });
    aliasSet.delete(target);
    tMeta.aliases = Array.from(aliasSet);

    const eff = recomputeMergedFields(tMeta.mergeBase.meta, tMeta.mergedSnapshots, tMeta.aliases);
    tMeta.pinyin = eff.pinyin;
    tMeta.meaning = eff.meaning;
    tMeta.notes = eff.notes;
    tMeta.status = eff.status;
    tMeta.createdAt = eff.createdAt || now;
    tMeta.updatedAt = now;

    meta.wordMeta[target] = tMeta;
    delete meta.wordMeta[source];
    breakAliasCycles(meta.wordMeta);
    meta.activity.unshift({ text: 'Merged "' + source + '" into "' + target + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not save merge.' };
    return { ok: true, target: target, merged: source };
  }

  function unmergeWord(targetRaw, aliasRaw) {
    const meta = loadMeta();
    const target = resolveHeadword(targetRaw, meta);
    const alias = String(aliasRaw || '').trim();
    if (!isSafeKey(target) || !isSafeKey(alias) || !hasOwn(meta.wordMeta, target)) {
      return { ok: false, error: 'Alias not found.' };
    }

    const tMeta = normalizeWordMetaEntry(target, meta.wordMeta[target]);
    if (!tMeta.aliases.includes(alias)) return { ok: false, error: 'Alias not linked to this word.' };

    const now = Date.now();
    tMeta.aliases = tMeta.aliases.filter(function(a) { return a !== alias; });
    const snap = hasOwn(tMeta.mergedSnapshots, alias) ? tMeta.mergedSnapshots[alias] : null;
    delete tMeta.mergedSnapshots[alias];
    tMeta.updatedAt = now;

    // Restore alias metadata & collection memberships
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
      snap.collectionIds.forEach(function(colId) {
        const col = meta.collections.find(function(c) { return c.id === colId; });
        if (col && !col.items.some(function(it) { return it.type === 'word' && it.id === alias; })) {
          col.items.push({ type: 'word', id: alias, addedAt: now });
          col.updatedAt = now;
        }
      });
    }

    // Recompute target's own metadata & collections when reversible mergeBase is present
    if (tMeta.mergeBase) {
      const eff = recomputeMergedFields(tMeta.mergeBase.meta, tMeta.mergedSnapshots, tMeta.aliases);
      tMeta.pinyin = eff.pinyin;
      tMeta.meaning = eff.meaning;
      tMeta.notes = eff.notes;
      tMeta.status = eff.status;
      tMeta.createdAt = eff.createdAt;

      const remainingTargetCols = new Set(tMeta.mergeBase.collectionIds || []);
      Object.keys(tMeta.mergedSnapshots).forEach(function(k) {
        const remSnap = hasOwn(tMeta.mergedSnapshots, k) ? tMeta.mergedSnapshots[k] : null;
        if (remSnap && Array.isArray(remSnap.collectionIds)) {
          remSnap.collectionIds.forEach(function(cid) { remainingTargetCols.add(cid); });
        }
      });

      if (snap && Array.isArray(snap.collectionIds)) {
        snap.collectionIds.forEach(function(colId) {
          if (remainingTargetCols.has(colId)) return;
          const col = meta.collections.find(function(c) { return c.id === colId; });
          if (!col) return;
          const before = col.items.length;
          col.items = col.items.filter(function(it) { return !(it.type === 'word' && it.id === target); });
          if (col.items.length !== before) col.updatedAt = now;
        });
      }

      if (tMeta.aliases.length === 0) {
        delete tMeta.mergeBase;
      }
      if (!hasMeaningfulUserMeta(tMeta, Array.from(remainingTargetCols))) {
        delete meta.wordMeta[target];
      } else {
        meta.wordMeta[target] = tMeta;
      }
    } else {
      meta.wordMeta[target] = tMeta;
    }

    meta.activity.unshift({ text: 'Unmerged "' + alias + '" from "' + target + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not save unmerge.' };
    return { ok: true, target: target, unmerged: alias };
  }

  // ===== COLLECTIONS (SHARED FOUNDATION) =====
  function getCollections() {
    return loadMeta().collections.slice().sort(function(a, b) { return (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0); });
  }

  function createCollection(name) {
    if (typeof name !== 'string') return null;
    const clean = Array.from(name.trim()).slice(0, 120).join('').trim();
    if (!clean) return null;
    const meta = loadMeta();
    const existing = meta.collections.find(function(c) { return c.name.toLowerCase() === clean.toLowerCase(); });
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

  function toggleCollectionItemResult(colId, type, rawId) {
    if (!['word', 'sentence', 'scene'].includes(type)) return { ok: false, added: false, exists: false };
    const meta = loadMeta();
    const col = meta.collections.find(function(c) { return c.id === colId; });
    if (!col) return { ok: false, added: false, exists: false };
    const id = type === 'word' ? resolveHeadword(rawId, meta) : String(rawId || '').trim();
    if (!id || (type === 'word' && !isSafeKey(id))) return { ok: false, added: false, exists: false };
    const aliasMap = type === 'word' ? buildAliasMap(meta.wordMeta) : null;
    const matches = function(it) {
      if (it.type !== type) return false;
      if (type === 'word') return resolveFromAliasMap(it.id, aliasMap) === id;
      return it.id === id;
    };
    const existed = col.items.some(matches);
    let added = false;
    if (existed) {
      col.items = col.items.filter(function(it) { return !matches(it); });
    } else {
      col.items.push({ type: type, id: id, addedAt: Date.now() });
      added = true;
    }
    if (type === 'word' && hasOwn(meta.wordMeta, id) && meta.wordMeta[id] && meta.wordMeta[id].mergeBase) {
      const baseCols = Array.isArray(meta.wordMeta[id].mergeBase.collectionIds) ? meta.wordMeta[id].mergeBase.collectionIds : [];
      if (added) {
        if (!baseCols.includes(col.id)) baseCols.push(col.id);
        meta.wordMeta[id].mergeBase.collectionIds = baseCols;
      } else {
        meta.wordMeta[id].mergeBase.collectionIds = baseCols.filter(function(cid) { return cid !== col.id; });
      }
    }
    col.updatedAt = Date.now();
    if (!saveMeta(meta)) return { ok: false, added: false, exists: existed };
    return { ok: true, added: added, exists: added };
  }

  function toggleCollectionItem(colId, type, rawId) {
    const res = toggleCollectionItemResult(colId, type, rawId);
    return res.ok ? res.added : false;
  }

  function getCollectionById(colId) {
    if (typeof colId !== 'string') return null;
    const id = colId.trim();
    if (!id) return null;
    return loadMeta().collections.find(function(c) { return c.id === id; }) || null;
  }

  function renameCollection(colId, newName) {
    if (typeof colId !== 'string' || typeof newName !== 'string') {
      return { ok: false, error: 'Invalid collection rename input.' };
    }
    const id = colId.trim();
    const clean = newName.trim();
    if (!clean) return { ok: false, error: 'Collection name cannot be empty.' };
    const meta = loadMeta();
    const col = meta.collections.find(function(c) { return c.id === id; });
    if (!col) return { ok: false, error: 'Collection not found.' };
    if (col.name === clean) return { ok: true, collection: col };
    if (Array.from(clean).length > 120) return { ok: false, error: 'Collection name is too long.' };
    const dup = meta.collections.find(function(c) { return c.id !== id && c.name.toLowerCase() === clean.toLowerCase(); });
    if (dup) return { ok: false, error: 'A collection with that name already exists.' };
    const oldName = col.name;
    const now = Date.now();
    col.name = clean;
    col.updatedAt = now;
    meta.activity.unshift({ text: 'Renamed collection "' + oldName + '" to "' + clean + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not save collection rename.' };
    return { ok: true, collection: col };
  }

  function deleteCollection(colId) {
    if (typeof colId !== 'string') return { ok: false, error: 'Collection not found.' };
    const id = colId.trim();
    if (!id) return { ok: false, error: 'Collection not found.' };
    const meta = loadMeta();
    const idx = meta.collections.findIndex(function(c) { return c.id === id; });
    if (idx < 0) return { ok: false, error: 'Collection not found.' };
    const removed = meta.collections[idx];
    const removedName = removed.name;
    const itemCount = Array.isArray(removed.items) ? removed.items.length : 0;
    meta.collections.splice(idx, 1);
    const now = Date.now();
    meta.activity.unshift({ text: 'Deleted collection "' + removedName + '"', ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) return { ok: false, error: 'Could not delete collection.' };
    return { ok: true, removedName: removedName, itemCount: itemCount };
  }

  function removeCollectionItem(colId, type, rawId) {
    if (!['word', 'sentence', 'scene'].includes(type)) return { ok: false, error: 'Invalid item type.' };
    const idCol = typeof colId === 'string' ? colId.trim() : '';
    if (!idCol) return { ok: false, error: 'Collection not found.' };
    const meta = loadMeta();
    const col = meta.collections.find(function(c) { return c.id === idCol; });
    if (!col) return { ok: false, error: 'Collection not found.' };
    const itemId = type === 'word' ? resolveHeadword(rawId, meta) : String(rawId || '').trim();
    if (!itemId) return { ok: false, error: 'Invalid item ID.' };
    const beforeLen = col.items.length;
    col.items = col.items.filter(function(it) {
      if (it.type !== type) return true;
      if (type === 'word') return resolveHeadword(it.id, meta) !== itemId;
      return it.id !== itemId;
    });
    if (col.items.length === beforeLen) return { ok: true, removed: false };
    col.updatedAt = Date.now();
    if (!saveMeta(meta)) return { ok: false, error: 'Could not remove item from collection.' };
    return { ok: true, removed: true };
  }

  // ===== BACKUP EXPORT / IMPORT HELPERS =====
  function exportMeta() {
    return loadMeta();
  }

  function importMeta(incoming) {
    if (!isPlainObject(incoming)) return false;
    const meta = loadMeta();
    if (isPlainObject(incoming.sceneMeta)) {
      Object.keys(incoming.sceneMeta).forEach(function(sid) {
        if (!isValidSceneId(sid)) return;
        const sm = incoming.sceneMeta[sid];
        if (!isPlainObject(sm)) return;
        if (!hasOwn(meta.sceneMeta, sid)) {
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
    if (isPlainObject(incoming.wordMeta)) {
      Object.keys(incoming.wordMeta).forEach(function(hw) {
        const cleanHw = String(hw || '').trim();
        if (!isSafeKey(cleanHw) || cleanHw.length > 200) return;
        if (!hasOwn(meta.wordMeta, cleanHw)) {
          meta.wordMeta[cleanHw] = normalizeWordMetaEntry(cleanHw, incoming.wordMeta[hw]);
        }
      });
    }
    breakAliasCycles(meta.wordMeta);
    if (Array.isArray(incoming.collections)) {
      const aliasMap = buildAliasMap(meta.wordMeta);
      const colById = new Map();
      meta.collections.forEach(function(c) { colById.set(c.id, c); });
      incoming.collections.forEach(function(raw, i) {
        const col = normalizeCollectionEntry(raw, i);
        if (!col) return;
        if (!colById.has(col.id)) {
          meta.collections.push(col);
          colById.set(col.id, col);
        } else {
          const existing = colById.get(col.id);
          const seen = new Set();
          existing.items.forEach(function(it) {
            const kId = it.type === 'word' ? resolveFromAliasMap(it.id, aliasMap) : it.id;
            seen.add(it.type + ':' + (it.sceneId ? it.sceneId + ':' : '') + kId);
            seen.add(it.type + ':' + (it.sceneId ? it.sceneId + ':' : '') + it.id);
          });
          let addedAny = false;
          col.items.forEach(function(it) {
            const kId = it.type === 'word' ? resolveFromAliasMap(it.id, aliasMap) : it.id;
            const k = it.type + ':' + (it.sceneId ? it.sceneId + ':' : '') + kId;
            const kRaw = it.type + ':' + (it.sceneId ? it.sceneId + ':' : '') + it.id;
            if (!seen.has(k) && !seen.has(kRaw)) {
              existing.items.push(it);
              seen.add(k);
              seen.add(kRaw);
              addedAny = true;
            }
          });
          if (addedAny) existing.updatedAt = Math.max(existing.updatedAt || 0, col.updatedAt || 0);
        }
      });
    }
    if (Array.isArray(incoming.activity)) {
      const seenAct = new Set();
      const mergedAct = [];
      meta.activity.forEach(function(a) {
        if (!isPlainObject(a) || typeof a.text !== 'string' || !a.text.trim()) return;
        if (!Number.isFinite(a.ts) || a.ts < 0) return;
        const text = a.text.slice(0, 500);
        const key = a.ts + '|' + text;
        if (seenAct.has(key)) return;
        seenAct.add(key);
        mergedAct.push({ text: text, ts: a.ts });
      });
      incoming.activity.forEach(function(a) {
        if (!isPlainObject(a) || typeof a.text !== 'string' || !a.text.trim()) return;
        if (!Number.isFinite(a.ts) || a.ts < 0) return;
        const text = a.text.slice(0, 500);
        const key = a.ts + '|' + text;
        if (seenAct.has(key)) return;
        seenAct.add(key);
        mergedAct.push({ text: text, ts: a.ts });
      });
      mergedAct.sort(function(a, b) { return b.ts - a.ts; });
      meta.activity = mergedAct.slice(0, 20);
    }
    meta.schemaVersion = SCHEMA_VERSION;
    return saveMeta(meta);
  }

  // ===== QUICK MINE DRAFT RECOVERY =====
  let _draftTimer = null;

  function sanitizeClozeGroups(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    Object.keys(raw).forEach(function(k) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(k)) return;
      const v = Number(raw[k]);
      if (Number.isInteger(v) && v >= 1 && v <= 4) out[k] = v;
    });
    return out;
  }

  function sanitizeActiveGroup(raw) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) return 1;
    return n > 4 ? 4 : n;
  }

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
      ? draftVars.sentenceSlots.map(function(rawSlot) {
          const s = isPlainObject(rawSlot) ? rawSlot : {};
          return {
            text: typeof s.text === 'string' ? s.text : '',
            clozeGroups: sanitizeClozeGroups(s.clozeGroups),
            activeGroup: sanitizeActiveGroup(s.activeGroup),
            charMode: !!s.charMode,
            pinyin: typeof s.pinyin === 'string' ? s.pinyin : '',
            pinyinEdited: !!s.pinyinEdited,
            splitClozes: !!s.splitClozes,
            mergeAdjacent: s.mergeAdjacent !== false,
            hint: typeof s.hint === 'string' ? s.hint : '',
            frontHint: !!s.frontHint
          };
        })
      : [];
    const img = includeImages && !global._editingCardImgId ? (draftVars.currentImageData || '') : '';
    const backImg = includeImages && !global._editingCardImgId ? (draftVars.currentBackImageData || '') : '';
    const draft = {
      image: img,
      backImage: backImg,
      meaning: meaningEl ? meaningEl.value : '',
      hmm: hmmEl ? hmmEl.value : '',
      contextMode: (ctxEl && ['default', 'off', 'front', 'back'].includes(ctxEl.value)) ? ctxEl.value : 'default',
      sceneFrontHint: !!(fhEl && fhEl.checked),
      localOnly: !!(locEl && locEl.checked),
      slots: slots,
      savedAt: Date.now()
    };
    const hasContent = !!(draft.image || draft.meaning.trim() || draft.hmm.trim() || slots.some(function(s) { return s.text.trim() || s.hint.trim(); }));
    return hasContent ? draft : null;
  }

  function saveMineDraftNow() {
    clearTimeout(_draftTimer);
    _draftTimer = null;
    if (global._editingCardImgId) {
      _lastDraftError = '';
      return true;
    }
    try {
      const full = collectMineDraft(true);
      if (!full) {
        global.localStorage.removeItem(DRAFT_KEY);
        _lastDraftError = '';
        return true;
      }
      try {
        global.localStorage.setItem(DRAFT_KEY, JSON.stringify(full));
        _lastDraftError = '';
        return true;
      } catch (quotaErr) {
        const textOnly = collectMineDraft(false);
        if (textOnly) {
          try {
            global.localStorage.setItem(DRAFT_KEY, JSON.stringify(textOnly));
            _lastDraftError = 'quota_text_only';
            return false;
          } catch (e2) {
            try { global.localStorage.removeItem(DRAFT_KEY); } catch (e3) {}
            _lastDraftError = 'quota_cleared';
            return false;
          }
        }
        try { global.localStorage.removeItem(DRAFT_KEY); } catch (e3) {}
        _lastDraftError = 'quota_cleared';
        return false;
      }
    } catch (e) {
      _lastDraftError = 'error';
      return false;
    }
  }

  function saveMineDraft() {
    clearTimeout(_draftTimer);
    _draftTimer = setTimeout(saveMineDraftNow, 220);
  }

  function isValidDraftImg(s) {
    if (typeof s !== 'string' || !s) return false;
    if (/^data:image\//i.test(s)) {
      if (global.DM_MEDIA && typeof global.DM_MEDIA.normalizeDataUrl === 'function') {
        return !!global.DM_MEDIA.normalizeDataUrl(s);
      }
      const m = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(s);
      if (!m || s.length > 11000000) return false;
      const b64 = m[1];
      if (b64.length % 4 !== 0) return false;
      const eqIdx = b64.indexOf('=');
      return eqIdx === -1 || (eqIdx >= b64.length - 2 && b64.slice(eqIdx) === '='.repeat(b64.length - eqIdx));
    }
    if (global.DM_MEDIA && typeof global.DM_MEDIA.isMediaRef === 'function') return global.DM_MEDIA.isMediaRef(s);
    return /^media:[0-9a-f]{64}\.(?:jpg|png|webp|gif)$/.test(s);
  }

  function restoreMineDraft() {
    try {
      const raw = global.localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!isPlainObject(d)) return false;
      const nextImg = isValidDraftImg(d.image) ? d.image : '';
      const nextBack = (nextImg && d.backImage && d.backImage !== nextImg && isValidDraftImg(d.backImage)) ? d.backImage : '';
      const nextSlots = (Array.isArray(d.slots) && d.slots.length)
        ? d.slots.slice(0, 4).map(function(rawSlot) {
            const s = isPlainObject(rawSlot) ? rawSlot : {};
            return {
              text: typeof s.text === 'string' ? s.text : '',
              clozedIdx: [],
              clozeGroups: sanitizeClozeGroups(s.clozeGroups),
              activeGroup: sanitizeActiveGroup(s.activeGroup),
              charMode: !!s.charMode,
              pinyin: typeof s.pinyin === 'string' ? s.pinyin : '',
              pinyinEdited: !!s.pinyinEdited,
              splitClozes: !!s.splitClozes,
              mergeAdjacent: s.mergeAdjacent !== false,
              hint: typeof s.hint === 'string' ? s.hint : '',
              frontHint: !!s.frontHint
            };
          })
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
      if (ctxEl) ctxEl.value = ['default', 'off', 'front', 'back'].includes(d.contextMode) ? d.contextMode : 'default';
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
    _draftTimer = null;
    _lastDraftError = '';
    try { global.localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }

  function hasMineDraft() {
    if (global._editingCardImgId) return false;
    return !!(collectMineDraft(true));
  }

  const DM2 = {
    META_KEY,
    META_CORRUPT_BACKUP_KEY,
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
    consumeCorruptMetaWarning,
    get lastCorruptBackup() { return _lastCorruptBackup; },
    get lastDraftError() { return _lastDraftError; },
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
    getCollectionById,
    createCollection,
    renameCollection,
    deleteCollection,
    toggleCollectionItem,
    toggleCollectionItemResult,
    removeCollectionItem,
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
