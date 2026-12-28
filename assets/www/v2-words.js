// DragonMine v2 — Milestone 2: Words Library, Word Detail, Familiarity, Collections, Duplicates & Merge/Unmerge
(function(global) {
  'use strict';

  let activeWord = null;
  let boundTab = false;
  let boundOverlay = false;

  function S() { return global.DM2; }
  function escH(v) { return typeof global.escHtml === 'function' ? global.escHtml(v) : String(v || ''); }
  function escA(v) { return S().escAttr(v); }
  function toastMsg(m) { if (typeof global.toast === 'function') global.toast(m); }
  function ico(name, size, cls) { return typeof global.DMIcon === 'function' ? global.DMIcon(name, size, cls) : ''; }
  function sceneFallbackChar(sc) {
    const t = String((sc && sc._title) || '').trim();
    const m = t.match(/[\u4e00-\u9fff]/);
    return m ? m[0] : '景';
  }

  function statusBadgeHtml(status) {
    const label = S().WORD_STATUS_LABELS[status] || 'New';
    const cls = status === 'known' ? 'tag tag-known'
      : status === 'familiar' ? 'tag'
      : status === 'learning' ? 'tag tag-gold'
      : 'tag tag-muted';
    return '<span class="' + cls + '">' + escH(label.toUpperCase()) + '</span>';
  }

  function getWordsState() {
    if (global.DM2Nav && global.DM2Nav.tabState && global.DM2Nav.tabState.words) {
      return global.DM2Nav.tabState.words;
    }
    return { scrollTop: 0, query: '', filter: 'all', sort: 'recent', focusWord: '' };
  }

  function filterAndSortWords(all, dupInfo, st) {
    const q = (st.query || '').trim();
    const qLower = q.toLowerCase();
    const out = all.filter(w => {
      if (st.filter === 'duplicates') {
        if (!dupInfo.byWord.has(w.headword)) return false;
      } else if (st.filter && st.filter !== 'all') {
        if (w.status !== st.filter) return false;
      }
      if (!q) return true;
      const hwHit = w.headword.toLowerCase().includes(qLower)
        || (w.aliases || []).some(a => a.toLowerCase().includes(qLower));
      if (hwHit) return true;
      if (w.meaning && w.meaning.toLowerCase().includes(qLower)) return true;
      if (w.notes && w.notes.toLowerCase().includes(qLower)) return true;
      if (S().matchesPinyinQuery(w.pinyinSearch, q)) return true;
      return false;
    });

    const sort = st.sort || 'recent';
    out.sort((a, b) => {
      if (sort === 'count') return (b.encounterCount - a.encounterCount) || ((b.lastSeen || 0) - (a.lastSeen || 0));
      if (sort === 'first') return ((a.firstSeen || Number.MAX_SAFE_INTEGER) - (b.firstSeen || Number.MAX_SAFE_INTEGER)) || a.headword.localeCompare(b.headword);
      if (sort === 'pinyin') return (a.pinyinPlain || a.headword).localeCompare(b.pinyinPlain || b.headword);
      return ((b.lastSeen || 0) - (a.lastSeen || 0)) || a.headword.localeCompare(b.headword);
    });
    return out;
  }

  function bindWordsTabOnce(el) {
    if (boundTab || !el) return;
    boundTab = true;
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'wordsSearchIn') {
        const st = getWordsState();
        st.query = e.target.value;
        st.focusWord = '';
        renderWordsListOnly();
      }
    });
    el.addEventListener('change', e => {
      if (e.target && e.target.id === 'wordsSortSel') {
        getWordsState().sort = e.target.value;
        renderWordsListOnly();
      }
    });
    el.addEventListener('click', e => {
      const flt = e.target.closest('[data-words-filter]');
      if (flt) {
        getWordsState().filter = flt.getAttribute('data-words-filter');
        renderWordsFilterBar();
        renderWordsListOnly();
        return;
      }
      const clr = e.target.closest('#wordsSearchClear');
      if (clr) {
        const st = getWordsState();
        st.query = '';
        st.focusWord = '';
        const inp = document.getElementById('wordsSearchIn');
        if (inp) { inp.value = ''; inp.focus(); }
        renderWordsListOnly();
      }
    });
  }

  function renderWordsFilterBar() {
    const bar = document.getElementById('wordsFilterBar');
    if (!bar) return;
    const st = getWordsState();
    const all = S().getWordsIndex();
    const dupInfo = S().detectWordDuplicates(all);
    const counts = { all: all.length, new: 0, learning: 0, familiar: 0, known: 0 };
    all.forEach(w => { if (counts[w.status] !== undefined) counts[w.status]++; });
    const pills = [
      ['all', 'All (' + counts.all + ')'],
      ['new', 'New (' + counts.new + ')'],
      ['learning', 'Learning (' + counts.learning + ')'],
      ['familiar', 'Familiar (' + counts.familiar + ')'],
      ['known', 'Known (' + counts.known + ')']
    ];
    if (dupInfo.byWord.size > 0 || st.filter === 'duplicates') {
      pills.push(['duplicates', 'Duplicates (' + dupInfo.byWord.size + ')']);
    }
    bar.innerHTML = pills.map(([k, lbl]) =>
      '<button type="button" class="btn ' + (st.filter === k ? 'btn-gold' : 'btn-ghost') + ' btn-xs" data-words-filter="' + k + '" style="flex-shrink:0;white-space:nowrap">' + escH(lbl) + '</button>'
    ).join('');
  }

  function renderWordsTab() {
    const el = document.getElementById('tab-words');
    if (!el) return;
    bindWordsTabOnce(el);
    const st = getWordsState();
    const existingInput = document.getElementById('wordsSearchIn');
    if (!existingInput) {
      el.innerHTML =
        '<div class="toolbar-open">' +
          '<div style="display:flex;gap:8px;align-items:center;margin-bottom:9px">' +
            '<div class="search-field" style="flex:1;margin:0">' +
              '<span class="search-ico">' + ico('search', 15) + '</span>' +
              '<input id="wordsSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Search Hanzi, Pinyin, meaning, notes...">' +
              '<button type="button" id="wordsSearchClear" class="search-clear" aria-label="Clear search">' + ico('close', 13) + '</button>' +
            '</div>' +
            '<select id="wordsSortSel" aria-label="Sort words" style="width:auto;font-size:12px;padding:7px 10px;border-radius:12px;flex-shrink:0">' +
              '<option value="recent"' + (st.sort === 'recent' ? ' selected' : '') + '>Recent</option>' +
              '<option value="count"' + (st.sort === 'count' ? ' selected' : '') + '>Most Seen</option>' +
              '<option value="first"' + (st.sort === 'first' ? ' selected' : '') + '>First Added</option>' +
              '<option value="pinyin"' + (st.sort === 'pinyin' ? ' selected' : '') + '>Pinyin A–Z</option>' +
            '</select>' +
          '</div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<div id="wordsFilterBar" class="filter-rail" style="flex:1;min-width:0"></div>' +
            '<span id="wordsCountLbl" style="font-size:11px;color:var(--muted-2);white-space:nowrap;font-variant-numeric:tabular-nums;flex-shrink:0">0</span>' +
          '</div>' +
        '</div>' +
        '<div id="wordsResultsBox"></div>';
    } else {
      if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
        existingInput.value = st.query || '';
      }
      const sortSel = document.getElementById('wordsSortSel');
      if (sortSel && sortSel.value !== (st.sort || 'recent')) sortSel.value = st.sort || 'recent';
    }
    renderWordsFilterBar();
    renderWordsListOnly();
  }

  function renderWordsListOnly() {
    const box = document.getElementById('wordsResultsBox');
    if (!box) return;
    const st = getWordsState();
    const all = S().getWordsIndex();
    const dupInfo = S().detectWordDuplicates(all);
    const list = filterAndSortWords(all, dupInfo, st);
    const countLbl = document.getElementById('wordsCountLbl');
    if (countLbl) countLbl.textContent = list.length + ' of ' + all.length;

    if (!list.length) {
      box.innerHTML = '<div class="card"><div class="mini">' + (all.length ? 'No matching words. Try another Hanzi, Pinyin, or meaning.' : 'Words appear automatically from your mined cloze targets.') + '</div></div>';
      return;
    }

    box.innerHTML = list.map(w => {
      const focused = st.focusWord && st.focusWord === w.headword;
      const dups = dupInfo.byWord.get(w.headword) || [];
      const aliasBadge = w.aliases.length ? '<span class="tag tag-muted">+' + w.aliases.length + ' merged</span>' : '';
      const dupBadge = dups.length ? '<span class="tag tag-warn">Possible dup</span>' : '';
      const colBadge = w.collectionIds.length ? '<span class="tag">' + w.collectionIds.length + ' col</span>' : '';
      const preview = w.meaning || w.samplePlain || '';
      const sceneLabel = w.relatedScenes.length === 1 ? 'scene' : 'scenes';
      return '<div class="card-item word-row" data-open-word="' + escA(w.headword) + '" data-status="' + escA(w.status) + '" style="cursor:pointer;padding:12px 14px;' + (focused ? 'border-color:var(--gold);' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">' +
          '<div style="min-width:0;flex:1">' +
            '<div style="display:flex;align-items:baseline;gap:9px;flex-wrap:wrap">' +
              '<strong style="font-family:var(--font-hanzi-serif);font-size:25px;font-weight:700;color:#f7f0e2;line-height:1.18">' + escH(w.headword) + '</strong>' +
              (w.pinyinHtml ? '<span style="font-size:13.5px;line-height:1.25">' + w.pinyinHtml + '</span>' : '') +
            '</div>' +
            (preview ? '<div class="mini" style="margin-top:4px;font-size:13px;line-height:1.38;color:var(--text-2)">' + escH(preview) + '</div>' : '') +
            (w.notes ? '<div class="mini" style="margin-top:3px;color:var(--jade);font-style:italic;line-height:1.35">' + escH(w.notes.slice(0, 90)) + '</div>' : '') +
          '</div>' +
          '<div style="text-align:right;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-end;gap:5px;padding-top:1px">' +
            statusBadgeHtml(w.status) +
            '<div class="mini" style="font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap">' + w.encounterCount + '× · ' + w.relatedScenes.length + ' ' + sceneLabel + '</div>' +
          '</div>' +
        '</div>' +
        ((aliasBadge || dupBadge || colBadge)
          ? '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;padding-top:7px;border-top:1px solid var(--line)">' + aliasBadge + dupBadge + colBadge + '</div>'
          : '') +
      '</div>';
    }).join('');
  }

  // ===== WORD DETAIL OVERLAY =====
  function bindWordOverlayOnce(ov) {
    if (boundOverlay || !ov) return;
    boundOverlay = true;
    ov.addEventListener('click', e => {
      const statusBtn = e.target.closest('[data-wd-status]');
      if (statusBtn && activeWord) {
        const nextStatus = statusBtn.getAttribute('data-wd-status');
        if (S().setWordMeta(activeWord, { status: nextStatus })) {
          S().recordActivity('Marked "' + activeWord + '" as ' + (S().WORD_STATUS_LABELS[nextStatus] || nextStatus));
          renderWordDetail();
          renderWordsFilterBar();
          renderWordsListOnly();
          toastMsg('Status: ' + (S().WORD_STATUS_LABELS[nextStatus] || nextStatus));
        }
        return;
      }
      if (e.target.closest('#wdSaveBtn') && activeWord) {
        const py = (document.getElementById('wdPinyinIn').value || '').trim();
        const mean = (document.getElementById('wdMeaningIn').value || '').trim();
        const notes = (document.getElementById('wdNotesIn').value || '').trim();
        if (S().setWordMeta(activeWord, { pinyin: py, meaning: mean, notes: notes })) {
          S().recordActivity('Updated word "' + activeWord + '"');
          renderWordDetail();
          renderWordsListOnly();
          toastMsg('Word saved');
        }
        return;
      }
      if (e.target.closest('#wdAutoPyBtn') && activeWord) {
        const inp = document.getElementById('wdPinyinIn');
        if (inp) inp.value = typeof global.autoPinyin === 'function' ? global.autoPinyin(activeWord) : '';
        return;
      }
      if (e.target.closest('#wdCopyBtn') && activeWord) {
        if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(activeWord).then(() => toastMsg('Copied ' + activeWord)).catch(() => toastMsg(activeWord));
        } else {
          toastMsg(activeWord);
        }
        return;
      }
      if (e.target.closest('#wdAddColBtn') && activeWord) {
        addCollectionFromWordDetail();
        return;
      }
      const colBtn = e.target.closest('[data-toggle-col]');
      if (colBtn && activeWord) {
        const cid = colBtn.getAttribute('data-toggle-col');
        const added = S().toggleCollectionItem(cid, 'word', activeWord);
        renderWordDetail();
        renderWordsListOnly();
        toastMsg(added ? 'Added to collection' : 'Removed from collection');
        return;
      }
      const unmBtn = e.target.closest('[data-unmerge-alias]');
      if (unmBtn && activeWord) {
        const alias = unmBtn.getAttribute('data-unmerge-alias');
        if (!confirm('Unmerge "' + alias + '" from "' + activeWord + '"? Its previous notes and collection memberships will be restored.')) return;
        const res = S().unmergeWord(activeWord, alias);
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
      const mergeBtn = e.target.closest('[data-merge-source]');
      if (mergeBtn && activeWord) {
        const src = mergeBtn.getAttribute('data-merge-source');
        performMerge(activeWord, src);
        return;
      }
      if (e.target.closest('#wdManualMergeBtn') && activeWord) {
        const sel = document.getElementById('wdMergeSelect');
        if (!sel || !sel.value) { toastMsg('Select a word to merge'); return; }
        performMerge(activeWord, sel.value);
        return;
      }
      if (e.target.closest('#wdDeleteMetaBtn') && activeWord) {
        if (!confirm('Remove saved entry "' + activeWord + '"? It has 0 active scene encounters.')) return;
        S().deleteWordMeta(activeWord);
        S().recordActivity('Removed word entry "' + activeWord + '"');
        if (global.DM2Nav && global.DM2Nav.back) global.DM2Nav.back();
        else closeWordDetail();
        if (typeof global.v2Refresh === 'function') global.v2Refresh();
        toastMsg('Word entry removed');
      }
    });
    ov.addEventListener('keydown', e => {
      if (e.target && e.target.id === 'wdNewColIn' && e.key === 'Enter') {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) return;
        addCollectionFromWordDetail();
      }
    });
  }

  function performMerge(targetHw, sourceHw) {
    if (!confirm('Merge "' + sourceHw + '" into "' + targetHw + '"? Encounters, notes, and collections will combine. You can unmerge later.')) return;
    const res = S().mergeWords(targetHw, sourceHw);
    if (res.ok) {
      activeWord = res.target;
      renderWordDetail();
      renderWordsFilterBar();
      renderWordsListOnly();
      if (global.v2Refresh) global.v2Refresh();
      toastMsg('Merged "' + sourceHw + '" → "' + res.target + '"');
    } else {
      toastMsg(res.error || 'Could not merge');
    }
  }

  function addCollectionFromWordDetail() {
    const inp = document.getElementById('wdNewColIn');
    const name = inp ? inp.value.trim() : '';
    if (!name || !activeWord) { toastMsg('Enter a collection name'); return; }
    const col = S().createCollection(name);
    if (!col) return;
    if (!col.items.some(it => it.type === 'word' && it.id === activeWord)) {
      S().toggleCollectionItem(col.id, 'word', activeWord);
    }
    renderWordDetail();
    renderWordsListOnly();
    toastMsg('Saved to "' + col.name + '"');
  }

  function openWordDetail(rawWord, opts) {
    opts = opts || {};
    const hw = S().resolveHeadword(rawWord);
    if (!hw) { toastMsg('Word not found'); return; }
    if (!opts.skipHistory && global.DM2Nav && global.DM2Nav.pushCurrentView) {
      global.DM2Nav.pushCurrentView();
    }
    const sd = document.getElementById('sceneDetailOverlay');
    if (sd) sd.hidden = true;
    activeWord = hw;
    const ov = document.getElementById('wordDetailOverlay');
    if (!ov) return;
    bindWordOverlayOnce(ov);
    ov.hidden = false;
    document.body.classList.add('overlay-open');
    renderWordDetail();
    ov.scrollTop = Number(opts.restoreScrollTop || 0);
  }

  function closeWordDetail() {
    const ov = document.getElementById('wordDetailOverlay');
    if (!ov || ov.hidden) return false;
    ov.hidden = true;
    activeWord = null;
    if (global.DM2Nav && global.DM2Nav.syncBodyLock) global.DM2Nav.syncBodyLock();
    return true;
  }

  function renderWordDetail() {
    const ov = document.getElementById('wordDetailOverlay');
    if (!ov || !activeWord) return;
    const allWords = S().getWordsIndex({ includeArchived: false });
    const w = allWords.find(x => x.headword === activeWord);
    if (!w) {
      if (global.DM2Nav && global.DM2Nav.back) global.DM2Nav.back();
      else closeWordDetail();
      return;
    }
    const dupInfo = S().detectWordDuplicates(allWords);
    const dupCandidates = (dupInfo.byWord.get(w.headword) || []).slice(0, 8);
    const otherWords = allWords.filter(x => x.headword !== w.headword);
    const cols = S().getCollections();
    const colSet = new Set(w.collectionIds);
    const plecoUrl = 'plecoapi://x-callback-url/s?q=' + encodeURIComponent(w.headword);

    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm" onclick="window._handleAndroidBack()">' + ico('back', 15) + '<span>Back</span></button>' +
        '<strong style="font-family:var(--font-hanzi);color:var(--gold2);font-size:17px;font-weight:750;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escH(w.headword) + '</strong>' +
        '<div style="display:flex;gap:6px;flex-shrink:0;align-items:center">' +
          '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-speak="' + escA(w.headword) + '" aria-label="Speak word">' + ico('volume', 16) + '</button>' +
          '<button type="button" id="wdCopyBtn" class="btn btn-ghost btn-icon btn-sm" aria-label="Copy word">' + ico('copy', 15) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="wrap" style="padding-top:12px;padding-bottom:36px">' +

        '<div class="folio-frame">' +
          '<span class="folio-watermark" aria-hidden="true">' + escH(w.headword.charAt(0)) + '</span>' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:12px">' +
            '<div style="min-width:0;flex:1">' +
              '<div class="folio-kicker" style="margin-bottom:6px">Lexicon Entry</div>' +
              '<div class="folio-hanzi" style="font-size:42px">' + escH(w.headword) + '</div>' +
              '<div style="font-size:18px;margin-top:4px">' + (w.pinyinHtml || '<span class="mini">No Pinyin</span>') + '</div>' +
              (w.meaning ? '<div class="folio-gloss">' + escH(w.meaning) + '</div>' : '') +
            '</div>' +
            '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:7px;flex-shrink:0;padding-top:2px">' +
              statusBadgeHtml(w.status) +
              '<a class="chip-link" href="' + escA(plecoUrl) + '" style="display:inline-flex;align-items:center;gap:4px;text-decoration:none;font-size:11px;font-weight:700;padding:4px 10px;border-color:var(--gold-line);background:rgba(216,179,106,0.08);color:var(--gold2);white-space:nowrap"><span>Pleco</span>' + ico('ext', 11) + '</a>' +
            '</div>' +
          '</div>' +
          '<div class="lbl" style="margin-bottom:6px">Familiarity Status</div>' +
          '<div class="status-seg">' +
            S().WORD_STATUSES.map(stKey =>
              '<button type="button" class="btn ' + (w.status === stKey ? 'btn-gold' : 'btn-ghost') + ' btn-xs" data-wd-status="' + stKey + '">' + escH(S().WORD_STATUS_LABELS[stKey]) + '</button>'
            ).join('') +
          '</div>' +
          '<div class="stat-grid" style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(212,175,106,0.16);gap:4px">' +
            '<div class="stat-box" style="border:none;background:transparent;box-shadow:none;padding:4px 2px;cursor:default"><div class="stat-num" style="font-variant-numeric:tabular-nums">' + w.encounterCount + '</div><div class="stat-lbl">Encounters</div></div>' +
            '<div class="stat-box" style="border:none;background:transparent;box-shadow:none;padding:4px 2px;cursor:default"><div class="stat-num" style="font-variant-numeric:tabular-nums">' + w.relatedScenes.length + '</div><div class="stat-lbl">Scenes</div></div>' +
            '<div class="stat-box" style="border:none;background:transparent;box-shadow:none;padding:4px 2px;cursor:default"><div class="stat-num" style="font-size:12px;font-weight:650;color:var(--text);opacity:0.86;line-height:1.4;min-height:22px;display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums">' + escH(S().fmtDate(w.firstSeen)) + '</div><div class="stat-lbl">First Seen</div></div>' +
            '<div class="stat-box" style="border:none;background:transparent;box-shadow:none;padding:4px 2px;cursor:default"><div class="stat-num" style="font-size:12px;font-weight:650;color:var(--text);opacity:0.86;line-height:1.4;min-height:22px;display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums">' + escH(S().fmtDate(w.lastSeen)) + '</div><div class="stat-lbl">Last Seen</div></div>' +
          '</div>' +
          (w.archivedEncounterCount ? '<div class="mini" style="margin-top:8px;font-variant-numeric:tabular-nums">+' + w.archivedEncounterCount + ' encounter(s) in archived scenes.</div>' : '') +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Edit Word &amp; Personal Notes</div>' +
          '<label for="wdPinyinIn" class="mini" style="display:block;margin-bottom:4px;font-size:11px">Pinyin</label>' +
          '<div style="display:flex;gap:6px;margin-bottom:10px">' +
            '<input id="wdPinyinIn" type="text" value="' + escA(w.customPinyin || w.pinyin || '') + '" placeholder="e.g. zháo jí" style="flex:1">' +
            '<button type="button" id="wdAutoPyBtn" class="btn btn-ghost btn-sm">Auto</button>' +
          '</div>' +
          '<label for="wdMeaningIn" class="mini" style="display:block;margin-bottom:4px;font-size:11px">Meaning</label>' +
          '<input id="wdMeaningIn" type="text" value="' + escA(w.customMeaning || '') + '" placeholder="' + escA(w.sampleMeaning || 'Custom meaning / gloss...') + '" style="margin-bottom:10px">' +
          '<label for="wdNotesIn" class="mini" style="display:block;margin-bottom:4px;font-size:11px">Personal Notes</label>' +
          '<textarea id="wdNotesIn" rows="3" placeholder="Usage nuances, collocations, mnemonic..." style="margin-bottom:10px">' + escH(w.notes || '') + '</textarea>' +
          '<div class="row-gap" style="margin-top:0">' +
            '<button type="button" id="wdSaveBtn" class="btn btn-gold btn-sm" style="flex:1">Save Word</button>' +
            (w.encounterCount === 0 && w.hasUserMeta ? '<button type="button" id="wdDeleteMetaBtn" class="btn btn-danger btn-sm">Remove Entry</button>' : '') +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Collections <span style="font-variant-numeric:tabular-nums">' + w.collectionIds.length + ' assigned</span></div>' +
          (cols.length
            ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">' + cols.map(c =>
                '<button type="button" class="btn ' + (colSet.has(c.id) ? 'btn-jade' : 'btn-ghost') + ' btn-xs" data-toggle-col="' + escA(c.id) + '" style="gap:4px">' + (colSet.has(c.id) ? ico('check', 12) : ico('plus', 12)) + '<span>' + escH(c.name) + '</span></button>'
              ).join('') + '</div>'
            : '<div class="mini" style="margin-bottom:10px">No custom collections yet. Create one below.</div>') +
          '<div style="display:flex;gap:6px">' +
            '<input id="wdNewColIn" type="text" placeholder="New collection name..." style="flex:1">' +
            '<button type="button" id="wdAddColBtn" class="btn btn-ghost btn-sm">' + ico('plus', 13) + '<span>Add</span></button>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Duplicates &amp; Merge <span style="font-variant-numeric:tabular-nums">' + w.aliases.length + ' merged</span></div>' +
          (w.aliases.length
            ? '<div style="margin-bottom:10px"><div class="mini" style="margin-bottom:5px">Merged variants (tap Unmerge to restore):</div><div style="display:flex;flex-wrap:wrap;gap:6px">' +
              w.aliases.map(a =>
                '<span class="alias-pill"><b style="font-family:var(--font-hanzi)">' + escH(a) + '</b> <button type="button" class="btn btn-ghost btn-xs" data-unmerge-alias="' + escA(a) + '">Unmerge</button></span>'
              ).join('') + '</div></div>'
            : '') +
          (dupCandidates.length
            ? '<div style="margin-bottom:10px"><div class="mini" style="margin-bottom:4px">Suggested duplicates:</div>' +
              dupCandidates.map(d =>
                '<div class="sent-row" style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:default">' +
                  '<div><b style="font-family:var(--font-hanzi)">' + escH(d.word) + '</b> <span class="mini">· ' + escH(d.reason) + '</span></div>' +
                  '<button type="button" class="btn btn-jade btn-xs" data-merge-source="' + escA(d.word) + '">Merge</button>' +
                '</div>'
              ).join('') + '</div>'
            : '') +
          (otherWords.length
            ? '<div style="display:flex;gap:6px;align-items:center">' +
                '<select id="wdMergeSelect" style="flex:1;font-size:13px;padding:7px 9px">' +
                  '<option value="">Merge another word into ' + escH(w.headword) + '...</option>' +
                  otherWords.map(o => '<option value="' + escA(o.headword) + '">' + escH(o.headword) + (o.pinyin ? ' (' + escH(o.pinyin) + ')' : '') + '</option>').join('') +
                '</select>' +
                '<button type="button" id="wdManualMergeBtn" class="btn btn-ghost btn-sm">Merge</button>' +
              '</div>'
            : '<div class="mini">No other words available to merge.</div>') +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Related Sentences <span style="font-variant-numeric:tabular-nums">' + w.relatedSentences.length + '</span></div>' +
          (w.relatedSentences.length
            ? w.relatedSentences.map(s =>
                '<div class="quote-row">' +
                  '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
                    '<div style="flex:1;min-width:0;cursor:pointer" data-open-scene="' + escA(s.sceneId) + '">' +
                      '<div style="font-family:var(--font-hanzi);font-size:16.5px;font-weight:700;line-height:1.45">' + s.revealHtml + '</div>' +
                      (s.pinyinHtml ? '<div style="font-size:12.5px;margin-top:3px">' + s.pinyinHtml + '</div>' : '') +
                      '<div class="mini" style="margin-top:4px">' + escH(s.sceneTitle) + (s.matchedForm !== w.headword ? ' · matched "' + escH(s.matchedForm) + '"' : '') + (s.hint ? ' · ' + escH(s.hint) : '') + '</div>' +
                    '</div>' +
                    '<div style="display:flex;gap:5px;flex-shrink:0;align-items:center">' +
                      '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('play', 13) + '</button>' +
                      '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-go-sentence="' + escA(s.sentenceId) + '" aria-label="Open sentence">' + ico('ext', 13) + '</button>' +
                    '</div>' +
                  '</div>' +
                '</div>'
              ).join('')
            : '<div class="mini">No active sentence encounters yet.</div>') +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Related Scenes <span style="font-variant-numeric:tabular-nums">' + w.relatedScenes.length + '</span></div>' +
          (w.relatedScenes.length
            ? '<div class="home-strip">' + w.relatedScenes.map(sc =>
                '<div class="home-scene-tile" data-open-scene="' + escA(sc.id) + '" style="position:relative">' +
                  (sc.image
                    ? '<img src="' + sc.image + '" alt="">'
                    : '<div class="no-img" style="font-family:var(--font-hanzi);font-size:30px;font-weight:700;color:var(--gold2);opacity:0.72">' + escH(sceneFallbackChar(sc)) + '</div>') +
                  '<div class="tile-scrim"></div>' +
                  '<div class="tile-cap">' + escH(sc._title) + '</div>' +
                '</div>'
              ).join('') + '</div>'
            : '<div class="mini">No linked scenes yet.</div>') +
        '</div>' +

      '</div>';
  }

  const DM2Words = {
    renderWordsTab,
    renderWordsListOnly,
    renderWordsFilterBar,
    openWordDetail,
    closeWordDetail,
    renderWordDetail,
    getActiveWord: () => activeWord,
    setActiveWord: w => { activeWord = w; },
    clearActiveWord: () => { activeWord = null; }
  };

  global.DM2Words = DM2Words;
  global.openWordDetail = openWordDetail;
  global.closeWordDetail = closeWordDetail;
})(typeof window !== 'undefined' ? window : globalThis);
