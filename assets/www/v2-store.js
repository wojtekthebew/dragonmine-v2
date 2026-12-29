// DragonMine v2 — Shared Data Store, Schema v5 Migration, Pinyin Search, Word & Char Index, Sync & Draft Recovery
(function(global) {
  'use strict';

  const META_KEY = 'dragonmine_meta_v2';
  const META_CORRUPT_BACKUP_KEY = 'dragonmine_meta_v2_corrupt_backup';
  const DRAFT_KEY = 'dragonmine_draft_v2';
  var DRAFT_CORRUPT_BACKUP_KEY = 'dragonmine_draft_v2_corrupt_backup';
  const SCHEMA_VERSION = 5;
  const MAX_SCENE_LINES = 12;
  var VALID_BASELINE_TIERS = ['off', 'hsk1', 'hsk2', 'hsk3'];
  var MAX_READER_KNOWN = 5000;
  var MAX_READER_IGNORED = 2000;
  var MAX_DRAFT_TEXT = 20000;
  const VALID_DECKS = ['reading', 'listening', 'speaking', 'legacy'];
  const EVILDEA_DECKS = ['reading', 'listening', 'speaking'];
  const VALID_DECK_SET = new Set(VALID_DECKS);
  const EVILDEA_DECK_SET = new Set(EVILDEA_DECKS);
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
  var _lastDraftCorruptBackup = false;
  var _draftCorruptWarned = false;
  let _lastDraftError = '';
  var _activeLexiconPhrases = null;
  let _storeRev = 0;
  const _indexCache = {
    rev: -1,
    cardsRaw: null,
    metaRaw: null,
    wordsActive: null,
    wordsAll: null,
    charsActive: null,
    charsAll: null,
    lexiconPhrases: null
  };

  function invalidateIndexCache() {
    _storeRev++;
    _indexCache.wordsActive = null;
    _indexCache.wordsAll = null;
    _indexCache.charsActive = null;
    _indexCache.charsAll = null;
    _indexCache.lexiconPhrases = null;
  }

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

  function isHanziChar(ch) {
    return typeof ch === 'string' && Array.from(ch).length === 1 && /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(ch);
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
    if (typeof global.saveCards !== 'function') return false;
    const ok = global.saveCards(cards);
    if (ok) invalidateIndexCache();
    return ok;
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

  // ===== META STORAGE & MIGRATION (SCHEMA v5) =====
  function emptyReaderPrefs() {
    return {
      baselineTier: 'off',
      knownWords: [],
      ignoredTokens: []
    };
  }

  function sanitizeTokenList(raw, maxLen, bmpOnly) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    var seen = new Set();
    for (var i = 0; i < raw.length && out.length < maxLen; i++) {
      if (typeof raw[i] !== 'string') continue;
      var s = raw[i].trim();
      if (!s || s.length > 100 || !isSafeKey(s)) continue;
      if (/[\u0000-\u001f\u007f]/.test(s)) continue;
      if (bmpOnly && /[\uD800-\uDFFF]/.test(s)) continue;
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  function normalizeReaderPrefs(raw) {
    var src = isPlainObject(raw) ? raw : {};
    var tier = (typeof src.baselineTier === 'string') ? src.baselineTier.trim().toLowerCase() : 'off';
    if (VALID_BASELINE_TIERS.indexOf(tier) === -1) tier = 'off';
    return {
      baselineTier: tier,
      knownWords: sanitizeTokenList(src.knownWords, MAX_READER_KNOWN, true),
      ignoredTokens: sanitizeTokenList(src.ignoredTokens, MAX_READER_IGNORED, false)
    };
  }

  function cloneReaderPrefs(raw) {
    return normalizeReaderPrefs(raw);
  }

  function emptyMeta(version) {
    return {
      schemaVersion: version || 0,
      sceneMeta: {},
      wordMeta: {},
      charMeta: {},
      hmmCast: { initials: {}, finals: {}, tones: {}, props: {} },
      dismissedDupPairs: [],
      collections: [],
      activity: [],
      readerPrefs: emptyReaderPrefs()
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

  function sanitizeRewrittenScenes(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (let i = 0; i < raw.length && out.length < 500; i++) {
      const r = raw[i];
      if (!isPlainObject(r)) continue;
      if (!isValidSceneId(r.sceneId) || typeof r.sentenceId !== 'string' || !r.sentenceId) continue;
      out.push({
        sceneId: r.sceneId,
        sentenceId: r.sentenceId.slice(0, 100),
        plain: typeof r.plain === 'string' ? r.plain : '',
        ankiCloze: typeof r.ankiCloze === 'string' ? r.ankiCloze : '',
        targetWord: typeof r.targetWord === 'string' ? r.targetWord : '',
        pinyin: typeof r.pinyin === 'string' ? r.pinyin : '',
        pinyinHtml: typeof r.pinyinHtml === 'string' ? r.pinyinHtml : '',
        targetPinyinHtml: typeof r.targetPinyinHtml === 'string' ? r.targetPinyinHtml : '',
        maskedHtml: typeof r.maskedHtml === 'string' ? r.maskedHtml : '',
        revealHtml: typeof r.revealHtml === 'string' ? r.revealHtml : '',
        widgetTeaser: typeof r.widgetTeaser === 'string' ? r.widgetTeaser : '',
        sceneUpdatedAt: Number.isFinite(r.sceneUpdatedAt) ? r.sceneUpdatedAt : 0,
        postAnkiCloze: typeof r.postAnkiCloze === 'string' ? r.postAnkiCloze : ''
      });
    }
    return out;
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
      const entry = {
        meta: cloneBaseMetaFields(snap.meta),
        collectionIds: colIds,
        mergedAt: Number.isFinite(snap.mergedAt) ? snap.mergedAt : 0
      };
      const rw = sanitizeRewrittenScenes(snap.rewrittenScenes);
      if (rw.length > 0) {
        entry.rewrittenScenes = rw;
        entry.rewrittenAt = Number.isFinite(snap.rewrittenAt) ? snap.rewrittenAt : entry.mergedAt;
      }
      out[k] = entry;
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
      updatedAt: Number.isFinite(m.updatedAt) ? m.updatedAt : 0,
      lexiconUpdatedAt: Number.isFinite(m.lexiconUpdatedAt) ? m.lexiconUpdatedAt : 0
    };
    const mergeBase = cloneMergeBase(m.mergeBase);
    if (mergeBase && aliases.length > 0) out.mergeBase = mergeBase;
    return out;
  }

  function normalizeCharMetaEntry(ch, raw) {
    const m = isPlainObject(raw) ? raw : {};
    const status = WORD_STATUSES.includes(m.status) ? m.status : 'new';
    const rawHmm = isPlainObject(m.hmm) ? m.hmm : {};
    const props = Array.isArray(rawHmm.props)
      ? rawHmm.props.map(function(p) { return String(p || '').trim(); }).filter(Boolean).slice(0, 12)
      : [];
    const components = Array.isArray(m.components)
      ? m.components.map(function(c) { return String(c || '').trim(); }).filter(Boolean).slice(0, 20)
      : [];
    return {
      char: ch,
      status: status,
      keyword: typeof m.keyword === 'string' ? m.keyword.slice(0, 200) : '',
      pinyin: typeof m.pinyin === 'string' ? m.pinyin.slice(0, 80) : '',
      components: components,
      hmm: {
        actor: typeof rawHmm.actor === 'string' ? rawHmm.actor.slice(0, 120) : '',
        set: typeof rawHmm.set === 'string' ? rawHmm.set.slice(0, 120) : '',
        room: typeof rawHmm.room === 'string' ? rawHmm.room.slice(0, 120) : '',
        props: props,
        scene: typeof rawHmm.scene === 'string' ? rawHmm.scene.slice(0, 500) : ''
      },
      notes: typeof m.notes === 'string' ? m.notes.slice(0, 4000) : '',
      updatedAt: Number.isFinite(m.updatedAt) ? m.updatedAt : 0,
      lexiconUpdatedAt: Number.isFinite(m.lexiconUpdatedAt) ? m.lexiconUpdatedAt : 0
    };
  }

  function normalizeHmmCast(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const copyStrMap = function(obj) {
      const out = {};
      if (!isPlainObject(obj)) return out;
      Object.keys(obj).forEach(function(k) {
        if (!isSafeKey(k) || k.length > 40) return;
        if (typeof obj[k] === 'string') out[k] = obj[k].slice(0, 200);
      });
      return out;
    };
    const props = {};
    if (isPlainObject(src.props)) {
      Object.keys(src.props).forEach(function(k) {
        if (!isSafeKey(k) || k.length > 40) return;
        const v = src.props[k];
        if (isPlainObject(v)) {
          props[k] = {
            name: typeof v.name === 'string' ? v.name.slice(0, 120) : '',
            desc: typeof v.desc === 'string' ? v.desc.slice(0, 300) : ''
          };
        }
      });
    }
    return {
      initials: copyStrMap(src.initials),
      finals: copyStrMap(src.finals),
      tones: copyStrMap(src.tones),
      props: props
    };
  }

  function canonicalDupPairKey(a, b) {
    const wa = String(a || '').trim();
    const wb = String(b || '').trim();
    if (!isSafeKey(wa) || !isSafeKey(wb) || wa === wb) return '';
    return [wa, wb].sort().join('|');
  }

  function sanitizeDismissedDupPairs(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < raw.length && out.length < 500; i++) {
      const s = String(raw[i] || '').trim();
      const idx = s.indexOf('|');
      if (idx <= 0 || idx >= s.length - 1) continue;
      const key = canonicalDupPairKey(s.slice(0, idx), s.slice(idx + 1));
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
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
      const entry = Object.assign({}, v);
      entry.lastExportedAt = Number.isFinite(v.lastExportedAt) ? v.lastExportedAt : 0;
      out[k] = entry;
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
      const charMeta = {};
      if (isPlainObject(m.charMeta)) {
        Object.keys(m.charMeta).forEach(function(k) {
          const ch = String(k || '').trim();
          if (isHanziChar(ch) && isSafeKey(ch)) charMeta[ch] = normalizeCharMetaEntry(ch, m.charMeta[k]);
        });
      }
      const collections = Array.isArray(m.collections)
        ? m.collections.map(function(c, i) { return normalizeCollectionEntry(c, i); }).filter(Boolean)
        : [];
      return {
        schemaVersion: Number(m.schemaVersion || 0),
        sceneMeta: sanitizeSceneMetaMap(m.sceneMeta),
        wordMeta: wordMeta,
        charMeta: charMeta,
        hmmCast: normalizeHmmCast(m.hmmCast),
        dismissedDupPairs: sanitizeDismissedDupPairs(m.dismissedDupPairs),
        collections: collections,
        activity: Array.isArray(m.activity) ? m.activity : [],
        readerPrefs: normalizeReaderPrefs(m.readerPrefs)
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
      invalidateIndexCache();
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
            updatedAt: c.createdAt || Date.now(),
            lastExportedAt: 0
          };
        }
      });
      meta.schemaVersion = 2;
      metaChanged = true;
    }
    if (meta.schemaVersion < 3) {
      if (!isPlainObject(meta.wordMeta)) meta.wordMeta = {};
      if (!Array.isArray(meta.collections)) meta.collections = [];
      meta.schemaVersion = 3;
      metaChanged = true;
    }
    if (meta.schemaVersion < 4) {
      if (!isPlainObject(meta.charMeta)) meta.charMeta = {};
      meta.hmmCast = normalizeHmmCast(meta.hmmCast);
      meta.dismissedDupPairs = sanitizeDismissedDupPairs(meta.dismissedDupPairs);
      cards.forEach(function(c) {
        if (c && c.exported === true && isSafeKey(c.id)) {
          if (!hasOwn(meta.sceneMeta, c.id)) {
            meta.sceneMeta[c.id] = {
              title: (c.meaning || '').trim(),
              notes: '',
              archived: false,
              localOnly: false,
              updatedAt: c.createdAt || Date.now(),
              lastExportedAt: c.createdAt || Date.now()
            };
          } else if (!Number(meta.sceneMeta[c.id].lastExportedAt)) {
            meta.sceneMeta[c.id].lastExportedAt = Number(meta.sceneMeta[c.id].updatedAt || c.createdAt || Date.now());
          }
        }
      });
      meta.schemaVersion = 4;
      metaChanged = true;
    }
    if (meta.schemaVersion < 5) {
      meta.readerPrefs = normalizeReaderPrefs(meta.readerPrefs);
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
      : { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0, lastExportedAt: 0 };
  }

  function setSceneMeta(id, patch) {
    if (!isSafeKey(id)) return false;
    const meta = loadMeta();
    const cur = hasOwn(meta.sceneMeta, id)
      ? meta.sceneMeta[id]
      : { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0, lastExportedAt: 0 };
    const p = isPlainObject(patch) ? patch : {};
    const pKeys = Object.keys(p);
    const onlyExportTs = pKeys.length === 1 && pKeys[0] === 'lastExportedAt';
    const nextUpdatedAt = hasOwn(p, 'updatedAt')
      ? Number(p.updatedAt || 0)
      : (onlyExportTs ? Number(cur.updatedAt || 0) : Date.now());
    meta.sceneMeta[id] = Object.assign({}, cur, p, { updatedAt: nextUpdatedAt });
    if (!Number.isFinite(meta.sceneMeta[id].lastExportedAt)) meta.sceneMeta[id].lastExportedAt = 0;
    return saveMeta(meta);
  }

  function setScenesLastExportedAt(tsBySceneId) {
    if (!isPlainObject(tsBySceneId)) return false;
    const keys = Object.keys(tsBySceneId);
    if (!keys.length) return true;
    const meta = loadMeta();
    let changed = false;
    for (let i = 0; i < keys.length; i++) {
      const id = keys[i];
      if (!isSafeKey(id)) continue;
      const rawTs = tsBySceneId[id];
      const ts = (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs >= 0) ? rawTs : 0;
      const cur = hasOwn(meta.sceneMeta, id)
        ? meta.sceneMeta[id]
        : { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0, lastExportedAt: 0 };
      meta.sceneMeta[id] = Object.assign({}, cur, { lastExportedAt: ts });
      changed = true;
    }
    return changed ? saveMeta(meta) : true;
  }

  // ===== CHAR META =====
  function hasCharUserMeta(cm) {
    if (!cm) return false;
    const hmm = isPlainObject(cm.hmm) ? cm.hmm : {};
    return !!(
      (cm.keyword && cm.keyword.trim()) ||
      (cm.pinyin && cm.pinyin.trim()) ||
      (cm.notes && cm.notes.trim()) ||
      (cm.status && cm.status !== 'new') ||
      (Array.isArray(cm.components) && cm.components.length > 0) ||
      (hmm.actor && hmm.actor.trim()) ||
      (hmm.set && hmm.set.trim()) ||
      (hmm.room && hmm.room.trim()) ||
      (Array.isArray(hmm.props) && hmm.props.length > 0) ||
      (hmm.scene && hmm.scene.trim())
    );
  }

  function getCharMeta(ch) {
    const c = String(ch || '').trim();
    if (!isHanziChar(c)) return normalizeCharMetaEntry('', null);
    const meta = loadMeta();
    return normalizeCharMetaEntry(c, hasOwn(meta.charMeta, c) ? meta.charMeta[c] : null);
  }

  function setCharMeta(ch, patch) {
    const c = String(ch || '').trim();
    if (!isHanziChar(c) || !isSafeKey(c)) return false;
    const meta = loadMeta();
    const cur = normalizeCharMetaEntry(c, hasOwn(meta.charMeta, c) ? meta.charMeta[c] : null);
    const p = isPlainObject(patch) ? patch : {};
    const mergedHmm = Object.assign({}, cur.hmm, isPlainObject(p.hmm) ? p.hmm : {});
    const now = Date.now();
    const candidate = normalizeCharMetaEntry(c, Object.assign({}, cur, p, {
      char: c,
      hmm: mergedHmm,
      updatedAt: now
    }));
    const lexChanged = (candidate.keyword !== cur.keyword)
      || (candidate.pinyin !== cur.pinyin)
      || (JSON.stringify(candidate.hmm) !== JSON.stringify(cur.hmm));
    candidate.lexiconUpdatedAt = lexChanged ? now : (cur.lexiconUpdatedAt || 0);
    meta.charMeta[c] = candidate;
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

  function isAiTag(val) {
    return typeof val === 'string' && val.trim().toLowerCase() === 'ai';
  }

  function getEffectiveSourceType(card, sent) {
    if ((card && isAiTag(card.sourceType)) || (sent && isAiTag(sent.sourceType))) return 'ai';
    return 'native';
  }

  function isCardStudied(card) {
    return !(card && card.studied === false);
  }

  function normalizeExportedDecks(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const out = { reading: 0, listening: 0, speaking: 0 };
    for (let i = 0; i < EVILDEA_DECKS.length; i++) {
      const d = EVILDEA_DECKS[i];
      if (!hasOwn(src, d)) continue;
      const v = src[d];
      out[d] = (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : 0;
    }
    return out;
  }

  function normalizeTargetDecks(raw) {
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const out = [];
    const seen = new Set();
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (typeof item !== 'string') continue;
      const d = item.trim().toLowerCase();
      if (!VALID_DECK_SET.has(d) || seen.has(d)) continue;
      seen.add(d);
      out.push(d);
    }
    return out.length ? out : null;
  }

  function isLocalOnlyCard(card, sceneMetaMap) {
    if (!card) return false;
    if (hasOwn(card, '_localOnly')) return !!card._localOnly;
    if (card.localOnly === true) return true;
    if (!isSafeKey(card.id)) return false;
    if (sceneMetaMap) {
      return !!(hasOwn(sceneMetaMap, card.id) && sceneMetaMap[card.id] && sceneMetaMap[card.id].localOnly);
    }
    return isSceneLocalOnly(card);
  }

  function cardNeedsCloze(card) {
    if (!card) return true;
    if (isLocalOnlyCard(card, null)) return false;
    const td = normalizeTargetDecks(card.targetDecks);
    if (td && td.indexOf('speaking') === -1 && td.indexOf('legacy') === -1) return false;
    return true;
  }

  function cardAllowsDeck(card, deck) {
    const d = typeof deck === 'string' ? deck.trim().toLowerCase() : '';
    if (!VALID_DECK_SET.has(d)) return false;
    const td = card ? normalizeTargetDecks(card.targetDecks) : null;
    if (!td) return true;
    return td.indexOf(d) !== -1;
  }

  function isCardExportedForDeck(card, deck) {
    if (!card) return false;
    const d = typeof deck === 'string' ? deck.trim().toLowerCase() : '';
    if (d === 'legacy') return !!card.exported;
    if (!EVILDEA_DECK_SET.has(d)) return false;
    return normalizeExportedDecks(card.exportedDecks)[d] > 0;
  }

  function isCardFullyExportedForTargets(card, fallbackDecks) {
    if (!card) return false;
    const td = normalizeTargetDecks(card.targetDecks);
    const ed = normalizeExportedDecks(card.exportedDecks);
    if (td) {
      for (let i = 0; i < td.length; i++) {
        const d = td[i];
        if (d === 'legacy') {
          if (!card.exported) return false;
        } else if (!(ed[d] > 0)) {
          return false;
        }
      }
      return true;
    }
    if (card.exported === true) return true;
    var fb = normalizeTargetDecks(fallbackDecks);
    if (!fb) return false;
    if (fb.indexOf('legacy') !== -1) return false;
    var allSentsAi = Array.isArray(card.sentences) && card.sentences.length > 0 && card.sentences.every(function(s) {
      return s && isAiTag(s.sourceType);
    });
    var needSpeaking = !isAiTag(card.sourceType) && !allSentsAi;
    if (!(ed.reading > 0 && ed.listening > 0)) return false;
    if (needSpeaking && !(ed.speaking > 0)) return false;
    return true;
  }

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
  function buildScenesFromCards(cards, sceneMetaMap) {
    var list = Array.isArray(cards) ? cards : [];
    var sm = isPlainObject(sceneMetaMap) ? sceneMetaMap : {};
    return list.map(function(c) {
      var m = (isSafeKey(c.id) && hasOwn(sm, c.id)) ? sm[c.id] : {};
      return Object.assign({}, c, {
        _title: (m.title || c.meaning || '').trim() || (c.sentences && c.sentences[0] && c.sentences[0].plain ? c.sentences[0].plain.slice(0, 20) : 'Untitled Scene'),
        _notes: m.notes || '',
        _archived: !!m.archived,
        _localOnly: !!m.localOnly,
        _updatedAt: Number(m.updatedAt || c.createdAt || 0),
        _lastExportedAt: Number(m.lastExportedAt || 0)
      });
    }).sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  }

  function getScenes() {
    var cards = loadCardsSafe();
    var sm = loadMeta().sceneMeta;
    return buildScenesFromCards(cards, sm);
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

  function getCardTargetWords(card) {
    if (!card || typeof card.targetWord !== 'string') return [];
    const rawTokens = card.targetWord.replace(/\u001f/g, ' ').trim().split(/[\s,，、;；\/]+/);
    const out = [];
    const seen = new Set();
    for (let i = 0; i < rawTokens.length; i++) {
      const cleaned = rawTokens[i].replace(/^[\s.,!?;:，。！？；：、"'“”‘’()（）\[\]【】《》「」『』]+|[\s.,!?;:，。！？；：、"'“”‘’()（）\[\]【】《》「」『』]+$/g, '');
      if (!cleaned || !isSafeKey(cleaned) || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
    }
    return out;
  }

  function getEffectiveSentenceTargetWords(card, sent) {
    const out = [];
    const seen = new Set();
    const sWords = extractSentenceWords(sent);
    for (let i = 0; i < sWords.length; i++) {
      if (isSafeKey(sWords[i]) && !seen.has(sWords[i])) {
        seen.add(sWords[i]);
        out.push(sWords[i]);
      }
    }
    const cWords = getCardTargetWords(card);
    for (let j = 0; j < cWords.length; j++) {
      if (!seen.has(cWords[j])) {
        seen.add(cWords[j]);
        out.push(cWords[j]);
      }
    }
    return out;
  }

  function getStagedDeckCounts(cards, newOnly) {
    const counts = {
      reading: { ready: 0, aiBlocked: 0, missingCloze: 0, unstudied: 0 },
      listening: { ready: 0, aiBlocked: 0, missingCloze: 0, unstudied: 0 },
      speaking: { ready: 0, aiBlocked: 0, missingCloze: 0, unstudied: 0 },
      legacy: { ready: 0, aiBlocked: 0, missingCloze: 0, unstudied: 0 }
    };
    const list = Array.isArray(cards) ? cards : getScenes();
    const sm = Array.isArray(cards) ? loadMeta().sceneMeta : null;
    const onlyNew = !!newOnly;

    for (let ci = 0; ci < list.length; ci++) {
      const c = list[ci];
      if (!c || !isValidSceneId(c.id)) continue;
      const metaEntry = (sm && hasOwn(sm, c.id)) ? sm[c.id] : null;
      const archived = hasOwn(c, '_archived') ? !!c._archived : !!(metaEntry && metaEntry.archived);
      const localOnly = isLocalOnlyCard(c, sm);
      if (archived || localOnly) continue;

      const studied = isCardStudied(c);
      const sents = Array.isArray(c.sentences) ? c.sentences : [];
      const plainSents = sents.filter(function(s) { return s && typeof s.plain === 'string' && s.plain.trim(); });
      const cardIsAi = isAiTag(c.sourceType);

      for (let di = 0; di < VALID_DECKS.length; di++) {
        const deck = VALID_DECKS[di];
        if (!cardAllowsDeck(c, deck)) continue;
        if (onlyNew && isCardExportedForDeck(c, deck)) continue;
        if (!studied) {
          counts[deck].unstudied++;
          continue;
        }
        if (deck === 'reading' || deck === 'listening') {
          if (plainSents.length > 0) counts[deck].ready++;
        } else if (deck === 'speaking') {
          if (cardIsAi) {
            counts.speaking.aiBlocked++;
          } else {
            let hasNativeClozed = false;
            let hasAiSent = false;
            for (let si = 0; si < plainSents.length; si++) {
              const s = plainSents[si];
              if (getEffectiveSourceType(c, s) === 'ai') {
                hasAiSent = true;
              } else if (extractClozeOrdinals(s.ankiCloze || '').length > 0) {
                hasNativeClozed = true;
              }
            }
            if (hasAiSent) counts.speaking.aiBlocked++;
            if (hasNativeClozed) counts.speaking.ready++;
            else if (!hasAiSent) counts.speaking.missingCloze++;
          }
        } else {
          const allLegacyReady = sents.length > 0 && sents.every(function(s) {
            return s && typeof s.plain === 'string' && s.plain.trim() && extractClozeOrdinals(s.ankiCloze || '').length > 0;
          });
          if (allLegacyReady) counts.legacy.ready++;
          else counts.legacy.missingCloze++;
        }
      }
    }
    return counts;
  }

  function getAllSentences() {
    const out = [];
    getScenes().forEach(sc => {
      const cardTargetWord = typeof sc.targetWord === 'string' ? sc.targetWord : '';
      const exportedDecks = normalizeExportedDecks(sc.exportedDecks);
      const targetDecks = normalizeTargetDecks(sc.targetDecks);
      const studied = isCardStudied(sc);
      (sc.sentences || []).forEach((s, idx) => {
        const plain = s.plain || '';
        const pinyin = s.pinyin || autoPinyinSafe(plain);
        const effWords = getEffectiveSentenceTargetWords(sc, s);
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
          cardTargetWord: cardTargetWord,
          targetWords: effWords,
          effectiveTargetWords: effWords.slice(),
          targetPinyinHtml: s.targetPinyinHtml || '',
          hint: s.hint || '',
          frontHint: !!s.frontHint,
          charMode: !!s.charMode,
          sourceType: getEffectiveSourceType(sc, s),
          studied: studied,
          targetDecks: targetDecks ? targetDecks.slice() : null,
          exportedDecks: Object.assign({}, exportedDecks),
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
      updatedAt: now,
      lexiconUpdatedAt: (hasOwn(p, 'pinyin') && String(p.pinyin || '') !== cur.pinyin) || (hasOwn(p, 'meaning') && String(p.meaning || '') !== cur.meaning)
        ? now
        : (cur.lexiconUpdatedAt || 0)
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
    if (hasOwn(p, 'status') && (next.status === 'new' || next.status === 'learning')) {
      var curRp = normalizeReaderPrefs(meta.readerPrefs);
      var rawClean = String(rawWord || '').trim();
      var dropSet = new Set([hw]);
      if (rawClean) dropSet.add(rawClean);
      for (var dai = 0; dai < next.aliases.length; dai++) {
        dropSet.add(next.aliases[dai]);
      }
      var nextKnown = curRp.knownWords.filter(function(tok) { return !dropSet.has(tok); });
      if (nextKnown.length !== curRp.knownWords.length) {
        curRp.knownWords = nextKnown;
        meta.readerPrefs = curRp;
      }
    }
    breakAliasCycles(meta.wordMeta);
    return saveMeta(meta);
  }

  // ===== READER PREFS & KNOWN SET (SCHEMA v5) =====
  function getReaderPrefs() {
    var meta = loadMeta();
    return cloneReaderPrefs(meta.readerPrefs);
  }

  function setReaderPrefs(patch) {
    var meta = loadMeta();
    var cur = normalizeReaderPrefs(meta.readerPrefs);
    var p = isPlainObject(patch) ? patch : {};
    var next = normalizeReaderPrefs({
      baselineTier: hasOwn(p, 'baselineTier') ? p.baselineTier : cur.baselineTier,
      knownWords: hasOwn(p, 'knownWords') ? p.knownWords : cur.knownWords,
      ignoredTokens: hasOwn(p, 'ignoredTokens') ? p.ignoredTokens : cur.ignoredTokens
    });
    meta.readerPrefs = next;
    return saveMeta(meta) ? cloneReaderPrefs(next) : cloneReaderPrefs(cur);
  }

  function getReaderKnownSet(freqApi) {
    var meta = loadMeta();
    var rp = normalizeReaderPrefs(meta.readerPrefs);
    var known = new Set();

    if (rp.baselineTier !== 'off' && freqApi && typeof freqApi.getTierSet === 'function') {
      try {
        var tierSet = freqApi.getTierSet(rp.baselineTier);
        if (tierSet && typeof tierSet.forEach === 'function') {
          tierSet.forEach(function(tok) {
            if (typeof tok === 'string') {
              var clean = tok.trim();
              if (clean) known.add(clean);
            }
          });
        } else if (Array.isArray(tierSet)) {
          for (var ti = 0; ti < tierSet.length; ti++) {
            if (typeof tierSet[ti] === 'string') {
              var tClean = tierSet[ti].trim();
              if (tClean) known.add(tClean);
            }
          }
        }
      } catch (e) {}
    }

    for (var ki = 0; ki < rp.knownWords.length; ki++) {
      known.add(rp.knownWords[ki]);
    }
    for (var ii = 0; ii < rp.ignoredTokens.length; ii++) {
      known.add(rp.ignoredTokens[ii]);
    }

    var hws = Object.keys(meta.wordMeta);
    for (var wi = 0; wi < hws.length; wi++) {
      var hw = hws[wi];
      if (!isSafeKey(hw) || !hasOwn(meta.wordMeta, hw)) continue;
      var wm = meta.wordMeta[hw];
      if (!wm) continue;
      if (wm.status === 'familiar' || wm.status === 'known') {
        known.add(hw);
        if (Array.isArray(wm.aliases)) {
          for (var ai = 0; ai < wm.aliases.length; ai++) {
            if (typeof wm.aliases[ai] === 'string' && wm.aliases[ai]) known.add(wm.aliases[ai]);
          }
        }
      }
    }

    // Explicit wordMeta 'new' or 'learning' always overrides readerPrefs.knownWords and baseline
    for (var di = 0; di < hws.length; di++) {
      var dhw = hws[di];
      if (!isSafeKey(dhw) || !hasOwn(meta.wordMeta, dhw)) continue;
      var dwm = meta.wordMeta[dhw];
      if (!dwm) continue;
      if (dwm.status === 'new' || dwm.status === 'learning') {
        known.delete(dhw);
        if (Array.isArray(dwm.aliases)) {
          for (var dai = 0; dai < dwm.aliases.length; dai++) {
            if (typeof dwm.aliases[dai] === 'string' && dwm.aliases[dai]) known.delete(dwm.aliases[dai]);
          }
        }
      }
    }

    return known;
  }

  function sanitizeSingleReaderToken(token, bmpOnly) {
    if (typeof token !== 'string') return '';
    var s = token.trim();
    if (!s || s.length > 100 || !isSafeKey(s)) return '';
    if (/[\u0000-\u001f\u007f]/.test(s)) return '';
    if (bmpOnly && /[\uD800-\uDFFF]/.test(s)) return '';
    return s;
  }

  function markReaderTokenKnown(token) {
    var rawTok = sanitizeSingleReaderToken(token, true);
    if (!rawTok) {
      return { ok: false, mode: 'readerPrefs', key: '', prevStatus: '', existedInMeta: false, wasInReaderKnown: false };
    }
    var meta = loadMeta();
    var aliasMap = buildAliasMap(meta.wordMeta);
    var hw = resolveFromAliasMap(rawTok, aliasMap);
    var rp = normalizeReaderPrefs(meta.readerPrefs);
    var wasInReaderKnown = rp.knownWords.indexOf(rawTok) !== -1 || rp.knownWords.indexOf(hw) !== -1;
    var existedInMeta = hasOwn(meta.wordMeta, hw);
    var inWordsIndex = false;
    if (!existedInMeta) {
      var words = getWordsIndex({ includeArchived: true });
      for (var i = 0; i < words.length; i++) {
        if (words[i] && words[i].headword === hw) {
          inWordsIndex = true;
          break;
        }
      }
    }

    if (existedInMeta || inWordsIndex) {
      var prevStatus = existedInMeta ? normalizeWordMetaEntry(hw, meta.wordMeta[hw]).status : 'new';
      var ok = setWordMeta(hw, { status: 'known' });
      if (ok && wasInReaderKnown) {
        var freshMeta = loadMeta();
        var freshRp = normalizeReaderPrefs(freshMeta.readerPrefs);
        var nextKnown = freshRp.knownWords.filter(function(t) { return t !== hw && t !== rawTok; });
        if (nextKnown.length !== freshRp.knownWords.length) {
          freshRp.knownWords = nextKnown;
          freshMeta.readerPrefs = freshRp;
          ok = saveMeta(freshMeta);
        }
      }
      return {
        ok: !!ok,
        mode: 'wordMeta',
        key: hw,
        prevStatus: prevStatus,
        existedInMeta: existedInMeta,
        wasInReaderKnown: wasInReaderKnown
      };
    }

    var saved = true;
    if (rp.knownWords.indexOf(rawTok) === -1) {
      if (rp.knownWords.length >= MAX_READER_KNOWN) {
        return {
          ok: false,
          mode: 'readerPrefs',
          key: rawTok,
          prevStatus: '',
          existedInMeta: false,
          wasInReaderKnown: wasInReaderKnown
        };
      }
      rp.knownWords.push(rawTok);
      meta.readerPrefs = rp;
      saved = saveMeta(meta);
    }
    return {
      ok: !!saved,
      mode: 'readerPrefs',
      key: rawTok,
      prevStatus: '',
      existedInMeta: false,
      wasInReaderKnown: wasInReaderKnown
    };
  }

  function unmarkReaderTokenKnown(token, undoSnap) {
    var rawTok = sanitizeSingleReaderToken(token, false);
    if (undoSnap && isPlainObject(undoSnap)) {
      var snapKey = sanitizeSingleReaderToken(typeof undoSnap.key === 'string' ? undoSnap.key : rawTok, false);
      if (!snapKey) return false;
      if (undoSnap.mode === 'wordMeta') {
        if (undoSnap.existedInMeta) {
          var prevSt = WORD_STATUSES.indexOf(undoSnap.prevStatus) !== -1 ? undoSnap.prevStatus : 'new';
          var restoredOk = setWordMeta(snapKey, { status: prevSt });
          if (restoredOk && undoSnap.wasInReaderKnown && prevSt !== 'new' && prevSt !== 'learning') {
            var mAfter = loadMeta();
            var rpAfter = normalizeReaderPrefs(mAfter.readerPrefs);
            var addKey = sanitizeSingleReaderToken(rawTok || snapKey, true);
            if (addKey && rpAfter.knownWords.indexOf(addKey) === -1 && rpAfter.knownWords.length < MAX_READER_KNOWN) {
              rpAfter.knownWords.push(addKey);
              mAfter.readerPrefs = rpAfter;
              restoredOk = saveMeta(mAfter);
            }
          }
          return !!restoredOk;
        }
        var mDel = loadMeta();
        var changedDel = false;
        if (hasOwn(mDel.wordMeta, snapKey)) {
          var entry = normalizeWordMetaEntry(snapKey, mDel.wordMeta[snapKey]);
          var hasOther = !!(
            (entry.pinyin && entry.pinyin.trim()) ||
            (entry.meaning && entry.meaning.trim()) ||
            (entry.notes && entry.notes.trim()) ||
            (entry.aliases && entry.aliases.length > 0) ||
            (entry.mergedSnapshots && Object.keys(entry.mergedSnapshots).length > 0)
          );
          if (hasOther) {
            entry.status = 'new';
            entry.updatedAt = Date.now();
            mDel.wordMeta[snapKey] = entry;
          } else {
            delete mDel.wordMeta[snapKey];
          }
          changedDel = true;
        }
        if (undoSnap.wasInReaderKnown && (!hasOwn(mDel.wordMeta, snapKey))) {
          var rpDel = normalizeReaderPrefs(mDel.readerPrefs);
          var restoreTok = sanitizeSingleReaderToken(rawTok || snapKey, true);
          if (restoreTok && rpDel.knownWords.indexOf(restoreTok) === -1 && rpDel.knownWords.length < MAX_READER_KNOWN) {
            rpDel.knownWords.push(restoreTok);
            mDel.readerPrefs = rpDel;
            changedDel = true;
          }
        }
        return changedDel ? saveMeta(mDel) : true;
      }

      if (undoSnap.wasInReaderKnown) return true;
      var mRp = loadMeta();
      var rpCur = normalizeReaderPrefs(mRp.readerPrefs);
      var filtered = rpCur.knownWords.filter(function(t) { return t !== snapKey && t !== rawTok; });
      if (filtered.length === rpCur.knownWords.length) return true;
      rpCur.knownWords = filtered;
      mRp.readerPrefs = rpCur;
      return saveMeta(mRp);
    }

    if (!rawTok) return false;
    var meta = loadMeta();
    var hw = resolveHeadword(rawTok, meta);
    var rp = normalizeReaderPrefs(meta.readerPrefs);
    var nextKnown = rp.knownWords.filter(function(t) { return t !== rawTok && t !== hw; });
    var changed = false;
    if (nextKnown.length !== rp.knownWords.length) {
      rp.knownWords = nextKnown;
      meta.readerPrefs = rp;
      changed = true;
    }
    var savedMeta = changed ? saveMeta(meta) : true;
    if (hw && hasOwn(meta.wordMeta, hw) && meta.wordMeta[hw].status === 'known') {
      return setWordMeta(hw, { status: 'new' });
    }
    return savedMeta;
  }

  function markReaderTokenIgnored(token) {
    var clean = sanitizeSingleReaderToken(token, false);
    if (!clean) return false;
    var meta = loadMeta();
    var rp = normalizeReaderPrefs(meta.readerPrefs);
    if (rp.ignoredTokens.indexOf(clean) !== -1) return true;
    if (rp.ignoredTokens.length >= MAX_READER_IGNORED) return false;
    rp.ignoredTokens.push(clean);
    meta.readerPrefs = rp;
    return saveMeta(meta);
  }

  function unmarkReaderTokenIgnored(token) {
    var clean = sanitizeSingleReaderToken(token, false);
    if (!clean) return false;
    var meta = loadMeta();
    var rp = normalizeReaderPrefs(meta.readerPrefs);
    var nextIgn = rp.ignoredTokens.filter(function(t) { return t !== clean; });
    if (nextIgn.length === rp.ignoredTokens.length) return true;
    rp.ignoredTokens = nextIgn;
    meta.readerPrefs = rp;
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

  function getCacheSnapshot() {
    let cardsRaw = '';
    let metaRaw = '';
    try {
      cardsRaw = global.localStorage.getItem('dragonmine_cards_v1') || '';
      metaRaw = global.localStorage.getItem(META_KEY) || '';
    } catch (e) {}
    return { rev: _storeRev, cardsRaw: cardsRaw, metaRaw: metaRaw };
  }

  function ensureFreshCache() {
    const snap = getCacheSnapshot();
    if (_indexCache.rev !== snap.rev || _indexCache.cardsRaw !== snap.cardsRaw || _indexCache.metaRaw !== snap.metaRaw) {
      _indexCache.rev = snap.rev;
      _indexCache.cardsRaw = snap.cardsRaw;
      _indexCache.metaRaw = snap.metaRaw;
      _indexCache.wordsActive = null;
      _indexCache.wordsAll = null;
      _indexCache.charsActive = null;
      _indexCache.charsAll = null;
      _indexCache.lexiconPhrases = null;
    }
  }

  function buildLexiconPhraseMapFrom(meta, cards, aliasMap) {
    const phraseMap = new Map();
    const wmMap = (meta && isPlainObject(meta.wordMeta)) ? meta.wordMeta : {};
    const aMap = aliasMap || buildAliasMap(wmMap);

    function addForm(form, customPy) {
      const clean = String(form || '').trim();
      if (!clean) return;
      const chars = Array.from(clean);
      if (chars.length < 2 || chars.length > 6) return;
      for (let i = 0; i < chars.length; i++) {
        if (!isHanziChar(chars[i])) return;
      }
      const py = String(customPy || '').trim();
      if (!phraseMap.has(clean) || (py && !phraseMap.get(clean))) {
        phraseMap.set(clean, py);
      }
    }

    Object.keys(wmMap).forEach(function(hw) {
      if (!isSafeKey(hw) || !hasOwn(wmMap, hw)) return;
      const wm = wmMap[hw];
      const py = (wm && typeof wm.pinyin === 'string') ? wm.pinyin.trim() : '';
      addForm(hw, py);
      if (wm && Array.isArray(wm.aliases)) {
        wm.aliases.forEach(function(a) { addForm(a, py); });
      }
    });

    const cardList = Array.isArray(cards) ? cards : [];
    cardList.forEach(function(c) {
      if (!c) return;
      getCardTargetWords(c).forEach(function(tok) {
        const hw = resolveFromAliasMap(tok, aMap);
        const py = (isSafeKey(hw) && hasOwn(wmMap, hw) && typeof wmMap[hw].pinyin === 'string')
          ? wmMap[hw].pinyin.trim()
          : '';
        addForm(tok, py);
        addForm(hw, py);
      });
      if (!Array.isArray(c.sentences)) return;
      c.sentences.forEach(function(s) {
        extractSentenceWords(s).forEach(function(tok) {
          const hw = resolveFromAliasMap(tok, aMap);
          const py = (isSafeKey(hw) && hasOwn(wmMap, hw) && typeof wmMap[hw].pinyin === 'string')
            ? wmMap[hw].pinyin.trim()
            : '';
          addForm(tok, py);
          addForm(hw, py);
        });
      });
    });

    return phraseMap;
  }

  function getLexiconPhraseMap() {
    if (_activeLexiconPhrases) return _activeLexiconPhrases;
    ensureFreshCache();
    if (_indexCache.lexiconPhrases) return _indexCache.lexiconPhrases;
    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const cards = loadCardsSafe();
    const phraseMap = buildLexiconPhraseMapFrom(meta, cards, aliasMap);
    _indexCache.lexiconPhrases = phraseMap;
    return phraseMap;
  }

  function segmentSentenceTokens(plain, lexiconPhrasesOpt) {
    const txt = String(plain || '');
    if (!txt) return [];
    const lexPhrases = lexiconPhrasesOpt || _activeLexiconPhrases || getLexiconPhraseMap();
    if (typeof global.segmentChinese === 'function') {
      var prevActive = _activeLexiconPhrases;
      _activeLexiconPhrases = lexPhrases;
      try {
        return global.segmentChinese(txt, lexPhrases) || [];
      } catch (e) {
      } finally {
        _activeLexiconPhrases = prevActive;
      }
    }
    const chars = Array.from(txt);
    const phrases = (global.PINYIN_PHRASES && isPlainObject(global.PINYIN_PHRASES)) ? global.PINYIN_PHRASES : null;
    const out = [];
    let i = 0;
    while (i < chars.length) {
      const ch = chars[i];
      if (isHanziChar(ch)) {
        let matched = false;
        for (var len = 6; len >= 2; len--) {
          if (i + len <= chars.length) {
            const sub = chars.slice(i, i + len).join('');
            if ((phrases && hasOwn(phrases, sub)) || (lexPhrases && lexPhrases.has(sub))) {
              out.push({ text: sub, py: '', isHz: true });
              i += len;
              matched = true;
              break;
            }
          }
        }
        if (!matched) {
          out.push({ text: ch, py: '', isHz: true });
          i++;
        }
      } else if (/[A-Za-z0-9]/.test(ch)) {
        let j = i + 1;
        while (j < chars.length && /[A-Za-z0-9]/.test(chars[j])) j++;
        out.push({ text: chars.slice(i, j).join(''), py: '', isHz: false, isWord: true });
        i = j;
      } else {
        out.push({ text: ch, py: '', isHz: false, isWord: false });
        i++;
      }
    }
    return out;
  }

  function isCharFamiliar(ch, charMeta, wordStatusMap) {
    if (isSafeKey(ch) && hasOwn(charMeta, ch)) {
      const st = charMeta[ch].status;
      if (st === 'familiar' || st === 'known') return true;
    }
    if (wordStatusMap.has(ch)) {
      const wst = wordStatusMap.get(ch);
      if (wst === 'familiar' || wst === 'known') return true;
    }
    return false;
  }

  function getWordsIndex(opts) {
    opts = opts || {};
    const includeArchived = !!opts.includeArchived;
    ensureFreshCache();
    const cached = includeArchived ? _indexCache.wordsAll : _indexCache.wordsActive;
    if (cached) return cached.slice();

    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const cards = loadCardsSafe();
    const scenes = buildScenesFromCards(cards, meta.sceneMeta);
    const lexPhrases = _indexCache.lexiconPhrases || buildLexiconPhraseMapFrom(meta, cards, aliasMap);
    _indexCache.lexiconPhrases = lexPhrases;
    return getWordsIndexInternal(includeArchived, meta, scenes, aliasMap, lexPhrases);
  }

  function getWordsIndexInternal(includeArchived, meta, scenes, aliasMap, lexPhrases) {
    var prevActiveLex = _activeLexiconPhrases;
    _activeLexiconPhrases = lexPhrases;
    try {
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
          ambientCount: 0,
          ambientSceneCount: 0,
          ambientSentences: [],
          charCoverage: { total: 0, familiar: 0 },
          firstSeen: wm.createdAt || 0,
          lastSeen: 0,
          lexiconUpdatedAt: wm.lexiconUpdatedAt || 0,
          _sentIds: new Set(),
          _sceneIds: new Set(),
          _ambientSentIds: new Set(),
          _ambientSceneIds: new Set(),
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
      const cardTargets = getCardTargetWords(sc);
      const cardMatchedBySent = new Set();
      const sents = sc.sentences || [];
      sents.forEach(function(s, sIdx) {
        const tokens = extractSentenceWords(s);
        if (!tokens.length) return;
        const sentId = s.id || (sc.id + '_s' + sIdx);
        const sentKey = sc.id + ':' + sentId;
        const touched = new Set();
        tokens.forEach(function(tok) {
          const hw = resolveFromAliasMap(tok, aliasMap);
          if (!isSafeKey(hw) || touched.has(hw)) return;
          touched.add(hw);
          cardMatchedBySent.add(hw);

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
              sourceType: getEffectiveSourceType(sc, s),
              exportedDecks: normalizeExportedDecks(sc.exportedDecks),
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

      // Reading Pack fallback: count +1 once per card when matched only via card.targetWord
      if (cardTargets.length > 0) {
        const cardTouched = new Set();
        const ts = sc.createdAt || 0;
        const firstPlainSent = sents.find(function(x) { return x && x.plain; }) || sents[0] || null;
        const sampleMean = (sc.meaning || (firstPlainSent && firstPlainSent.hint) || '').trim();
        const sampleText = (firstPlainSent && firstPlainSent.plain) ? firstPlainSent.plain : '';
        cardTargets.forEach(function(tok) {
          const hw = resolveFromAliasMap(tok, aliasMap);
          if (!isSafeKey(hw) || cardTouched.has(hw)) return;
          cardTouched.add(hw);

          const entry = ensure(hw);
          const alreadyCountedInCard = cardMatchedBySent.has(hw);
          if (sc._archived && !includeArchived) {
            if (!alreadyCountedInCard) entry.archivedEncounterCount++;
            return;
          }
          if (!alreadyCountedInCard) {
            entry.encounterCount++;
            if (ts > 0 && (!entry.firstSeen || ts < entry.firstSeen)) entry.firstSeen = ts;
            if (ts >= entry.lastSeen) {
              entry.lastSeen = ts;
              if (sampleMean) entry.sampleMeaning = sampleMean;
              if (sampleText) entry.samplePlain = sampleText;
            } else {
              if (!entry.sampleMeaning && sampleMean) entry.sampleMeaning = sampleMean;
              if (!entry.samplePlain && sampleText) entry.samplePlain = sampleText;
            }
          }
          sents.forEach(function(s, sIdx) {
            if (!s) return;
            const sentId = s.id || (sc.id + '_s' + sIdx);
            const sentKey = sc.id + ':' + sentId;
            if (entry._sentIds.has(sentKey)) return;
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
              sourceType: getEffectiveSourceType(sc, s),
              exportedDecks: normalizeExportedDecks(sc.exportedDecks),
              exported: !!sc.exported,
              localOnly: sc._localOnly,
              archived: sc._archived,
              createdAt: ts
            });
          });
          if (!entry._sceneIds.has(sc.id)) {
            entry._sceneIds.add(sc.id);
            entry.relatedScenes.push(sceneById.get(sc.id));
          }
        });
      }
    });

    // Segmented ambient encounters (token-matched only, never raw .includes, excluding clozed scenes)
    scenes.forEach(function(sc) {
      if (sc._archived && !includeArchived) return;
      const ts = sc.createdAt || 0;
      (sc.sentences || []).forEach(function(s, sIdx) {
        if (!s || !s.plain) return;
        const sentId = s.id || (sc.id + '_s' + sIdx);
        const sentKey = sc.id + ':' + sentId;
        const segs = segmentSentenceTokens(s.plain, lexPhrases);
        if (!segs.length) return;
        var sPy = null;
        var sPyHtml = null;
        for (let ti = 0; ti < segs.length; ti++) {
          const tok = segs[ti];
          if (!tok || !tok.isHz || !tok.text) continue;
          const hw = resolveFromAliasMap(tok.text, aliasMap);
          if (!map.has(hw)) continue;
          const entry = map.get(hw);
          if (entry._sceneIds.has(sc.id) || entry._ambientSentIds.has(sentKey)) continue;
          if (sPy === null) {
            sPy = s.pinyin || autoPinyinSafe(s.plain || '');
            sPyHtml = s.pinyinHtml || colorPinyinSafe(sPy, null);
          }
          entry._ambientSentIds.add(sentKey);
          entry._ambientSceneIds.add(sc.id);
          entry.ambientCount++;
          entry.ambientSentences.push({
            sentenceId: sentId,
            sceneId: sc.id,
            sceneTitle: sc._title,
            matchedForm: tok.text,
            plain: s.plain || '',
            pinyin: sPy,
            pinyinHtml: sPyHtml,
            hint: s.hint || '',
            createdAt: ts
          });
        }
      });
    });

    const wordStatusMap = new Map();
    map.forEach(function(entry) { wordStatusMap.set(entry.headword, entry.status); });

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
      entry.ambientSentences.sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      entry.ambientSceneCount = entry._ambientSceneIds.size;
      const uniqChars = Array.from(new Set(Array.from(entry.headword).filter(isHanziChar)));
      let famCount = 0;
      for (let ci = 0; ci < uniqChars.length; ci++) {
        if (isCharFamiliar(uniqChars[ci], meta.charMeta, wordStatusMap)) famCount++;
      }
      entry.charCoverage = { total: uniqChars.length, familiar: famCount };
      delete entry._sentIds;
      delete entry._sceneIds;
      delete entry._ambientSentIds;
      delete entry._ambientSceneIds;
      out.push(entry);
    });

    out.sort(function(a, b) { return (b.lastSeen || 0) - (a.lastSeen || 0) || a.headword.localeCompare(b.headword); });
    if (includeArchived) _indexCache.wordsAll = out;
    else _indexCache.wordsActive = out;
    return out.slice();
    } finally {
      _activeLexiconPhrases = prevActiveLex;
    }
  }

  function getCharIndex(opts) {
    opts = opts || {};
    const includeArchived = !!opts.includeArchived;
    ensureFreshCache();
    const cached = includeArchived ? _indexCache.charsAll : _indexCache.charsActive;
    if (cached) return cached.slice();

    const meta = loadMeta();
    const cards = loadCardsSafe();
    const scenes = buildScenesFromCards(cards, meta.sceneMeta);
    const cachedWords = includeArchived ? _indexCache.wordsAll : _indexCache.wordsActive;
    const lexPhrases = _indexCache.lexiconPhrases || buildLexiconPhraseMapFrom(meta, cards, buildAliasMap(meta.wordMeta));
    _indexCache.lexiconPhrases = lexPhrases;
    var prevActiveLex = _activeLexiconPhrases;
    _activeLexiconPhrases = lexPhrases;
    try {
    var words;
    if (cachedWords) {
      words = cachedWords.slice();
    } else {
      const aliasMap = buildAliasMap(meta.wordMeta);
      words = getWordsIndexInternal(includeArchived, meta, scenes, aliasMap, lexPhrases);
    }
    const pinyinDict = (global.PINYIN_CHARS && isPlainObject(global.PINYIN_CHARS)) ? global.PINYIN_CHARS : {};
    const map = new Map();

    function ensureChar(ch) {
      if (!map.has(ch)) {
        const cm = normalizeCharMetaEntry(ch, hasOwn(meta.charMeta, ch) ? meta.charMeta[ch] : null);
        map.set(ch, {
          char: ch,
          status: cm.status,
          customPinyin: cm.pinyin,
          pinyin: '',
          pinyinHtml: '',
          keyword: cm.keyword,
          notes: cm.notes,
          components: cm.components.slice(),
          hmm: {
            actor: cm.hmm.actor,
            set: cm.hmm.set,
            room: cm.hmm.room,
            props: cm.hmm.props.slice(),
            scene: cm.hmm.scene
          },
          hasHmm: !!(cm.hmm.actor || cm.hmm.set || cm.hmm.room || cm.hmm.props.length || cm.hmm.scene),
          words: [],
          wordCount: 0,
          _wordSceneIds: new Set(),
          _wordSyl: '',
          ambientSentences: [],
          updatedAt: cm.updatedAt || 0,
          hasUserMeta: hasCharUserMeta(cm)
        });
      }
      return map.get(ch);
    }

    Object.keys(meta.charMeta).forEach(function(ch) {
      if (isHanziChar(ch)) ensureChar(ch);
    });

    words.forEach(function(w) {
      const hzChars = Array.from(w.headword).filter(isHanziChar);
      const syls = (w.pinyin || '').trim().split(/\s+/).filter(Boolean);
      const aligned = syls.length === hzChars.length;
      const seenInWord = new Set();
      hzChars.forEach(function(ch, idx) {
        const ce = ensureChar(ch);
        if (!ce._wordSyl && aligned && syls[idx]) ce._wordSyl = syls[idx];
        if (!seenInWord.has(ch)) {
          seenInWord.add(ch);
          ce.words.push(w);
        }
        (w.relatedScenes || []).forEach(function(sc) {
          if (sc && sc.id) ce._wordSceneIds.add(sc.id);
        });
      });
    });

    // Collect ambient sentences per char from scenes not already linked via words
    scenes.forEach(function(sc) {
      if (sc._archived && !includeArchived) return;
      const ts = sc.createdAt || 0;
      (sc.sentences || []).forEach(function(s, sIdx) {
        if (!s || !s.plain) return;
        const sentId = s.id || (sc.id + '_s' + sIdx);
        const sChars = Array.from(new Set(Array.from(s.plain).filter(isHanziChar)));
        var sPy = null;
        var sPyHtml = null;
        sChars.forEach(function(ch) {
          if (!map.has(ch)) return;
          const ce = map.get(ch);
          if (ce._wordSceneIds.has(sc.id)) return;
          if (sPy === null) {
            sPy = s.pinyin || autoPinyinSafe(s.plain || '');
            sPyHtml = s.pinyinHtml || colorPinyinSafe(sPy, null);
          }
          ce.ambientSentences.push({
            sentenceId: sentId,
            sceneId: sc.id,
            sceneTitle: sc._title,
            plain: s.plain || '',
            pinyin: sPy,
            pinyinHtml: sPyHtml,
            hint: s.hint || '',
            createdAt: ts
          });
        });
      });
    });

    const out = [];
    map.forEach(function(ce) {
      if (!ce.words.length && !ce.hasUserMeta) return;
      const py = (ce.customPinyin || '').trim() || ce._wordSyl || (hasOwn(pinyinDict, ce.char) ? String(pinyinDict[ce.char] || '') : '');
      ce.pinyin = py;
      ce.pinyinHtml = py ? colorPinyinSafe(py, null) : '';
      ce.words.sort(function(a, b) {
        const ra = STATUS_RANK[a.status] !== undefined ? STATUS_RANK[a.status] : 0;
        const rb = STATUS_RANK[b.status] !== undefined ? STATUS_RANK[b.status] : 0;
        return (ra - rb) || (b.encounterCount - a.encounterCount) || a.headword.localeCompare(b.headword);
      });
      ce.wordCount = ce.words.length;
      ce.ambientSentences.sort(function(a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      if (ce.ambientSentences.length > 30) ce.ambientSentences = ce.ambientSentences.slice(0, 30);
      delete ce._wordSceneIds;
      delete ce._wordSyl;
      out.push(ce);
    });

    out.sort(function(a, b) { return (b.wordCount - a.wordCount) || a.char.localeCompare(b.char); });
    if (includeArchived) _indexCache.charsAll = out;
    else _indexCache.charsActive = out;
    return out.slice();
    } finally {
      _activeLexiconPhrases = prevActiveLex;
    }
  }

  // ===== DUPLICATE DETECTION & REVERSIBLE MERGE / UNMERGE =====
  function normHanziKey(w) {
    return String(w || '').replace(/[\s.,!?;:，。！？；：、"'“”‘’·•\-—_（）()\[\]【】]/g, '').toLowerCase();
  }

  function isDuplicateDismissed(a, b, metaOpt) {
    const key = canonicalDupPairKey(a, b);
    if (!key) return false;
    const meta = metaOpt || loadMeta();
    return Array.isArray(meta.dismissedDupPairs) && meta.dismissedDupPairs.indexOf(key) !== -1;
  }

  function dismissDuplicatePair(a, b) {
    const key = canonicalDupPairKey(a, b);
    if (!key) return false;
    const meta = loadMeta();
    const list = sanitizeDismissedDupPairs(meta.dismissedDupPairs);
    if (list.indexOf(key) === -1) {
      if (list.length >= 500) list.shift();
      list.push(key);
      meta.dismissedDupPairs = list;
      meta.activity.unshift({ text: 'Dismissed duplicate pair "' + key.replace('|', ' / ') + '"', ts: Date.now() });
      meta.activity = meta.activity.slice(0, 20);
      return saveMeta(meta);
    }
    return true;
  }

  function undismissDuplicatePair(a, b) {
    const key = canonicalDupPairKey(a, b);
    if (!key) return false;
    const meta = loadMeta();
    const before = (meta.dismissedDupPairs || []).length;
    meta.dismissedDupPairs = sanitizeDismissedDupPairs((meta.dismissedDupPairs || []).filter(function(k) { return k !== key; }));
    if (meta.dismissedDupPairs.length !== before) return saveMeta(meta);
    return true;
  }

  function pushBucket(map, key, idx) {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(idx);
  }

  function detectWordDuplicates(wordsList) {
    const list = Array.isArray(wordsList) ? wordsList : getWordsIndex();
    const meta = loadMeta();
    const dismissed = new Set(Array.isArray(meta.dismissedDupPairs) ? meta.dismissedDupPairs : []);
    const byWord = new Map();
    const pairs = [];
    const seenPairs = new Set();
    const MAX_BUCKET = 40;

    function addCandidate(idxA, idxB, reason, kind) {
      if (idxA === idxB) return;
      const w1 = list[idxA].headword;
      const w2 = list[idxB].headword;
      const key = canonicalDupPairKey(w1, w2);
      if (!key || dismissed.has(key) || seenPairs.has(key)) return;
      seenPairs.add(key);
      const effKind = kind || 'typo';
      if (!byWord.has(w1)) byWord.set(w1, []);
      if (!byWord.has(w2)) byWord.set(w2, []);
      byWord.get(w1).push({ word: w2, reason: reason, kind: effKind });
      byWord.get(w2).push({ word: w1, reason: reason, kind: effKind });
      pairs.push({ a: w1, b: w2, reason: reason, kind: effKind });
    }

    const keys = new Array(list.length);
    const lens = new Array(list.length);
    const byNorm = new Map();
    const byErhua = new Map();
    const byWildcard = new Map();
    const byNumPy = new Map();
    const byPlainPy = new Map();

    for (let i = 0; i < list.length; i++) {
      const A = list[i];
      const aKey = normHanziKey(A.headword);
      const aChars = Array.from(aKey);
      const aLen = aChars.length;
      keys[i] = aKey;
      lens[i] = aLen;
      if (!aKey) continue;

      pushBucket(byNorm, aKey, i);
      const noEr = aLen >= 2 ? aKey.replace(/儿$/, '') : aKey;
      if (noEr && noEr.length >= 1) pushBucket(byErhua, noEr, i);

      // 1-char substitution wildcard masks catch OCR typos (e.g. 着急 / 着及)
      if (aLen >= 2 && aLen <= 6 && aChars.every(isHanziChar)) {
        for (let k = 0; k < aLen; k++) {
          const mask = aChars.slice(0, k).join('') + '*' + aChars.slice(k + 1).join('');
          pushBucket(byWildcard, mask, i);
        }
      }

      const sylSpaced = (A.pinyinSearch && A.pinyinSearch.plainSpaced) ? A.pinyinSearch.plainSpaced : '';
      const sylCount = sylSpaced ? sylSpaced.split(/\s+/).filter(Boolean).length : 0;
      if (sylCount >= 2) {
        if (A.pinyinSearch && A.pinyinSearch.numSpaced) pushBucket(byNumPy, A.pinyinSearch.numSpaced, i);
        if (A.pinyinPlain) pushBucket(byPlainPy, A.pinyinPlain, i);
      }
    }

    function connectBucketMap(bMap, reasonFn, kind) {
      bMap.forEach(function(indices) {
        if (indices.length < 2 || indices.length > MAX_BUCKET) return;
        for (let i = 0; i < indices.length; i++) {
          for (let j = i + 1; j < indices.length; j++) {
            addCandidate(indices[i], indices[j], reasonFn(list[indices[i]], list[indices[j]]), kind);
          }
        }
      });
    }

    // Priority order ensures strongest reason wins per unique pair
    connectBucketMap(byNorm, function() { return 'Same normalized text'; }, 'typo');
    connectBucketMap(byErhua, function() { return 'Erhua variant'; }, 'typo');
    connectBucketMap(byWildcard, function() { return 'Likely typo / variant'; }, 'typo');
    connectBucketMap(byNumPy, function(A) { return 'Homophone (' + (A.pinyin || '') + ')'; }, 'homophone');
    connectBucketMap(byPlainPy, function(A) { return 'Same Pinyin (' + (A.pinyin || '') + ')'; }, 'homophone');

    // Bounded substring containment lookup via byNorm hash map (O(N * L^2))
    for (let i = 0; i < list.length; i++) {
      const aKey = keys[i];
      const aLen = lens[i];
      if (aLen < 3 || aLen > 10) continue;
      const aChars = Array.from(aKey);
      for (let start = 0; start < aLen; start++) {
        for (let subLen = 2; subLen < aLen && start + subLen <= aLen; subLen++) {
          const sub = aChars.slice(start, start + subLen).join('');
          const hits = byNorm.get(sub);
          if (!hits || hits.length > MAX_BUCKET) continue;
          for (let h = 0; h < hits.length; h++) {
            addCandidate(i, hits[h], 'Substring overlap', 'typo');
          }
        }
      }
    }

    return { byWord: byWord, pairs: pairs };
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

  function stripClozeMarkersToPlain(ankiCloze) {
    return String(ankiCloze || '').replace(/\{\{c[1-9][0-9]{0,2}::([^:}][^}]*)\}\}/g, function(_, body) {
      const sep = body.indexOf('::');
      return sep >= 0 ? body.slice(0, sep) : body;
    });
  }

  function buildMarkupFromCloze(ankiCloze) {
    let maskedHtml = '';
    let revealHtml = '';
    let widgetTeaser = '';
    const re = /\{\{c([1-9][0-9]{0,2})::([^:}][^}]*)\}\}/g;
    let last = 0;
    let m;
    while ((m = re.exec(ankiCloze)) !== null) {
      if (m.index > last) {
        const chunk = ankiCloze.slice(last, m.index);
        maskedHtml += escHtmlSafe(chunk);
        revealHtml += escHtmlSafe(chunk);
        widgetTeaser += chunk;
      }
      const body = m[2];
      const sep = body.indexOf('::');
      const ans = sep >= 0 ? body.slice(0, sep) : body;
      const hint = sep >= 0 ? body.slice(sep + 2) : '';
      maskedHtml += '<span class="blank">' + (hint ? ('[ ' + escHtmlSafe(hint) + ' ]') : '[ ___ ]') + '</span>';
      revealHtml += '<span class="cloze-mark">' + escHtmlSafe(ans) + '</span>';
      widgetTeaser += ' ' + (hint ? ('[' + hint + ']') : '[ ___ ]') + ' ';
      last = m.index + m[0].length;
    }
    if (last < ankiCloze.length) {
      const tail = ankiCloze.slice(last);
      maskedHtml += escHtmlSafe(tail);
      revealHtml += escHtmlSafe(tail);
      widgetTeaser += tail;
    }
    return { maskedHtml: maskedHtml, revealHtml: revealHtml, widgetTeaser: widgetTeaser.trim() };
  }

  function computeClozedSylSet(ankiCloze) {
    const set = new Set();
    const re = /\{\{c([1-9][0-9]{0,2})::([^:}][^}]*)\}\}/g;
    let last = 0;
    let syl = 0;
    let m;
    while ((m = re.exec(ankiCloze)) !== null) {
      if (m.index > last) {
        syl += Array.from(ankiCloze.slice(last, m.index)).filter(isHanziChar).length;
      }
      const body = m[2];
      const sep = body.indexOf('::');
      const ans = sep >= 0 ? body.slice(0, sep) : body;
      const hzCount = Array.from(ans).filter(isHanziChar).length;
      for (let k = 0; k < hzCount; k++) set.add(syl + k);
      syl += hzCount;
      last = m.index + m[0].length;
    }
    if (last < ankiCloze.length) {
      syl += Array.from(ankiCloze.slice(last)).filter(isHanziChar).length;
    }
    return { totalHz: syl, clozedSylSet: set };
  }

  function mergeWords(targetRaw, sourceRaw, opts) {
    opts = opts || {};
    const rewriteScenes = !!opts.rewriteScenes;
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

    // Optional token-scoped cloze target rewrite (preserves card.id and sent.id for v1 GUIDs)
    const rewrittenScenes = [];
    let prevCards = null;
    let cardsDirty = false;
    if (rewriteScenes) {
      const cards = loadCardsSafe();
      prevCards = JSON.parse(JSON.stringify(cards));
      const sourceForms = new Set([source].concat(sMeta.aliases || []));
      const safeTarget = target.replace(/:{2,}/g, ':').replace(/[{}]/g, '');
      const clozeRe = /\{\{c([1-9][0-9]{0,2})::([^:}][^}]*)\}\}/g;
      for (let ci = 0; ci < cards.length; ci++) {
        const c = cards[ci];
        if (!c || !Array.isArray(c.sentences)) continue;
        let cardTouched = false;
        for (let si = 0; si < c.sentences.length; si++) {
          const s = c.sentences[si];
          if (!s || typeof s.ankiCloze !== 'string' || !s.ankiCloze) continue;
          let sentMatched = false;
          const nextCloze = s.ankiCloze.replace(clozeRe, function(full, ord, body) {
            const sep = body.indexOf('::');
            const ans = sep >= 0 ? body.slice(0, sep) : body;
            const hint = sep >= 0 ? body.slice(sep + 2) : '';
            if (sourceForms.has(ans.trim())) {
              sentMatched = true;
              return '{{c' + ord + '::' + safeTarget + (hint ? ('::' + hint) : '') + '}}';
            }
            return full;
          });
          if (!sentMatched) continue;
          const origSnap = {
            sceneId: c.id,
            sentenceId: s.id || ('legacy-' + si),
            plain: s.plain || '',
            ankiCloze: s.ankiCloze || '',
            targetWord: s.targetWord || '',
            pinyin: s.pinyin || '',
            pinyinHtml: s.pinyinHtml || '',
            targetPinyinHtml: s.targetPinyinHtml || '',
            maskedHtml: s.maskedHtml || '',
            revealHtml: s.revealHtml || '',
            widgetTeaser: s.widgetTeaser || '',
            sceneUpdatedAt: (isSafeKey(c.id) && hasOwn(meta.sceneMeta, c.id) && Number.isFinite(meta.sceneMeta[c.id].updatedAt))
              ? meta.sceneMeta[c.id].updatedAt
              : (c.createdAt || 0),
            postAnkiCloze: nextCloze
          };
          const nextPlain = stripClozeMarkersToPlain(nextCloze);
          const nextToks = extractSentenceWords(s).map(function(tok) { return sourceForms.has(tok) ? target : tok; });
          const uniqToks = [];
          nextToks.forEach(function(tok) { if (tok && uniqToks.indexOf(tok) === -1) uniqToks.push(tok); });
          const nextPy = autoPinyinSafe(nextPlain);
          const sylInfo = computeClozedSylSet(nextCloze);
          const pyWords = nextPy ? nextPy.trim().split(/\s+/).filter(Boolean) : [];
          const useSylSet = pyWords.length === sylInfo.totalHz ? sylInfo.clozedSylSet : null;
          const markup = buildMarkupFromCloze(nextCloze);
          const targetPy = uniqToks.length ? autoPinyinSafe(uniqToks.join(' ')) : '';

          s.ankiCloze = nextCloze;
          s.plain = nextPlain;
          s.targetWord = uniqToks.join(' ');
          s.pinyin = nextPy;
          s.pinyinHtml = colorPinyinSafe(nextPy, useSylSet);
          s.targetPinyinHtml = targetPy ? colorPinyinSafe(targetPy, null) : '';
          s.maskedHtml = markup.maskedHtml;
          s.revealHtml = markup.revealHtml;
          s.widgetTeaser = markup.widgetTeaser;
          rewrittenScenes.push(origSnap);
          cardTouched = true;
        }
        if (cardTouched) {
          c.exported = false;
          c.exportedDecks = { reading: 0, listening: 0, speaking: 0 };
          if (isSafeKey(c.id)) {
            const curSm = hasOwn(meta.sceneMeta, c.id) ? meta.sceneMeta[c.id] : { title: (c.meaning || '').trim(), notes: '', archived: false, localOnly: false, updatedAt: 0, lastExportedAt: 0 };
            meta.sceneMeta[c.id] = Object.assign({}, curSm, { updatedAt: now });
          }
          cardsDirty = true;
        }
      }
      if (cardsDirty) {
        if (!saveCardsSafe(cards)) return { ok: false, error: 'Could not rewrite matching scenes.' };
      }
    }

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
    const snapEntry = {
      meta: sourceOwnMeta,
      collectionIds: sourceOwnColIds,
      mergedAt: now
    };
    if (rewrittenScenes.length > 0) {
      snapEntry.rewrittenScenes = rewrittenScenes;
      snapEntry.rewrittenAt = now;
    }
    tMeta.mergedSnapshots[source] = snapEntry;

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
    meta.activity.unshift({ text: 'Merged "' + source + '" into "' + target + '"' + (rewrittenScenes.length ? (' (' + rewrittenScenes.length + ' line(s) rewritten)') : ''), ts: now });
    meta.activity = meta.activity.slice(0, 20);
    if (!saveMeta(meta)) {
      if (cardsDirty && prevCards) saveCardsSafe(prevCards);
      return { ok: false, error: 'Could not save merge.' };
    }
    return { ok: true, target: target, merged: source, rewrittenCount: rewrittenScenes.length };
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

    // Restore rewritten scenes with conflict detection
    let restoredCount = 0;
    let conflictCount = 0;
    if (snap && Array.isArray(snap.rewrittenScenes) && snap.rewrittenScenes.length > 0) {
      const cards = loadCardsSafe();
      let cardsChanged = false;
      const rwAt = Number(snap.rewrittenAt || snap.mergedAt || 0);
      var touchedSceneIds = new Set();
      snap.rewrittenScenes.forEach(function(entry) {
        const c = cards.find(function(x) { return x && x.id === entry.sceneId; });
        const s = (c && Array.isArray(c.sentences))
          ? c.sentences.find(function(x) { return x && x.id === entry.sentenceId; })
          : null;
        const smUpdated = (c && isSafeKey(c.id) && hasOwn(meta.sceneMeta, c.id)) ? Number(meta.sceneMeta[c.id].updatedAt || 0) : 0;
        if (!c || !s || s.ankiCloze !== entry.postAnkiCloze || (rwAt > 0 && smUpdated > rwAt)) {
          conflictCount++;
          return;
        }
        s.plain = entry.plain;
        s.ankiCloze = entry.ankiCloze;
        s.targetWord = entry.targetWord;
        s.pinyin = entry.pinyin;
        s.pinyinHtml = entry.pinyinHtml;
        s.targetPinyinHtml = entry.targetPinyinHtml;
        s.maskedHtml = entry.maskedHtml;
        s.revealHtml = entry.revealHtml;
        s.widgetTeaser = entry.widgetTeaser;
        c.exported = false;
        c.exportedDecks = { reading: 0, listening: 0, speaking: 0 };
        if (isSafeKey(c.id) && hasOwn(meta.sceneMeta, c.id)) {
          touchedSceneIds.add(c.id);
        }
        restoredCount++;
        cardsChanged = true;
      });
      if (cardsChanged) {
        if (!saveCardsSafe(cards)) return { ok: false, error: 'Could not restore rewritten scenes.' };
        touchedSceneIds.forEach(function(sid) {
          if (hasOwn(meta.sceneMeta, sid)) meta.sceneMeta[sid].updatedAt = now;
        });
      }
    }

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
    return { ok: true, target: target, unmerged: alias, restoredCount: restoredCount, conflictCount: conflictCount };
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
            updatedAt: Number.isFinite(sm.updatedAt) ? sm.updatedAt : Date.now(),
            lastExportedAt: Number.isFinite(sm.lastExportedAt) ? sm.lastExportedAt : 0
          };
        }
      });
    }
    if (isPlainObject(incoming.wordMeta)) {
      var localStandaloneKeys = new Set(Object.keys(meta.wordMeta));
      Object.keys(incoming.wordMeta).forEach(function(hw) {
        const cleanHw = String(hw || '').trim();
        if (!isSafeKey(cleanHw) || cleanHw.length > 200) return;
        if (!hasOwn(meta.wordMeta, cleanHw)) {
          var normEntry = normalizeWordMetaEntry(cleanHw, incoming.wordMeta[hw]);
          if (Array.isArray(normEntry.aliases) && normEntry.aliases.length > 0) {
            var keptAliases = [];
            for (var ai = 0; ai < normEntry.aliases.length; ai++) {
              var al = normEntry.aliases[ai];
              if (localStandaloneKeys.has(al)) {
                if (isPlainObject(normEntry.mergedSnapshots) && hasOwn(normEntry.mergedSnapshots, al)) {
                  delete normEntry.mergedSnapshots[al];
                }
                continue;
              }
              keptAliases.push(al);
            }
            normEntry.aliases = keptAliases;
            if (normEntry.aliases.length === 0 && hasOwn(normEntry, 'mergeBase')) {
              delete normEntry.mergeBase;
            }
          }
          meta.wordMeta[cleanHw] = normEntry;
        }
      });
    }
    if (isPlainObject(incoming.charMeta)) {
      if (!isPlainObject(meta.charMeta)) meta.charMeta = {};
      Object.keys(incoming.charMeta).forEach(function(rawCh) {
        const ch = String(rawCh || '').trim();
        if (!isHanziChar(ch) || !isSafeKey(ch)) return;
        if (!hasOwn(meta.charMeta, ch)) {
          meta.charMeta[ch] = normalizeCharMetaEntry(ch, incoming.charMeta[rawCh]);
        }
      });
    }
    if (isPlainObject(incoming.hmmCast)) {
      const curCast = normalizeHmmCast(meta.hmmCast);
      const incCast = normalizeHmmCast(incoming.hmmCast);
      ['initials', 'finals', 'tones'].forEach(function(sec) {
        Object.keys(incCast[sec]).forEach(function(k) {
          if (!hasOwn(curCast[sec], k)) curCast[sec][k] = incCast[sec][k];
        });
      });
      Object.keys(incCast.props).forEach(function(k) {
        if (!hasOwn(curCast.props, k)) curCast.props[k] = incCast.props[k];
      });
      meta.hmmCast = curCast;
    }
    if (Array.isArray(incoming.dismissedDupPairs)) {
      meta.dismissedDupPairs = sanitizeDismissedDupPairs(
        (meta.dismissedDupPairs || []).concat(incoming.dismissedDupPairs)
      );
    }
    if (isPlainObject(incoming.readerPrefs)) {
      var curRp = normalizeReaderPrefs(meta.readerPrefs);
      var incRp = normalizeReaderPrefs(incoming.readerPrefs);
      if (curRp.baselineTier === 'off' && incRp.baselineTier !== 'off') {
        curRp.baselineTier = incRp.baselineTier;
      }
      curRp.knownWords = sanitizeTokenList(curRp.knownWords.concat(incRp.knownWords), MAX_READER_KNOWN, true);
      curRp.ignoredTokens = sanitizeTokenList(curRp.ignoredTokens.concat(incRp.ignoredTokens), MAX_READER_IGNORED, false);
      meta.readerPrefs = curRp;
    } else {
      meta.readerPrefs = normalizeReaderPrefs(meta.readerPrefs);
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

  function capDraftStr(val, maxLen) {
    return typeof val === 'string' ? val.slice(0, maxLen) : '';
  }

  function readCurrentMineMode() {
    var raw = '';
    if (typeof global._getMineMode === 'function') {
      raw = global._getMineMode();
    } else if (typeof global._mineMode === 'string') {
      raw = global._mineMode;
    } else if (typeof document !== 'undefined') {
      var rBtn = document.getElementById('mineModeReadingBtn');
      var bBtn = document.getElementById('mineModeBatchBtn');
      if (rBtn && rBtn.classList && rBtn.classList.contains('active')) raw = 'reading';
      else if (bBtn && bBtn.classList && bBtn.classList.contains('active')) raw = 'batch';
    }
    raw = (typeof raw === 'string') ? raw.trim().toLowerCase() : '';
    return (raw === 'reading' || raw === 'batch') ? raw : 'scene';
  }

  function sanitizeDraftSource(val, fallback) {
    if (typeof val === 'string') {
      var v = val.trim().toLowerCase();
      if (v === 'native' || v === 'ai') return v;
    }
    return fallback;
  }

  function readDraftSegSource(natBtnId, aiBtnId, getterFn, fallback) {
    if (typeof getterFn === 'function') {
      var gv = sanitizeDraftSource(getterFn(), '');
      if (gv) return gv;
    }
    if (typeof document !== 'undefined') {
      var nBtn = document.getElementById(natBtnId);
      var aBtn = document.getElementById(aiBtnId);
      if (nBtn && nBtn.classList && nBtn.classList.contains('active')) return 'native';
      if (aBtn && aBtn.classList && aBtn.classList.contains('active')) return 'ai';
    }
    return fallback;
  }

  function readDraftTargetDecks() {
    if (typeof document === 'undefined') return null;
    var defs = [
      ['reading', 'mineDeckReadingChk'],
      ['listening', 'mineDeckListeningChk'],
      ['speaking', 'mineDeckSpeakingChk'],
      ['legacy', 'mineDeckLegacyChk']
    ];
    var picked = [];
    for (var i = 0; i < defs.length; i++) {
      var el = document.getElementById(defs[i][1]);
      if (el && el.checked) picked.push(defs[i][0]);
    }
    return picked.length ? normalizeTargetDecks(picked) : null;
  }

  function backupCorruptDraft(raw) {
    if (!raw || !String(raw).trim()) return;
    _lastDraftCorruptBackup = true;
    try {
      if (!global.localStorage.getItem(DRAFT_CORRUPT_BACKUP_KEY)) {
        global.localStorage.setItem(DRAFT_CORRUPT_BACKUP_KEY, raw);
      }
    } catch (be) {}
    if (!_draftCorruptWarned) {
      _draftCorruptWarned = true;
      try {
        if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
          console.warn('DragonMine: Corrupt draft backed up to ' + DRAFT_CORRUPT_BACKUP_KEY);
        }
      } catch (ce) {}
    }
  }

  function consumeCorruptDraftWarning() {
    var had = _lastDraftCorruptBackup;
    _lastDraftCorruptBackup = false;
    return had;
  }

  function collectMineDraft(includeImages) {
    if (typeof document === 'undefined') return null;
    const meaningEl = document.getElementById('meaningInput');
    const hmmEl = document.getElementById('hmmInput');
    const ctxEl = document.getElementById('sceneContextSelect');
    const fhEl = document.getElementById('sceneFrontHintChk');
    const locEl = document.getElementById('mineLocalOnlyChk');
    var srcEl = document.getElementById('mineSourceSelect');
    var studEl = document.getElementById('mineStudiedChk');
    var rpTargetEl = document.getElementById('rpTargetIn');
    var rpMeaningEl = document.getElementById('rpMeaningIn');
    var rpLinesEl = document.getElementById('rpLinesIn');
    var rpListenEl = document.getElementById('rpEmitListeningChk');
    var rpStudiedEl = document.getElementById('rpStudiedChk');
    var bpRowsEl = document.getElementById('bpRowsIn');
    var bpListenEl = document.getElementById('bpDeckListeningChk');
    var bpSpeakEl = document.getElementById('bpDeckSpeakingChk');
    var bpStudiedEl = document.getElementById('bpStudiedChk');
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
    var rpTarget = capDraftStr(rpTargetEl ? rpTargetEl.value : '', 200);
    var rpMeaning = capDraftStr(rpMeaningEl ? rpMeaningEl.value : '', 1000);
    var rpLines = capDraftStr(rpLinesEl ? rpLinesEl.value : '', MAX_DRAFT_TEXT);
    var bpRows = capDraftStr(bpRowsEl ? bpRowsEl.value : '', MAX_DRAFT_TEXT);
    const draft = {
      image: img,
      backImage: backImg,
      meaning: meaningEl ? meaningEl.value : '',
      hmm: hmmEl ? hmmEl.value : '',
      contextMode: (ctxEl && ['default', 'off', 'front', 'back'].includes(ctxEl.value)) ? ctxEl.value : 'default',
      sceneFrontHint: !!(fhEl && fhEl.checked),
      localOnly: !!(locEl && locEl.checked),
      sourceType: sanitizeDraftSource(srcEl ? srcEl.value : 'native', 'native'),
      studied: studEl ? !!studEl.checked : true,
      targetDecks: readDraftTargetDecks(),
      mineMode: readCurrentMineMode(),
      rpTarget: rpTarget,
      rpMeaning: rpMeaning,
      rpLines: rpLines,
      rpSource: readDraftSegSource('rpSourceNativeBtn', 'rpSourceAiBtn', global._getRpSource, 'ai'),
      rpAlsoListen: rpListenEl ? !!rpListenEl.checked : true,
      rpStudied: rpStudiedEl ? !!rpStudiedEl.checked : true,
      bpRows: bpRows,
      bpSource: readDraftSegSource('bpSourceNativeBtn', 'bpSourceAiBtn', global._getBpSource, 'native'),
      bpListen: bpListenEl ? !!bpListenEl.checked : true,
      bpSpeak: bpSpeakEl ? !!bpSpeakEl.checked : true,
      bpStudied: bpStudiedEl ? !!bpStudiedEl.checked : true,
      slots: slots,
      savedAt: Date.now()
    };
    if (draft.bpSource === 'ai') draft.bpSpeak = false;
    const hasContent = !!(
      draft.image ||
      draft.meaning.trim() ||
      draft.hmm.trim() ||
      slots.some(function(s) { return s.text.trim() || s.hint.trim(); }) ||
      draft.rpTarget.trim() ||
      draft.rpMeaning.trim() ||
      draft.rpLines.trim() ||
      draft.bpRows.trim()
    );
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
            _lastDraftError = 'quota_preserved';
            return false;
          }
        }
        _lastDraftError = 'quota_preserved';
        return false;
      }
    } catch (e) {
      _lastDraftError = 'error';
      return false;
    }
  }

  function consumeDraftError() {
    var err = _lastDraftError;
    _lastDraftError = '';
    return err;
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

  function applyDraftSegButtons(natBtnId, aiBtnId, src) {
    var nBtn = document.getElementById(natBtnId);
    var aBtn = document.getElementById(aiBtnId);
    if (nBtn) {
      if (nBtn.classList) nBtn.classList.toggle('active', src === 'native');
      if (typeof nBtn.setAttribute === 'function') nBtn.setAttribute('aria-pressed', String(src === 'native'));
    }
    if (aBtn) {
      if (aBtn.classList) aBtn.classList.toggle('active', src === 'ai');
      if (typeof aBtn.setAttribute === 'function') aBtn.setAttribute('aria-pressed', String(src === 'ai'));
    }
  }

  function restoreMineDraft() {
    var raw = null;
    try {
      raw = global.localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!isPlainObject(d)) {
        backupCorruptDraft(raw);
        return false;
      }
      const nextImg = isValidDraftImg(d.image) ? d.image : '';
      const nextBack = (nextImg && d.backImage && d.backImage !== nextImg && isValidDraftImg(d.backImage)) ? d.backImage : '';
      const nextSlots = (Array.isArray(d.slots) && d.slots.length)
        ? d.slots.slice(0, MAX_SCENE_LINES).map(function(rawSlot) {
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
      var srcEl = document.getElementById('mineSourceSelect');
      var studEl = document.getElementById('mineStudiedChk');
      if (meaningEl && typeof d.meaning === 'string') meaningEl.value = d.meaning;
      if (hmmEl && typeof d.hmm === 'string') hmmEl.value = d.hmm;
      if (ctxEl) ctxEl.value = ['default', 'off', 'front', 'back'].includes(d.contextMode) ? d.contextMode : 'default';
      if (fhEl) fhEl.checked = !!d.sceneFrontHint;
      if (locEl) locEl.checked = !!d.localOnly;
      if (srcEl && hasOwn(d, 'sourceType')) srcEl.value = sanitizeDraftSource(d.sourceType, 'native');
      if (studEl && hasOwn(d, 'studied')) studEl.checked = d.studied !== false;
      var td = normalizeTargetDecks(d.targetDecks);
      var deckDefs = [
        ['reading', 'mineDeckReadingChk'],
        ['listening', 'mineDeckListeningChk'],
        ['speaking', 'mineDeckSpeakingChk'],
        ['legacy', 'mineDeckLegacyChk']
      ];
      if (hasOwn(d, 'targetDecks')) {
        for (var di = 0; di < deckDefs.length; di++) {
          var dEl = document.getElementById(deckDefs[di][1]);
          if (dEl) dEl.checked = !!(td && td.indexOf(deckDefs[di][0]) !== -1);
        }
      }
      var rpTargetEl = document.getElementById('rpTargetIn');
      var rpMeaningEl = document.getElementById('rpMeaningIn');
      var rpLinesEl = document.getElementById('rpLinesIn');
      var rpListenEl = document.getElementById('rpEmitListeningChk');
      var rpStudiedEl = document.getElementById('rpStudiedChk');
      if (rpTargetEl && typeof d.rpTarget === 'string') rpTargetEl.value = capDraftStr(d.rpTarget, 200);
      if (rpMeaningEl && typeof d.rpMeaning === 'string') rpMeaningEl.value = capDraftStr(d.rpMeaning, 1000);
      if (rpLinesEl && typeof d.rpLines === 'string') rpLinesEl.value = capDraftStr(d.rpLines, MAX_DRAFT_TEXT);
      if (rpListenEl && hasOwn(d, 'rpAlsoListen')) rpListenEl.checked = d.rpAlsoListen !== false;
      if (rpStudiedEl && hasOwn(d, 'rpStudied')) rpStudiedEl.checked = d.rpStudied !== false;
      if (hasOwn(d, 'rpSource')) {
        var rpSrc = sanitizeDraftSource(d.rpSource, 'ai');
        if (typeof global.setRpSource === 'function') global.setRpSource(rpSrc);
        else applyDraftSegButtons('rpSourceNativeBtn', 'rpSourceAiBtn', rpSrc);
      }
      var bpRowsEl = document.getElementById('bpRowsIn');
      var bpListenEl = document.getElementById('bpDeckListeningChk');
      var bpSpeakEl = document.getElementById('bpDeckSpeakingChk');
      var bpStudiedEl = document.getElementById('bpStudiedChk');
      if (bpRowsEl && typeof d.bpRows === 'string') bpRowsEl.value = capDraftStr(d.bpRows, MAX_DRAFT_TEXT);
      var bpSrc = hasOwn(d, 'bpSource') ? sanitizeDraftSource(d.bpSource, 'native') : '';
      if (bpSrc) {
        if (typeof global.setBpSource === 'function') global.setBpSource(bpSrc);
        else applyDraftSegButtons('bpSourceNativeBtn', 'bpSourceAiBtn', bpSrc);
      }
      if (bpListenEl && hasOwn(d, 'bpListen')) bpListenEl.checked = d.bpListen !== false;
      if (bpSpeakEl && hasOwn(d, 'bpSpeak')) bpSpeakEl.checked = (bpSrc === 'ai') ? false : (d.bpSpeak !== false);
      else if (bpSpeakEl && bpSrc === 'ai') bpSpeakEl.checked = false;
      if (bpStudiedEl && hasOwn(d, 'bpStudied')) bpStudiedEl.checked = d.bpStudied !== false;
      if (hasOwn(d, 'mineMode')) {
        var nextMode = (d.mineMode === 'reading' || d.mineMode === 'batch') ? d.mineMode : 'scene';
        if (typeof global.setMineMode === 'function') global.setMineMode(nextMode);
      }
      if (nextSlots && typeof global.renderSentences === 'function') global.renderSentences();
      return true;
    } catch (e) {
      backupCorruptDraft(raw);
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

  // ===== LEXICON -> ANKI SYNC & EXPORT PREFLIGHT =====
  function formatCharHmmCue(ch, cm) {
    if (!cm) return '';
    const hmm = isPlainObject(cm.hmm) ? cm.hmm : {};
    const parts = [];
    if (cm.keyword && cm.keyword.trim()) parts.push(cm.keyword.trim());
    if (hmm.actor && hmm.actor.trim()) parts.push(hmm.actor.trim());
    if (hmm.set && hmm.set.trim()) parts.push(hmm.set.trim());
    if (hmm.room && hmm.room.trim()) parts.push(hmm.room.trim());
    if (Array.isArray(hmm.props) && hmm.props.length) parts.push(hmm.props.join(', '));
    const head = parts.join(' · ');
    const scene = (hmm.scene && hmm.scene.trim()) ? hmm.scene.trim() : '';
    if (!head && !scene) return '';
    if (head && scene) return ch + ': ' + head + ' — ' + scene;
    return ch + ': ' + (head || scene);
  }

  function getLexiconDriftForWord(rawWord) {
    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);
    const hw = resolveFromAliasMap(rawWord, aliasMap);
    if (!isSafeKey(hw)) return { headword: '', dirtySceneIds: [], count: 0 };
    const wm = normalizeWordMetaEntry(hw, hasOwn(meta.wordMeta, hw) ? meta.wordMeta[hw] : null);
    let latestLexTs = Number(wm.lexiconUpdatedAt || 0);
    const chars = Array.from(new Set(Array.from(hw).filter(isHanziChar)));
    chars.forEach(function(ch) {
      if (hasOwn(meta.charMeta, ch)) {
        const cts = Number(meta.charMeta[ch].lexiconUpdatedAt || 0);
        if (cts > latestLexTs) latestLexTs = cts;
      }
    });
    if (latestLexTs <= 0) return { headword: hw, dirtySceneIds: [], count: 0 };

    const dirtySceneIds = [];
    const scenes = getScenes();
    scenes.forEach(function(sc) {
      if (sc._archived || sc._localOnly) return;
      const ed = normalizeExportedDecks(sc.exportedDecks);
      const activeDeckTs = [];
      for (let di = 0; di < EVILDEA_DECKS.length; di++) {
        const ts = ed[EVILDEA_DECKS[di]];
        if (ts > 0) activeDeckTs.push(ts);
      }
      if (!sc.exported && !activeDeckTs.length) return;

      const cardHasWord = getCardTargetWords(sc).some(function(tok) {
        return resolveFromAliasMap(tok, aliasMap) === hw;
      });
      const sentHasWord = !cardHasWord && (sc.sentences || []).some(function(s) {
        return getEffectiveSentenceTargetWords(sc, s).some(function(tok) {
          return resolveFromAliasMap(tok, aliasMap) === hw;
        });
      });
      if (!cardHasWord && !sentHasWord) return;

      const lastExp = Number(sc._lastExportedAt || 0);
      const legacyDrifted = !!(sc.exported && latestLexTs > lastExp);
      const deckDrifted = activeDeckTs.some(function(ts) { return latestLexTs > ts; });
      if (legacyDrifted || deckDrifted) dirtySceneIds.push(sc.id);
    });
    return { headword: hw, dirtySceneIds: dirtySceneIds, count: dirtySceneIds.length };
  }

  function queueLexiconReExport(sceneIds, deckOpt) {
    const idSet = toStringSet(sceneIds);
    if (!idSet.size) return 0;
    let normDeck = '';
    if (deckOpt !== undefined && deckOpt !== null && deckOpt !== '') {
      const rawDeck = typeof deckOpt === 'string' ? deckOpt.trim().toLowerCase() : '';
      if (!VALID_DECK_SET.has(rawDeck)) return 0;
      normDeck = rawDeck;
    }
    const cards = loadCardsSafe();
    let count = 0;
    const clearedLegacyIds = [];
    cards.forEach(function(c) {
      if (!c || !idSet.has(c.id)) return;
      const ed = normalizeExportedDecks(c.exportedDecks);
      const hasEvildea = ed.reading > 0 || ed.listening > 0 || ed.speaking > 0;
      if (!c.exported && !hasEvildea) return;

      if (normDeck === 'legacy') {
        if (!c.exported) return;
        c.exported = false;
        clearedLegacyIds.push(c.id);
        count++;
      } else if (normDeck) {
        if (!(ed[normDeck] > 0)) return;
        ed[normDeck] = 0;
        c.exportedDecks = ed;
        c.exported = false;
        count++;
      } else {
        c.exported = false;
        c.exportedDecks = { reading: 0, listening: 0, speaking: 0 };
        clearedLegacyIds.push(c.id);
        count++;
      }
    });
    if (count > 0) {
      if (!saveCardsSafe(cards)) return 0;
      if (clearedLegacyIds.length > 0) {
        const tsMap = {};
        for (let i = 0; i < clearedLegacyIds.length; i++) {
          tsMap[clearedLegacyIds[i]] = 0;
        }
        setScenesLastExportedAt(tsMap);
      }
      recordActivity('Queued ' + count + ' scene(s) for Anki re-export');
    }
    return count;
  }

  function parseClozeChunks(ankiCloze) {
    const chunks = [];
    const re = /\{\{c([1-9][0-9]{0,2})::([^:}][^}]*)\}\}/g;
    let last = 0;
    let syl = 0;
    let m;
    const clozedSylSet = new Set();
    while ((m = re.exec(ankiCloze)) !== null) {
      if (m.index > last) {
        syl += Array.from(ankiCloze.slice(last, m.index)).filter(isHanziChar).length;
      }
      const body = m[2];
      const sep = body.indexOf('::');
      const ans = (sep >= 0 ? body.slice(0, sep) : body).trim();
      const hzCount = Array.from(ans).filter(isHanziChar).length;
      if (hzCount > 0) {
        chunks.push({ ans: ans, start: syl, count: hzCount });
        for (let k = 0; k < hzCount; k++) clozedSylSet.add(syl + k);
        syl += hzCount;
      }
      last = m.index + m[0].length;
    }
    if (last < ankiCloze.length) {
      syl += Array.from(ankiCloze.slice(last)).filter(isHanziChar).length;
    }
    return { totalHz: syl, chunks: chunks, clozedSylSet: clozedSylSet };
  }

  function enrichCardsForAnkiExport(cards, opts) {
    opts = opts || {};
    const cloned = JSON.parse(JSON.stringify(Array.isArray(cards) ? cards : []));
    if (opts.syncLexicon === false) return cloned;

    const meta = loadMeta();
    const aliasMap = buildAliasMap(meta.wordMeta);

    cloned.forEach(function(c) {
      if (!c || !Array.isArray(c.sentences)) return;
      const sceneTargetChars = new Set();
      getCardTargetWords(c).forEach(function(tok) {
        Array.from(tok).filter(isHanziChar).forEach(function(ch) { sceneTargetChars.add(ch); });
      });
      c.sentences.forEach(function(s) {
        if (!s) return;
        const tWords = getEffectiveSentenceTargetWords(c, s);
        let fallbackMeaning = '';
        let firstCustomTargetPy = '';
        tWords.forEach(function(tok) {
          Array.from(tok).filter(isHanziChar).forEach(function(ch) { sceneTargetChars.add(ch); });
          const hw = resolveFromAliasMap(tok, aliasMap);
          if (isSafeKey(hw) && hasOwn(meta.wordMeta, hw)) {
            const wm = meta.wordMeta[hw];
            if (!fallbackMeaning && wm.meaning && wm.meaning.trim()) fallbackMeaning = wm.meaning.trim();
            if (!firstCustomTargetPy && wm.pinyin && wm.pinyin.trim()) firstCustomTargetPy = wm.pinyin.trim();
          }
        });
        if (!(s.hint && s.hint.trim()) && fallbackMeaning) {
          s.hint = fallbackMeaning;
        }
        // Splice wordMeta.pinyin onto exact cloze chunk Hanzi syllable span (SAFE_TAG-compliant)
        const clozeStr = String(s.ankiCloze || '');
        if (clozeStr) {
          const info = parseClozeChunks(clozeStr);
          const pySyls = String(s.pinyin || autoPinyinSafe(s.plain || '')).trim().split(/\s+/).filter(Boolean);
          let spliced = false;
          if (info.totalHz > 0 && pySyls.length === info.totalHz) {
            info.chunks.forEach(function(chk) {
              const hw = resolveFromAliasMap(chk.ans, aliasMap);
              if (!isSafeKey(hw) || !hasOwn(meta.wordMeta, hw)) return;
              const customPy = String(meta.wordMeta[hw].pinyin || '').trim();
              if (!customPy) return;
              const cSyls = customPy.split(/\s+/).filter(Boolean);
              if (cSyls.length === chk.count) {
                for (let k = 0; k < cSyls.length; k++) pySyls[chk.start + k] = cSyls[k];
                spliced = true;
              }
            });
          }
          if (spliced) {
            s.pinyin = pySyls.join(' ');
            s.pinyinHtml = colorPinyinSafe(s.pinyin, info.clozedSylSet);
            const targetSyls = Array.from(info.clozedSylSet).sort(function(a, b) { return a - b; }).map(function(idx) { return pySyls[idx]; }).join(' ');
            if (targetSyls) s.targetPinyinHtml = colorPinyinSafe(targetSyls, null);
          } else if (firstCustomTargetPy) {
            s.targetPinyinHtml = colorPinyinSafe(firstCustomTargetPy, null);
          }
        }
      });

      // Append synthesized charMeta HMM cues non-destructively to cloned card.hmm
      const existingHmm = String(c.hmm || '').trim();
      const additions = [];
      sceneTargetChars.forEach(function(ch) {
        if (!isSafeKey(ch) || !hasOwn(meta.charMeta, ch)) return;
        const cue = formatCharHmmCue(ch, meta.charMeta[ch]);
        if (cue && existingHmm.indexOf(cue) === -1) additions.push(cue);
      });
      if (additions.length) {
        c.hmm = existingHmm ? (existingHmm + ' | ' + additions.join(' | ')) : additions.join(' | ');
      }
    });

    return cloned;
  }

  function extractClozeOrdinals(text) {
    const out = [];
    const seen = new Set();
    if (!text || typeof text !== 'string') return out;
    const re = /\{\{c([1-9][0-9]{0,2})::([^:}][^}]*)\}\}/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const body = m[2];
      const sep = body.indexOf('::');
      const ans = (sep >= 0 ? body.slice(0, sep) : body).trim();
      if (!ans) continue;
      const ord = parseInt(m[1], 10) - 1;
      if (!seen.has(ord)) {
        seen.add(ord);
        out.push(ord);
      }
    }
    return out.sort(function(a, b) { return a - b; });
  }

  function validateExportCards(cards, mode, payloadByteLen, decksOpt) {
    const MAX_PAYLOAD_BYTES = 33554432;
    const list = Array.isArray(cards) ? cards : [];
    const effMode = mode === 'dynamic' ? 'dynamic' : 'separate';
    const sizeError = Number(payloadByteLen || 0) > MAX_PAYLOAD_BYTES
      ? 'Export package exceeds the 32 MB limit. Export fewer scenes at a time.'
      : '';
    const normDecks = normalizeTargetDecks(decksOpt);
    const hasEvildea = !!(normDecks && normDecks.some(function(d) { return EVILDEA_DECK_SET.has(d); }));

    if (!hasEvildea) {
      const validCards = [];
      const invalidSceneSet = new Set();
      const issues = [];

      list.forEach(function(c, idx) {
        if (!c || !isValidSceneId(c.id)) {
          issues.push({ sceneId: (c && c.id) ? String(c.id) : '', title: 'Scene #' + (idx + 1), reason: 'Invalid scene ID' });
          return;
        }
        const title = (c._title || c.meaning || '').trim() || ('Scene ' + c.id);
        if (!Array.isArray(c.sentences) || !c.sentences.length) {
          invalidSceneSet.add(c.id);
          issues.push({ sceneId: c.id, title: title, reason: 'No sentences in scene' });
          return;
        }
        let badReason = '';
        for (let i = 0; i < c.sentences.length; i++) {
          const s = c.sentences[i];
          if (!s || typeof s.plain !== 'string' || !s.plain.trim()) {
            badReason = 'Line ' + (i + 1) + ' is empty';
            break;
          }
          if (typeof s.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(s.id)) {
            badReason = 'Line ' + (i + 1) + ' has an invalid ID';
            break;
          }
          if (effMode !== 'dynamic' && extractClozeOrdinals(s.ankiCloze || '').length === 0) {
            badReason = 'Line ' + (i + 1) + ' is missing a valid cloze blank';
            break;
          }
        }
        if (badReason) {
          invalidSceneSet.add(c.id);
          issues.push({ sceneId: c.id, title: title, reason: badReason });
        } else {
          validCards.push(c);
        }
      });

      return {
        ok: !sizeError && issues.length === 0,
        validCards: validCards,
        invalidSceneIds: Array.from(invalidSceneSet),
        issues: issues,
        sizeError: sizeError
      };
    }

    const eligibleByDeck = { reading: [], listening: [], speaking: [], legacy: [] };
    const validCardSet = new Set();
    const invalidSceneSet = new Set();
    const issues = [];
    const blocking = [];
    const warnings = [];

    function pushIssue(entry) {
      issues.push(entry);
      if (entry.severity === 'block') blocking.push(entry);
      else warnings.push(entry);
    }

    list.forEach(function(c, idx) {
      if (!c || !isValidSceneId(c.id)) {
        pushIssue({
          sceneId: (c && c.id) ? String(c.id) : '',
          cardId: (c && c.id) ? String(c.id) : '',
          title: 'Scene #' + (idx + 1),
          sentIndex: -1,
          deck: '',
          severity: 'block',
          code: 'invalid_scene_id',
          reason: 'Invalid scene ID'
        });
        return;
      }
      const title = (c._title || c.meaning || '').trim() || ('Scene ' + c.id);
      const td = normalizeTargetDecks(c.targetDecks);
      const cardDecks = normDecks.filter(function(d) { return !td || td.indexOf(d) !== -1; });
      if (!cardDecks.length) return;

      const sents = Array.isArray(c.sentences) ? c.sentences : [];
      if (!sents.length) {
        invalidSceneSet.add(c.id);
        pushIssue({
          sceneId: c.id,
          cardId: c.id,
          title: title,
          sentIndex: -1,
          deck: cardDecks[0],
          severity: 'block',
          code: 'no_sentences',
          reason: 'No sentences in scene'
        });
        return;
      }

      const plainOkIdx = [];
      const badIdIdx = [];
      const emptyIdx = [];
      for (let i = 0; i < sents.length; i++) {
        const s = sents[i];
        const hasValidId = !!(s && typeof s.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s.id));
        const hasPlain = !!(s && typeof s.plain === 'string' && s.plain.trim());
        if (!hasPlain) emptyIdx.push(i);
        else if (!hasValidId) badIdIdx.push(i);
        else plainOkIdx.push(i);
      }

      for (let bi = 0; bi < badIdIdx.length; bi++) {
        const si = badIdIdx[bi];
        invalidSceneSet.add(c.id);
        pushIssue({
          sceneId: c.id,
          cardId: c.id,
          title: title,
          sentIndex: si,
          deck: cardDecks[0],
          severity: 'block',
          code: 'invalid_sentence_id',
          reason: 'Line ' + (si + 1) + ' has an invalid ID'
        });
      }
      for (let ei = 0; ei < emptyIdx.length; ei++) {
        const si = emptyIdx[ei];
        const sev = plainOkIdx.length === 0 ? 'block' : 'warn';
        if (sev === 'block') invalidSceneSet.add(c.id);
        pushIssue({
          sceneId: c.id,
          cardId: c.id,
          title: title,
          sentIndex: si,
          deck: cardDecks[0],
          severity: sev,
          code: 'empty_line',
          reason: 'Line ' + (si + 1) + ' is empty'
        });
      }

      for (let di = 0; di < cardDecks.length; di++) {
        const deck = cardDecks[di];
        if (deck === 'reading') {
          if (plainOkIdx.length > 0 && badIdIdx.length === 0) {
            eligibleByDeck.reading.push(c.id);
            validCardSet.add(c.id);
            if (!(typeof c.meaning === 'string' && c.meaning.trim())) {
              pushIssue({
                sceneId: c.id,
                cardId: c.id,
                title: title,
                sentIndex: -1,
                deck: 'reading',
                severity: 'warn',
                code: 'empty_meaning',
                reason: 'Reading card has empty meaning on back'
              });
            }
          } else {
            invalidSceneSet.add(c.id);
          }
        } else if (deck === 'listening') {
          if (plainOkIdx.length > 0 && badIdIdx.length === 0) {
            eligibleByDeck.listening.push(c.id);
            validCardSet.add(c.id);
          } else {
            invalidSceneSet.add(c.id);
          }
        } else if (deck === 'speaking') {
          const explicitSpeaking = !!(td && td.indexOf('speaking') !== -1) || normDecks.length === 1;
          const cardIsAi = isAiTag(c.sourceType);
          if (explicitSpeaking) {
            if (cardIsAi) {
              invalidSceneSet.add(c.id);
              pushIssue({
                sceneId: c.id,
                cardId: c.id,
                title: title,
                sentIndex: -1,
                deck: 'speaking',
                severity: 'block',
                code: 'ai_speaking',
                reason: 'AI-generated line blocked from 3. Chinese Speaking'
              });
            } else {
              let nativeClozed = 0;
              let speakBlocked = false;
              for (let pi = 0; pi < plainOkIdx.length; pi++) {
                const si = plainOkIdx[pi];
                const s = sents[si];
                if (getEffectiveSourceType(c, s) === 'ai') {
                  speakBlocked = true;
                  pushIssue({
                    sceneId: c.id,
                    cardId: c.id,
                    title: title,
                    sentIndex: si,
                    deck: 'speaking',
                    severity: 'block',
                    code: 'ai_speaking',
                    reason: 'Line ' + (si + 1) + ' is AI-generated (blocked from 3. Chinese Speaking)'
                  });
                } else if (extractClozeOrdinals(s.ankiCloze || '').length === 0) {
                  speakBlocked = true;
                  pushIssue({
                    sceneId: c.id,
                    cardId: c.id,
                    title: title,
                    sentIndex: si,
                    deck: 'speaking',
                    severity: 'block',
                    code: 'missing_cloze',
                    reason: 'Line ' + (si + 1) + ' is missing a valid cloze blank for Speaking'
                  });
                } else {
                  nativeClozed++;
                }
              }
              if (nativeClozed > 0 && !speakBlocked && badIdIdx.length === 0) {
                eligibleByDeck.speaking.push(c.id);
                validCardSet.add(c.id);
              } else {
                invalidSceneSet.add(c.id);
              }
            }
          } else {
            // Mixed multi-deck export without explicit Speaking target: warn and skip AI / cloze-less cards
            if (cardIsAi) {
              pushIssue({
                sceneId: c.id,
                cardId: c.id,
                title: title,
                sentIndex: -1,
                deck: 'speaking',
                severity: 'warn',
                code: 'ai_speaking',
                reason: 'Skipped AI-generated card from 3. Chinese Speaking'
              });
            } else {
              let nativeClozed = 0;
              let missingCloze = 0;
              for (let pi = 0; pi < plainOkIdx.length; pi++) {
                const si = plainOkIdx[pi];
                const s = sents[si];
                if (getEffectiveSourceType(c, s) === 'ai') {
                  pushIssue({
                    sceneId: c.id,
                    cardId: c.id,
                    title: title,
                    sentIndex: si,
                    deck: 'speaking',
                    severity: 'warn',
                    code: 'ai_speaking',
                    reason: 'Line ' + (si + 1) + ' is AI-generated (skipped from 3. Chinese Speaking)'
                  });
                } else if (extractClozeOrdinals(s.ankiCloze || '').length === 0) {
                  missingCloze++;
                } else {
                  nativeClozed++;
                }
              }
              if (nativeClozed > 0 && badIdIdx.length === 0) {
                eligibleByDeck.speaking.push(c.id);
                validCardSet.add(c.id);
              } else if (missingCloze > 0) {
                pushIssue({
                  sceneId: c.id,
                  cardId: c.id,
                  title: title,
                  sentIndex: -1,
                  deck: 'speaking',
                  severity: 'warn',
                  code: 'missing_cloze',
                  reason: 'Skipped from 3. Chinese Speaking (no valid cloze)'
                });
              }
            }
          }
        } else if (deck === 'legacy') {
          const isMixedLegacy = normDecks.some(function(d) { return d !== 'legacy'; });
          const legacyReady = badIdIdx.length === 0 && (
            effMode === 'dynamic'
              ? plainOkIdx.length > 0
              : (isMixedLegacy
                ? sents.some(function(s) { return s && extractClozeOrdinals(s.ankiCloze || '').length > 0; })
                : (plainOkIdx.length === sents.length && sents.every(function(s) { return extractClozeOrdinals(s.ankiCloze || '').length > 0; })))
          );
          if (legacyReady) {
            eligibleByDeck.legacy.push(c.id);
            validCardSet.add(c.id);
          } else if (td && td.indexOf('legacy') !== -1) {
            invalidSceneSet.add(c.id);
            pushIssue({
              sceneId: c.id,
              cardId: c.id,
              title: title,
              sentIndex: -1,
              deck: 'legacy',
              severity: 'block',
              code: 'missing_cloze',
              reason: 'Missing valid cloze blank for Legacy Cloze'
            });
          } else {
            pushIssue({
              sceneId: c.id,
              cardId: c.id,
              title: title,
              sentIndex: -1,
              deck: 'legacy',
              severity: 'warn',
              code: 'missing_cloze',
              reason: 'Skipped from Legacy Cloze (no valid cloze)'
            });
          }
        }
      }
    });

    const validCards = list.filter(function(c) { return c && validCardSet.has(c.id); });
    return {
      ok: !sizeError && blocking.length === 0,
      blocking: blocking,
      warnings: warnings,
      issues: blocking.concat(warnings),
      eligibleByDeck: eligibleByDeck,
      validCards: validCards,
      invalidSceneIds: Array.from(invalidSceneSet),
      sizeError: sizeError
    };
  }

  const DM2 = {
    META_KEY,
    META_CORRUPT_BACKUP_KEY,
    DRAFT_KEY,
    DRAFT_CORRUPT_BACKUP_KEY,
    SCHEMA_VERSION,
    MAX_SCENE_LINES,
    VALID_DECKS,
    EVILDEA_DECKS,
    WORD_STATUSES,
    WORD_STATUS_LABELS,
    isHanziChar,
    escAttr,
    fmtDate,
    fmtDateFull,
    normalizePinyinSearch,
    matchesPinyinQuery,
    loadMeta,
    saveMeta,
    notifyCardsChanged: invalidateIndexCache,
    consumeCorruptMetaWarning,
    consumeCorruptDraftWarning,
    consumeDraftError,
    get lastCorruptBackup() { return _lastCorruptBackup; },
    get lastDraftCorruptBackup() { return _lastDraftCorruptBackup; },
    get lastDraftError() { return _lastDraftError; },
    migrateToV2,
    recordActivity,
    getSceneMeta,
    setSceneMeta,
    setScenesLastExportedAt,
    initNewSceneMeta,
    deleteSceneMeta,
    pruneMissingSceneMeta,
    isSceneArchived,
    isSceneLocalOnly,
    getEffectiveSourceType,
    isCardStudied,
    normalizeExportedDecks,
    normalizeTargetDecks,
    cardNeedsCloze,
    cardAllowsDeck,
    isCardExportedForDeck,
    isCardFullyExportedForTargets,
    getCardTargetWords,
    getEffectiveSentenceTargetWords,
    getStagedDeckCounts,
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
    getReaderPrefs,
    setReaderPrefs,
    getReaderKnownSet,
    markReaderTokenKnown,
    unmarkReaderTokenKnown,
    markReaderTokenIgnored,
    unmarkReaderTokenIgnored,
    getCharMeta,
    setCharMeta,
    getWordsIndex,
    getCharIndex,
    getLexiconPhraseMap,
    detectWordDuplicates,
    isDuplicateDismissed,
    dismissDuplicatePair,
    undismissDuplicatePair,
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
    getLexiconDriftForWord,
    queueLexiconReExport,
    enrichCardsForAnkiExport,
    extractClozeOrdinals,
    validateExportCards,
    exportMeta,
    importMeta,
    saveMineDraft,
    saveMineDraftNow,
    restoreMineDraft,
    clearMineDraft,
    hasMineDraft
  };

  global.DM2 = DM2;
  global.MAX_SCENE_LINES = MAX_SCENE_LINES;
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
