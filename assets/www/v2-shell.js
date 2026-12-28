// DragonMine v2 — Unified 5-Section Navigation Shell, Back Stack, Home, Scenes, Scene Detail (v1.18 parity), Sentences, Collections & Global Search
(function(global) {
  'use strict';

  const TABS = ['home', 'scenes', 'words', 'sentences', 'collections'];
  let activeTab = 'home';
  let navStack = []; // [{ type:'tab'|'scene'|'word', tab?, id?, scrollTop }]
  let activeSceneId = null;
  let sceneImgMode = 'masked'; // 'masked' | 'original'
  let sdEditTarget = null; // { sceneId, sentenceId, isNew }
  let sdEditSlot = null;
  let spotlightIdx = 0;

  const tabState = {
    home: { scrollTop: 0 },
    scenes: { scrollTop: 0, query: '', filter: 'all', layout: 'grid' },
    words: { scrollTop: 0, query: '', filter: 'all', sort: 'recent', focusWord: '' },
    sentences: { scrollTop: 0, query: '', focusSentenceId: '' },
    collections: { scrollTop: 0 }
  };

  function S() { return global.DM2; }
  function W() { return global.DM2Words; }
  function escH(v) { return typeof global.escHtml === 'function' ? global.escHtml(v) : String(v || ''); }
  function escA(v) { return S().escAttr(v); }
  function toastMsg(m) { if (typeof global.toast === 'function') global.toast(m); }
  function ico(name, size, cls) { return typeof global.DMIcon === 'function' ? global.DMIcon(name, size, cls) : ''; }
  function sceneFallbackChar(sc) { const t = String((sc && sc._title) || '').trim(); const m = t.match(/[\u4e00-\u9fff]/); return m ? m[0] : '景'; }
  function layoutBtnHtml(layout) { return ico(layout === 'grid' ? 'list' : 'grid', 15) + '<span>' + (layout === 'grid' ? 'List' : 'Grid') + '</span>'; }

  // ===== NAVIGATION & BACK STACK =====
  function saveCurrentTabScroll() {
    if (tabState[activeTab]) {
      tabState[activeTab].scrollTop = global.scrollY || document.documentElement.scrollTop || 0;
    }
  }

  function restoreScrollY(y) {
    const targetY = Math.max(0, Number(y || 0));
    setTimeout(() => global.scrollTo(0, targetY), 0);
  }

  function pushCurrentView() {
    const sd = document.getElementById('sceneDetailOverlay');
    const wd = document.getElementById('wordDetailOverlay');
    if (sd && !sd.hidden && activeSceneId) {
      navStack.push({ type: 'scene', id: activeSceneId, scrollTop: sd.scrollTop || 0 });
    } else if (wd && !wd.hidden && W() && W().getActiveWord()) {
      navStack.push({ type: 'word', id: W().getActiveWord(), scrollTop: wd.scrollTop || 0 });
    } else {
      saveCurrentTabScroll();
      navStack.push({ type: 'tab', tab: activeTab, scrollTop: tabState[activeTab].scrollTop || 0 });
    }
    if (navStack.length > 40) navStack.shift();
  }

  function syncBodyLock() {
    const anyOpen = ['quickMineOverlay', 'exportSettingsOverlay', 'sceneDetailOverlay', 'wordDetailOverlay', 'searchStubOverlay'].some(id => {
      const el = document.getElementById(id);
      return el && !el.hidden;
    });
    document.body.classList.toggle('overlay-open', anyOpen);
  }

  function hideDetailOverlays() {
    const sd = document.getElementById('sceneDetailOverlay');
    const wd = document.getElementById('wordDetailOverlay');
    if (sd) sd.hidden = true;
    if (wd) wd.hidden = true;
    activeSceneId = null;
    sdEditTarget = null;
    sdEditSlot = null;
    if (W()) W().clearActiveWord();
  }

  function switchTab(tab, opts) {
    opts = opts || {};
    if (!TABS.includes(tab)) {
      if (tab === 'mine') { openQuickMine(); return; }
      if (tab === 'export') { openExportSettings(); return; }
      if (tab === 'review') { tab = 'scenes'; }
      else tab = 'home';
    }
    const sd = document.getElementById('sceneDetailOverlay');
    const wd = document.getElementById('wordDetailOverlay');
    const detailOpen = (sd && !sd.hidden) || (wd && !wd.hidden);

    if (!opts.skipHistory && (activeTab !== tab || detailOpen)) {
      pushCurrentView();
    }
    if (detailOpen && !opts.keepDetail) {
      hideDetailOverlays();
    }
    activeTab = tab;
    TABS.forEach(t => {
      const p = document.getElementById('tab-' + t);
      const n = document.getElementById('nav-' + t);
      if (p) p.classList.toggle('active', t === tab);
      if (n) {
        n.classList.toggle('active', t === tab);
        if (t === tab) n.setAttribute('aria-current', 'page');
        else n.removeAttribute('aria-current');
      }
    });
    try { global.localStorage.setItem('dragonmine_active_tab', tab); } catch (e) {}
    syncBodyLock();
    renderActiveTab();
    if (opts.resetScroll) {
      tabState[tab].scrollTop = 0;
      restoreScrollY(0);
    } else if (opts.restoreScrollTop !== undefined) {
      tabState[tab].scrollTop = opts.restoreScrollTop;
      restoreScrollY(opts.restoreScrollTop);
    } else if (!opts.keepScroll) {
      restoreScrollY(tabState[tab].scrollTop || 0);
    }
  }

  function openScenesWithFilter(filter) {
    tabState.scenes.filter = filter || 'all';
    tabState.scenes.scrollTop = 0;
    switchTab('scenes', { resetScroll: true });
  }

  function renderActiveTab() {
    if (activeTab === 'home') renderHome();
    else if (activeTab === 'scenes') renderScenes();
    else if (activeTab === 'words' && W()) W().renderWordsTab();
    else if (activeTab === 'sentences') renderSentences();
    else if (activeTab === 'collections') renderCollections();
  }

  function openQuickMine() {
    const ov = document.getElementById('quickMineOverlay');
    if (ov) { ov.hidden = false; syncBodyLock(); }
  }
  function closeQuickMine() {
    const ov = document.getElementById('quickMineOverlay');
    if (ov && !ov.hidden) {
      if (S() && S().saveMineDraftNow) S().saveMineDraftNow();
      ov.hidden = true;
      syncBodyLock();
      if (activeTab === 'home') renderHome();
      return true;
    }
    return false;
  }

  function openExportSettings() {
    const ov = document.getElementById('exportSettingsOverlay');
    if (ov) {
      ov.hidden = false;
      syncBodyLock();
      if (typeof global.renderDeckList === 'function') global.renderDeckList();
    }
  }
  function closeExportSettings() {
    const ov = document.getElementById('exportSettingsOverlay');
    if (ov && !ov.hidden) { ov.hidden = true; syncBodyLock(); return true; }
    return false;
  }

  function openGlobalSearch() {
    const ov = document.getElementById('searchStubOverlay');
    if (!ov) return;
    ov.hidden = false;
    syncBodyLock();
    ensureGlobalSearchShell(ov);
    const inp = document.getElementById('globalSearchIn');
    renderGlobalSearchResultsOnly(inp ? inp.value : '');
    setTimeout(() => { if (inp) inp.focus(); }, 40);
  }
  function closeGlobalSearch() {
    const ov = document.getElementById('searchStubOverlay');
    if (ov && !ov.hidden) { ov.hidden = true; syncBodyLock(); return true; }
    return false;
  }

  function back() {
    if (global._closeShotIfOpen && global._closeShotIfOpen()) return true;
    if (global._closeModalIfOpen && global._closeModalIfOpen()) return true;
    if (closeGlobalSearch()) return true;
    if (closeExportSettings()) return true;
    if (closeQuickMine()) return true;

    const sd = document.getElementById('sceneDetailOverlay');
    const wd = document.getElementById('wordDetailOverlay');
    const inDetail = (sd && !sd.hidden) || (wd && !wd.hidden);
    if (inDetail) {
      if (navStack.length > 0) {
        const prev = navStack.pop();
        if (prev.type === 'scene') {
          openSceneDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
          return true;
        }
        if (prev.type === 'word' && W()) {
          W().openWordDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
          return true;
        }
        if (prev.type === 'tab') {
          hideDetailOverlays();
          switchTab(prev.tab, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
          return true;
        }
      }
      hideDetailOverlays();
      switchTab(activeTab, { skipHistory: true });
      return true;
    }

    if (navStack.length > 0) {
      const prev = navStack.pop();
      if (prev.type === 'scene') {
        openSceneDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
      if (prev.type === 'word' && W()) {
        W().openWordDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
      if (prev.type === 'tab') {
        switchTab(prev.tab, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
    }
    if (activeTab !== 'home') {
      switchTab('home', { skipHistory: true });
      return true;
    }
    return false;
  }

  // ===== HOME =====
  function renderHome() {
    const el = document.getElementById('tab-home');
    if (!el) return;
    const scenes = S().getScenes().filter(s => !s._archived);
    const sents = S().getAllSentences().filter(s => !s.archived);
    const words = S().getWordsIndex();
    const ready = scenes.filter(s => !s.exported && !s._localOnly).length;
    const stats = global.loadStats();
    const settings = global.loadSettings();
    const meta = S().loadMeta();
    const cols = S().getCollections();

    const recentScenes = scenes.slice(0, 8);
    const recentWords = words.slice(0, 8);
    const recentSents = sents.slice(0, 4);
    const hasDraft = S().hasMineDraft();
    const goal = Math.max(1, Number(settings.dailyGoal) || 1);
    const pct = Math.min(100, Math.round((stats.todayCount / goal) * 100));
    const spotWord = words.length ? words[spotlightIdx % words.length] : null;
    const spotSent = (spotWord && spotWord.relatedSentences && spotWord.relatedSentences[0]) || (sents.length ? sents[spotlightIdx % sents.length] : null);

    el.innerHTML =
      '<div class="folio-frame">' +
        '<span class="folio-watermark" aria-hidden="true">' + escH(spotWord ? spotWord.headword.charAt(0) : '字') + '</span>' +
        ((spotWord || spotSent)
          ? '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
              '<span class="folio-kicker" style="white-space:nowrap">' + (hasDraft ? 'Draft · Daily Focus' : 'Daily Focus') + '</span>' +
              '<div style="display:flex;gap:6px;flex-shrink:0">' +
                (words.length > 1 ? '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-cycle-spotlight="1" aria-label="Next focus word">' + ico('spark', 14) + '</button>' : '') +
                '<button type="button" class="btn btn-ghost btn-icon btn-sm" data-speak="' + escA(spotSent ? spotSent.plain : spotWord.headword) + '" aria-label="Speak focus">' + ico('volume', 14) + '</button>' +
              '</div>' +
            '</div>' +
            '<div style="cursor:pointer;margin-top:8px"' + (spotWord ? ' data-open-word="' + escA(spotWord.headword) + '"' : ' data-open-scene="' + escA(spotSent.sceneId) + '"') + '>' +
              (spotWord
                ? '<div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">' +
                    '<span class="folio-hanzi">' + escH(spotWord.headword) + '</span>' +
                    (spotWord.pinyinHtml ? '<span style="font-size:16px">' + spotWord.pinyinHtml + '</span>' : '') +
                  '</div>' +
                  (spotWord.meaning ? '<div class="folio-gloss">' + escH(spotWord.meaning) + '</div>' : '')
                : '') +
              (spotSent
                ? '<div class="folio-quote">' +
                    '<div style="font-family:var(--font-hanzi);color:var(--text)">' + (spotSent.revealHtml || escH(spotSent.plain)) + '</div>' +
                    '<div class="mini" style="margin-top:3px">' + escH(spotSent.sceneTitle) + '</div>' +
                  '</div>'
                : '') +
            '</div>'
          : '<span class="folio-kicker">Immersion Folio</span>' +
            '<div class="folio-hanzi" style="font-size:28px;margin-top:6px">Begin Your Collection</div>' +
            '<div class="folio-gloss">Capture screenshots from Chinese games, shows, or books and turn dialogue into lasting memory.</div>') +
        '<div class="folio-divider"></div>' +
        '<div class="row-gap" style="margin-top:0">' +
          '<button type="button" class="btn btn-gold" style="flex:1;white-space:nowrap;font-size:13.5px" onclick="openQuickMine()">' + ico('mine', 16) + '<span>' + (hasDraft ? 'Resume Draft' : 'Capture') + '</span></button>' +
          '<button type="button" class="btn btn-jade" style="flex:1;white-space:nowrap;font-size:13.5px" onclick="openExportSettings()">' + ico('export', 16) + '<span>Export (' + ready + ')</span></button>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:10px;margin-top:10px">' +
          '<div class="progress-track" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100" aria-label="Daily harvest progress" style="flex:1;margin:0">' +
            '<div class="progress-fill" style="width:' + pct + '%"></div>' +
          '</div>' +
          '<span class="mini" style="font-variant-numeric:tabular-nums;white-space:nowrap">Today ' + stats.todayCount + '/' + settings.dailyGoal + '</span>' +
        '</div>' +
      '</div>' +

      '<div class="ledger-ribbon">' +
        '<div class="stat-grid">' +
          '<div class="stat-box" onclick="switchTab(\'scenes\')"><div class="stat-num">' + scenes.length + '</div><div class="stat-lbl">Scenes</div></div>' +
          '<div class="stat-box" onclick="switchTab(\'words\')"><div class="stat-num">' + words.length + '</div><div class="stat-lbl">Words</div></div>' +
          '<div class="stat-box" onclick="switchTab(\'sentences\')"><div class="stat-num">' + sents.length + '</div><div class="stat-lbl">Sentences</div></div>' +
          '<div class="stat-box" onclick="openExportSettings()"><div class="stat-num" style="color:var(--gold2)">' + ready + '</div><div class="stat-lbl">Ready Anki</div></div>' +
        '</div>' +
      '</div>' +

      '<section class="ed-section">' +
        '<div class="ed-head">' +
          '<div class="ed-title-wrap"><span class="ed-num">01</span><h2 class="ed-title">Recent Scenes</h2></div>' +
          '<button type="button" class="btn btn-subtle btn-xs" style="flex-shrink:0;white-space:nowrap" onclick="switchTab(\'scenes\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        (recentScenes.length
          ? '<div class="home-strip home-strip-bleed">' + recentScenes.map(sc => {
              const firstPlain = sc.sentences && sc.sentences[0] && sc.sentences[0].plain ? sc.sentences[0].plain : '';
              return '<div class="home-scene-tile" data-open-scene="' + escA(sc.id) + '">' +
                '<div class="tile-badge">' + S().sceneBadgeHtml(sc) + '</div>' +
                (sc.image ? '<img src="' + sc.image + '" alt="">' : '<div class="no-img" style="height:100%">' + escH(sceneFallbackChar(sc)) + '</div>') +
                '<div class="tile-scrim">' +
                  '<div class="tile-cap">' + escH(sc._title) + '</div>' +
                  (firstPlain ? '<div class="tile-sub">' + escH(firstPlain) + '</div>' : '') +
                '</div>' +
              '</div>';
            }).join('') + '</div>'
          : '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<div class="mini">No scenes yet. Capture your first screenshot to begin mining.</div>' +
              '<button type="button" class="btn btn-gold btn-xs" onclick="openQuickMine()">' + ico('mine', 13) + '<span>Capture</span></button>' +
            '</div>') +
      '</section>' +

      '<section class="ed-section">' +
        '<div class="ed-head">' +
          '<div class="ed-title-wrap"><span class="ed-num">02</span><h2 class="ed-title">Recent Lexicon</h2></div>' +
          '<button type="button" class="btn btn-subtle btn-xs" style="flex-shrink:0;white-space:nowrap" onclick="switchTab(\'words\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        (recentWords.length
          ? '<div class="home-word-grid">' + recentWords.map(w =>
              '<button type="button" class="home-word-card" data-open-word="' + escA(w.headword) + '">' +
                '<div class="hw-top"><span class="hw-zi">' + escH(w.headword) + '</span><span class="hw-count">×' + w.encounterCount + '</span></div>' +
                (w.pinyinHtml ? '<div class="hw-py">' + w.pinyinHtml + '</div>' : '') +
                (w.meaning ? '<div class="hw-mean">' + escH(w.meaning) + '</div>' : '') +
              '</button>').join('') + '</div>'
          : '<div class="mini">Words appear automatically from your mined cloze targets.</div>') +
      '</section>' +

      '<section class="ed-section">' +
        '<div class="ed-head">' +
          '<div class="ed-title-wrap"><span class="ed-num">03</span><h2 class="ed-title">Saved Dialogue</h2></div>' +
          '<button type="button" class="btn btn-subtle btn-xs" style="flex-shrink:0;white-space:nowrap" onclick="switchTab(\'sentences\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        (recentSents.length
          ? recentSents.map(s =>
              '<div class="quote-row" style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px">' +
                '<div style="flex:1;min-width:0;cursor:pointer" data-open-scene="' + escA(s.sceneId) + '">' +
                  '<div style="font-family:var(--font-hanzi);font-size:15.5px;font-weight:650;color:var(--text);line-height:1.42">' + escH(s.plain) + '</div>' +
                  (s.pinyinHtml ? '<div style="font-size:12px;margin-top:2px;line-height:1.35">' + s.pinyinHtml + '</div>' : '') +
                  '<div class="mini" style="margin-top:3px">' + escH(s.sceneTitle) + (s.targetWords.length ? ' • ' + escH(s.targetWords.join(', ')) : '') + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('play', 13) + '</button>' +
              '</div>').join('')
          : '<div class="mini">No sentences saved yet.</div>') +
      '</section>' +

      '<section class="ed-section">' +
        '<div class="ed-head">' +
          '<div class="ed-title-wrap"><span class="ed-num">04</span><h2 class="ed-title">Collections &amp; Journal</h2></div>' +
          '<button type="button" class="btn btn-subtle btn-xs" style="flex-shrink:0;white-space:nowrap" onclick="switchTab(\'collections\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        '<div class="row-gap" style="margin-top:0;margin-bottom:10px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-ghost btn-sm" style="flex:1" onclick="openScenesWithFilter(\'new\')">Ready to Export</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" style="flex:1" onclick="openScenesWithFilter(\'local\')">Local Scenes</button>' +
        '</div>' +
        (cols.length
          ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">' + cols.slice(0, 4).map(c =>
              '<button type="button" class="chip-link" onclick="switchTab(\'collections\')">' + escH(c.name) + ' (' + c.items.length + ')</button>').join('') + '</div>'
          : '') +
        (meta.activity.length
          ? meta.activity.slice(0, 4).map(a =>
              '<div class="timeline-row">' +
                '<span class="tl-dot" aria-hidden="true"></span>' +
                '<div style="flex:1;min-width:0">' +
                  '<div style="font-size:12.5px;color:var(--text);line-height:1.35">' + escH(a.text) + '</div>' +
                  '<div class="mini">' + escH(S().fmtDate(a.ts)) + '</div>' +
                '</div>' +
              '</div>').join('')
          : '<div class="mini">Activity log updates as you mine and edit scenes.</div>') +
      '</section>';
  }

  // ===== SCENES LIBRARY =====
  function filterScenesList() {
    const st = tabState.scenes;
    const q = (st.query || '').trim();
    const qLower = q.toLowerCase();
    return S().getScenes().filter(sc => {
      if (st.filter === 'all' && sc._archived) return false;
      if (st.filter === 'new' && (sc._archived || sc.exported || sc._localOnly)) return false;
      if (st.filter === 'exported' && (sc._archived || !sc.exported)) return false;
      if (st.filter === 'local' && (sc._archived || !sc._localOnly)) return false;
      if (st.filter === 'archived' && !sc._archived) return false;
      if (!q) return true;
      const blob = [sc._title, sc.meaning, sc.hmm, sc._notes, ...(sc.sentences || []).map(s => (s.plain || '') + ' ' + (s.targetWord || '') + ' ' + (s.hint || ''))].join(' ').toLowerCase();
      if (blob.includes(qLower)) return true;
      return (sc.sentences || []).some(s => S().matchesPinyinQuery(s.pinyin || '', q));
    });
  }

  let scenesBound = false;
  function bindScenesTabOnce(el) {
    if (scenesBound || !el) return;
    scenesBound = true;
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'scenesSearchIn') {
        tabState.scenes.query = e.target.value;
        renderScenesListOnly();
      }
    });
    el.addEventListener('click', e => {
      const flt = e.target.closest('[data-scene-filter]');
      if (flt) {
        tabState.scenes.filter = flt.getAttribute('data-scene-filter');
        renderScenesFilterBar();
        renderScenesListOnly();
        return;
      }
      if (e.target.closest('#scenesLayoutBtn')) {
        tabState.scenes.layout = tabState.scenes.layout === 'grid' ? 'list' : 'grid';
        const btn = document.getElementById('scenesLayoutBtn');
        if (btn) btn.innerHTML = layoutBtnHtml(tabState.scenes.layout);
        renderScenesListOnly();
      }
    });
  }

  function renderScenesFilterBar() {
    const bar = document.getElementById('scenesFilterBar');
    if (!bar) return;
    const st = tabState.scenes;
    bar.innerHTML = [['all', 'Active'], ['new', 'New'], ['exported', 'Exported'], ['local', 'Local'], ['archived', 'Archived']].map(([k, lbl]) =>
      '<button type="button" class="btn ' + (st.filter === k ? 'btn-gold' : 'btn-ghost') + ' btn-xs" style="flex:0 0 auto;white-space:nowrap" data-scene-filter="' + k + '">' + lbl + '</button>'
    ).join('');
  }

  function renderScenes() {
    const el = document.getElementById('tab-scenes');
    if (!el) return;
    bindScenesTabOnce(el);
    const st = tabState.scenes;
    const existingInput = document.getElementById('scenesSearchIn');
    if (!existingInput) {
      el.innerHTML =
        '<div class="toolbar-open">' +
          '<div style="display:flex;gap:8px;margin-bottom:10px;align-items:center">' +
            '<div class="search-field" style="flex:1;min-width:0">' +
              '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
              '<input id="scenesSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Search scenes, Hanzi...">' +
            '</div>' +
            '<button type="button" id="scenesLayoutBtn" class="btn btn-ghost btn-sm" style="flex-shrink:0;white-space:nowrap">' + layoutBtnHtml(st.layout) + '</button>' +
          '</div>' +
          '<div id="scenesFilterBar" class="filter-rail"></div>' +
        '</div>' +
        '<div id="scenesResultsBox"></div>';
    } else if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
      existingInput.value = st.query || '';
    }
    const layoutBtn = document.getElementById('scenesLayoutBtn');
    if (layoutBtn) layoutBtn.innerHTML = layoutBtnHtml(st.layout);
    renderScenesFilterBar();
    renderScenesListOnly();
  }

  function renderScenesListOnly() {
    const box = document.getElementById('scenesResultsBox');
    if (!box) return;
    const list = filterScenesList();
    const layout = tabState.scenes.layout;
    if (!list.length) {
      box.innerHTML = '<div class="card"><div class="mini">No matching scenes. Tap Capture Scene to add one.</div></div>';
      return;
    }
    if (layout === 'grid') {
      box.innerHTML = '<div class="scene-grid">' + list.map(sc =>
        '<div class="scene-tile" data-open-scene="' + escA(sc.id) + '">' +
          '<div class="scene-media">' +
            '<div class="tile-badge">' + S().sceneBadgeHtml(sc) + '</div>' +
            (sc.image ? '<img src="' + sc.image + '" alt="">' : '<div class="no-img" style="height:100%">' + escH(sceneFallbackChar(sc)) + '</div>') +
          '</div>' +
          '<div class="scene-tile-body">' +
            '<div class="scene-tile-title">' + escH(sc._title) + '</div>' +
            '<div class="mini" style="margin-top:3px">' + (sc.sentences || []).length + ' line(s)</div>' +
          '</div>' +
        '</div>').join('') + '</div>';
    } else {
      box.innerHTML = list.map(sc =>
        '<div class="card-item" data-open-scene="' + escA(sc.id) + '" style="display:flex;gap:12px;align-items:center;cursor:pointer">' +
          (sc.image
            ? '<img src="' + sc.image + '" style="width:96px;height:60px;object-fit:cover;border-radius:10px;margin:0;flex-shrink:0;background:#080d0a" alt="">'
            : '<div class="no-img" style="width:96px;height:60px;min-height:0;border-radius:10px;flex-shrink:0">' + escH(sceneFallbackChar(sc)) + '</div>') +
          '<div style="flex:1;min-width:0">' +
            '<div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escH(sc._title) + '</div>' +
            '<div class="mini" style="margin-top:2px">' + (sc.sentences || []).length + ' sentence(s) • ' + escH(S().fmtDate(sc.createdAt)) + '</div>' +
            '<div style="margin-top:5px">' + S().sceneBadgeHtml(sc) + '</div>' +
          '</div>' +
        '</div>').join('');
    }
  }

  // ===== SCENE DETAIL (FULL v1.18 PARITY) =====
  function openSceneDetail(sceneId, opts) {
    opts = opts || {};
    const sc = S().getScenes().find(x => x.id === sceneId);
    if (!sc) { toastMsg('Scene not found'); return; }
    if (!opts.skipHistory) {
      pushCurrentView();
    }
    const wd = document.getElementById('wordDetailOverlay');
    if (wd) wd.hidden = true;
    if (W()) W().clearActiveWord();
    if (activeSceneId !== sceneId) {
      sdEditTarget = null;
      sdEditSlot = null;
    }
    activeSceneId = sceneId;
    sceneImgMode = 'masked';
    const ov = document.getElementById('sceneDetailOverlay');
    ov.hidden = false;
    syncBodyLock();
    renderSceneDetail();
    ov.scrollTop = Number(opts.restoreScrollTop || 0);
  }

  function closeSceneDetail() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || ov.hidden) return false;
    ov.hidden = true;
    activeSceneId = null;
    sdEditTarget = null;
    sdEditSlot = null;
    syncBodyLock();
    return true;
  }

  function toggleSceneImgMode(mode) { sceneImgMode = mode; renderSceneDetail(); }

  function saveSceneMetaDetail(sceneId) {
    const scView = S().getScenes().find(x => x.id === sceneId);
    if (!scView) return;
    const title = (document.getElementById('sdTitleIn').value || '').trim();
    const hmm = (document.getElementById('sdHmmIn').value || '').trim();
    const notes = (document.getElementById('sdNotesIn').value || '').trim();
    const frontHint = !!(document.getElementById('sdFrontHintChk') && document.getElementById('sdFrontHintChk').checked);
    const ctxMode = document.getElementById('sdContextSel') ? document.getElementById('sdContextSel').value : 'off';
    const localOnly = !!(document.getElementById('sdLocalChk') && document.getElementById('sdLocalChk').checked);

    if (!localOnly && !S().sceneHasAllClozes(scView)) {
      toastMsg('Cloze at least 1 word on each sentence before enabling Anki export.');
      return;
    }

    const cards = global.loadCards();
    const c = cards.find(x => x.id === sceneId);
    if (c) {
      const prevMeaning = c.meaning || '';
      const prevHmm = c.hmm || '';
      const prevFh = !!c.sceneFrontHint;
      const prevCtx = c.contextMode || 'off';
      const ankiChanged = (title !== prevMeaning) || (hmm !== prevHmm) || (frontHint !== prevFh) || (ctxMode !== prevCtx);
      c.meaning = title;
      c.hmm = hmm;
      c.sceneFrontHint = frontHint;
      c.contextMode = ['off', 'front', 'back'].includes(ctxMode) ? ctxMode : 'off';
      if (ankiChanged) {
        (c.sentences || []).forEach(s => {
          if (prevFh && !s.frontHint && s.hint === prevMeaning) s.hint = '';
          if (s.hint) return;
          const cue = c.sceneFrontHint ? c.meaning : '';
          const safeCue = cue.replace(/::/g, ':').replace(/[{}]/g, '');
          s.ankiCloze = (s.ankiCloze || '').replace(/\{\{c(\d+)::([^}]*?)\}\}/g, (_, n, body) => '{{c' + n + '::' + body.split('::')[0] + (safeCue ? '::' + safeCue : '') + '}}');
          s.maskedHtml = (s.maskedHtml || '').replace(/<span class="blank">.*?<\/span>/g, () => '<span class="blank">' + (cue ? '[ ' + escH(cue) + ' ]' : '[ ___ ]') + '</span>');
        });
        c.exported = false;
      }
      if (!global.saveCards(cards)) return;
    }
    S().setSceneMeta(sceneId, { title: title, notes: notes, localOnly: localOnly });
    S().recordActivity('Updated scene: ' + (title || 'Untitled'));
    if (typeof global.refreshUI === 'function') global.refreshUI();
    renderSceneDetail();
    toastMsg('Scene updated');
  }

  function toggleArchiveScene(sceneId) {
    const cur = S().getSceneMeta(sceneId);
    const next = !cur.archived;
    S().setSceneMeta(sceneId, { archived: next });
    S().recordActivity((next ? 'Archived' : 'Unarchived') + ' scene');
    if (typeof global.refreshUI === 'function') global.refreshUI();
    renderSceneDetail();
    toastMsg(next ? 'Scene archived' : 'Scene restored');
  }

  function deleteSceneSafe(sceneId) {
    const cards = global.loadCards();
    const idx = cards.findIndex(x => x.id === sceneId);
    if (idx < 0) return;
    const sc = cards[idx];
    const nSent = (sc.sentences || []).length;
    if (!confirm('Delete this scene and its ' + nSent + ' associated sentence(s)? This cannot be undone.')) return;
    cards.splice(idx, 1);
    if (!global.saveCards(cards)) return;
    S().deleteSceneMeta(sceneId);
    S().recordActivity('Deleted scene (' + nSent + ' sentences)');
    back();
    if (typeof global.refreshUI === 'function') global.refreshUI();
    toastMsg('Scene deleted');
  }

  function editSceneImage(sceneId) {
    const cards = global.loadCards();
    const idx = cards.findIndex(x => x && x.id === sceneId);
    if (idx < 0) { toastMsg('Scene not found'); return; }
    global.editCardImage(idx);
  }

  // Inline Scene Detail Sentence / Cloze Editor (keyed by sceneId + sentenceId)
  function startSdEditSentence(sceneId, sentenceId) {
    const cards = global.loadCards();
    const c = cards.find(x => x.id === sceneId);
    if (!c) return;
    const sent = (c.sentences || []).find(s => s.id === sentenceId);
    if (!sent) return;
    sdEditTarget = { sceneId, sentenceId, isNew: false };
    const cm = !!sent.charMode;
    const cg = global.inferClozeGroups(sent.plain || '', sent.ankiCloze || '', cm);
    sdEditSlot = {
      text: sent.plain || '',
      clozedIdx: [],
      clozeGroups: cg,
      activeGroup: 1,
      charMode: cm,
      pinyin: sent.pinyin || global.autoPinyin(sent.plain || ''),
      pinyinEdited: !!sent.pinyin,
      splitClozes: false,
      mergeAdjacent: true,
      hint: sent.hint || '',
      frontHint: !!sent.frontHint
    };
    renderSceneDetail();
  }

  function startSdAddSentence(sceneId) {
    sdEditTarget = { sceneId, sentenceId: '', isNew: true };
    sdEditSlot = {
      text: '',
      clozedIdx: [],
      clozeGroups: {},
      activeGroup: 1,
      charMode: false,
      pinyin: '',
      pinyinEdited: false,
      splitClozes: false,
      mergeAdjacent: true,
      hint: '',
      frontHint: false
    };
    renderSceneDetail();
  }

  function cancelSdEditSentence() {
    sdEditTarget = null;
    sdEditSlot = null;
    renderSceneDetail();
  }

  function onSdEditInput(val) {
    if (!sdEditSlot) return;
    sdEditSlot.text = val;
    sdEditSlot.clozedIdx = [];
    sdEditSlot.clozeGroups = {};
    if (!sdEditSlot.pinyinEdited) sdEditSlot.pinyin = global.autoPinyin(val);
    renderSdEditChips();
  }

  function setSdEditActiveGroup(g) {
    if (!sdEditSlot) return;
    sdEditSlot.activeGroup = g;
    renderSceneDetail();
  }

  function toggleSdEditCharMode() {
    if (!sdEditSlot) return;
    global.remapClozeGroupsOnModeToggle(sdEditSlot, !sdEditSlot.charMode);
    renderSceneDetail();
  }

  function toggleSdEditChip(ti) {
    if (!sdEditSlot) return;
    global.ensureSlotGroups(sdEditSlot);
    const g = sdEditSlot.activeGroup || 1;
    if (sdEditSlot.clozeGroups[ti] === g) delete sdEditSlot.clozeGroups[ti];
    else sdEditSlot.clozeGroups[ti] = g;
    renderSdEditChips();
  }

  function renderSdEditPreview() {
    const el = document.getElementById('sdEditPreview');
    if (el && sdEditSlot) el.innerHTML = global.renderSlotPreviewHtml(sdEditSlot);
  }

  function renderSdEditChips() {
    if (!sdEditSlot) return;
    const el = document.getElementById('sdEditChips');
    if (el) el.innerHTML = global.renderSlotChipsHtml(sdEditSlot, 'toggleSdEditChip', null);
    const py = document.getElementById('sdEditPy');
    if (py && !sdEditSlot.pinyinEdited) py.value = sdEditSlot.pinyin;
    renderSdEditPreview();
  }

  function saveSdEditSentence() {
    if (!sdEditTarget || !sdEditSlot || !sdEditSlot.text.trim()) {
      toastMsg('Line cannot be empty');
      return;
    }
    const localOnly = S().getSceneMeta(sdEditTarget.sceneId).localOnly;
    const cg = sdEditSlot.clozeGroups || {};
    if (!localOnly && !Object.keys(cg).some(k => cg[k] > 0)) {
      toastMsg('Tap at least 1 word to cloze');
      return;
    }
    const cards = global.loadCards();
    const card = cards.find(x => x.id === sdEditTarget.sceneId);
    if (!card) return;
    sdEditSlot._sceneMeaning = card.meaning || '';
    sdEditSlot._sceneFrontHint = !!card.sceneFrontHint;
    const recs = global.buildSentenceRecords(sdEditSlot, { allowEmptyCloze: !!localOnly });
    if (sdEditTarget.isNew) {
      recs.forEach(r => { r.id = global.freshId(); });
      card.sentences.push(...recs);
    } else {
      const sIdx = card.sentences.findIndex(s => s.id === sdEditTarget.sentenceId);
      if (sIdx < 0) return;
      recs.forEach((r, i) => { r.id = i === 0 ? card.sentences[sIdx].id : global.freshId(); });
      card.sentences.splice(sIdx, 1, ...recs);
    }
    card.exported = false;
    if (!global.saveCards(cards)) return;
    const msg = sdEditTarget.isNew ? 'Sentence added' : 'Sentence updated';
    S().recordActivity(msg + ' in "' + ((card.meaning || '').trim() || 'Scene') + '"');
    sdEditTarget = null;
    sdEditSlot = null;
    if (typeof global.refreshUI === 'function') global.refreshUI();
    renderSceneDetail();
    toastMsg(msg);
  }

  function deleteSdSentence(sceneId, sentenceId) {
    const cards = global.loadCards();
    const card = cards.find(x => x.id === sceneId);
    if (!card || card.sentences.length <= 1) { toastMsg('A scene needs at least 1 sentence'); return; }
    const sIdx = card.sentences.findIndex(s => s.id === sentenceId);
    if (sIdx < 0) return;
    if (!confirm('Delete this sentence from the scene?')) return;
    card.sentences.splice(sIdx, 1);
    card.exported = false;
    if (!global.saveCards(cards)) return;
    if (sdEditTarget && sdEditTarget.sceneId === sceneId && sdEditTarget.sentenceId === sentenceId) {
      sdEditTarget = null;
      sdEditSlot = null;
    }
    S().recordActivity('Deleted sentence from scene');
    if (typeof global.refreshUI === 'function') global.refreshUI();
    renderSceneDetail();
    toastMsg('Sentence deleted');
  }

  function renderSdInlineEditorHtml(isNew) {
    return '<div style="padding:10px;border:1px solid var(--gold);border-radius:10px;margin:8px 0;background:rgba(11,17,14,.78)">' +
      '<textarea id="sdEditTa" placeholder="' + (isNew ? 'New Chinese line...' : 'Edit Chinese line...') + '" oninput="onSdEditInput(this.value)">' + escH(sdEditSlot.text) + '</textarea>' +
      global.renderBlankBarHtml(sdEditSlot, 'setSdEditActiveGroup', 'toggleSdEditCharMode', null) +
      '<div class="chips" id="sdEditChips"></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px">' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted);cursor:pointer"><input type="checkbox" ' + (sdEditSlot.splitClozes ? 'checked ' : '') + 'onchange="window._sdToggleSplit(this.checked)"> Split clozes</label>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted);cursor:pointer"><input type="checkbox" ' + (sdEditSlot.mergeAdjacent !== false ? 'checked ' : '') + 'onchange="window._sdToggleMerge(this.checked)"> Merge adjacent</label>' +
      '</div>' +
      '<div id="sdEditPreview" style="font-size:14px;padding:6px 9px;border-radius:8px;background:rgba(20,28,23,.85);border:1px dashed rgba(212,175,106,.25);margin-bottom:8px;line-height:1.45"></div>' +
      '<input id="sdEditPy" type="text" placeholder="Pinyin" value="' + escA(sdEditSlot.pinyin) + '" oninput="window._sdSetPy(this.value)" style="margin-bottom:8px">' +
      '<input id="sdEditHint" type="text" placeholder="Line hint / meaning (optional)" value="' + escA(sdEditSlot.hint || '') + '" oninput="window._sdSetHint(this.value)" style="margin-bottom:8px">' +
      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted);cursor:pointer;margin-bottom:8px"><input type="checkbox" ' + (sdEditSlot.frontHint ? 'checked ' : '') + 'onchange="window._sdSetFh(this.checked)"> Show hint inside [ ___ ] on Front</label>' +
      '<div class="row-gap">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex:1" onclick="cancelSdEditSentence()">Cancel</button>' +
        '<button type="button" class="btn btn-gold btn-sm" style="flex:1" onclick="saveSdEditSentence()">' + (isNew ? 'Add Sentence' : 'Save Sentence') + '</button>' +
      '</div>' +
    '</div>';
  }

  function renderSceneDetail() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || !activeSceneId) return;
    const sc = S().getScenes().find(x => x.id === activeSceneId);
    if (!sc) { hideDetailOverlays(); switchTab(activeTab, { skipHistory: true }); return; }
    const hasOrig = sc.backImage && sc.backImage !== sc.image;
    const shownImg = (sceneImgMode === 'original' && hasOrig) ? sc.backImage : sc.image;
    const wordSet = new Set();
    (sc.sentences || []).forEach(s => {
      S().extractSentenceWords(s).forEach(tok => wordSet.add(S().resolveHeadword(tok)));
    });
    const words = Array.from(wordSet);
    const ocrText = (sc.sentences || []).map(s => s.plain || '').filter(Boolean).join('\n');

    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex-shrink:0" onclick="window._handleAndroidBack()">' + ico('back', 15) + '<span>Back</span></button>' +
        '<strong style="color:var(--gold2);font-size:15px;flex:1;min-width:0;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escH(sc._title || 'Scene Detail') + '</strong>' +
        S().sceneBadgeHtml(sc) +
      '</div>' +
      '<div class="wrap" style="padding-top:10px;padding-bottom:36px">' +
        '<div class="scene-stage">' +
          (shownImg
            ? '<img src="' + shownImg + '" style="width:100%;max-height:280px;object-fit:contain;border-radius:10px;background:#080d0a" alt="">'
            : '<div class="no-img" style="width:100%;height:160px;border-radius:10px;font-size:52px">' + escH(sceneFallbackChar(sc)) + '</div>') +
          '<div style="font-family:var(--font-display);font-size:22px;font-weight:600;color:#f7f1e4;margin-top:10px;line-height:1.2">' + escH(sc._title || 'Untitled Scene') + '</div>' +
          ((sc.hmm || sc._notes)
            ? '<div class="mini" style="margin-top:2px">' + escH([sc.hmm, sc._notes].filter(Boolean).join(' · ')) + '</div>'
            : '') +
          ((hasOrig || sc.image)
            ? '<div class="row-gap" style="margin-top:8px;flex-wrap:wrap">' +
                (hasOrig
                  ? '<button type="button" class="btn ' + (sceneImgMode === 'masked' ? 'btn-gold' : 'btn-ghost') + ' btn-xs" onclick="toggleSceneImgMode(\'masked\')">Masked</button>' +
                    '<button type="button" class="btn ' + (sceneImgMode === 'original' ? 'btn-gold' : 'btn-ghost') + ' btn-xs" onclick="toggleSceneImgMode(\'original\')">Original</button>'
                  : '') +
                (sc.image ? '<button type="button" class="btn btn-jade btn-xs" onclick="editSceneImage(\'' + escA(sc.id) + '\')">' + ico('edit', 14) + '<span>Edit Image</span></button>' : '') +
              '</div>'
            : '') +
        '</div>' +

        '<div class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">' +
            '<div class="lbl" style="margin:0;white-space:nowrap">Sentences (' + (sc.sentences || []).length + ')</div>' +
            '<button type="button" class="btn btn-ghost btn-xs" style="flex-shrink:0" data-sd-add="' + escA(sc.id) + '">+ Add Sentence</button>' +
          '</div>' +
          (sc.sentences || []).map((s, idx) => {
            const sid = s.id || (sc.id + '_s' + idx);
            if (sdEditTarget && sdEditTarget.sceneId === sc.id && !sdEditTarget.isNew && sdEditTarget.sentenceId === sid && sdEditSlot) {
              return renderSdInlineEditorHtml(false);
            }
            const tWords = S().extractSentenceWords(s);
            return '<div class="sent-row" style="cursor:default">' +
              '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
                '<div style="flex:1;min-width:0;cursor:pointer" data-go-sentence="' + escA(sid) + '">' +
                  '<div style="font-family:var(--font-hanzi);font-size:16px;font-weight:700;line-height:1.42">' + (s.maskedHtml || escH(s.plain)) + '</div>' +
                  '<div style="font-family:var(--font-hanzi);font-size:14px;color:#d6ded8;margin-top:2px">' + (s.revealHtml || escH(s.plain)) + '</div>' +
                  (s.pinyinHtml ? '<div style="font-size:12px;margin-top:2px">' + s.pinyinHtml + '</div>' : '') +
                  '<div class="mini" style="margin-top:2px">' + (tWords.length ? 'Target: <b>' + escH(tWords.join(', ')) + '</b>' : 'No cloze yet') + (s.hint ? ' • Hint: ' + escH(s.hint) : '') + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('play', 14) + '</button>' +
              '</div>' +
              '<div class="row-gap" style="margin-top:6px">' +
                '<button type="button" class="btn btn-ghost btn-xs" data-sd-edit="' + escA(sid) + '">Edit</button>' +
                ((sc.sentences || []).length > 1 ? '<button type="button" class="btn btn-danger btn-xs" data-sd-del="' + escA(sid) + '">Delete</button>' : '') +
              '</div>' +
            '</div>';
          }).join('') +
          ((sdEditTarget && sdEditTarget.sceneId === sc.id && sdEditTarget.isNew && sdEditSlot) ? renderSdInlineEditorHtml(true) : '') +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Associated Vocabulary (' + words.length + ')</div>' +
          (words.length
            ? '<div style="display:flex;flex-wrap:wrap;gap:6px">' + words.map(w =>
                '<button type="button" class="chip-link" data-open-word="' + escA(w) + '">' + escH(w) + '</button>').join('') + '</div>'
            : '<div class="mini">No target words marked yet.</div>') +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">Scene Metadata</div>' +
          '<label for="sdTitleIn" class="mini" style="display:block;margin-bottom:3px">Title / Meaning</label>' +
          '<input id="sdTitleIn" type="text" value="' + escA(sc.meaning || sc._title) + '" placeholder="Scene title / meaning..." style="margin-bottom:8px">' +
          '<label for="sdHmmIn" class="mini" style="display:block;margin-bottom:3px">HMM Cue (Actor / Prop / Set)</label>' +
          '<input id="sdHmmIn" type="text" value="' + escA(sc.hmm || '') + '" placeholder="Optional memory cue..." style="margin-bottom:8px">' +
          '<label for="sdNotesIn" class="mini" style="display:block;margin-bottom:3px">Personal Notes</label>' +
          '<textarea id="sdNotesIn" rows="2" placeholder="Game/episode context, notes..." style="margin-bottom:8px">' + escH(sc._notes) + '</textarea>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
            '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer"><input id="sdFrontHintChk" type="checkbox"' + (sc.sceneFrontHint ? ' checked' : '') + '> Meaning in [ ___ ] on Front</label>' +
            '<select id="sdContextSel" style="width:auto;font-size:12px;padding:4px 8px">' +
              '<option value="off"' + ((sc.contextMode || 'off') === 'off' ? ' selected' : '') + '>Context: Off</option>' +
              '<option value="front"' + (sc.contextMode === 'front' ? ' selected' : '') + '>Context: Front masked</option>' +
              '<option value="back"' + (sc.contextMode === 'back' ? ' selected' : '') + '>Context: Back only</option>' +
            '</select>' +
          '</div>' +
          '<label class="toggle-row" style="padding:4px 0"><span>Local only (skip Anki export)</span><input id="sdLocalChk" type="checkbox" style="width:18px;height:18px"' + (sc._localOnly ? ' checked' : '') + '></label>' +
          '<div class="row-gap" style="margin-top:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-gold btn-sm" style="flex:1" onclick="saveSceneMetaDetail(\'' + escA(sc.id) + '\')">Save Changes</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" onclick="toggleArchiveScene(\'' + escA(sc.id) + '\')">' + (sc._archived ? 'Unarchive' : 'Archive') + '</button>' +
            '<button type="button" class="btn btn-danger btn-sm" onclick="deleteSceneSafe(\'' + escA(sc.id) + '\')">Delete</button>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="lbl">OCR / Scene Text</div>' +
          '<pre style="white-space:pre-wrap;font-family:var(--font-hanzi);font-size:14.5px;line-height:1.5;margin:0;color:var(--text)">' + escH(ocrText || 'No text recorded') + '</pre>' +
        '</div>' +
      '</div>';

    if (sdEditTarget && sdEditSlot) renderSdEditChips();
  }

  // Delegated listeners for Scene Detail inline sentence actions
  function bindSceneDetailOnce() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || ov._dmBound) return;
    ov._dmBound = true;
    ov.addEventListener('click', e => {
      if (!activeSceneId) return;
      const addBtn = e.target.closest('[data-sd-add]');
      if (addBtn) { startSdAddSentence(activeSceneId); return; }
      const editBtn = e.target.closest('[data-sd-edit]');
      if (editBtn) { startSdEditSentence(activeSceneId, editBtn.getAttribute('data-sd-edit')); return; }
      const delBtn = e.target.closest('[data-sd-del]');
      if (delBtn) { deleteSdSentence(activeSceneId, delBtn.getAttribute('data-sd-del')); return; }
    });
  }

  // ===== SENTENCES (PERSISTENT SEARCH INPUT) =====
  let sentsBound = false;
  function bindSentsTabOnce(el) {
    if (sentsBound || !el) return;
    sentsBound = true;
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'sentsSearchIn') {
        tabState.sentences.query = e.target.value;
        tabState.sentences.focusSentenceId = '';
        renderSentencesListOnly();
      }
    });
  }

  function renderSentences() {
    const el = document.getElementById('tab-sentences');
    if (!el) return;
    bindSentsTabOnce(el);
    const st = tabState.sentences;
    const existingInput = document.getElementById('sentsSearchIn');
    if (!existingInput) {
      el.innerHTML =
        '<div class="toolbar-open">' +
          '<div class="lbl">Sentences <span id="sentsCountLbl">0</span></div>' +
          '<div class="search-field">' +
            '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
            '<input id="sentsSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Filter Hanzi, Pinyin, word, scene...">' +
          '</div>' +
        '</div>' +
        '<div id="sentsResultsBox"></div>';
    } else if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
      existingInput.value = st.query || '';
    }
    renderSentencesListOnly();
  }

  function renderSentencesListOnly() {
    const box = document.getElementById('sentsResultsBox');
    if (!box) return;
    const st = tabState.sentences;
    const q = (st.query || '').trim();
    const qLower = q.toLowerCase();
    const all = S().getAllSentences().filter(s => {
      if (s.archived) return false;
      if (!q) return true;
      const hay = (s.plain + ' ' + s.targetWord + ' ' + s.sceneTitle + ' ' + s.hint).toLowerCase();
      return hay.includes(qLower) || S().matchesPinyinQuery(s.pinyin, q);
    });
    const lbl = document.getElementById('sentsCountLbl');
    if (lbl) lbl.textContent = String(all.length);
    if (!all.length) {
      box.innerHTML = '<div class="card"><div class="mini">No matching sentences yet.</div></div>';
      return;
    }
    box.innerHTML = all.map(s =>
      '<div class="card-item" style="' + (st.focusSentenceId === s.sentenceId ? 'border-color:var(--gold);' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
          '<div style="flex:1;min-width:0">' +
            '<div style="font-family:var(--font-hanzi);font-size:16px;font-weight:700;line-height:1.42">' + escH(s.plain) + '</div>' +
            (s.pinyinHtml ? '<div style="font-size:12px;margin-top:2px">' + s.pinyinHtml + '</div>' : '') +
            (s.hint ? '<div class="mini" style="display:flex;align-items:center;gap:5px;color:#d6ded8;margin-top:3px">' + ico('spark', 12) + '<span>' + escH(s.hint) + '</span></div>' : '') +
          '</div>' +
          '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('play', 13) + '</button>' +
        '</div>' +
        '<div class="mini" style="margin-top:5px">' + escH(s.sceneTitle) + (s.targetWords.length ? ' • ' + s.targetWords.map(w => '<button type="button" class="chip-link" style="padding:1px 7px;font-size:11px" data-open-word="' + escA(S().resolveHeadword(w)) + '">' + escH(w) + '</button>').join(' ') : '') + '</div>' +
        '<div style="margin-top:6px"><button type="button" class="btn btn-subtle btn-xs" data-open-scene="' + escA(s.sceneId) + '">Open Scene ' + ico('arrowRight', 13) + '</button></div>' +
      '</div>').join('');
  }

  // ===== COLLECTIONS =====
  function renderCollections() {
    const el = document.getElementById('tab-collections');
    if (!el) return;
    const scenes = S().getScenes();
    const ready = scenes.filter(s => !s._archived && !s.exported && !s._localOnly).length;
    const local = scenes.filter(s => !s._archived && s._localOnly).length;
    const arch = scenes.filter(s => s._archived).length;
    const cols = S().getCollections();
    el.innerHTML =
      '<div class="card">' +
        '<div class="lbl">Smart Buckets <span>Full builder in Milestone 4</span></div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'new\')"><b>Ready for Anki</b><div class="mini">' + ready + ' scene(s) queued for export</div></div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'local\')"><b>Local-Only Scenes</b><div class="mini">' + local + ' scene(s) kept outside Anki</div></div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'archived\')"><b>Archived Scenes</b><div class="mini">' + arch + ' archived scene(s)</div></div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="lbl">Custom Collections <span>' + cols.length + '</span></div>' +
        (cols.length
          ? cols.map(c => {
              const wordCount = c.items.filter(it => it.type === 'word').length;
              return '<div class="sent-row" style="cursor:default"><b>' + escH(c.name) + '</b><div class="mini">' + wordCount + ' word(s) • ' + c.items.length + ' total item(s)</div></div>';
            }).join('')
          : '<div class="mini">Assign words to collections inside any Word Detail screen.</div>') +
      '</div>' +
      '<div class="card">' +
        '<div class="lbl">Anki &amp; Backup Tools</div>' +
        '<button type="button" class="btn btn-gold" onclick="openExportSettings()">' + ico('export', 16) + '<span>Open Export &amp; Backup</span></button>' +
      '</div>';
  }

  // ===== GLOBAL SEARCH (PERSISTENT INPUT) =====
  function ensureGlobalSearchShell(ov) {
    if (document.getElementById('globalSearchIn')) return;
    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex-shrink:0" onclick="closeGlobalSearch()">' + ico('back', 15) + '<span>Close</span></button>' +
        '<div class="search-field" style="flex:1;min-width:0">' +
          '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
          '<input id="globalSearchIn" type="search" placeholder="Search scenes, words, Pinyin, notes...">' +
        '</div>' +
      '</div>' +
      '<div class="wrap" id="globalSearchResultsBox" style="padding-top:10px;padding-bottom:32px"></div>';
    const inp = document.getElementById('globalSearchIn');
    if (inp) {
      inp.addEventListener('input', e => renderGlobalSearchResultsOnly(e.target.value));
    }
  }

  function renderGlobalSearchResultsOnly(q) {
    const box = document.getElementById('globalSearchResultsBox');
    if (!box) return;
    const term = (q || '').trim();
    const tLower = term.toLowerCase();
    const scenes = term
      ? S().getScenes().filter(s => (s._title + ' ' + (s.meaning || '') + ' ' + (s.hmm || '') + ' ' + s._notes).toLowerCase().includes(tLower)).slice(0, 8)
      : [];
    const words = term
      ? S().getWordsIndex().filter(w =>
          w.headword.toLowerCase().includes(tLower)
          || w.aliases.some(a => a.toLowerCase().includes(tLower))
          || (w.meaning || '').toLowerCase().includes(tLower)
          || (w.notes || '').toLowerCase().includes(tLower)
          || S().matchesPinyinQuery(w.pinyinSearch, term)
        ).slice(0, 10)
      : [];
    const sents = term
      ? S().getAllSentences().filter(s =>
          (s.plain + ' ' + s.targetWord + ' ' + s.hint).toLowerCase().includes(tLower)
          || S().matchesPinyinQuery(s.pinyin, term)
        ).slice(0, 8)
      : [];
    const cols = term
      ? S().getCollections().filter(c => (c.name + ' ' + c.description + ' ' + c.tags.join(' ')).toLowerCase().includes(tLower)).slice(0, 6)
      : [];

    let html = '';
    if (!term) {
      html = '<div class="mini">Type Hanzi, Pinyin, meaning, notes, or collection name to jump straight to any record.</div>';
    } else {
      if (scenes.length) {
        html += '<div class="card"><div class="lbl">Scenes (' + scenes.length + ')</div>' + scenes.map(s =>
          '<div class="sent-row" data-open-scene="' + escA(s.id) + '"><b>' + escH(s._title) + '</b></div>'
        ).join('') + '</div>';
      }
      if (words.length) {
        html += '<div class="card"><div class="lbl">Words (' + words.length + ')</div><div style="display:flex;flex-wrap:wrap;gap:6px">' + words.map(w =>
          '<button type="button" class="chip-link" data-open-word="' + escA(w.headword) + '"><b>' + escH(w.headword) + '</b>' + (w.pinyin ? ' <span class="mini">' + escH(w.pinyin) + '</span>' : '') + '</button>'
        ).join('') + '</div></div>';
      }
      if (sents.length) {
        html += '<div class="card"><div class="lbl">Sentences (' + sents.length + ')</div>' + sents.map(s =>
          '<div class="sent-row" data-go-sentence="' + escA(s.sentenceId) + '">' + escH(s.plain) + '</div>'
        ).join('') + '</div>';
      }
      if (cols.length) {
        html += '<div class="card"><div class="lbl">Collections (' + cols.length + ')</div>' + cols.map(c =>
          '<div class="sent-row" onclick="closeGlobalSearch();switchTab(\'collections\')"><b>' + escH(c.name) + '</b> <span class="mini">(' + c.items.length + ')</span></div>'
        ).join('') + '</div>';
      }
      if (!scenes.length && !words.length && !sents.length && !cols.length) {
        html = '<div class="mini">No matches found.</div>';
      }
    }
    box.innerHTML = html;
  }

  function renderGlobalSearch(q) {
    const ov = document.getElementById('searchStubOverlay');
    if (!ov) return;
    ensureGlobalSearchShell(ov);
    const inp = document.getElementById('globalSearchIn');
    if (inp && inp.value !== (q || '')) inp.value = q || '';
    renderGlobalSearchResultsOnly(q || '');
  }

  // ===== CROSS-NAV HELPERS & GLOBAL DELEGATED CLICKS =====
  function goToWord(w) {
    closeGlobalSearch();
    if (W() && W().openWordDetail) W().openWordDetail(w);
    else {
      tabState.words.query = w;
      tabState.words.focusWord = w;
      switchTab('words');
    }
  }

  function goToSentence(sid) {
    closeGlobalSearch();
    tabState.sentences.focusSentenceId = sid;
    switchTab('sentences');
  }

  function bindGlobalClicksOnce() {
    if (global._dm2ClicksBound) return;
    global._dm2ClicksBound = true;
    document.addEventListener('click', e => {
      const cyc = e.target.closest('[data-cycle-spotlight]');
      if (cyc) { spotlightIdx++; renderHome(); return; }
      const speakEl = e.target.closest('[data-speak]');
      if (speakEl) {
        e.stopPropagation();
        if (typeof global.speakText === 'function') global.speakText(speakEl.getAttribute('data-speak') || '');
        return;
      }
      const goSent = e.target.closest('[data-go-sentence]');
      if (goSent) {
        e.stopPropagation();
        goToSentence(goSent.getAttribute('data-go-sentence'));
        return;
      }
      const openWordEl = e.target.closest('[data-open-word]');
      if (openWordEl) {
        e.stopPropagation();
        closeGlobalSearch();
        if (W() && W().openWordDetail) W().openWordDetail(openWordEl.getAttribute('data-open-word'));
        return;
      }
      const openSceneEl = e.target.closest('[data-open-scene]');
      if (openSceneEl) {
        e.stopPropagation();
        closeGlobalSearch();
        openSceneDetail(openSceneEl.getAttribute('data-open-scene'));
      }
    });
  }

  // ===== EXPORTS =====
  global.DM2Nav = {
    tabState,
    pushCurrentView,
    syncBodyLock,
    back,
    getActiveTab: () => activeTab
  };
  global.switchTab = switchTab;
  global.openScenesWithFilter = openScenesWithFilter;
  global.openQuickMine = openQuickMine;
  global.closeQuickMine = closeQuickMine;
  global.openExportSettings = openExportSettings;
  global.closeExportSettings = closeExportSettings;
  global.openGlobalSearch = openGlobalSearch;
  global.closeGlobalSearch = closeGlobalSearch;
  global.renderGlobalSearch = renderGlobalSearch;
  global.openSceneDetail = openSceneDetail;
  global.closeSceneDetail = closeSceneDetail;
  global.toggleSceneImgMode = toggleSceneImgMode;
  global.saveSceneMetaDetail = saveSceneMetaDetail;
  global.toggleArchiveScene = toggleArchiveScene;
  global.deleteSceneSafe = deleteSceneSafe;
  global.editSceneImage = editSceneImage;
  global.onSdEditInput = onSdEditInput;
  global.setSdEditActiveGroup = setSdEditActiveGroup;
  global.toggleSdEditCharMode = toggleSdEditCharMode;
  global.toggleSdEditChip = toggleSdEditChip;
  global.cancelSdEditSentence = cancelSdEditSentence;
  global.saveSdEditSentence = saveSdEditSentence;
  global._sdToggleSplit = v => { if (sdEditSlot) { sdEditSlot.splitClozes = v; renderSdEditPreview(); } };
  global._sdToggleMerge = v => { if (sdEditSlot) { sdEditSlot.mergeAdjacent = v; renderSdEditPreview(); } };
  global._sdSetPy = v => { if (sdEditSlot) { sdEditSlot.pinyin = v; sdEditSlot.pinyinEdited = true; } };
  global._sdSetHint = v => { if (sdEditSlot) { sdEditSlot.hint = v; renderSdEditPreview(); } };
  global._sdSetFh = v => { if (sdEditSlot) { sdEditSlot.frontHint = v; renderSdEditPreview(); } };
  global.goToWord = goToWord;
  global.goToSentence = goToSentence;
  global._handleAndroidBack = back;
  global.v2Refresh = function() {
    renderActiveTab();
    if (activeSceneId) {
      const sd = document.getElementById('sceneDetailOverlay');
      if (sd && !sd.hidden) renderSceneDetail();
    }
    if (W() && W().getActiveWord()) {
      const wd = document.getElementById('wordDetailOverlay');
      if (wd && !wd.hidden) W().renderWordDetail();
    }
  };
  global.v2GetTabState = () => tabState;
  global.v2GetActiveTab = () => activeTab;

  function boot() {
    bindGlobalClicksOnce();
    bindSceneDetailOnce();
    S().migrateToV2();
    S().restoreMineDraft();
    switchTab('home', { skipHistory: true });
    if (typeof global.refreshUI === 'function') global.refreshUI();
    if (typeof global.onNativeLaunch === 'function') global.onNativeLaunch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
