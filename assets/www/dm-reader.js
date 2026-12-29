// DragonMine v2 — Pure Zero-DOM Offline i+1 Transcript & Subtitle Reader Engine (ES5, API-23 safe)
(function(global) {
  'use strict';

  var MAX_INPUT_CHARS = 250000;
  var MAX_CUES = 2000;
  var MAX_MATCH_LEN = 6;

  var UNICODE_WS_RE = /[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g;
  var FULLWIDTH_ASCII_ALPHA_RE = /[\uFF21-\uFF3A\uFF41-\uFF5A]/g;
  var HANZI_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  var HAS_HANZI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  var SEPARATOR_ROW_RE = /^[\s|:\uFF5C-]+$/;

  // Subtitle / caption format regexes
  var VTT_TS_DETECT_RE = /^\s*(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3}/m;
  var SRT_TS_DETECT_RE = /^\s*\d{1,2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2},\d{3}/m;
  var CUE_TS_RE = /^\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})(?:\s|$)/;
  var YT_LINE_RE = /^\s*(?:\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]|\((\d{1,2}):(\d{2})(?::(\d{2}))?\)|(\d{1,2}):(\d{2})(?::(\d{2}))?)(?:\s*[-–—|·]\s*|\s+|$)(.*)$/;
  var SRT_INDEX_RE = /^\s*\d+\s*$/;
  var ASS_TAG_RE = /\{\\[a-zA-Z][^}]*\}/g;
  var BR_TAG_RE = /<br\s*\/?>/gi;
  var INLINE_SUB_TAG_RE = /<\/?(?:i|b|u|s|em|strong|font|c|v|lang|ruby|rt|rp|span)(?:[. ][^>]*)?>/gi;
  var VTT_WORD_TS_TAG_RE = /<(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3}>/g;

  // Non-vocab token matchers (anchored at start of remaining slice in tokenizer,
  // and full-string anchored in isNonVocabToken).
  var WS_RUN_RE = /^\s+/;
  var URL_RUN_RE = /^(?:https?:\/\/|www\.)[^\s\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff，。！？；：、“”‘’（）()《》〈〉「」『』【】\[\]{}]+/i;
  var TRANSLIT_RUN_RE = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+(?:[·・][\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)+/;
  var DIGIT_ORDINAL_RUN_RE = /^第\d+(?:集|课|章|节|天|页|次|个|名|层|步|位|季|期|回|卷|部分|版|排|列|号|年|月|日|周|组|项|条|句|段|首)?/;
  var DIGIT_UNIT_RUN_RE = /^\d+(?:[.,:/：]\d+)*%?(?:年|月|日|号|点半|点钟|点|分|秒钟|秒|块钱|块|元|角|毛|岁|米|厘米|公里|千米|克|千克|公斤|斤|升|度|倍|集|课|章|节|页|次|小时|分钟|周)?/;
  var ASCII_WORD_RUN_RE = /^[A-Za-z0-9_]*[A-Za-z0-9][A-Za-z0-9_]*(?:[.'-][A-Za-z0-9_]+)*/;

  // Structured Chinese numeral/date/time/currency/ordinal/percent expressions.
  // Excludes ambiguous real words such as 一定, 一起, 东西, 一点, 十分, 万一, 千万.
  var CN_PERCENT_RUN_RE = /^(?:百分之|千分之)[零〇一二两三四五六七八九十百千万亿\d.]+/;
  var CN_ORDINAL_RUN_RE = /^第[零〇一二两三四五六七八九十百千万]+(?:集|课|章|节|天|页|次|名|层|步|位|季|期|回|卷|部分|版|排|列|号|年|月|日|周|组|项|条|句|段|首)?/;
  var CN_YEAR_RUN_RE = /^[零〇一二两三四五六七八九十]{2,4}年/;
  var CN_TIME_HALF_RUN_RE = /^[零〇一二两三四五六七八九十百千万亿]+点半/;
  var CN_TIME_RUN_RE = /^(?:十[一二]|[二两三四五六七八九]|十)点(?:钟)?/;
  var CN_MONTH_RUN_RE = /^(?:十[一二]|[一二三四五六七八九十])月/;
  var CN_DAY_RUN_RE = /^(?:[二三]?十[一二三四五六七八九]?|[一二三四五六七八九])[日号]/;
  var CN_CURRENCY_RUN_RE = /^[零〇一二两三四五六七八九十百千万亿]+(?:块钱|块|元|角|毛)(?![\u3400-\u4dbf\u4e00-\u9fff])/;
  var CN_PURE_NUM_RE = /^[零〇一二两三四五六七八九十百千万亿廿卅]+$/;

  var REAL_WORD_EXCEPTIONS = Object.create(null);
  REAL_WORD_EXCEPTIONS['一定'] = true;
  REAL_WORD_EXCEPTIONS['一起'] = true;
  REAL_WORD_EXCEPTIONS['东西'] = true;
  REAL_WORD_EXCEPTIONS['一点'] = true;
  REAL_WORD_EXCEPTIONS['十分'] = true;
  REAL_WORD_EXCEPTIONS['万一'] = true;
  REAL_WORD_EXCEPTIONS['千万'] = true;
  REAL_WORD_EXCEPTIONS['一半'] = true;
  REAL_WORD_EXCEPTIONS['一直'] = true;
  REAL_WORD_EXCEPTIONS['一般'] = true;
  REAL_WORD_EXCEPTIONS['一样'] = true;
  REAL_WORD_EXCEPTIONS['一下'] = true;
  REAL_WORD_EXCEPTIONS['唯一'] = true;
  REAL_WORD_EXCEPTIONS['统一'] = true;
  REAL_WORD_EXCEPTIONS['一心'] = true;
  REAL_WORD_EXCEPTIONS['百般'] = true;

  var CLOSING_QUOTES = Object.create(null);
  CLOSING_QUOTES['”'] = true;
  CLOSING_QUOTES['’'] = true;
  CLOSING_QUOTES['」'] = true;
  CLOSING_QUOTES['』'] = true;
  CLOSING_QUOTES['】'] = true;
  CLOSING_QUOTES['）'] = true;
  CLOSING_QUOTES[')'] = true;
  CLOSING_QUOTES[']'] = true;
  CLOSING_QUOTES['"'] = true;
  CLOSING_QUOTES['》'] = true;
  CLOSING_QUOTES['〉'] = true;

  function toStr(val) {
    return val == null ? '' : String(val);
  }

  function hasOwn(obj, key) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function getBatch() {
    return global.DMBatch || null;
  }

  function stripZwspLocal(s) {
    var b = getBatch();
    if (b && typeof b.stripZwsp === 'function') return b.stripZwsp(s);
    return toStr(s).replace(/\u200B/g, '');
  }

  function hasHanziLocal(s) {
    var b = getBatch();
    if (b && typeof b.hasHanzi === 'function') return b.hasHanzi(s);
    return HAS_HANZI_RE.test(toStr(s));
  }

  function normalizeSentenceKeyLocal(s) {
    var b = getBatch();
    if (b && typeof b.normalizeSentenceKey === 'function') return b.normalizeSentenceKey(s);
    return stripZwspLocal(s).replace(/\s+/g, '').trim();
  }

  function cleanLinePrefixLocal(s) {
    var b = getBatch();
    if (b && typeof b.cleanLinePrefix === 'function') return b.cleanLinePrefix(s);
    return stripZwspLocal(s).trim();
  }

  function stripMarkdownInlineLocal(s) {
    var b = getBatch();
    if (b && typeof b.stripMarkdownInline === 'function') return b.stripMarkdownInline(s);
    return toStr(s);
  }

  function buildSpeakingClozeLocal(sentence, targetWord, hint) {
    var b = getBatch();
    if (b && typeof b.buildSpeakingCloze === 'function') {
      return b.buildSpeakingCloze(sentence, targetWord, hint);
    }
    return { ok: false, ankiCloze: '', matchedCount: 0, warning: 'DMBatch unavailable' };
  }

  function normalizeSourceType(raw, defaultValue) {
    if (raw == null) return defaultValue;
    var s = stripZwspLocal(raw).replace(UNICODE_WS_RE, '');
    if (!s) return defaultValue;
    s = s.replace(FULLWIDTH_ASCII_ALPHA_RE, function(ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    }).toLowerCase();
    return s === 'native' ? 'native' : 'ai';
  }

  function isHanziChar(ch) {
    if (!ch) return false;
    var s = String(ch);
    if (s.length === 0) return false;
    var code = s.charCodeAt(0);
    return (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff);
  }

  function isMapLike(x) {
    return x != null && typeof x.has === 'function' && typeof x.get === 'function';
  }

  function isSetLike(x) {
    return x != null && typeof x.has === 'function' && typeof x.forEach === 'function';
  }

  function mapHas(mapOrObj, key) {
    if (!mapOrObj) return false;
    if (typeof mapOrObj.has === 'function') return mapOrObj.has(key);
    return hasOwn(mapOrObj, key);
  }

  function mapGet(mapOrObj, key) {
    if (!mapOrObj) return undefined;
    if (isMapLike(mapOrObj)) return mapOrObj.get(key);
    return hasOwn(mapOrObj, key) ? mapOrObj[key] : undefined;
  }

  function toInternalSet(src, normalizeFn) {
    var out = new Set();
    if (!src) return out;
    var addItem = function(v) {
      if (v == null) return;
      var s = normalizeFn ? normalizeFn(v) : stripZwspLocal(v).trim();
      if (s) out.add(s);
    };
    if (isSetLike(src)) {
      src.forEach(addItem);
    } else if (Array.isArray(src)) {
      for (var i = 0; i < src.length; i++) addItem(src[i]);
    } else if (typeof src === 'object') {
      var keys = Object.keys(src);
      for (var k = 0; k < keys.length; k++) {
        if (src[keys[k]]) addItem(keys[k]);
      }
    }
    return out;
  }

  function resolveAlias(tok, aliasMap) {
    var cur = tok;
    if (!aliasMap || !cur) return cur;
    var seen = Object.create(null);
    for (var hops = 0; hops < 8; hops++) {
      if (seen[cur]) break;
      seen[cur] = true;
      var next = mapGet(aliasMap, cur);
      if (typeof next !== 'string' || !next || next === cur) break;
      cur = stripZwspLocal(next).trim() || cur;
    }
    return cur;
  }

  function matchStructuredCnNonVocab(slice) {
    var m;
    m = CN_PERCENT_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_ORDINAL_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_YEAR_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_TIME_HALF_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_TIME_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_MONTH_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_DAY_RUN_RE.exec(slice);
    if (m) return m[0];
    m = CN_CURRENCY_RUN_RE.exec(slice);
    if (m) return m[0];
    return '';
  }

  function isNonVocabToken(tok) {
    if (tok == null) return true;
    var s = stripZwspLocal(tok).trim();
    if (!s) return true;
    if (REAL_WORD_EXCEPTIONS[s]) return false;
    // Anything with zero Hanzi (pure whitespace, punctuation, ASCII, digits, URLs, Latin loanwords)
    if (!HAS_HANZI_RE.test(s)) return true;
    // ·-joined foreign transliterations (e.g. 哈利·波特)
    var mt = TRANSLIT_RUN_RE.exec(s);
    if (mt && mt[0].length === s.length) return true;
    // Arabic digit ordinals / dates / times / currency (e.g. 第2集, 2026年, 12月, 29日, 50块)
    var mo = DIGIT_ORDINAL_RUN_RE.exec(s);
    if (mo && mo[0].length === s.length) return true;
    var md = DIGIT_UNIT_RUN_RE.exec(s);
    if (md && md[0].length === s.length) return true;
    // Pure Chinese numerals (e.g. 一, 二, 十, 二十三, 两千)
    if (CN_PURE_NUM_RE.test(s)) return true;
    // Structured Chinese numeral compounds (e.g. 百分之十, 三点半, 第二集, 二〇二六年, 十二月, 二十九日, 五十块)
    var mc = matchStructuredCnNonVocab(s);
    if (mc && mc.length === s.length) return true;
    return false;
  }

  function stripInlineSubTags(raw) {
    return toStr(raw)
      .replace(ASS_TAG_RE, '')
      .replace(VTT_WORD_TS_TAG_RE, '')
      .replace(BR_TAG_RE, ' ')
      .replace(INLINE_SUB_TAG_RE, '')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function joinCueLines(lines) {
    var out = '';
    for (var i = 0; i < lines.length; i++) {
      var line = stripInlineSubTags(lines[i]);
      if (!line) continue;
      if (!out) {
        out = line;
      } else {
        var prevCh = out.charAt(out.length - 1);
        var nextCh = line.charAt(0);
        if (isHanziChar(prevCh) && isHanziChar(nextCh)) {
          out += line;
        } else if (/[，。！？；：、）】》」』”’]$/.test(prevCh) && isHanziChar(nextCh)) {
          out += line;
        } else {
          out += ' ' + line;
        }
      }
    }
    return out.replace(/[ \t]+/g, ' ').trim();
  }

  function parseMs(hStr, mStr, sStr, msStr) {
    var h = hStr ? parseInt(hStr, 10) : 0;
    var m = parseInt(mStr, 10);
    var s = parseInt(sStr, 10);
    var ms = 0;
    if (msStr) {
      var padded = msStr;
      while (padded.length < 3) padded += '0';
      ms = parseInt(padded.slice(0, 3), 10);
    }
    return ((h * 3600 + m * 60 + s) * 1000) + ms;
  }

  function parseYtLine(line) {
    var m = YT_LINE_RE.exec(line);
    if (!m) return null;
    var g1, g2, g3;
    if (m[1] !== undefined) {
      g1 = m[1]; g2 = m[2]; g3 = m[3];
    } else if (m[4] !== undefined) {
      g1 = m[4]; g2 = m[5]; g3 = m[6];
    } else {
      g1 = m[7]; g2 = m[8]; g3 = m[9];
    }
    var h = 0, min = 0, sec = 0;
    if (g3 !== undefined) {
      h = parseInt(g1, 10);
      min = parseInt(g2, 10);
      sec = parseInt(g3, 10);
    } else {
      min = parseInt(g1, 10);
      sec = parseInt(g2, 10);
    }
    if (min >= 60 || sec >= 60) return null;
    return {
      startMs: ((h * 3600 + min * 60 + sec) * 1000),
      text: toStr(m[10]).trim()
    };
  }

  function detectFormat(text, requested) {
    var fmt = typeof requested === 'string' ? requested.trim().toLowerCase() : 'auto';
    if (fmt === 'srt' || fmt === 'vtt' || fmt === 'yt' || fmt === 'article') return fmt;
    if (/^\s*WEBVTT(?:\s|$)/m.test(text) && text.replace(/^\s+/, '').indexOf('WEBVTT') === 0) {
      return 'vtt';
    }
    if (VTT_TS_DETECT_RE.test(text)) return 'vtt';
    if (SRT_TS_DETECT_RE.test(text)) return 'srt';
    var lines = text.split('\n');
    var ytHits = 0;
    for (var i = 0; i < lines.length && i < 200; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;
      if (parseYtLine(ln)) {
        ytHits++;
        if (ytHits >= 2) return 'yt';
      }
    }
    return 'article';
  }

  function pushCue(cues, text, startMs, endMs, sourceType) {
    if (!text) return true;
    if (cues.length >= MAX_CUES) return false;
    cues.push({
      id: cues.length,
      text: text,
      startMs: typeof startMs === 'number' ? startMs : null,
      endMs: typeof endMs === 'number' ? endMs : null,
      sourceType: sourceType
    });
    return true;
  }

  function parseSrtOrVtt(text, isVtt, sourceType, warnings) {
    var cues = [];
    var truncated = false;
    var lines = text.split('\n');
    var i = 0;

    if (isVtt) {
      // Skip initial WEBVTT header block up to first blank line.
      var firstNonEmpty = 0;
      while (firstNonEmpty < lines.length && !lines[firstNonEmpty].trim()) firstNonEmpty++;
      if (firstNonEmpty < lines.length && /^WEBVTT(?:\s|$)/.test(lines[firstNonEmpty].trim())) {
        i = firstNonEmpty + 1;
        while (i < lines.length && lines[i].trim() !== '') i++;
      }
    }

    while (i < lines.length) {
      var trimmed = lines[i].trim();
      if (!trimmed) {
        i++;
        continue;
      }

      if (isVtt && /^(?:NOTE(?:\s|$)|STYLE$|REGION$)/.test(trimmed)) {
        i++;
        while (i < lines.length && lines[i].trim() !== '') i++;
        continue;
      }

      var tsMatch = CUE_TS_RE.exec(lines[i]);
      if (!tsMatch) {
        // Check if this line is a cue ID / SRT index immediately preceding a timestamp line.
        if (i + 1 < lines.length && CUE_TS_RE.test(lines[i + 1])) {
          if (!isVtt && !SRT_INDEX_RE.test(trimmed)) {
            i++;
            continue;
          }
          i++;
          tsMatch = CUE_TS_RE.exec(lines[i]);
        } else {
          i++;
          continue;
        }
      }

      var startMs = parseMs(tsMatch[1], tsMatch[2], tsMatch[3], tsMatch[4]);
      var endMs = parseMs(tsMatch[5], tsMatch[6], tsMatch[7], tsMatch[8]);
      i++;
      var bodyLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        // Recover cleanly if a malformed file omits blank lines between cues.
        if (CUE_TS_RE.test(lines[i])) break;
        bodyLines.push(lines[i]);
        i++;
      }
      var joined = joinCueLines(bodyLines);
      if (joined) {
        if (!pushCue(cues, joined, startMs, endMs >= startMs ? endMs : null, sourceType)) {
          truncated = true;
          warnings.push('Kept first ' + MAX_CUES + ' cues');
          break;
        }
      }
    }
    return { cues: cues, truncated: truncated };
  }

  function parseYtTranscript(text, sourceType, warnings) {
    var cues = [];
    var truncated = false;
    var lines = text.split('\n');
    var curStart = null;
    var curParts = [];

    var flushCurrent = function(nextStart) {
      if (curStart === null) return true;
      var body = joinCueLines(curParts);
      if (body) {
        var endMs = (typeof nextStart === 'number' && nextStart >= curStart) ? nextStart : null;
        if (!pushCue(cues, body, curStart, endMs, sourceType)) {
          truncated = true;
          warnings.push('Kept first ' + MAX_CUES + ' cues');
          return false;
        }
      }
      return true;
    };

    for (var i = 0; i < lines.length; i++) {
      var trimmed = lines[i].trim();
      if (!trimmed) continue;
      var parsed = parseYtLine(trimmed);
      if (parsed) {
        if (curStart !== null) {
          if (!flushCurrent(parsed.startMs)) {
            curStart = null;
            curParts = [];
            break;
          }
        }
        curStart = parsed.startMs;
        curParts = parsed.text ? [parsed.text] : [];
      } else if (curStart !== null) {
        curParts.push(trimmed);
      }
    }

    if (curStart !== null && !truncated) {
      flushCurrent(null);
    }
    return { cues: cues, truncated: truncated };
  }

  function splitArticleSentences(line) {
    var out = [];
    var start = 0;
    var i = 0;
    var len = line.length;
    while (i < len) {
      var ch = line.charAt(i);
      var isCjkEnd = (ch === '。' || ch === '！' || ch === '？' || ch === '；');
      var isAsciiEnd = false;
      if (!isCjkEnd && (ch === '!' || ch === '?' || ch === ';')) {
        // Avoid splitting inside URLs like https://x.com?a=1 or code tokens.
        var next = i + 1 < len ? line.charAt(i + 1) : '';
        var prev = i > 0 ? line.charAt(i - 1) : '';
        if ((next === '' || /\s/.test(next) || isHanziChar(next) || CLOSING_QUOTES[next]) &&
            !(ch === '?' && /[A-Za-z0-9/._-]/.test(prev) && /[A-Za-z0-9_=]/.test(next))) {
          isAsciiEnd = true;
        }
      }
      if (isCjkEnd || isAsciiEnd) {
        var end = i + 1;
        // Keep trailing repeated terminators (e.g. ！？) and closing quotes/brackets attached.
        while (end < len) {
          var tc = line.charAt(end);
          if (tc === '。' || tc === '！' || tc === '？' || tc === '!' || tc === '?' || CLOSING_QUOTES[tc]) {
            end++;
          } else {
            break;
          }
        }
        var piece = line.slice(start, end).trim();
        if (piece) out.push(piece);
        start = end;
        i = end;
      } else {
        i++;
      }
    }
    if (start < len) {
      var tail = line.slice(start).trim();
      if (tail) out.push(tail);
    }
    return out;
  }

  function parseArticle(text, sourceType, warnings) {
    var cues = [];
    var truncated = false;
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].trim();
      if (!raw || SEPARATOR_ROW_RE.test(raw)) continue;
      // Apply DMBatch prefix & markdown cleanup ONLY in article mode.
      var cleaned = cleanLinePrefixLocal(raw);
      cleaned = stripMarkdownInlineLocal(cleaned);
      cleaned = cleanLinePrefixLocal(cleaned);
      cleaned = stripMarkdownInlineLocal(cleaned).replace(/\u001f/g, ' ').replace(/[ \t]+/g, ' ').trim();
      if (!cleaned || SEPARATOR_ROW_RE.test(cleaned)) continue;
      // Skip bare numbering/bullet/dash leftovers.
      if (/^(?:[-*•·‣◦+—–]|\[\s*[xX]?\s*\]|\d{1,3}\s*\.(?!\d)|\d{1,3}\s*\)|(?:\(\s*\d{1,3}\s*\)|（\s*\d{1,3}\s*）)|\d{1,3}\s*[、．]|\d{1,3}\s*[:：]|[\u2460-\u2473])\s*$/.test(cleaned)) {
        continue;
      }
      var pieces = splitArticleSentences(cleaned);
      for (var p = 0; p < pieces.length; p++) {
        if (!pushCue(cues, pieces[p], null, null, sourceType)) {
          truncated = true;
          warnings.push('Kept first ' + MAX_CUES + ' cues');
          return { cues: cues, truncated: truncated };
        }
      }
    }
    return { cues: cues, truncated: truncated };
  }

  function parseTranscript(rawText, opts) {
    opts = opts || {};
    var sourceType = normalizeSourceType(opts.sourceType, 'native');
    var warnings = [];
    var truncated = false;

    var text = toStr(rawText);
    // Strip UTF-8 BOM and zero-width spaces; normalize line endings.
    text = text.replace(/^\uFEFF/, '');
    text = stripZwspLocal(text);
    text = text.replace(/\r\n|\r/g, '\n');

    if (text.length > MAX_INPUT_CHARS) {
      var cut = MAX_INPUT_CHARS;
      var lastCode = text.charCodeAt(cut - 1);
      if (lastCode >= 0xD800 && lastCode <= 0xDBFF) cut--;
      text = text.slice(0, cut);
      truncated = true;
      warnings.push('Input truncated to ' + MAX_INPUT_CHARS + ' characters');
    }

    var format = detectFormat(text, opts.format);
    var res;
    if (format === 'srt') {
      res = parseSrtOrVtt(text, false, sourceType, warnings);
    } else if (format === 'vtt') {
      res = parseSrtOrVtt(text, true, sourceType, warnings);
    } else if (format === 'yt') {
      res = parseYtTranscript(text, sourceType, warnings);
    } else {
      res = parseArticle(text, sourceType, warnings);
    }

    if (res.truncated) truncated = true;
    return {
      format: format,
      cues: res.cues,
      warnings: warnings,
      truncated: truncated
    };
  }

  // Stopwords that terminate heuristic ·-joined transliteration absorption when unspaced in Chinese text.
  var TRANSLIT_STOP_CHARS = Object.create(null);
  '和跟与或及在是有没不也都很太就还又再把被让给对为从到去来回上下进出说看听读编写想要求能会着了过呢吗吧啊呀嘛哦嗯'.split('').forEach(function(ch) {
    TRANSLIT_STOP_CHARS[ch] = true;
  });

  function mergeTranslitTokens(tokens) {
    var out = [];
    var i = 0;
    var n = tokens.length;
    while (i < n) {
      var tk = tokens[i];
      if ((tk.text === '·' || tk.text === '・') &&
          out.length > 0 && i + 1 < n &&
          out[out.length - 1].isHz && !out[out.length - 1].isNonVocab &&
          tokens[i + 1].isHz && !tokens[i + 1].isNonVocab &&
          (tokens[i + 1].isWord || !TRANSLIT_STOP_CHARS[tokens[i + 1].text])) {
        // Absorb left segment: 1 multi-char word, or up to 3 non-stop single Hanzi chars.
        var leftParts = [];
        var leftOffset = out[out.length - 1].offset;
        var prev = out[out.length - 1];
        if (prev.isWord) {
          leftParts.unshift(out.pop().text);
          leftOffset = prev.offset;
        } else {
          var lCount = 0;
          while (out.length > 0 && lCount < 3) {
            var candL = out[out.length - 1];
            if (!candL.isHz || candL.isNonVocab || candL.isWord || TRANSLIT_STOP_CHARS[candL.text]) break;
            leftParts.unshift(out.pop().text);
            leftOffset = candL.offset;
            lCount++;
          }
          if (leftParts.length === 0) {
            out.push(tk);
            i++;
            continue;
          }
        }
        // Absorb right segment(s), chaining across any additional ·/・ in multi-part names.
        var mergedText = leftParts.join('');
        var j = i;
        while (j + 1 < n && (tokens[j].text === '·' || tokens[j].text === '・')) {
          var dotText = tokens[j].text;
          var nextTk = tokens[j + 1];
          if (!nextTk.isHz || nextTk.isNonVocab) break;
          if (!nextTk.isWord && TRANSLIT_STOP_CHARS[nextTk.text]) break;
          mergedText += dotText;
          j++;
          if (tokens[j].isWord) {
            mergedText += tokens[j].text;
            j++;
          } else {
            var rCount = 0;
            while (j < n && rCount < 4) {
              var candR = tokens[j];
              if (!candR.isHz || candR.isNonVocab || candR.isWord || TRANSLIT_STOP_CHARS[candR.text]) break;
              mergedText += candR.text;
              j++;
              rCount++;
            }
          }
        }
        if (mergedText.indexOf('·') !== -1 || mergedText.indexOf('・') !== -1) {
          out.push({ text: mergedText, isHz: true, isWord: false, isNonVocab: true, offset: leftOffset });
          i = j;
          continue;
        }
      }
      out.push(tk);
      i++;
    }
    return out;
  }

  function tokenizeForReader(text, lexPhraseMap, freqApi, pinyinPhrases) {
    var s = stripZwspLocal(text);
    var tokens = [];
    var n = s.length;
    var i = 0;
    var hasMiddleDot = false;

    while (i < n) {
      var slice = s.slice(i);
      var ch = s.charAt(i);
      var m;

      // 1. Whitespace run
      m = WS_RUN_RE.exec(slice);
      if (m) {
        tokens.push({ text: m[0], isHz: false, isWord: false, isNonVocab: true, offset: i });
        i += m[0].length;
        continue;
      }

      // 2. URL run
      if (ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W') {
        m = URL_RUN_RE.exec(slice);
        if (m) {
          tokens.push({ text: m[0], isHz: false, isWord: false, isNonVocab: true, offset: i });
          i += m[0].length;
          continue;
        }
      }

      // 3. Digit ordinal / date / time / currency / number runs (e.g. 第2集, 2026年, 12月, 29日, 50块, 12：30)
      if (ch === '第') {
        m = DIGIT_ORDINAL_RUN_RE.exec(slice);
        if (m) {
          tokens.push({ text: m[0], isHz: true, isWord: false, isNonVocab: true, offset: i });
          i += m[0].length;
          continue;
        }
      }
      if (ch >= '0' && ch <= '9') {
        m = DIGIT_UNIT_RUN_RE.exec(slice);
        if (m) {
          tokens.push({ text: m[0], isHz: HAS_HANZI_RE.test(m[0]), isWord: false, isNonVocab: true, offset: i });
          i += m[0].length;
          continue;
        }
      }

      // 4. Hanzi path: forward-max-match len = 6..2
      if (isHanziChar(ch)) {
        var maxLen = Math.min(MAX_MATCH_LEN, n - i);
        var matched = '';
        var len, sub;

        // Priority 1: User lexicon phrase map (mined 2..6 char words/aliases)
        if (lexPhraseMap) {
          for (len = maxLen; len >= 2; len--) {
            sub = s.slice(i, i + len);
            if (mapHas(lexPhraseMap, sub)) {
              matched = sub;
              break;
            }
          }
        }
        if (matched) {
          tokens.push({ text: matched, isHz: true, isWord: true, isNonVocab: isNonVocabToken(matched), offset: i });
          i += matched.length;
          continue;
        }

        // Priority 1.5: Structured Chinese date/time/percent/ordinal (keeps 三点半, 百分之十, 二〇二六年 whole)
        var cnNv = matchStructuredCnNonVocab(slice);
        if (cnNv) {
          tokens.push({ text: cnNv, isHz: true, isWord: false, isNonVocab: true, offset: i });
          i += cnNv.length;
          continue;
        }

        // Priority 2: DMFreq segmentation overlay (post-夜 patch + HSK1-3, active even when tier='off')
        if (freqApi && typeof freqApi.hasSegWord === 'function') {
          for (len = maxLen; len >= 2; len--) {
            sub = s.slice(i, i + len);
            if (freqApi.hasSegWord(sub)) {
              matched = sub;
              break;
            }
          }
        }
        if (matched) {
          tokens.push({ text: matched, isHz: true, isWord: true, isNonVocab: isNonVocabToken(matched), offset: i });
          i += matched.length;
          continue;
        }

        // Priority 3: PINYIN_PHRASES (hasOwn guarded against prototype pollution)
        if (pinyinPhrases) {
          for (len = maxLen; len >= 2; len--) {
            sub = s.slice(i, i + len);
            if (hasOwn(pinyinPhrases, sub)) {
              matched = sub;
              break;
            }
          }
        }
        if (matched) {
          tokens.push({ text: matched, isHz: true, isWord: true, isNonVocab: isNonVocabToken(matched), offset: i });
          i += matched.length;
          continue;
        }

        // Priority 4: Single Hanzi character fallback
        tokens.push({ text: ch, isHz: true, isWord: false, isNonVocab: isNonVocabToken(ch), offset: i });
        i += 1;
        continue;
      }

      // 5. Non-Hanzi ASCII word run (e.g. APP, WiFi, OK, v2.0, __proto__)
      m = ASCII_WORD_RUN_RE.exec(slice);
      if (m) {
        tokens.push({ text: m[0], isHz: false, isWord: false, isNonVocab: true, offset: i });
        i += m[0].length;
        continue;
      }

      // 6. Punctuation / symbol run (single char or repeated ellipsis/dash)
      if (ch === '·' || ch === '・') hasMiddleDot = true;
      var pEnd = i + 1;
      if (ch === '…' || ch === '.' || ch === '—' || ch === '-') {
        while (pEnd < n && s.charAt(pEnd) === ch) pEnd++;
      }
      var pText = s.slice(i, pEnd);
      tokens.push({ text: pText, isHz: false, isWord: false, isNonVocab: true, offset: i });
      i = pEnd;
    }

    return hasMiddleDot ? mergeTranslitTokens(tokens) : tokens;
  }

  function createSession(cues, knownSet, opts) {
    opts = opts || {};
    var cueList = Array.isArray(cues) ? cues.slice() : [];
    var n = cueList.length;

    var existingKeysSet = toInternalSet(opts.existingKeys, normalizeSentenceKeyLocal);
    var lexPhraseMap = opts.lexPhraseMap || null;
    var aliasMap = opts.aliasMap || null;
    var freqApi = opts.freqApi || null;
    var pinyinPhrases = opts.pinyinPhrases || null;

    var known = toInternalSet(knownSet);
    var ignored = toInternalSet(opts.ignoredSet);
    var demoted = toInternalSet(opts.demotedSet);

    // Judge-2 demotion-override rule: explicit 'new'|'learning' wordMeta entries override baseline/readerPrefs known.
    demoted.forEach(function(dw) {
      known.delete(dw);
      var canonDw = resolveAlias(dw, aliasMap);
      if (canonDw) known.delete(canonDw);
    });

    // Canonicalize initial known/ignored sets so lookup matches canonical postings.
    var canonKnown = new Set();
    known.forEach(function(kw) {
      var ck = resolveAlias(kw, aliasMap);
      if (ck && !demoted.has(ck) && !demoted.has(kw)) canonKnown.add(ck);
    });
    var canonIgnored = new Set();
    ignored.forEach(function(iw) {
      var ci = resolveAlias(iw, aliasMap);
      if (ci) canonIgnored.add(ci);
    });

    var cueTokens = new Array(n);
    var cueUniqueTokens = new Array(n);
    var alreadyMinedArr = new Array(n);
    var unknownCount = (typeof Int32Array === 'function') ? new Int32Array(n) : new Array(n);
    var posting = new Map();

    var counts = {
      total: n,
      i0: 0,
      i1: 0,
      i2plus: 0,
      alreadyMined: 0
    };

    function bucketAdd(u, delta) {
      if (u <= 0) counts.i0 += delta;
      else if (u === 1) counts.i1 += delta;
      else counts.i2plus += delta;
    }

    for (var i = 0; i < n; i++) {
      var cue = cueList[i] || { id: i, text: '', startMs: null, endMs: null, sourceType: 'native' };
      var text = toStr(cue.text);
      var key = normalizeSentenceKeyLocal(text);
      var isMined = Boolean(key && existingKeysSet.has(key));
      alreadyMinedArr[i] = isMined;
      if (isMined) counts.alreadyMined++;

      var toks = tokenizeForReader(text, lexPhraseMap, freqApi, pinyinPhrases);
      cueTokens[i] = toks;

      var seenInCue = Object.create(null);
      var uniq = [];
      var unk = 0;
      for (var t = 0; t < toks.length; t++) {
        var tk = toks[t];
        if (!tk.isHz || tk.isNonVocab || isNonVocabToken(tk.text)) continue;
        var canon = resolveAlias(tk.text, aliasMap);
        if (!canon || isNonVocabToken(canon)) continue;
        tk.canon = canon;
        if (seenInCue[canon]) continue;
        seenInCue[canon] = true;
        uniq.push(canon);
        var list = posting.get(canon);
        if (!list) {
          list = [i];
          posting.set(canon, list);
        } else {
          list.push(i);
        }
        if (!canonKnown.has(canon) && !canonIgnored.has(canon)) {
          unk++;
        }
      }
      cueUniqueTokens[i] = uniq;
      unknownCount[i] = unk;
      bucketAdd(unk, 1);
    }

    function snapshotCounts() {
      return {
        total: counts.total,
        i0: counts.i0,
        i1: counts.i1,
        i2plus: counts.i2plus,
        alreadyMined: counts.alreadyMined
      };
    }

    function applyPostingDelta(canon, isDecrement) {
      var deltaCues = [];
      var promotedToI1 = [];
      var list = posting.get(canon);
      if (list) {
        for (var j = 0; j < list.length; j++) {
          var ci = list[j];
          var oldU = unknownCount[ci];
          bucketAdd(oldU, -1);
          var newU = isDecrement ? (oldU > 0 ? oldU - 1 : 0) : (oldU + 1);
          unknownCount[ci] = newU;
          bucketAdd(newU, 1);
          deltaCues.push(ci);
          if (newU === 1) promotedToI1.push(ci);
        }
      }
      return { deltaCues: deltaCues, promotedToI1: promotedToI1 };
    }

    function markTokenKnown(tok) {
      var raw = stripZwspLocal(tok).trim();
      var canon = resolveAlias(raw, aliasMap);
      if (!canon || isNonVocabToken(canon) || canonKnown.has(canon)) {
        return { changed: false, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var wasSatisfied = canonIgnored.has(canon);
      canonKnown.add(canon);
      if (wasSatisfied) {
        return { changed: true, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var res = applyPostingDelta(canon, true);
      return {
        changed: true,
        deltaCues: res.deltaCues,
        promotedToI1: res.promotedToI1,
        counts: snapshotCounts()
      };
    }

    function unmarkTokenKnown(tok) {
      var raw = stripZwspLocal(tok).trim();
      var canon = resolveAlias(raw, aliasMap);
      if (!canon || !canonKnown.has(canon)) {
        return { changed: false, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      canonKnown.delete(canon);
      if (canonIgnored.has(canon)) {
        return { changed: true, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var res = applyPostingDelta(canon, false);
      return {
        changed: true,
        deltaCues: res.deltaCues,
        promotedToI1: res.promotedToI1,
        counts: snapshotCounts()
      };
    }

    function markTokenIgnored(tok) {
      var raw = stripZwspLocal(tok).trim();
      var canon = resolveAlias(raw, aliasMap);
      if (!canon || isNonVocabToken(canon) || canonIgnored.has(canon)) {
        return { changed: false, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var wasSatisfied = canonKnown.has(canon);
      canonIgnored.add(canon);
      if (wasSatisfied) {
        return { changed: true, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var res = applyPostingDelta(canon, true);
      return {
        changed: true,
        deltaCues: res.deltaCues,
        promotedToI1: res.promotedToI1,
        counts: snapshotCounts()
      };
    }

    function unmarkTokenIgnored(tok) {
      var raw = stripZwspLocal(tok).trim();
      var canon = resolveAlias(raw, aliasMap);
      if (!canon || !canonIgnored.has(canon)) {
        return { changed: false, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      canonIgnored.delete(canon);
      if (canonKnown.has(canon)) {
        return { changed: true, deltaCues: [], promotedToI1: [], counts: snapshotCounts() };
      }
      var res = applyPostingDelta(canon, false);
      return {
        changed: true,
        deltaCues: res.deltaCues,
        promotedToI1: res.promotedToI1,
        counts: snapshotCounts()
      };
    }

    function getBucket(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return null;
      var u = unknownCount[cueIdx];
      if (u <= 0) return 'i0';
      if (u === 1) return 'i1';
      return 'i2';
    }

    function isAlreadyMined(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return false;
      return alreadyMinedArr[cueIdx];
    }

    function getCue(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return null;
      return cueList[cueIdx];
    }

    function getCueCount() {
      return n;
    }

    function getCueTokens(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return [];
      return cueTokens[cueIdx].slice();
    }

    function getUnknownTokens(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return [];
      var uniq = cueUniqueTokens[cueIdx];
      var out = [];
      for (var i = 0; i < uniq.length; i++) {
        var tk = uniq[i];
        if (!canonKnown.has(tk) && !canonIgnored.has(tk)) out.push(tk);
      }
      return out;
    }

    function getUnknownCount(cueIdx) {
      if (cueIdx < 0 || cueIdx >= n) return 0;
      return unknownCount[cueIdx];
    }

    function isTokenKnown(tok) {
      var canon = resolveAlias(stripZwspLocal(tok).trim(), aliasMap);
      return Boolean(canon && canonKnown.has(canon));
    }

    function isTokenIgnored(tok) {
      var canon = resolveAlias(stripZwspLocal(tok).trim(), aliasMap);
      return Boolean(canon && canonIgnored.has(canon));
    }

    function buildMinePayload(cueIdx, targetToken, mineOpts) {
      mineOpts = mineOpts || {};
      if (cueIdx < 0 || cueIdx >= n) {
        return {
          ok: false,
          cueIdx: cueIdx,
          sentence: '',
          targetWord: '',
          hint: '',
          ankiCloze: '',
          clozeOk: false,
          clozeWarning: 'Cue not found',
          sourceType: 'ai',
          studied: true,
          canListen: false,
          canSpeak: false,
          aiBlockedSpeaking: false,
          nonHanzi: true,
          cueMeta: null
        };
      }
      var cue = cueList[cueIdx];
      var sent = toStr(cue.text).trim();
      var cueSource = normalizeSourceType(cue.sourceType, 'native');
      var optSource = mineOpts.sourceType != null ? normalizeSourceType(mineOpts.sourceType, cueSource) : cueSource;
      // Fail-closed: if either the cue or override is non-native, never permit Speaking.
      var effectiveSource = (cueSource !== 'native' || optSource !== 'native') ? 'ai' : 'native';
      var target = stripZwspLocal(targetToken).trim();
      var hint = stripZwspLocal(mineOpts.hint).trim();

      var clozeRes = effectiveSource === 'native'
        ? buildSpeakingClozeLocal(sent, target, hint)
        : { ok: false, ankiCloze: '', matchedCount: 0, warning: 'AI-generated line blocked from 3. Chinese Speaking' };

      var canSpeak = (effectiveSource === 'native' && clozeRes.ok);
      var nonHanzi = !hasHanziLocal(sent);

      return {
        ok: true,
        cueIdx: cueIdx,
        sentence: sent,
        targetWord: target,
        hint: hint,
        ankiCloze: canSpeak ? clozeRes.ankiCloze : '',
        clozeOk: clozeRes.ok,
        clozeWarning: clozeRes.warning,
        sourceType: effectiveSource,
        studied: mineOpts.studied !== false,
        canListen: sent.length > 0,
        canSpeak: canSpeak,
        aiBlockedSpeaking: effectiveSource !== 'native',
        nonHanzi: nonHanzi,
        cueMeta: {
          id: cue.id,
          startMs: typeof cue.startMs === 'number' ? cue.startMs : null,
          endMs: typeof cue.endMs === 'number' ? cue.endMs : null
        }
      };
    }

    return {
      markTokenKnown: markTokenKnown,
      unmarkTokenKnown: unmarkTokenKnown,
      markTokenIgnored: markTokenIgnored,
      unmarkTokenIgnored: unmarkTokenIgnored,
      getBucket: getBucket,
      isAlreadyMined: isAlreadyMined,
      getCue: getCue,
      getCueCount: getCueCount,
      getCueTokens: getCueTokens,
      getUnknownTokens: getUnknownTokens,
      getUnknownCount: getUnknownCount,
      getCounts: snapshotCounts,
      isTokenKnown: isTokenKnown,
      isTokenIgnored: isTokenIgnored,
      buildMinePayload: buildMinePayload
    };
  }

  var DMReader = {
    MAX_INPUT_CHARS: MAX_INPUT_CHARS,
    MAX_CUES: MAX_CUES,
    parseTranscript: parseTranscript,
    isHanziChar: isHanziChar,
    isNonVocabToken: isNonVocabToken,
    tokenizeForReader: tokenizeForReader,
    createSession: createSession
  };

  global.DMReader = DMReader;
})(typeof window !== 'undefined' ? window : globalThis);
