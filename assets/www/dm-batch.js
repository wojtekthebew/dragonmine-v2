// DragonMine v2 — LLM-Resilient Batch Paste & Reading Pack Parser (pure JS, zero DOM deps)
(function(global) {
  'use strict';

  var MAX_READING_LINES = 12;
  var MAX_BATCH_ROWS = 100;

  var HANZI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  var UNICODE_WS_RE = /[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g;
  var FULLWIDTH_ASCII_ALPHA_RE = /[\uFF21-\uFF3A\uFF41-\uFF5A]/g;
  // Require whitespace or non-digit after full-width colon so times like 1：30开会 / 12：30开会 stay intact.
  var NUM_PREFIX_RE = /^\s*(?:\d{1,3}\s*\.(?!\d)\s*|\d{1,3}\s*\)\s*|(?:\(\s*\d{1,3}\s*\)|（\s*\d{1,3}\s*）)\s*|\d{1,3}\s*[、．]\s*|\d{1,3}\s*(?::\s+|：(?:\s+|(?!\d)))|[\u2460-\u2473]\s*)/;
  var BULLET_PREFIX_RE = /^\s*(?:[-*•·‣◦+—–]|\[\s*[xX]?\s*\])\s+/;
  var BARE_PREFIX_RE = /^(?:[-*•·‣◦+—–]|\[\s*[xX]?\s*\]|\d{1,3}\s*\.(?!\d)|\d{1,3}\s*\)|(?:\(\s*\d{1,3}\s*\)|（\s*\d{1,3}\s*）)|\d{1,3}\s*[、．]|\d{1,3}\s*[:：]|[\u2460-\u2473])\s*$/;
  var SEPARATOR_ROW_RE = /^[\s|:\uFF5C-]+$/;
  var BOLD_ITALIC_STAR_RE = /\*\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*\*/g;
  var BOLD_STAR_RE = /\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g;
  var BOLD_UNDER_RE = /(^|[^A-Za-z0-9_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^A-Za-z0-9_])/g;
  var INLINE_CODE_RE = /`([^`\r\n]+)`/g;
  var EXISTING_CLOZE_RE = /\{\{c[0-9]{1,3}::/;
  var DUNDER_JS_KEYS = Object.create(null);
  DUNDER_JS_KEYS['__proto__'] = true;
  DUNDER_JS_KEYS['__defineGetter__'] = true;
  DUNDER_JS_KEYS['__defineSetter__'] = true;
  DUNDER_JS_KEYS['__lookupGetter__'] = true;
  DUNDER_JS_KEYS['__lookupSetter__'] = true;
  DUNDER_JS_KEYS['__constructor__'] = true;
  DUNDER_JS_KEYS['__init__'] = true;
  DUNDER_JS_KEYS['__main__'] = true;

  function toStr(val) {
    return val == null ? '' : String(val);
  }

  function stripZwsp(s) {
    return toStr(s).replace(/\u200B/g, '');
  }

  function normalizeSourceType(raw, defaultValue) {
    if (raw == null) return defaultValue;
    var s = stripZwsp(raw).replace(UNICODE_WS_RE, '');
    if (!s) return defaultValue;
    s = s.replace(FULLWIDTH_ASCII_ALPHA_RE, function(ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    }).toLowerCase();
    return s === 'native' ? 'native' : 'ai';
  }

  function hasHanzi(s) {
    return HANZI_RE.test(toStr(s));
  }

  function normalizeSentenceKey(s) {
    return stripZwsp(s).replace(/\s+/g, '').trim();
  }

  function buildExistingSet(existingPlains) {
    var out = new Set();
    if (!existingPlains) return out;
    if (Object.prototype.toString.call(existingPlains) === '[object Set]' && typeof existingPlains.forEach === 'function') {
      existingPlains.forEach(function(item) {
        var key = normalizeSentenceKey(item);
        if (key) out.add(key);
      });
    } else if (Array.isArray(existingPlains)) {
      for (var i = 0; i < existingPlains.length; i++) {
        var key = normalizeSentenceKey(existingPlains[i]);
        if (key) out.add(key);
      }
    }
    return out;
  }

  function stripOnePrefix(text) {
    var mNum = NUM_PREFIX_RE.exec(text);
    if (mNum) {
      var afterNum = text.slice(mNum[0].length);
      if (afterNum.trim().length > 0) return afterNum;
      return text;
    }
    var mBul = BULLET_PREFIX_RE.exec(text);
    if (mBul) {
      var afterBul = text.slice(mBul[0].length);
      if (afterBul.trim().length > 0) return afterBul;
      return text;
    }
    return text;
  }

  function cleanLinePrefix(raw) {
    var s = stripZwsp(raw).trim();
    if (!s) return '';
    // Up to 4 passes so deeply nested prefixes like "- 1. ① 句子" clean cleanly.
    for (var pass = 0; pass < 4; pass++) {
      var next = stripOnePrefix(s).trim();
      if (next === s) break;
      s = next;
    }
    return s;
  }

  function stripMarkdownInline(raw) {
    var s = toStr(raw);
    if (!s) return '';
    // Two passes handle nested wrappers such as **`你好`** and ***`你好`***.
    for (var pass = 0; pass < 2; pass++) {
      var prev = s;
      s = s.replace(INLINE_CODE_RE, '$1');
      s = s.replace(BOLD_ITALIC_STAR_RE, '$1');
      s = s.replace(BOLD_STAR_RE, '$1');
      s = s.replace(BOLD_UNDER_RE, function(full, lead, inner) {
        var candidate = '__' + inner + '__';
        if (DUNDER_JS_KEYS[candidate]) return full;
        return lead + inner;
      });
      if (s === prev) break;
    }
    return s;
  }

  function sanitizeClozePart(s) {
    return stripZwsp(s)
      .replace(/\u001f/g, ' ')
      .replace(/[{}]/g, '')
      .replace(/:{2,}/g, ':')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanMetadataPart(raw) {
    return stripMarkdownInline(stripZwsp(raw))
      .replace(/\u001f/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[;；]+$/, '')
      .trim();
  }

  function isSeparatorRow(line) {
    var s = toStr(line).trim();
    return s.length > 0 && SEPARATOR_ROW_RE.test(s);
  }

  function stripOuterTablePipes(line) {
    var s = toStr(line).trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.length > 0 && s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.trim();
  }

  function isSpanInOrAfterUnclosedDoubleBraces(sent, startIdx) {
    var before = sent.slice(0, startIdx);
    var openBefore = before.lastIndexOf('{{');
    var closeBefore = before.lastIndexOf('}}');
    return openBefore > closeBefore;
  }

  function buildSpeakingCloze(sentence, targetWord, hint) {
    var sent = stripZwsp(sentence).replace(/\u001f/g, ' ').trim();
    var rawTarget = stripZwsp(targetWord).replace(/\u001f/g, ' ').trim();
    var safeHint = sanitizeClozePart(hint).replace(/^:+/, '').trim();

    if (!sent) {
      return { ok: false, ankiCloze: '', matchedCount: 0, warning: 'Sentence is empty' };
    }
    if (EXISTING_CLOZE_RE.test(sent)) {
      return {
        ok: false,
        ankiCloze: '',
        matchedCount: 0,
        warning: 'Sentence already contains cloze or brace markup — skipped for Speaking'
      };
    }
    if (!rawTarget) {
      return { ok: false, ankiCloze: '', matchedCount: 0, warning: 'Target word is empty — skipped for Speaking' };
    }

    // Preserve adjacent leading/trailing cloze metacharacters outside the cloze span
    // instead of silently deleting them from the sentence text.
    var coreStartOff = 0;
    while (coreStartOff < rawTarget.length) {
      var lc = rawTarget.charAt(coreStartOff);
      if (lc === ':' || lc === '{' || lc === '}') coreStartOff++;
      else break;
    }
    var coreEndOff = rawTarget.length;
    while (coreEndOff > coreStartOff) {
      var rc = rawTarget.charAt(coreEndOff - 1);
      if (rc === ':' || rc === '{' || rc === '}') coreEndOff--;
      else break;
    }
    var coreTarget = rawTarget.slice(coreStartOff, coreEndOff).trim();
    if (!coreTarget) {
      return { ok: false, ankiCloze: '', matchedCount: 0, warning: 'Target word is empty — skipped for Speaking' };
    }
    // Re-align core offsets if trimming internal spaces around edge metacharacters moved them.
    var trimmedCoreRel = rawTarget.indexOf(coreTarget, coreStartOff);
    if (trimmedCoreRel !== -1) {
      coreStartOff = trimmedCoreRel;
      coreEndOff = trimmedCoreRel + coreTarget.length;
    }
    var safeTarget = sanitizeClozePart(coreTarget);
    if (safeTarget !== coreTarget) {
      return {
        ok: false,
        ankiCloze: '',
        matchedCount: 0,
        warning: 'Target word contains unsupported brace or double-colon markup — skipped for Speaking'
      };
    }

    var matchedCount = 0;
    var chosenIdx = -1;
    var firstIdx = -1;
    var pos = 0;
    while (pos <= sent.length) {
      var idx = sent.indexOf(rawTarget, pos);
      if (idx === -1) break;
      if (firstIdx === -1) firstIdx = idx;
      var spanStart = idx + coreStartOff;
      if (chosenIdx === -1 && !isSpanInOrAfterUnclosedDoubleBraces(sent, spanStart)) {
        chosenIdx = idx;
      }
      matchedCount++;
      pos = idx + rawTarget.length;
    }

    if (matchedCount === 0) {
      return {
        ok: false,
        ankiCloze: '',
        matchedCount: 0,
        warning: 'Target word not found — skipped for Speaking'
      };
    }
    if (chosenIdx === -1) {
      return {
        ok: false,
        ankiCloze: '',
        matchedCount: 0,
        warning: 'Sentence already contains cloze or brace markup — skipped for Speaking'
      };
    }

    var clozeStart = chosenIdx + coreStartOff;
    var clozeEnd = chosenIdx + coreEndOff;
    var inner = safeHint ? (safeTarget + '::' + safeHint) : safeTarget;
    var cloze = '{{c1::' + inner + '}}';
    var ankiCloze = sent.slice(0, clozeStart) + cloze + sent.slice(clozeEnd);
    var warning = matchedCount > 1
      ? ('Target word appears ' + matchedCount + ' times — clozed first occurrence' + (chosenIdx !== firstIdx ? ' outside braces' : ''))
      : '';

    return {
      ok: true,
      ankiCloze: ankiCloze,
      matchedCount: matchedCount,
      warning: warning
    };
  }

  function cleanReadingLine(raw) {
    var s = cleanLinePrefix(raw);
    s = stripMarkdownInline(s);
    s = cleanLinePrefix(s);
    s = stripMarkdownInline(s);
    return s.replace(/\u001f/g, ' ').replace(/[ \t]+/g, ' ').trim();
  }

  function isBlankOrEmptyPrefix(trimmed) {
    if (!trimmed) return true;
    // Catch standalone bullets, checkboxes, numbering prefixes, and dashes with no content following.
    if (BARE_PREFIX_RE.test(trimmed)) return true;
    return false;
  }

  function normalizeCap(raw, fallback) {
    var n = Number(raw);
    if (Number.isInteger(n) && n > 0) return n;
    return fallback;
  }

  function parseReadingPack(rawText, opts) {
    opts = opts || {};
    var maxLines = normalizeCap(opts.maxLines, MAX_READING_LINES);
    var sourceType = normalizeSourceType(opts.sourceType, 'ai');
    var emitListening = opts.emitListening !== false;
    var studied = opts.studied !== false;
    var existingSet = buildExistingSet(opts.existingPlains);

    var rawLines = toStr(rawText).split(/\r\n|\r|\n/);
    var lines = [];
    var seen = new Set();
    var skippedBlanks = 0;
    var duplicatesInPaste = 0;
    var alreadyInLibrary = 0;
    var overflowCount = 0;
    var nonHanziLines = [];
    var warnings = [];
    var errors = [];

    for (var i = 0; i < rawLines.length; i++) {
      var trimmed = stripZwsp(rawLines[i]).trim();
      if (isBlankOrEmptyPrefix(trimmed)) {
        skippedBlanks++;
        continue;
      }
      if (isSeparatorRow(trimmed)) {
        skippedBlanks++;
        continue;
      }
      var cleaned = cleanReadingLine(trimmed);
      if (!cleaned || isBlankOrEmptyPrefix(cleaned) || isSeparatorRow(cleaned)) {
        skippedBlanks++;
        continue;
      }
      var key = normalizeSentenceKey(cleaned);
      if (seen.has(key)) {
        duplicatesInPaste++;
        continue;
      }
      seen.add(key);

      if (lines.length >= maxLines) {
        overflowCount++;
        continue;
      }

      if (existingSet.has(key)) alreadyInLibrary++;
      if (!hasHanzi(cleaned)) nonHanziLines.push(lines.length);
      lines.push(cleaned);
    }

    if (overflowCount > 0) {
      warnings.push('Kept first ' + maxLines + ' of ' + (lines.length + overflowCount) + ' lines');
    }
    if (duplicatesInPaste > 0) {
      warnings.push('Skipped ' + duplicatesInPaste + ' duplicate line' + (duplicatesInPaste === 1 ? '' : 's'));
    }
    if (alreadyInLibrary > 0) {
      warnings.push(alreadyInLibrary + ' line' + (alreadyInLibrary === 1 ? '' : 's') + ' already in library');
    }
    if (nonHanziLines.length > 0) {
      warnings.push(nonHanziLines.length + ' line' + (nonHanziLines.length === 1 ? ' has' : 's have') + ' no Hanzi characters');
    }
    if (lines.length === 0) {
      errors.push('Add at least 1 Chinese line');
    }

    var targetDecks = lines.length > 0
      ? (emitListening ? ['reading', 'listening'] : ['reading'])
      : [];

    return {
      lines: lines,
      skippedBlanks: skippedBlanks,
      duplicatesInPaste: duplicatesInPaste,
      alreadyInLibrary: alreadyInLibrary,
      overflowCount: overflowCount,
      nonHanziLines: nonHanziLines,
      warnings: warnings,
      errors: errors,
      cardPreview: {
        readingCount: lines.length > 0 ? 1 : 0,
        listeningCount: emitListening ? lines.length : 0,
        targetDecks: targetDecks,
        sourceType: sourceType,
        studied: studied
      }
    };
  }

  function parseBatchRows(rawText, opts) {
    opts = opts || {};
    var maxRows = normalizeCap(opts.maxRows, MAX_BATCH_ROWS);
    // Fail-closed allowlist: empty/omitted defaults to 'native'; any non-empty value !== 'native' becomes 'ai'.
    var sourceType = normalizeSourceType(opts.sourceType, 'native');
    var targetListening = opts.targetListening !== false;
    var targetSpeaking = opts.targetSpeaking !== false;
    var studied = opts.studied !== false;
    var existingSet = buildExistingSet(opts.existingPlains);

    var rawLines = toStr(rawText).split(/\r\n|\r|\n/);
    var rows = [];
    var seen = new Set();
    var skippedBlanks = 0;
    var skippedSeparators = 0;
    var duplicatesInPaste = 0;
    var alreadyInLibraryCount = 0;
    var overflowCount = 0;
    var listeningCount = 0;
    var speakingCount = 0;
    var aiBlockedCount = 0;
    var warnings = [];
    var errors = [];

    for (var i = 0; i < rawLines.length; i++) {
      var raw = rawLines[i];
      var trimmed = stripZwsp(raw).trim();
      if (isBlankOrEmptyPrefix(trimmed)) {
        skippedBlanks++;
        continue;
      }

      var normLine = trimmed.replace(/\uFF5C/g, '|');
      if (isSeparatorRow(normLine)) {
        skippedSeparators++;
        continue;
      }

      var work = cleanLinePrefix(normLine);
      if (isBlankOrEmptyPrefix(work)) {
        skippedBlanks++;
        continue;
      }
      if (isSeparatorRow(work)) {
        skippedSeparators++;
        continue;
      }

      work = stripOuterTablePipes(work);
      if (!work) {
        skippedBlanks++;
        continue;
      }
      if (isSeparatorRow(work)) {
        skippedSeparators++;
        continue;
      }

      var parts = work.split('|');
      var sentence = cleanReadingLine(parts[0]);
      if (!sentence || isBlankOrEmptyPrefix(sentence)) {
        skippedBlanks++;
        continue;
      }

      var targetWord = parts.length >= 2 ? cleanMetadataPart(parts[1]) : '';
      var hintRaw = '';
      if (parts.length >= 3) {
        var tail = [];
        for (var p = 2; p < parts.length; p++) {
          var tp = parts[p].trim();
          if (tp.length > 0) tail.push(tp);
        }
        hintRaw = tail.join(' | ');
      }
      var hint = hintRaw ? cleanMetadataPart(hintRaw) : '';

      if (rows.length >= maxRows) {
        overflowCount++;
        continue;
      }

      var key = normalizeSentenceKey(sentence);
      var duplicateInPaste = seen.has(key);
      if (duplicateInPaste) {
        duplicatesInPaste++;
      } else {
        seen.add(key);
      }

      var alreadyInLibrary = existingSet.has(key);
      if (alreadyInLibrary && !duplicateInPaste) alreadyInLibraryCount++;

      var nonHanzi = !hasHanzi(sentence);
      var rowWarnings = [];
      if (duplicateInPaste) rowWarnings.push('Duplicate sentence in paste');
      if (alreadyInLibrary) rowWarnings.push('Already in library');
      if (nonHanzi) rowWarnings.push('No Hanzi characters');

      var clozeRes = sourceType === 'ai'
        ? { ok: false, ankiCloze: '', matchedCount: 0, warning: '' }
        : buildSpeakingCloze(sentence, targetWord, hint);

      var canListen = targetListening && !duplicateInPaste;
      var canSpeak = false;
      var aiBlockedSpeaking = false;

      if (sourceType === 'ai') {
        canSpeak = false;
        if (targetSpeaking) {
          aiBlockedSpeaking = true;
          aiBlockedCount++;
          rowWarnings.push('AI-generated line blocked from 3. Chinese Speaking');
        }
      } else if (targetSpeaking) {
        if (clozeRes.ok) {
          canSpeak = !duplicateInPaste;
          if (clozeRes.warning) rowWarnings.push(clozeRes.warning);
        } else {
          canSpeak = false;
          if (clozeRes.warning) rowWarnings.push(clozeRes.warning);
        }
      } else if (clozeRes.warning && !targetListening) {
        rowWarnings.push(clozeRes.warning);
      }

      if (canListen) listeningCount++;
      if (canSpeak) speakingCount++;

      rows.push({
        raw: raw,
        sentence: sentence,
        targetWord: targetWord,
        hint: hint,
        ankiCloze: clozeRes.ok ? clozeRes.ankiCloze : '',
        canListen: canListen,
        canSpeak: canSpeak,
        aiBlockedSpeaking: aiBlockedSpeaking,
        duplicateInPaste: duplicateInPaste,
        alreadyInLibrary: alreadyInLibrary,
        nonHanzi: nonHanzi,
        warnings: rowWarnings
      });
    }

    if (!targetListening && !targetSpeaking) {
      errors.push('Select at least one target deck (Listening or Speaking)');
    }
    if (sourceType === 'ai' && targetSpeaking) {
      var aiMsg = 'AI-generated lines cannot enter 3. Chinese Speaking (real native lines only)';
      if (!targetListening) {
        errors.push(aiMsg);
      } else {
        warnings.push(aiMsg + (aiBlockedCount > 0 ? (' — blocked ' + aiBlockedCount + ' row' + (aiBlockedCount === 1 ? '' : 's')) : ''));
      }
    }
    if (rows.length === 0) {
      errors.push('Paste at least 1 valid row');
    }
    if (overflowCount > 0) {
      warnings.push('Kept first ' + maxRows + ' of ' + (rows.length + overflowCount) + ' rows');
    }
    if (duplicatesInPaste > 0) {
      warnings.push('Skipped ' + duplicatesInPaste + ' duplicate row' + (duplicatesInPaste === 1 ? '' : 's'));
    }
    if (alreadyInLibraryCount > 0) {
      warnings.push(alreadyInLibraryCount + ' row' + (alreadyInLibraryCount === 1 ? '' : 's') + ' already in library');
    }

    return {
      rows: rows,
      skippedBlanks: skippedBlanks,
      skippedSeparators: skippedSeparators,
      duplicatesInPaste: duplicatesInPaste,
      overflowCount: overflowCount,
      listeningCount: listeningCount,
      speakingCount: speakingCount,
      aiBlockedCount: aiBlockedCount,
      warnings: warnings,
      errors: errors
    };
  }

  var DMBatch = {
    MAX_READING_LINES: MAX_READING_LINES,
    MAX_BATCH_ROWS: MAX_BATCH_ROWS,
    stripZwsp: stripZwsp,
    hasHanzi: hasHanzi,
    normalizeSentenceKey: normalizeSentenceKey,
    buildExistingSet: buildExistingSet,
    cleanLinePrefix: cleanLinePrefix,
    stripMarkdownInline: stripMarkdownInline,
    sanitizeClozePart: sanitizeClozePart,
    buildSpeakingCloze: buildSpeakingCloze,
    parseReadingPack: parseReadingPack,
    parseBatchRows: parseBatchRows
  };

  global.DMBatch = DMBatch;
})(typeof window !== 'undefined' ? window : globalThis);
