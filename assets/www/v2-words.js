// DragonMine v2 — Milestone 2: Words Ledger, Reading-First Word Detail, Familiarity, Collections, Duplicates & Merge/Unmerge
(function(global) {
  'use strict';

  var STATUS_CHOP = {
    'new': '新',
    'learning': '学',
    'familiar': '熟',
    'known': '知'
  };

  var activeWord = null;
  var wordEditing = false;
  var boundTab = false;
  var boundOverlay = false;

  function S() { return global.DM2; }
  function escH(v) { return typeof global.escHtml === 'function' ? global.escHtml(v) : String(v || ''); }
  function escA(v) { return S().escAttr(v); }
  function toastMsg(m) { if (typeof global.toast === 'function') global.toast(m); }
  function ico(name, size, cls) { return typeof global.DMIcon === 'function' ? global.DMIcon(name, size, cls) : ''; }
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

  function normalizeRevealHtml(raw) {
    return String(raw || '').replace(
      /<span\s+style="color:\s*#e2c685;[^"]*">/gi,
      '<span class="cloze-mark">'
    );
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
          '<p class="mini">' + (all.length ? 'No matching words. Try another Hanzi, Pinyin, or meaning.' : 'Words appear automatically from your mined cloze targets.') + '</p>' +
        '</div>';
      return;
    }

    box.innerHTML = list.map(function(w) {
      var focused = st.focusWord && st.focusWord === w.headword;
      var dups = dupInfo.byWord.get(w.headword) || [];
      var preview = w.meaning || w.samplePlain || '';
      var sceneLabel = w.relatedScenes.length === 1 ? 'scene' : 'scenes';
      var extraBits = [];
      if (w.aliases.length) extraBits.push('+' + w.aliases.length + ' merged');
      if (w.collectionIds.length) extraBits.push(w.collectionIds.length + ' col');

      return '<button type="button" class="word-row' + (focused ? ' is-focused' : '') + '"' +
        ' data-open-word="' + escA(w.headword) + '" data-status="' + escA(w.status) + '">' +
        '<span class="word-row-main">' +
          '<span class="word-row-head">' +
            '<span class="word-row-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
            (w.pinyinHtml ? '<span class="word-row-py">' + w.pinyinHtml + '</span>' : '') +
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

  // ===== WORD DETAIL OVERLAY (READING-FIRST + EDIT TOGGLE) =====
  function bindWordOverlayOnce(ov) {
    if (boundOverlay || !ov) return;
    boundOverlay = true;
    ov.addEventListener('click', function(e) {
      if (e.target.closest('#wdEditToggleBtn') && activeWord) {
        wordEditing = !wordEditing;
        renderWordDetail();
        return;
      }
      if (e.target.closest('#wdCancelEditBtn') && activeWord) {
        wordEditing = false;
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
          S().recordActivity('Updated word "' + activeWord + '"');
          wordEditing = false;
          renderWordDetail();
          renderWordsListOnly();
          toastMsg('Word saved');
        }
        return;
      }
      if (e.target.closest('#wdAutoPyBtn') && activeWord) {
        var inp = document.getElementById('wdPinyinIn');
        if (inp) inp.value = typeof global.autoPinyin === 'function' ? global.autoPinyin(activeWord) : '';
        return;
      }
      if (e.target.closest('#wdCopyBtn') && activeWord) {
        if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(activeWord)
            .then(function() { toastMsg('Copied ' + activeWord); })
            .catch(function() { toastMsg(activeWord); });
        } else {
          toastMsg(activeWord);
        }
        return;
      }
      if (e.target.closest('#wdAddColBtn') && activeWord) {
        addCollectionFromWordDetail();
        return;
      }
      var colBtn = e.target.closest('[data-toggle-col]');
      if (colBtn && activeWord) {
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
      var unmBtn = e.target.closest('[data-unmerge-alias]');
      if (unmBtn && activeWord) {
        var alias = unmBtn.getAttribute('data-unmerge-alias');
        if (!confirm('Unmerge "' + alias + '" from "' + activeWord + '"? Its previous notes and collection memberships will be restored.')) return;
        var res = S().unmergeWord(activeWord, alias);
        if (res.ok) {
          renderWordDetail();
          renderWordsFilterBar();
          renderWordsListOnly();
          toastMsg('Unmerged "' + alias + '"');
        } else {
          toastMsg(res.error || 'Could not unmerge');
        }
        return;
      }
      var mergeBtn = e.target.closest('[data-merge-source]');
      if (mergeBtn && activeWord) {
        var src = mergeBtn.getAttribute('data-merge-source');
        performMerge(activeWord, src);
        return;
      }
      if (e.target.closest('#wdManualMergeBtn') && activeWord) {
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
        addCollectionFromWordDetail();
      }
    });
  }

  function performMerge(targetHw, sourceHw) {
    if (!confirm('Merge "' + sourceHw + '" into "' + targetHw + '"? Encounters, notes, and collections will combine. You can unmerge later.')) return;
    var res = S().mergeWords(targetHw, sourceHw);
    if (res.ok) {
      activeWord = res.target;
      renderWordDetail();
      renderWordsFilterBar();
      renderWordsListOnly();
      if (global.v2Refresh) global.v2Refresh();
      toastMsg('Merged "' + sourceHw + '" into "' + res.target + '"');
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
    if (activeWord !== hw) {
      wordEditing = false;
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

  function closeWordDetail() {
    var ov = document.getElementById('wordDetailOverlay');
    if (!ov || ov.hidden) return false;
    ov.hidden = true;
    activeWord = null;
    wordEditing = false;
    if (global.DM2Nav && global.DM2Nav.syncBodyLock) global.DM2Nav.syncBodyLock();
    return true;
  }

  function exitEditIfOpen() {
    var ov = document.getElementById('wordDetailOverlay');
    if (ov && !ov.hidden && wordEditing) {
      wordEditing = false;
      renderWordDetail();
      return true;
    }
    return false;
  }

  function buildMetaLineHtml(w) {
    var parts = [
      w.encounterCount + '×',
      w.relatedScenes.length + ' ' + (w.relatedScenes.length === 1 ? 'scene' : 'scenes')
    ];
    if (w.firstSeen && w.lastSeen) {
      var f = S().fmtDate(w.firstSeen);
      var l = S().fmtDate(w.lastSeen);
      parts.push(f === l ? f : (f + '–' + l));
    } else if (w.lastSeen) {
      parts.push(S().fmtDate(w.lastSeen));
    }
    return parts.map(escH).join(' · ');
  }

  function renderWordDetailHeader(w) {
    return '<div class="overlay-head">' +
      '<button type="button" class="btn btn-subtle btn-sm overlay-back-btn" onclick="window._handleAndroidBack()">' +
        ico('back', 16) + '<span>Back</span>' +
      '</button>' +
      '<span class="overlay-head-title" lang="zh-Hans">' + escH(w.headword) + '</span>' +
      '<div class="overlay-head-actions">' +
        '<button type="button" class="btn btn-subtle btn-icon btn-sm" data-speak="' + escA(w.headword) + '" aria-label="Speak word">' + ico('volume', 17) + '</button>' +
        '<button type="button" id="wdCopyBtn" class="btn btn-subtle btn-icon btn-sm" aria-label="Copy word">' + ico('copy', 16) + '</button>' +
        '<button type="button" id="wdEditToggleBtn" class="btn btn-outline btn-sm wd-edit-btn' + (wordEditing ? ' is-active' : '') + '" aria-pressed="' + (wordEditing ? 'true' : 'false') + '">' +
          (wordEditing ? 'Done' : 'Edit') +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function renderWordDetailEditSheet(w, dupCandidates, otherWords, cols, colSet) {
    return '<div class="wd-edit-sheet">' +
      '<div class="wd-edit-head-min">' +
        '<span class="wd-edit-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
        (w.pinyinHtml ? '<span class="wd-edit-py">' + w.pinyinHtml + '</span>' : '') +
      '</div>' +

      '<section class="wd-edit-section">' +
        '<label for="wdPinyinIn" class="field-lbl">Pinyin</label>' +
        '<div class="wd-input-row">' +
          '<input id="wdPinyinIn" type="text" value="' + escA(w.customPinyin || w.pinyin || '') + '" placeholder="e.g. zháo jí">' +
          '<button type="button" id="wdAutoPyBtn" class="btn btn-outline btn-sm">Auto</button>' +
        '</div>' +
        '<label for="wdMeaningIn" class="field-lbl">Meaning</label>' +
        '<input id="wdMeaningIn" type="text" value="' + escA(w.customMeaning || '') + '" placeholder="' + escA(w.sampleMeaning || 'Custom meaning / gloss...') + '">' +
        '<label for="wdNotesIn" class="field-lbl">Personal notes</label>' +
        '<textarea id="wdNotesIn" rows="4" placeholder="Usage nuances, collocations, mnemonic...">' + escH(w.notes || '') + '</textarea>' +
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
        (dupCandidates.length
          ? '<div class="wd-dup-group">' +
              '<p class="mini wd-hint-line">Suggested duplicates:</p>' +
              dupCandidates.map(function(d) {
                return '<div class="wd-dup-row">' +
                  '<div><b lang="zh-Hans">' + escH(d.word) + '</b> <span class="mini">· ' + escH(d.reason) + '</span></div>' +
                  '<button type="button" class="btn btn-outline btn-xs" data-merge-source="' + escA(d.word) + '">Merge</button>' +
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

  function renderWordDetail() {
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
              '<div class="wd-py">' + (w.pinyinHtml || '<span class="mini">No Pinyin</span>') + '</div>' +
              (w.meaning ? '<div class="wd-gloss">' + escH(w.meaning) + '</div>' : '') +
              '<div class="wd-meta-row">' +
                '<div class="wd-meta-line">' + buildMetaLineHtml(w) + '</div>' +
                '<a class="wd-pleco-link" href="' + escA(plecoUrl) + '"><span>Pleco</span>' + ico('ext', 12) + '</a>' +
              '</div>' +
              (w.archivedEncounterCount
                ? '<div class="mini wd-arch-note">+' + w.archivedEncounterCount + ' in archived scenes</div>'
                : '') +
            '</div>' +

            '<div class="status-seg wd-fam-band" role="group" aria-label="Familiarity status">' +
              S().WORD_STATUSES.map(function(stKey) {
                var active = w.status === stKey;
                return '<button type="button" class="status-seg-btn' + (active ? ' active' : '') + '" data-wd-status="' + stKey + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
                  escH(statusLabel(stKey)) +
                '</button>';
              }).join('') +
            '</div>' +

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
                        (s.pinyinHtml ? '<span class="wd-context-py">' + s.pinyinHtml + '</span>' : '') +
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

  var DM2Words = {
    renderWordsTab: renderWordsTab,
    renderWordsListOnly: renderWordsListOnly,
    renderWordsFilterBar: renderWordsFilterBar,
    openWordDetail: openWordDetail,
    closeWordDetail: closeWordDetail,
    renderWordDetail: renderWordDetail,
    exitEditIfOpen: exitEditIfOpen,
    isEditing: function() { return wordEditing; },
    getActiveWord: function() { return activeWord; },
    setActiveWord: function(w) { activeWord = w; },
    clearActiveWord: function() { activeWord = null; wordEditing = false; }
  };

  global.DM2Words = DM2Words;
  global.openWordDetail = openWordDetail;
  global.closeWordDetail = closeWordDetail;
})(typeof window !== 'undefined' ? window : globalThis);
