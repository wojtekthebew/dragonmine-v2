// DragonMine v2 — Words Ledger, Reading-First Word Detail, Character Studio, Ambient Sightings, Paste Gloss, Drift Sync, Smart Duplicates & Reversible Merge/Unmerge
(function(global) {
  'use strict';

  var STATUS_CHOP = {
    'new': '新',
    'learning': '学',
    'familiar': '熟',
    'known': '知'
  };

  var activeWord = null;
  var activeChar = null;
  var wordEditing = false;
  var charEditing = false;
  var ambientExpanded = false;
  var charAmbientExpanded = false;
  var dirtyWordDraft = null; // { headword, pinyin, meaning, notes }
  var mergeRewriteScenes = false;
  var showPasteGlossFallback = false;
  var pasteReqSeq = 0;
  var boundTab = false;
  var boundOverlay = false;

  function S() { return global.DM2; }
  function escH(v) { return typeof global.escHtml === 'function' ? global.escHtml(v) : String(v || ''); }
  function escA(v) { return S().escAttr(v); }
  function toastMsg(m) { if (typeof global.toast === 'function') global.toast(m); }
  function ico(name, size, cls) { return typeof global.DMIcon === 'function' ? global.DMIcon(name, size, cls) : ''; }
  function currentTtsRateLabel() {
    var r = typeof global.getTtsRate === 'function' ? global.getTtsRate() : 1.0;
    return r === 0.75 ? '0.75×' : '1×';
  }
  function ttsRateBtnHtml() {
    var r = typeof global.getTtsRate === 'function' ? global.getTtsRate() : 1.0;
    var isSlow = r === 0.75;
    return '<button type="button" class="btn btn-subtle btn-sm tts-rate-btn' + (isSlow ? ' is-slow' : '') + '" data-toggle-tts-rate="1" aria-pressed="' + (isSlow ? 'true' : 'false') + '" aria-label="Toggle speech speed">' + currentTtsRateLabel() + '</button>';
  }
  function mediaUrl(x) {
    if (!x || typeof x !== 'string') return '';
    if (global.DM_MEDIA && typeof global.DM_MEDIA.resolveUrl === 'function') return global.DM_MEDIA.resolveUrl(x);
    if (/^[\s\u0000-\u001f\u180e\u200b-\u200d\ufeff]*m[\t\n\r]*e[\t\n\r]*d[\t\n\r]*i[\t\n\r]*a[\t\n\r]*:/i.test(x)) return '';
    return x;
  }

  function sceneFallbackChar(sc) {
    var t = String((sc && sc._title) || '').trim();
    var m = t.match(/[\u4e00-\u9fff]/);
    return m ? m[0] : '景';
  }

  function statusLabel(status) {
    var labels = S().WORD_STATUS_LABELS || {};
    return Object.prototype.hasOwnProperty.call(labels, status) ? labels[status] : 'New';
  }

  function statusMarkHtml(status) {
    var safe = S().WORD_STATUSES.includes(status) ? status : 'new';
    return '<span class="status-mark status-mark--' + safe + '" aria-hidden="true"></span>';
  }

  function statusTextHtml(status) {
    var safe = S().WORD_STATUSES.includes(status) ? status : 'new';
    return '<span class="word-row-status status-text--' + safe + '">' +
      statusMarkHtml(safe) + '<span>' + escH(statusLabel(safe)) + '</span>' +
    '</span>';
  }

  function safeHtml(html) {
    return typeof global.safeCardHtml === 'function' ? global.safeCardHtml(html) : escH(html);
  }

  function normalizeRevealHtml(raw) {
    var normalized = String(raw || '').replace(
      /<span\s+style="color:\s*#e2c685;[^"]*">/gi,
      '<span class="cloze-mark">'
    );
    return safeHtml(normalized);
  }

  function copyTextSafe(text) {
    var val = String(text || '');
    if (!val) return;
    if (global.AndroidBridge && typeof global.AndroidBridge.copyText === 'function') {
      try {
        if (global.AndroidBridge.copyText(val)) {
          toastMsg('Copied ' + val);
          return;
        }
      } catch (e) {}
    }
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      global.navigator.clipboard.writeText(val).then(function() {
        toastMsg('Copied ' + val);
      }, function() {
        execCopyFallback(val);
      });
      return;
    }
    execCopyFallback(val);
  }

  function execCopyFallback(val) {
    try {
      var ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      toastMsg(ok ? ('Copied ' + val) : val);
    } catch (e) {
      toastMsg(val);
    }
  }

  // Parses Pleco / dictionary gloss strings into { pinyin, meaning }
  function parseGlossText(rawText, headword) {
    var raw = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!raw) return { pinyin: '', meaning: '' };
    var hw = String(headword || '').trim();

    // TSV format: word\tpinyin\tmeaning
    if (raw.indexOf('\t') !== -1) {
      var tsv = raw.split('\t').map(function(s) { return s.trim(); });
      if (tsv.length >= 3) return { pinyin: tsv[1], meaning: tsv.slice(2).join('; ') };
      if (tsv.length === 2) {
        if (/[\u4e00-\u9fff]/.test(tsv[0])) return { pinyin: '', meaning: tsv[1] };
        return { pinyin: tsv[0], meaning: tsv[1] };
      }
    }

    // Bracket/paren format: word [pinyin] meaning  or  word (pinyin) meaning
    var mBracket = raw.match(/^(?:[\u3400-\u4dbf\u4e00-\u9fff\s]+)?[\[\(【（]([a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿếề0-5\s'’·\-:]+)[\]\)】）]\s*[:\-—–]?\s*([\s\S]+)$/);
    if (mBracket) {
      return {
        pinyin: mBracket[1].trim(),
        meaning: mBracket[2].replace(/\s*\n+\s*/g, '; ').trim()
      };
    }

    // Multi-line format: word\npinyin\nmeaning  or  pinyin\nmeaning
    var lines = raw.split('\n').map(function(s) { return s.trim(); }).filter(Boolean);
    if (lines.length >= 2) {
      var toneOrNumPyRe = /^[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿếề0-5\s'’·\-]+$/;
      if (lines.length >= 3 && (lines[0] === hw || /[\u4e00-\u9fff]/.test(lines[0])) && toneOrNumPyRe.test(lines[1])) {
        return { pinyin: lines[1], meaning: lines.slice(2).join('; ') };
      }
      if (toneOrNumPyRe.test(lines[0]) && /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿếề1-5]/.test(lines[0])) {
        return { pinyin: lines[0], meaning: lines.slice(1).join('; ') };
      }
      if (lines[0] === hw && lines.length >= 2) {
        return { pinyin: '', meaning: lines.slice(1).join('; ') };
      }
      return { pinyin: '', meaning: lines.join('; ') };
    }

    // Dash-separated: pinyin — meaning  or  pinyin - meaning
    var mDash = raw.match(/^([a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿếề0-5\s'’]+)\s+[—–-]\s+(.+)$/);
    if (mDash && /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüńňǹḿếề1-5]/.test(mDash[1])) {
      return { pinyin: mDash[1].trim(), meaning: mDash[2].trim() };
    }

    // Strip leading headword if present
    var cleaned = raw;
    if (hw && cleaned.indexOf(hw) === 0) {
      cleaned = cleaned.slice(hw.length).replace(/^[\s:：\-—–]+/, '').trim();
    }
    return { pinyin: '', meaning: cleaned || raw };
  }

  function applyParsedGloss(rawText, snap) {
    if (!activeWord) return false;
    if (snap && (snap.seq !== pasteReqSeq || activeWord !== snap.word || !wordEditing)) return false;
    var parsed = parseGlossText(rawText, activeWord);
    if (!parsed.pinyin && !parsed.meaning) {
      toastMsg('Nothing to paste');
      return false;
    }
    syncDirtyDraftFromInputs();
    var cur = ensureDirtyDraft(activeWord);
    var pyEl = document.getElementById('wdPinyinIn');
    var meanEl = document.getElementById('wdMeaningIn');
    if (parsed.pinyin) {
      cur.pinyin = parsed.pinyin;
      if (pyEl) pyEl.value = parsed.pinyin;
    }
    if (parsed.meaning) {
      cur.meaning = parsed.meaning;
      if (meanEl) meanEl.value = parsed.meaning;
    }
    syncDirtyDraftFromInputs();
    showPasteGlossFallback = false;
    var box = document.getElementById('wdPasteGlossBox');
    if (box) box.hidden = true;
    toastMsg('Applied gloss' + (parsed.pinyin ? ' (Pinyin + meaning)' : ''));
    return true;
  }

  function ensureDirtyDraft(hw) {
    if (!dirtyWordDraft || dirtyWordDraft.headword !== hw) {
      var wm = S().getWordMeta(hw);
      dirtyWordDraft = {
        headword: hw,
        pinyin: wm.pinyin || '',
        meaning: wm.meaning || '',
        notes: wm.notes || ''
      };
    }
    return dirtyWordDraft;
  }

  function syncDirtyDraftFromInputs() {
    if (!activeWord || !wordEditing) return;
    var cur = ensureDirtyDraft(activeWord);
    var pyEl = document.getElementById('wdPinyinIn');
    var meanEl = document.getElementById('wdMeaningIn');
    var notesEl = document.getElementById('wdNotesIn');
    if (pyEl) cur.pinyin = pyEl.value;
    if (meanEl) cur.meaning = meanEl.value;
    if (notesEl) cur.notes = notesEl.value;
  }

  function getWordsState() {
    if (global.DM2Nav && global.DM2Nav.tabState && global.DM2Nav.tabState.words) {
      return global.DM2Nav.tabState.words;
    }
    return { scrollTop: 0, query: '', filter: 'all', sort: 'recent', focusWord: '' };
  }

  function filterAndSortWords(all, dupInfo, st) {
    var q = (st.query || '').trim();
    var qLower = q.toLowerCase();
    var out = all.filter(function(w) {
      if (st.filter === 'duplicates') {
        if (!dupInfo.byWord.has(w.headword)) return false;
      } else if (st.filter && st.filter !== 'all') {
        if (w.status !== st.filter) return false;
      }
      if (!q) return true;
      var hwHit = w.headword.toLowerCase().includes(qLower) ||
        (w.aliases || []).some(function(a) { return a.toLowerCase().includes(qLower); });
      if (hwHit) return true;
      if (w.meaning && w.meaning.toLowerCase().includes(qLower)) return true;
      if (w.notes && w.notes.toLowerCase().includes(qLower)) return true;
      if (S().matchesPinyinQuery(w.pinyinSearch, q)) return true;
      return false;
    });

    var sort = st.sort || 'recent';
    out.sort(function(a, b) {
      if (sort === 'count') return (b.encounterCount - a.encounterCount) || ((b.lastSeen || 0) - (a.lastSeen || 0));
      if (sort === 'first') return ((a.firstSeen || Number.MAX_SAFE_INTEGER) - (b.firstSeen || Number.MAX_SAFE_INTEGER)) || a.headword.localeCompare(b.headword);
      if (sort === 'pinyin') return (a.pinyinPlain || a.headword).localeCompare(b.pinyinPlain || b.headword);
      return ((b.lastSeen || 0) - (a.lastSeen || 0)) || a.headword.localeCompare(b.headword);
    });
    return out;
  }

  function syncSearchClearBtn() {
    var clr = document.getElementById('wordsSearchClear');
    var st = getWordsState();
    if (clr) clr.hidden = !(st.query && st.query.length > 0);
  }

  function bindWordsTabOnce(el) {
    if (boundTab || !el) return;
    boundTab = true;
    el.addEventListener('input', function(e) {
      if (e.target && e.target.id === 'wordsSearchIn') {
        var st = getWordsState();
        st.query = e.target.value;
        st.focusWord = '';
        syncSearchClearBtn();
        renderWordsListOnly();
      }
    });
    el.addEventListener('change', function(e) {
      if (e.target && e.target.id === 'wordsSortSel') {
        getWordsState().sort = e.target.value;
        renderWordsListOnly();
      }
    });
    el.addEventListener('click', function(e) {
      var flt = e.target.closest('[data-words-filter]');
      if (flt) {
        getWordsState().filter = flt.getAttribute('data-words-filter');
        renderWordsFilterBar();
        renderWordsListOnly();
        return;
      }
      var clr = e.target.closest('#wordsSearchClear');
      if (clr) {
        var st = getWordsState();
        st.query = '';
        st.focusWord = '';
        var inp = document.getElementById('wordsSearchIn');
        if (inp) { inp.value = ''; inp.focus(); }
        syncSearchClearBtn();
        renderWordsListOnly();
      }
    });
  }

  function renderWordsFilterBar() {
    var bar = document.getElementById('wordsFilterBar');
    if (!bar) return;
    var st = getWordsState();
    var all = S().getWordsIndex();
    var dupInfo = S().detectWordDuplicates(all);
    var counts = { all: all.length, 'new': 0, learning: 0, familiar: 0, known: 0 };
    all.forEach(function(w) {
      if (Object.prototype.hasOwnProperty.call(counts, w.status)) counts[w.status]++;
    });
    var tabs = [
      ['all', 'All', counts.all],
      ['new', 'New', counts['new']],
      ['learning', 'Learning', counts.learning],
      ['familiar', 'Familiar', counts.familiar],
      ['known', 'Known', counts.known]
    ];
    if (dupInfo.byWord.size > 0 || st.filter === 'duplicates') {
      tabs.push(['duplicates', 'Duplicates', dupInfo.byWord.size]);
    }
    bar.innerHTML = tabs.map(function(item) {
      var k = item[0];
      var lbl = item[1];
      var cnt = item[2];
      var active = st.filter === k;
      return '<button type="button" class="filter-tab' + (active ? ' active' : '') + '"' +
        ' data-words-filter="' + k + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        '<span>' + escH(lbl) + '</span> <span class="tab-cnt">(' + cnt + ')</span>' +
      '</button>';
    }).join('');
  }

  function renderWordsTab() {
    var el = document.getElementById('tab-words');
    if (!el) return;
    bindWordsTabOnce(el);
    var st = getWordsState();
    var existingInput = document.getElementById('wordsSearchIn');
    if (!existingInput) {
      el.innerHTML =
        '<div class="toolbar-open ledger-sticky">' +
          '<div class="words-search-row">' +
            '<div class="search-field">' +
              '<span class="search-ico" aria-hidden="true">' + ico('search', 16) + '</span>' +
              '<input id="wordsSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Search Hanzi, Pinyin, meaning...">' +
              '<button type="button" id="wordsSearchClear" class="search-clear" aria-label="Clear search"' + (st.query ? '' : ' hidden') + '>' + ico('close', 14) + '</button>' +
            '</div>' +
            '<select id="wordsSortSel" class="words-sort-sel" aria-label="Sort words">' +
              '<option value="recent"' + (st.sort === 'recent' ? ' selected' : '') + '>Recent</option>' +
              '<option value="count"' + (st.sort === 'count' ? ' selected' : '') + '>Most seen</option>' +
              '<option value="first"' + (st.sort === 'first' ? ' selected' : '') + '>First added</option>' +
              '<option value="pinyin"' + (st.sort === 'pinyin' ? ' selected' : '') + '>Pinyin A–Z</option>' +
            '</select>' +
          '</div>' +
          '<div class="words-toolbar-row2">' +
            '<div class="filter-rail-wrap">' +
              '<div id="wordsFilterBar" class="filter-rail" role="group" aria-label="Filter words by familiarity"></div>' +
            '</div>' +
            '<span id="wordsCountLbl" class="words-count-lbl">0</span>' +
          '</div>' +
        '</div>' +
        '<div id="wordsResultsBox" class="words-ledger"></div>';
    } else {
      if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
        existingInput.value = st.query || '';
      }
      var sortSel = document.getElementById('wordsSortSel');
      if (sortSel && sortSel.value !== (st.sort || 'recent')) sortSel.value = st.sort || 'recent';
      syncSearchClearBtn();
    }
    renderWordsFilterBar();
    renderWordsListOnly();
  }

  function renderWordsListOnly() {
    var box = document.getElementById('wordsResultsBox');
    if (!box) return;
    var st = getWordsState();
    var all = S().getWordsIndex();
    var dupInfo = S().detectWordDuplicates(all);
    var list = filterAndSortWords(all, dupInfo, st);
    var countLbl = document.getElementById('wordsCountLbl');
    if (countLbl) {
      countLbl.textContent = list.length + (all.length === list.length ? (list.length === 1 ? ' word' : ' words') : (' of ' + all.length));
    }

    if (!list.length) {
      box.innerHTML =
        '<div class="words-empty">' +
          '<p class="mini">' + (all.length ? 'No matching words. Try another Hanzi, Pinyin, or meaning.' : 'Words appear automatically from your mined targets.') + '</p>' +
        '</div>';
      return;
    }

    box.innerHTML = list.map(function(w) {
      var focused = st.focusWord && st.focusWord === w.headword;
      var dups = dupInfo.byWord.get(w.headword) || [];
      var preview = w.meaning || w.samplePlain || '';
      var sceneLabel = w.relatedScenes.length === 1 ? 'scene' : 'scenes';
      var extraBits = [];
      if (w.ambientCount > 0) extraBits.push('+' + w.ambientCount + ' ambient');
      if (w.aliases.length) extraBits.push('+' + w.aliases.length + ' merged');
      if (w.collectionIds.length) extraBits.push(w.collectionIds.length + ' col');

      return '<button type="button" class="word-row' + (focused ? ' is-focused' : '') + '"' +
        ' data-open-word="' + escA(w.headword) + '" data-status="' + escA(w.status) + '">' +
        '<span class="word-row-main">' +
          '<span class="word-row-head">' +
            '<span class="word-row-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
            (w.pinyinHtml ? '<span class="word-row-py">' + safeHtml(w.pinyinHtml) + '</span>' : '') +
          '</span>' +
          (preview ? '<span class="word-row-mean">' + escH(preview) + '</span>' : '') +
          (dups.length
            ? '<span class="word-row-dup-note">' + statusMarkHtml('new') + '<span>Possible duplicate of <span lang="zh-Hans">' + escH(dups[0].word) + '</span></span></span>'
            : '') +
          (extraBits.length
            ? '<span class="word-row-extra">' + escH(extraBits.join(' · ')) + '</span>'
            : '') +
        '</span>' +
        '<span class="word-row-side">' +
          statusTextHtml(w.status) +
          '<span class="word-row-meta">' + w.encounterCount + '× · ' + w.relatedScenes.length + ' ' + sceneLabel + '</span>' +
        '</span>' +
      '</button>';
    }).join('');
  }

  // ===== SHARED OVERLAY EVENT HANDLERS (WORD DETAIL + CHARACTER STUDIO) =====
  function bindWordOverlayOnce(ov) {
    if (boundOverlay || !ov) return;
    boundOverlay = true;
    ov.addEventListener('input', function(e) {
      if (!e.target) return;
      if (e.target.id === 'wdPinyinIn' || e.target.id === 'wdMeaningIn' || e.target.id === 'wdNotesIn') {
        syncDirtyDraftFromInputs();
      }
    });
    ov.addEventListener('change', function(e) {
      if (e.target && e.target.id === 'wdMergeRewriteChk') {
        mergeRewriteScenes = !!e.target.checked;
      }
    });
    ov.addEventListener('click', function(e) {
      var plecoEl = e.target.closest('[data-open-pleco]');
      if (plecoEl) {
        if (global.AndroidBridge && typeof global.AndroidBridge.openPleco === 'function') {
          e.preventDefault();
          global.AndroidBridge.openPleco(plecoEl.getAttribute('data-open-pleco') || '');
        }
        return;
      }

      // ---- Character Studio actions ----
      if (activeChar) {
        if (e.target.closest('#cdEditToggleBtn')) {
          charEditing = !charEditing;
          renderCharDetail();
          return;
        }
        if (e.target.closest('#cdCancelEditBtn')) {
          charEditing = false;
          renderCharDetail();
          return;
        }
        if (e.target.closest('#cdCopyBtn')) {
          copyTextSafe(activeChar);
          return;
        }
        var cdStatusBtn = e.target.closest('[data-cd-status]');
        if (cdStatusBtn) {
          var nextCStatus = cdStatusBtn.getAttribute('data-cd-status');
          if (S().setCharMeta(activeChar, { status: nextCStatus })) {
            S().recordActivity('Marked char "' + activeChar + '" as ' + statusLabel(nextCStatus));
            renderCharDetail();
            renderWordsListOnly();
            toastMsg('Character: ' + statusLabel(nextCStatus));
          }
          return;
        }
        if (e.target.closest('#cdSaveBtn')) {
          var kwEl = document.getElementById('cdKeywordIn');
          var cpEl = document.getElementById('cdPinyinIn');
          var cnEl = document.getElementById('cdNotesIn');
          var acEl = document.getElementById('cdHmmActorIn');
          var stEl = document.getElementById('cdHmmSetIn');
          var rmEl = document.getElementById('cdHmmRoomIn');
          var scEl = document.getElementById('cdHmmSceneIn');
          var saved = S().setCharMeta(activeChar, {
            keyword: kwEl ? kwEl.value.trim() : '',
            pinyin: cpEl ? cpEl.value.trim() : '',
            notes: cnEl ? cnEl.value.trim() : '',
            hmm: {
              actor: acEl ? acEl.value.trim() : '',
              set: stEl ? stEl.value.trim() : '',
              room: rmEl ? rmEl.value.trim() : '',
              scene: scEl ? scEl.value.trim() : ''
            }
          });
          if (saved) {
            S().recordActivity('Updated char "' + activeChar + '"');
            charEditing = false;
            renderCharDetail();
            toastMsg('Character saved');
          }
          return;
        }
        if (e.target.closest('#cdAmbientMoreBtn')) {
          charAmbientExpanded = !charAmbientExpanded;
          renderCharDetail();
          return;
        }
      }

      // ---- Word Detail actions ----
      if (e.target.closest('#wdEditToggleBtn') && activeWord) {
        if (wordEditing) {
          pasteReqSeq++;
          dirtyWordDraft = null;
          showPasteGlossFallback = false;
        }
        wordEditing = !wordEditing;
        renderWordDetail();
        return;
      }
      if (e.target.closest('#wdCancelEditBtn') && activeWord) {
        pasteReqSeq++;
        wordEditing = false;
        dirtyWordDraft = null;
        showPasteGlossFallback = false;
        renderWordDetail();
        return;
      }
      var statusBtn = e.target.closest('[data-wd-status]');
      if (statusBtn && activeWord) {
        var nextStatus = statusBtn.getAttribute('data-wd-status');
        if (S().setWordMeta(activeWord, { status: nextStatus })) {
          S().recordActivity('Marked "' + activeWord + '" as ' + statusLabel(nextStatus));
          renderWordDetail();
          renderWordsFilterBar();
          renderWordsListOnly();
          toastMsg('Status: ' + statusLabel(nextStatus));
        }
        return;
      }
      if (e.target.closest('#wdSaveBtn') && activeWord) {
        var pyEl = document.getElementById('wdPinyinIn');
        var meanEl = document.getElementById('wdMeaningIn');
        var notesEl = document.getElementById('wdNotesIn');
        var py = pyEl ? pyEl.value.trim() : '';
        var mean = meanEl ? meanEl.value.trim() : '';
        var notes = notesEl ? notesEl.value.trim() : '';
        if (S().setWordMeta(activeWord, { pinyin: py, meaning: mean, notes: notes })) {
          pasteReqSeq++;
          S().recordActivity('Updated word "' + activeWord + '"');
          wordEditing = false;
          dirtyWordDraft = null;
          showPasteGlossFallback = false;
          renderWordDetail();
          renderWordsListOnly();
          toastMsg('Word saved');
        }
        return;
      }
      if (e.target.closest('#wdAutoPyBtn') && activeWord) {
        var inp = document.getElementById('wdPinyinIn');
        var autoVal = typeof global.autoPinyin === 'function' ? global.autoPinyin(activeWord) : '';
        if (inp) {
          inp.value = autoVal;
          syncDirtyDraftFromInputs();
        }
        return;
      }
      if (e.target.closest('#wdPasteGlossBtn') && activeWord) {
        syncDirtyDraftFromInputs();
        var snap = { word: activeWord, seq: ++pasteReqSeq };
        if (global.AndroidBridge && typeof global.AndroidBridge.readClipboardText === 'function') {
          var clipTxt = '';
          try { clipTxt = global.AndroidBridge.readClipboardText() || ''; } catch (err) {}
          if (clipTxt.trim()) {
            applyParsedGloss(clipTxt, snap);
            return;
          }
        }
        if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.readText === 'function') {
          global.navigator.clipboard.readText().then(function(txt) {
            if (snap.seq !== pasteReqSeq || activeWord !== snap.word || !wordEditing) return;
            if (txt && txt.trim()) {
              applyParsedGloss(txt, snap);
            } else {
              showPasteGlossFallback = !showPasteGlossFallback;
              renderWordDetail();
            }
          }, function() {
            if (snap.seq !== pasteReqSeq || activeWord !== snap.word || !wordEditing) return;
            showPasteGlossFallback = !showPasteGlossFallback;
            renderWordDetail();
          });
          return;
        }
        showPasteGlossFallback = !showPasteGlossFallback;
        renderWordDetail();
        return;
      }
      if (e.target.closest('#wdApplyGlossBtn') && activeWord) {
        var area = document.getElementById('wdPasteGlossArea');
        applyParsedGloss(area ? area.value : '');
        return;
      }
      if (e.target.closest('#wdCopyBtn') && activeWord) {
        copyTextSafe(activeWord);
        return;
      }
      if (e.target.closest('#wdAmbientMoreBtn') && activeWord) {
        ambientExpanded = !ambientExpanded;
        renderWordDetail();
        return;
      }
      if (e.target.closest('#wdQueueReexportBtn') && activeWord) {
        var drift = S().getLexiconDriftForWord(activeWord);
        var queued = S().queueLexiconReExport(drift.dirtySceneIds);
        renderWordDetail();
        if (typeof global.refreshUI === 'function') global.refreshUI();
        toastMsg(queued > 0 ? ('Queued ' + queued + ' scene(s) for re-export') : 'Already queued');
        return;
      }
      if (e.target.closest('#wdAddColBtn') && activeWord) {
        syncDirtyDraftFromInputs();
        addCollectionFromWordDetail();
        return;
      }
      var colBtn = e.target.closest('[data-toggle-col]');
      if (colBtn && activeWord) {
        syncDirtyDraftFromInputs();
        var cid = colBtn.getAttribute('data-toggle-col');
        if (typeof S().toggleCollectionItemResult === 'function') {
          var tRes = S().toggleCollectionItemResult(cid, 'word', activeWord);
          renderWordDetail();
          renderWordsListOnly();
          if (tRes && tRes.ok) toastMsg(tRes.added ? 'Added to collection' : 'Removed from collection');
        } else {
          var added = S().toggleCollectionItem(cid, 'word', activeWord);
          renderWordDetail();
          renderWordsListOnly();
          toastMsg(added ? 'Added to collection' : 'Removed from collection');
        }
        return;
      }
      var dismissBtn = e.target.closest('[data-dismiss-dup]');
      if (dismissBtn && activeWord) {
        syncDirtyDraftFromInputs();
        var otherHw = dismissBtn.getAttribute('data-dismiss-dup');
        if (S().dismissDuplicatePair(activeWord, otherHw)) {
          renderWordDetail();
          renderWordsFilterBar();
          renderWordsListOnly();
          toastMsg('Dismissed suggestion');
        }
        return;
      }
      var unmBtn = e.target.closest('[data-unmerge-alias]');
      if (unmBtn && activeWord) {
        syncDirtyDraftFromInputs();
        var alias = unmBtn.getAttribute('data-unmerge-alias');
        if (!confirm('Unmerge "' + alias + '" from "' + activeWord + '"? Its previous notes and collection memberships will be restored.')) return;
        var res = S().unmergeWord(activeWord, alias);
        if (res.ok) {
          renderWordDetail();
          renderWordsFilterBar();
          renderWordsListOnly();
          if (global.v2Refresh) global.v2Refresh();
          var extra = '';
          if (res.restoredCount > 0) extra += ' (' + res.restoredCount + ' line(s) restored)';
          if (res.conflictCount > 0) extra += ' (' + res.conflictCount + ' skipped: edited since merge)';
          toastMsg('Unmerged "' + alias + '"' + extra);
        } else {
          toastMsg(res.error || 'Could not unmerge');
        }
        return;
      }
      var mergeBtn = e.target.closest('[data-merge-source]');
      if (mergeBtn && activeWord) {
        syncDirtyDraftFromInputs();
        var src = mergeBtn.getAttribute('data-merge-source');
        performMerge(activeWord, src);
        return;
      }
      if (e.target.closest('#wdManualMergeBtn') && activeWord) {
        syncDirtyDraftFromInputs();
        var sel = document.getElementById('wdMergeSelect');
        if (!sel || !sel.value) { toastMsg('Select a word to merge'); return; }
        performMerge(activeWord, sel.value);
        return;
      }
      if (e.target.closest('#wdDeleteMetaBtn') && activeWord) {
        if (!confirm('Remove saved entry "' + activeWord + '"? It has 0 active scene encounters.')) return;
        S().deleteWordMeta(activeWord);
        S().recordActivity('Removed word entry "' + activeWord + '"');
        wordEditing = false;
        dirtyWordDraft = null;
        if (global.DM2Nav && global.DM2Nav.back) global.DM2Nav.back();
        else closeWordDetail();
        if (typeof global.v2Refresh === 'function') global.v2Refresh();
        toastMsg('Word entry removed');
      }
    });
    ov.addEventListener('keydown', function(e) {
      if (e.target && e.target.id === 'wdNewColIn' && e.key === 'Enter') {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) return;
        syncDirtyDraftFromInputs();
        addCollectionFromWordDetail();
      }
    });
  }

  function performMerge(targetHw, sourceHw) {
    var rwChk = document.getElementById('wdMergeRewriteChk');
    var doRewrite = rwChk ? !!rwChk.checked : mergeRewriteScenes;
    var promptMsg = 'Merge "' + sourceHw + '" into "' + targetHw + '"? Encounters, notes, and collections will combine.' +
      (doRewrite ? ' Matching scene clozes will be rewritten (reversible).' : '') + ' You can unmerge later.';
    if (!confirm(promptMsg)) return;
    var res = S().mergeWords(targetHw, sourceHw, { rewriteScenes: doRewrite });
    if (res.ok) {
      activeWord = res.target;
      dirtyWordDraft = null;
      renderWordDetail();
      renderWordsFilterBar();
      renderWordsListOnly();
      if (global.v2Refresh) global.v2Refresh();
      var suffix = res.rewrittenCount > 0 ? (' (' + res.rewrittenCount + ' line(s) rewritten)') : '';
      toastMsg('Merged "' + sourceHw + '" into "' + res.target + '"' + suffix);
    } else {
      toastMsg(res.error || 'Could not merge');
    }
  }

  function addCollectionFromWordDetail() {
    var inp = document.getElementById('wdNewColIn');
    var name = inp ? inp.value.trim() : '';
    if (!name || !activeWord) { toastMsg('Enter a collection name'); return; }
    var col = S().createCollection(name);
    if (!col) return;
    var savedOk = true;
    if (!col.items.some(function(it) { return it.type === 'word' && it.id === activeWord; })) {
      if (typeof S().toggleCollectionItemResult === 'function') {
        var r = S().toggleCollectionItemResult(col.id, 'word', activeWord);
        savedOk = !!(r && r.ok);
      } else {
        savedOk = !!S().toggleCollectionItem(col.id, 'word', activeWord);
      }
    }
    renderWordDetail();
    renderWordsListOnly();
    if (savedOk) toastMsg('Saved to "' + col.name + '"');
  }

  function openWordDetail(rawWord, opts) {
    opts = opts || {};
    var hw = S().resolveHeadword(rawWord);
    if (!hw) { toastMsg('Word not found'); return; }
    if (!opts.skipHistory && global.DM2Nav && global.DM2Nav.pushCurrentView) {
      global.DM2Nav.pushCurrentView();
    }
    var sd = document.getElementById('sceneDetailOverlay');
    if (sd) sd.hidden = true;
    activeChar = null;
    charEditing = false;
    charAmbientExpanded = false;
    if (activeWord !== hw) {
      pasteReqSeq++;
      wordEditing = false;
      ambientExpanded = false;
      dirtyWordDraft = null;
      showPasteGlossFallback = false;
      mergeRewriteScenes = false;
    } else if (opts.edit !== undefined) {
      wordEditing = !!opts.edit;
    }
    if (opts.edit) wordEditing = true;
    activeWord = hw;
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov) return;
    bindWordOverlayOnce(ov);
    ov.hidden = false;
    if (global.DM2Nav && global.DM2Nav.syncBodyLock) global.DM2Nav.syncBodyLock();
    else document.body.classList.add('overlay-open');
    renderWordDetail();
    ov.scrollTop = Number(opts.restoreScrollTop || 0);
  }

  function openCharDetail(rawChar, opts) {
    opts = opts || {};
    var ch = String(rawChar || '').trim();
    if (!S().isHanziChar(ch)) { toastMsg('Character not found'); return; }
    if (!opts.skipHistory && global.DM2Nav && global.DM2Nav.pushCurrentView) {
      global.DM2Nav.pushCurrentView();
    }
    var sd = document.getElementById('sceneDetailOverlay');
    if (sd) sd.hidden = true;
    pasteReqSeq++;
    activeWord = null;
    wordEditing = false;
    dirtyWordDraft = null;
    showPasteGlossFallback = false;
    if (activeChar !== ch) {
      charEditing = false;
      charAmbientExpanded = false;
    } else if (opts.edit !== undefined) {
      charEditing = !!opts.edit;
    }
    if (opts.edit) charEditing = true;
    activeChar = ch;
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov) return;
    bindWordOverlayOnce(ov);
    ov.hidden = false;
    if (global.DM2Nav && global.DM2Nav.syncBodyLock) global.DM2Nav.syncBodyLock();
    else document.body.classList.add('overlay-open');
    renderCharDetail();
    ov.scrollTop = Number(opts.restoreScrollTop || 0);
  }

  function closeWordDetail() {
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov || ov.hidden) return false;
    ov.hidden = true;
    pasteReqSeq++;
    activeWord = null;
    activeChar = null;
    wordEditing = false;
    charEditing = false;
    dirtyWordDraft = null;
    showPasteGlossFallback = false;
    if (global.DM2Nav && global.DM2Nav.syncBodyLock) global.DM2Nav.syncBodyLock();
    return true;
  }

  function exitEditIfOpen() {
    var ov = document.getElementById('wordDetailOverlay');
    if (ov && !ov.hidden) {
      if (activeChar && charEditing) {
        charEditing = false;
        renderCharDetail();
        return true;
      }
      if (activeWord && wordEditing) {
        pasteReqSeq++;
        wordEditing = false;
        dirtyWordDraft = null;
        showPasteGlossFallback = false;
        renderWordDetail();
        return true;
      }
    }
    return false;
  }

  function buildMetaLineHtml(w) {
    var parts = ['Seen ' + w.encounterCount + '×'];
    if (w.ambientCount > 0) parts.push('Ambient ' + w.ambientCount + '×');
    parts.push(w.relatedScenes.length + ' ' + (w.relatedScenes.length === 1 ? 'scene' : 'scenes'));
    if (w.charCoverage && w.charCoverage.total > 0) {
      parts.push('Chars ' + w.charCoverage.familiar + '/' + w.charCoverage.total);
    }
    if (w.firstSeen && w.lastSeen) {
      var f = S().fmtDate(w.firstSeen);
      var l = S().fmtDate(w.lastSeen);
      parts.push(f === l ? f : (f + '–' + l));
    } else if (w.lastSeen) {
      parts.push(S().fmtDate(w.lastSeen));
    }
    return parts.map(escH).join(' · ');
  }

  function renderCharBreakdownStrip(w) {
    var hzChars = Array.from(w.headword).filter(S().isHanziChar);
    if (!hzChars.length) return '';
    var charIdx = S().getCharIndex();
    var charMap = new Map();
    charIdx.forEach(function(ce) { charMap.set(ce.char, ce); });
    var pinyinDict = (global.PINYIN_CHARS && typeof global.PINYIN_CHARS === 'object') ? global.PINYIN_CHARS : {};
    var syls = (w.pinyin || '').trim().split(/\s+/).filter(Boolean);
    var aligned = syls.length === hzChars.length;

    return '<div class="wd-char-strip" role="group" aria-label="Character breakdown">' +
      hzChars.map(function(ch, idx) {
        var ce = charMap.get(ch);
        var cm = S().getCharMeta(ch);
        var reading = (aligned && syls[idx]) || cm.pinyin || (Object.prototype.hasOwnProperty.call(pinyinDict, ch) ? String(pinyinDict[ch] || '') : '') || '';
        var st = ce ? ce.status : cm.status;
        var hasHmm = !!(ce && ce.hasHmm);
        return '<button type="button" class="wd-char-tile" data-open-char="' + escA(ch) + '" aria-label="Open character ' + escA(ch) + '">' +
          '<span class="wd-char-tile-top">' +
            statusMarkHtml(st) +
            (hasHmm ? '<span class="wd-char-hmm-dot" aria-label="Has HMM cue" title="Has HMM cue"></span>' : '') +
          '</span>' +
          '<span class="wd-char-tile-zi" lang="zh-Hans">' + escH(ch) + '</span>' +
          '<span class="wd-char-tile-py">' + escH(reading || '—') + '</span>' +
        '</button>';
      }).join('') +
    '</div>';
  }

  function renderWordDetailHeader(w) {
    return '<div class="overlay-head">' +
      '<button type="button" class="btn btn-subtle btn-sm overlay-back-btn" onclick="window._handleAndroidBack()">' +
        ico('back', 16) + '<span>Back</span>' +
      '</button>' +
      '<span class="overlay-head-title" lang="zh-Hans">' + escH(w.headword) + '</span>' +
      '<div class="overlay-head-actions">' +
        ttsRateBtnHtml() +
        '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-speak="' + escA(w.headword) + '" aria-label="Speak word">' + ico('volume', 17) + '</button>' +
        '<button type="button" id="wdCopyBtn" class="btn btn-subtle btn-icon btn-sm" aria-label="Copy word">' + ico('copy', 16) + '</button>' +
        '<button type="button" id="wdEditToggleBtn" class="btn btn-outline btn-sm wd-edit-btn' + (wordEditing ? ' is-active' : '') + '" aria-pressed="' + (wordEditing ? 'true' : 'false') + '">' +
          (wordEditing ? 'Done' : 'Edit') +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function renderWordDetailEditSheet(w, dupCandidates, otherWords, cols, colSet) {
    var draft = ensureDirtyDraft(w.headword);
    return '<div class="wd-edit-sheet">' +
      '<div class="wd-edit-head-min">' +
        '<span class="wd-edit-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
        (w.pinyinHtml ? '<span class="wd-edit-py">' + safeHtml(w.pinyinHtml) + '</span>' : '') +
      '</div>' +

      '<section class="wd-edit-section">' +
        '<div class="wd-lbl-row">' +
          '<label for="wdPinyinIn" class="field-lbl">Pinyin</label>' +
          '<button type="button" id="wdPasteGlossBtn" class="btn btn-outline btn-xs">Paste Gloss</button>' +
        '</div>' +
        (showPasteGlossFallback
          ? '<div id="wdPasteGlossBox" class="wd-paste-gloss-box">' +
              '<textarea id="wdPasteGlossArea" rows="3" placeholder="Paste Pleco entry (e.g. 着急 [zháo jí] anxious; worried)"></textarea>' +
              '<button type="button" id="wdApplyGlossBtn" class="btn btn-primary btn-xs">Apply Gloss</button>' +
            '</div>'
          : '') +
        '<div class="wd-input-row">' +
          '<input id="wdPinyinIn" type="text" value="' + escA(draft.pinyin) + '" placeholder="' + escA(w.pinyin || 'e.g. zháo jí') + '">' +
          '<button type="button" id="wdAutoPyBtn" class="btn btn-outline btn-sm">Auto</button>' +
        '</div>' +
        '<label for="wdMeaningIn" class="field-lbl">Meaning</label>' +
        '<input id="wdMeaningIn" type="text" value="' + escA(draft.meaning) + '" placeholder="' + escA(w.sampleMeaning || 'Custom meaning / gloss...') + '">' +
        '<label for="wdNotesIn" class="field-lbl">Personal notes</label>' +
        '<textarea id="wdNotesIn" rows="4" placeholder="Usage nuances, collocations, mnemonic...">' + escH(draft.notes) + '</textarea>' +
        '<div class="row-gap wd-save-row">' +
          '<button type="button" id="wdSaveBtn" class="btn btn-primary btn-sm">Save Word</button>' +
          '<button type="button" id="wdCancelEditBtn" class="btn btn-outline btn-sm">Cancel</button>' +
        '</div>' +
        ((w.encounterCount === 0 && w.hasUserMeta && !(w.aliases && w.aliases.length) && !w.archivedEncounterCount)
          ? '<div class="danger-zone">' +
              '<span class="mini">0 active encounters</span>' +
              '<button type="button" id="wdDeleteMetaBtn" class="btn btn-danger btn-sm btn-split-danger">Remove Entry</button>' +
            '</div>'
          : '') +
      '</section>' +

      '<section class="wd-edit-section">' +
        '<div class="lbl">Collections <span class="lbl-cnt">' + w.collectionIds.length + ' assigned</span></div>' +
        (cols.length
          ? '<div class="wd-col-toggle-grid">' + cols.map(function(c) {
              var on = colSet.has(c.id);
              return '<button type="button" class="btn ' + (on ? 'btn-primary' : 'btn-outline') + ' btn-xs wd-col-toggle" data-toggle-col="' + escA(c.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
                (on ? ico('check', 12) : ico('plus', 12)) + '<span>' + escH(c.name) + '</span>' +
              '</button>';
            }).join('') + '</div>'
          : '<p class="mini wd-hint-line">No custom collections yet. Create one below.</p>') +
        '<div class="wd-input-row">' +
          '<input id="wdNewColIn" type="text" placeholder="New collection name...">' +
          '<button type="button" id="wdAddColBtn" class="btn btn-outline btn-sm">' + ico('plus', 13) + '<span>Add</span></button>' +
        '</div>' +
      '</section>' +

      '<section class="wd-edit-section">' +
        '<div class="lbl">Duplicates &amp; merge <span class="lbl-cnt">' + w.aliases.length + ' merged</span></div>' +
        (w.aliases.length
          ? '<div class="wd-alias-group">' +
              '<p class="mini wd-hint-line">Merged variants (tap Unmerge to restore):</p>' +
              '<div class="wd-alias-row">' +
                w.aliases.map(function(a) {
                  return '<span class="alias-pill"><b lang="zh-Hans">' + escH(a) + '</b> ' +
                    '<button type="button" class="btn btn-outline btn-xs" data-unmerge-alias="' + escA(a) + '">Unmerge</button>' +
                  '</span>';
                }).join('') +
              '</div>' +
            '</div>'
          : '') +
        ((dupCandidates.length || otherWords.length)
          ? '<label class="wd-merge-rewrite-row">' +
              '<input id="wdMergeRewriteChk" type="checkbox"' + (mergeRewriteScenes ? ' checked' : '') + '>' +
              '<span>Also rewrite matching scene clozes (reversible)</span>' +
            '</label>'
          : '') +
        (dupCandidates.length
          ? '<div class="wd-dup-group">' +
              '<p class="mini wd-hint-line">Suggested duplicates:</p>' +
              dupCandidates.map(function(d) {
                var kindLbl = d.kind === 'homophone' ? 'Homophone' : 'Typo / Variant';
                var kindCls = d.kind === 'homophone' ? 'wd-dup-kind--homo' : 'wd-dup-kind--typo';
                return '<div class="wd-dup-row">' +
                  '<div class="wd-dup-main">' +
                    '<b lang="zh-Hans">' + escH(d.word) + '</b> ' +
                    '<span class="wd-dup-kind ' + kindCls + '">' + escH(kindLbl) + '</span>' +
                    '<div class="mini">' + escH(d.reason) + '</div>' +
                  '</div>' +
                  '<div class="wd-dup-actions">' +
                    '<button type="button" class="btn btn-outline btn-xs" data-merge-source="' + escA(d.word) + '">Merge</button>' +
                    '<button type="button" class="btn btn-subtle btn-xs" data-dismiss-dup="' + escA(d.word) + '">Not a dup</button>' +
                  '</div>' +
                '</div>';
              }).join('') +
            '</div>'
          : '') +
        (otherWords.length
          ? '<div class="wd-input-row">' +
              '<select id="wdMergeSelect" aria-label="Select word to merge">' +
                '<option value="">Merge another word into ' + escH(w.headword) + '...</option>' +
                otherWords.map(function(o) {
                  return '<option value="' + escA(o.headword) + '">' + escH(o.headword) + (o.pinyin ? ' (' + escH(o.pinyin) + ')' : '') + '</option>';
                }).join('') +
              '</select>' +
              '<button type="button" id="wdManualMergeBtn" class="btn btn-outline btn-sm">Merge</button>' +
            '</div>'
          : '<p class="mini">No other words available to merge.</p>') +
      '</section>' +
    '</div>';
  }

  function renderAmbientSectionHtml(list, expanded, btnId) {
    if (!list || !list.length) return '';
    var shown = expanded ? list : list.slice(0, 10);
    var rem = list.length - shown.length;
    return '<section class="wd-section">' +
      '<h2 class="wd-section-title">Ambient sightings <span class="wd-section-cnt">' + list.length + '</span></h2>' +
      shown.map(function(s) {
        return '<article class="quote-row wd-context-row">' +
          '<button type="button" class="wd-context-main" data-open-scene="' + escA(s.sceneId) + '">' +
            '<span class="wd-context-hanzi" lang="zh-Hans">' + escH(s.plain) + '</span>' +
            (s.pinyinHtml ? '<span class="wd-context-py">' + safeHtml(s.pinyinHtml) + '</span>' : '') +
            '<span class="wd-context-meta">' +
              '<span>' + escH(s.sceneTitle) + '</span>' +
              (s.hint ? ' · ' + escH(s.hint) : '') +
            '</span>' +
          '</button>' +
          '<div class="wd-context-acts">' +
            '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
            '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-go-sentence="' + escA(s.sentenceId) + '" data-go-scene="' + escA(s.sceneId) + '" aria-label="Open sentence">' + ico('ext', 14) + '</button>' +
          '</div>' +
        '</article>';
      }).join('') +
      (list.length > 10
        ? '<button type="button" id="' + btnId + '" class="btn btn-outline btn-sm wd-more-btn">' + (expanded ? 'Show fewer' : ('Show more (' + rem + ')')) + '</button>'
        : '') +
    '</section>';
  }

  function renderWordDetail() {
    if (activeChar) {
      renderCharDetail();
      return;
    }
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov || !activeWord) return;
    var allWords = S().getWordsIndex({ includeArchived: false });
    var w = allWords.find(function(x) { return x.headword === activeWord; });
    if (!w) {
      if (global.DM2Nav && global.DM2Nav.back) global.DM2Nav.back();
      else closeWordDetail();
      return;
    }
    var dupInfo = S().detectWordDuplicates(allWords);
    var dupCandidates = (dupInfo.byWord.get(w.headword) || []).slice(0, 8);
    var otherWords = allWords.filter(function(x) { return x.headword !== w.headword; });
    var cols = S().getCollections();
    var colSet = new Set(w.collectionIds);
    var assignedColNames = cols.filter(function(c) { return colSet.has(c.id); }).map(function(c) { return c.name; });
    var plecoUrl = 'plecoapi://x-callback-url/s?q=' + encodeURIComponent(w.headword);
    var chopChar = Object.prototype.hasOwnProperty.call(STATUS_CHOP, w.status) ? STATUS_CHOP[w.status] : '新';
    var drift = S().getLexiconDriftForWord(w.headword);

    var bodyHtml;
    if (wordEditing) {
      bodyHtml = renderWordDetailEditSheet(w, dupCandidates, otherWords, cols, colSet);
    } else {
      bodyHtml =
        '<div class="wd-layout">' +
          '<div class="wd-left-col">' +
            '<div class="wd-hero">' +
              '<div class="wd-hero-top">' +
                '<h1 class="wd-hanzi" lang="zh-Hans">' + escH(w.headword) + '</h1>' +
                '<span class="wd-chop wd-chop--' + escA(w.status) + '" lang="zh-Hans" role="img" aria-label="Status: ' + escA(statusLabel(w.status)) + '" title="' + escA(statusLabel(w.status)) + '">' + chopChar + '</span>' +
              '</div>' +
              '<div class="wd-py">' + (w.pinyinHtml ? safeHtml(w.pinyinHtml) : '<span class="mini">No Pinyin</span>') + '</div>' +
              (w.meaning ? '<div class="wd-gloss">' + escH(w.meaning) + '</div>' : '') +
              '<div class="wd-meta-row">' +
                '<div class="wd-meta-line">' + buildMetaLineHtml(w) + '</div>' +
                '<a class="wd-pleco-link" href="' + escA(plecoUrl) + '" data-open-pleco="' + escA(w.headword) + '"><span>Pleco</span>' + ico('ext', 12) + '</a>' +
              '</div>' +
              (w.archivedEncounterCount
                ? '<div class="mini wd-arch-note">+' + w.archivedEncounterCount + ' in archived scenes</div>'
                : '') +
            '</div>' +

            renderCharBreakdownStrip(w) +

            '<div class="status-seg wd-fam-band" role="group" aria-label="Familiarity status">' +
              S().WORD_STATUSES.map(function(stKey) {
                var active = w.status === stKey;
                return '<button type="button" class="status-seg-btn' + (active ? ' active' : '') + '" data-wd-status="' + stKey + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
                  escH(statusLabel(stKey)) +
                '</button>';
              }).join('') +
            '</div>' +

            (drift.count > 0
              ? '<div class="wd-drift-banner" role="status">' +
                  '<span>' + drift.count + ' exported Anki card' + (drift.count === 1 ? '' : 's') + ' ha' + (drift.count === 1 ? 's' : 've') + ' lexicon updates</span>' +
                  '<button type="button" id="wdQueueReexportBtn" class="btn btn-gold btn-xs">Queue Re-Export</button>' +
                '</div>'
              : '') +

            (w.notes
              ? '<section class="wd-section">' +
                  '<h2 class="wd-section-title">Note</h2>' +
                  '<p class="wd-note-prose">' + escH(w.notes) + '</p>' +
                '</section>'
              : '') +
          '</div>' +

          '<div class="wd-right-col">' +
            '<section class="wd-section">' +
              '<h2 class="wd-section-title">In context <span class="wd-section-cnt">' + w.relatedSentences.length + '</span></h2>' +
              (w.relatedSentences.length
                ? w.relatedSentences.map(function(s) {
                    return '<article class="quote-row wd-context-row">' +
                      '<button type="button" class="wd-context-main" data-open-scene="' + escA(s.sceneId) + '">' +
                        '<span class="wd-context-hanzi" lang="zh-Hans">' + normalizeRevealHtml(s.revealHtml) + '</span>' +
                        (s.pinyinHtml ? '<span class="wd-context-py">' + safeHtml(s.pinyinHtml) + '</span>' : '') +
                        '<span class="wd-context-meta">' +
                          '<span>' + escH(s.sceneTitle) + '</span>' +
                          (s.matchedForm !== w.headword ? ' · matched <span lang="zh-Hans">' + escH(s.matchedForm) + '</span>' : '') +
                          (s.hint ? ' · ' + escH(s.hint) : '') +
                        '</span>' +
                      '</button>' +
                      '<div class="wd-context-acts">' +
                        '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
                        '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-go-sentence="' + escA(s.sentenceId) + '" data-go-scene="' + escA(s.sceneId) + '" aria-label="Open sentence">' + ico('ext', 14) + '</button>' +
                      '</div>' +
                    '</article>';
                  }).join('')
                : '<p class="mini">No active sentence encounters yet.</p>') +
            '</section>' +

            renderAmbientSectionHtml(w.ambientSentences, ambientExpanded, 'wdAmbientMoreBtn') +

            '<section class="wd-section">' +
              '<h2 class="wd-section-title">Appears in <span class="wd-section-cnt">' + w.relatedScenes.length + '</span></h2>' +
              (w.relatedScenes.length
                ? '<div class="wd-scene-strip">' + w.relatedScenes.map(function(sc) {
                    var imgUrl = mediaUrl(sc.image);
                    return '<button type="button" class="home-scene-tile wd-scene-card" data-open-scene="' + escA(sc.id) + '">' +
                      '<span class="wd-scene-media">' +
                        (imgUrl
                          ? '<img src="' + escA(imgUrl) + '" alt="">'
                          : '<span class="no-img" lang="zh-Hans">' + escH(sceneFallbackChar(sc)) + '</span>') +
                      '</span>' +
                      '<span class="wd-scene-cap">' + escH(sc._title) + '</span>' +
                    '</button>';
                  }).join('') + '</div>'
                : '<p class="mini">No linked scenes yet.</p>') +
            '</section>' +

            ((assignedColNames.length || w.aliases.length || dupCandidates.length)
              ? '<section class="wd-section wd-colophon">' +
                  (assignedColNames.length
                    ? '<div class="wd-colophon-line"><span class="wd-colophon-lbl">Collections</span><span>' + escH(assignedColNames.join(' · ')) + '</span></div>'
                    : '') +
                  (w.aliases.length
                    ? '<div class="wd-colophon-line"><span class="wd-colophon-lbl">Merged</span><span lang="zh-Hans">' + escH(w.aliases.join(', ')) + '</span></div>'
                    : '') +
                  (dupCandidates.length
                    ? '<div class="wd-colophon-line wd-dup-hint">' + statusMarkHtml('new') + '<span>Possible duplicate: <span lang="zh-Hans">' + escH(dupCandidates.map(function(d) { return d.word; }).join(', ')) + '</span> — tap Edit to merge.</span></div>'
                    : '') +
                '</section>'
              : '') +
          '</div>' +
        '</div>';
    }

    ov.innerHTML = renderWordDetailHeader(w) + '<div class="wrap wd-wrap">' + bodyHtml + '</div>';
  }

  // ===== CHARACTER STUDIO (RENDERED INSIDE #wordDetailOverlay) =====
  function renderCharDetailHeader(ch) {
    return '<div class="overlay-head">' +
      '<button type="button" class="btn btn-subtle btn-sm overlay-back-btn" onclick="window._handleAndroidBack()">' +
        ico('back', 16) + '<span>Back</span>' +
      '</button>' +
      '<span class="overlay-head-title" lang="zh-Hans">' + escH(ch) + '</span>' +
      '<div class="overlay-head-actions">' +
        ttsRateBtnHtml() +
        '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-speak="' + escA(ch) + '" aria-label="Speak character">' + ico('volume', 17) + '</button>' +
        '<button type="button" id="cdCopyBtn" class="btn btn-subtle btn-icon btn-sm" aria-label="Copy character">' + ico('copy', 16) + '</button>' +
        '<button type="button" id="cdEditToggleBtn" class="btn btn-outline btn-sm wd-edit-btn' + (charEditing ? ' is-active' : '') + '" aria-pressed="' + (charEditing ? 'true' : 'false') + '">' +
          (charEditing ? 'Done' : 'Edit') +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function renderCharDetail() {
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov || !activeChar) return;
    var ch = activeChar;
    var allChars = S().getCharIndex({ includeArchived: false });
    var ce = allChars.find(function(x) { return x.char === ch; });
    var cm = S().getCharMeta(ch);
    var pinyinDict = (global.PINYIN_CHARS && typeof global.PINYIN_CHARS === 'object') ? global.PINYIN_CHARS : {};
    var autoCharPy = Object.prototype.hasOwnProperty.call(pinyinDict, ch) ? String(pinyinDict[ch] || '') : '';
    var eff = ce || {
      char: ch,
      status: cm.status,
      customPinyin: cm.pinyin,
      pinyin: cm.pinyin || autoCharPy,
      pinyinHtml: (cm.pinyin || autoCharPy) ? (typeof global.colorPinyinHtml === 'function' ? global.colorPinyinHtml(cm.pinyin || autoCharPy, null) : escH(cm.pinyin || autoCharPy)) : '',
      keyword: cm.keyword,
      notes: cm.notes,
      hmm: cm.hmm,
      hasHmm: !!(cm.hmm.actor || cm.hmm.set || cm.hmm.room || cm.hmm.scene),
      words: [],
      wordCount: 0,
      ambientSentences: []
    };
    var chopChar = Object.prototype.hasOwnProperty.call(STATUS_CHOP, eff.status) ? STATUS_CHOP[eff.status] : '新';
    var plecoUrl = 'plecoapi://x-callback-url/s?q=' + encodeURIComponent(ch);

    var bodyHtml;
    if (charEditing) {
      bodyHtml = '<div class="wd-edit-sheet">' +
        '<div class="wd-edit-head-min">' +
          '<span class="wd-edit-zi" lang="zh-Hans">' + escH(ch) + '</span>' +
          (eff.pinyinHtml ? '<span class="wd-edit-py">' + safeHtml(eff.pinyinHtml) + '</span>' : '') +
        '</div>' +
        '<section class="wd-edit-section">' +
          '<label for="cdKeywordIn" class="field-lbl">Keyword</label>' +
          '<input id="cdKeywordIn" type="text" value="' + escA(cm.keyword || '') + '" placeholder="Core keyword for this character...">' +
          '<label for="cdPinyinIn" class="field-lbl">Pinyin override</label>' +
          '<input id="cdPinyinIn" type="text" value="' + escA(cm.pinyin || '') + '" placeholder="' + escA(autoCharPy || 'e.g. zháo') + '">' +
          '<label for="cdNotesIn" class="field-lbl">Notes</label>' +
          '<textarea id="cdNotesIn" rows="3" placeholder="Components, etymology, confusables...">' + escH(cm.notes || '') + '</textarea>' +
        '</section>' +
        '<section class="wd-edit-section">' +
          '<div class="lbl">HMM cue</div>' +
          '<div class="cd-hmm-grid">' +
            '<input id="cdHmmActorIn" type="text" value="' + escA((cm.hmm && cm.hmm.actor) || '') + '" placeholder="Actor">' +
            '<input id="cdHmmSetIn" type="text" value="' + escA((cm.hmm && cm.hmm.set) || '') + '" placeholder="Set">' +
            '<input id="cdHmmRoomIn" type="text" value="' + escA((cm.hmm && cm.hmm.room) || '') + '" placeholder="Room">' +
          '</div>' +
          '<textarea id="cdHmmSceneIn" rows="2" placeholder="One-sentence movie scene..." style="margin-top:8px">' + escH((cm.hmm && cm.hmm.scene) || '') + '</textarea>' +
          '<div class="row-gap wd-save-row">' +
            '<button type="button" id="cdSaveBtn" class="btn btn-primary btn-sm">Save Character</button>' +
            '<button type="button" id="cdCancelEditBtn" class="btn btn-outline btn-sm">Cancel</button>' +
          '</div>' +
        '</section>' +
      '</div>';
    } else {
      var hmmParts = [];
      if (eff.hmm && eff.hmm.actor) hmmParts.push('Actor: ' + eff.hmm.actor);
      if (eff.hmm && eff.hmm.set) hmmParts.push('Set: ' + eff.hmm.set);
      if (eff.hmm && eff.hmm.room) hmmParts.push('Room: ' + eff.hmm.room);

      var grouped = {};
      S().WORD_STATUSES.forEach(function(k) { grouped[k] = []; });
      eff.words.forEach(function(w) {
        var sk = S().WORD_STATUSES.includes(w.status) ? w.status : 'new';
        grouped[sk].push(w);
      });

      var graphHtml = S().WORD_STATUSES.filter(function(k) { return grouped[k].length > 0; }).map(function(k) {
        return '<div class="cd-word-group">' +
          '<div class="cd-word-group-title">' + statusMarkHtml(k) + '<span>' + escH(statusLabel(k)) + ' (' + grouped[k].length + ')</span></div>' +
          grouped[k].map(function(w) {
            return '<button type="button" class="word-row" data-open-word="' + escA(w.headword) + '" data-status="' + escA(w.status) + '">' +
              '<span class="word-row-main">' +
                '<span class="word-row-head">' +
                  '<span class="word-row-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
                  (w.pinyinHtml ? '<span class="word-row-py">' + safeHtml(w.pinyinHtml) + '</span>' : '') +
                '</span>' +
                (w.meaning ? '<span class="word-row-mean">' + escH(w.meaning) + '</span>' : '') +
              '</span>' +
              '<span class="word-row-side"><span class="word-row-meta">' + w.encounterCount + '×</span></span>' +
            '</button>';
          }).join('') +
        '</div>';
      }).join('');

      bodyHtml =
        '<div class="wd-layout">' +
          '<div class="wd-left-col">' +
            '<div class="wd-hero">' +
              '<div class="wd-hero-top">' +
                '<h1 class="wd-hanzi" lang="zh-Hans">' + escH(ch) + '</h1>' +
                '<span class="wd-chop wd-chop--' + escA(eff.status) + '" lang="zh-Hans" role="img" aria-label="Status: ' + escA(statusLabel(eff.status)) + '">' + chopChar + '</span>' +
              '</div>' +
              '<div class="wd-py">' + (eff.pinyinHtml ? safeHtml(eff.pinyinHtml) : '<span class="mini">No Pinyin</span>') + '</div>' +
              (eff.keyword ? '<div class="wd-gloss">' + escH(eff.keyword) + '</div>' : '') +
              '<div class="wd-meta-row">' +
                '<div class="wd-meta-line">' + eff.wordCount + ' ' + (eff.wordCount === 1 ? 'word' : 'words') + (eff.ambientSentences.length ? (' · ' + eff.ambientSentences.length + ' ambient') : '') + '</div>' +
                '<a class="wd-pleco-link" href="' + escA(plecoUrl) + '" data-open-pleco="' + escA(ch) + '"><span>Pleco</span>' + ico('ext', 12) + '</a>' +
              '</div>' +
            '</div>' +

            '<div class="status-seg wd-fam-band" role="group" aria-label="Character familiarity status">' +
              S().WORD_STATUSES.map(function(stKey) {
                var active = eff.status === stKey;
                return '<button type="button" class="status-seg-btn' + (active ? ' active' : '') + '" data-cd-status="' + stKey + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
                  escH(statusLabel(stKey)) +
                '</button>';
              }).join('') +
            '</div>' +

            ((hmmParts.length || (eff.hmm && eff.hmm.scene))
              ? '<section class="wd-section">' +
                  '<h2 class="wd-section-title">HMM Cue</h2>' +
                  (hmmParts.length ? '<div class="memory-cue">' + escH(hmmParts.join(' · ')) + '</div>' : '') +
                  ((eff.hmm && eff.hmm.scene) ? '<p class="wd-note-prose" style="margin-top:6px">' + escH(eff.hmm.scene) + '</p>' : '') +
                '</section>'
              : '') +

            (eff.notes
              ? '<section class="wd-section">' +
                  '<h2 class="wd-section-title">Notes</h2>' +
                  '<p class="wd-note-prose">' + escH(eff.notes) + '</p>' +
                '</section>'
              : '') +
          '</div>' +

          '<div class="wd-right-col">' +
            '<section class="wd-section">' +
              '<h2 class="wd-section-title"><span>Words with <span lang="zh-Hans">' + escH(ch) + '</span></span> <span class="wd-section-cnt">' + eff.wordCount + '</span></h2>' +
              (graphHtml || '<p class="mini">No mined words contain this character yet.</p>') +
            '</section>' +
            renderAmbientSectionHtml(eff.ambientSentences, charAmbientExpanded, 'cdAmbientMoreBtn') +
          '</div>' +
        '</div>';
    }

    ov.innerHTML = renderCharDetailHeader(ch) + '<div class="wrap wd-wrap">' + bodyHtml + '</div>';
  }

  var DM2Words = {
    renderWordsTab: renderWordsTab,
    renderWordsListOnly: renderWordsListOnly,
    renderWordsFilterBar: renderWordsFilterBar,
    openWordDetail: openWordDetail,
    openCharDetail: openCharDetail,
    closeWordDetail: closeWordDetail,
    closeCharDetail: closeWordDetail,
    renderWordDetail: renderWordDetail,
    renderCharDetail: renderCharDetail,
    parseGlossText: parseGlossText,
    exitEditIfOpen: exitEditIfOpen,
    isEditing: function() { return activeChar ? charEditing : wordEditing; },
    getActiveWord: function() { return activeWord; },
    getActiveChar: function() { return activeChar; },
    setActiveWord: function(w) { activeWord = w; activeChar = null; },
    clearActiveWord: function() { pasteReqSeq++; activeWord = null; wordEditing = false; dirtyWordDraft = null; showPasteGlossFallback = false; },
    clearActiveChar: function() { activeChar = null; charEditing = false; charAmbientExpanded = false; }
  };

  global.DM2Words = DM2Words;
  global.openWordDetail = openWordDetail;
  global.openCharDetail = openCharDetail;
  global.closeWordDetail = closeWordDetail;
})(typeof window !== 'undefined' ? window : globalThis);
