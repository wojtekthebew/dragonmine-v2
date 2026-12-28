// DragonMine v2 — Unified 5-Tab Navigation Shell, Back Stack, Home, Scenes, Reading-First Scene Detail, Sentences, Collections & Global Search
(function(global) {
  'use strict';

  const TABS = ['home', 'scenes', 'words', 'sentences', 'collections'];
  let activeTab = 'home';
  let navStack = []; // [{ type:'tab'|'scene'|'word', tab?, id?, scrollTop }]
  let activeSceneId = null;
  let sceneImgMode = 'masked'; // 'masked' | 'original'
  let sdEditMode = false;
  let sdHideTargets = false;
  let sdEditTarget = null; // { sceneId, sentenceId, isNew }
  let sdEditSlot = null;
  let spotlightIdx = 0;

  const tabState = {
    home: { scrollTop: 0 },
    scenes: { scrollTop: 0, query: '', filter: 'all', layout: 'list' },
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
  function sceneFallbackChar(sc) {
    const t = String((sc && sc._title) || '').trim();
    const m = t.match(/[\u4e00-\u9fff]/);
    return m ? m[0] : '景';
  }
  function layoutBtnHtml(layout) {
    return ico(layout === 'list' ? 'grid' : 'list', 15) + '<span>' + (layout === 'list' ? 'Grid' : 'Feed') + '</span>';
  }

  // Normalize legacy inline #e2c685 highlights into theme-aware .cloze-mark spans
  function normalizeRevealHtml(html, fallbackPlain) {
    const raw = String(html || '');
    if (!raw) return escH(fallbackPlain || '');
    return raw.replace(/<span\s+style="color:\s*#e2c685;\s*text-decoration:\s*underline">/gi, '<span class="cloze-mark">');
  }

  function sceneStatusKey(sc) {
    if (!sc) return 'ready';
    if (sc._archived) return 'archived';
    if (sc._localOnly) return 'local';
    if (sc.exported) return 'exported';
    return 'ready';
  }

  function sceneStatusLabel(sc) {
    const k = sceneStatusKey(sc);
    if (k === 'archived') return 'Archived';
    if (k === 'local') return 'Local note';
    if (k === 'exported') return 'Exported';
    return 'Ready for Anki';
  }

  function sceneStatusShort(sc) {
    const k = sceneStatusKey(sc);
    if (k === 'archived') return 'Archived';
    if (k === 'local') return 'Local';
    if (k === 'exported') return 'Exported';
    return 'Ready';
  }

  function sceneStatusInline(sc, useShort) {
    const k = sceneStatusKey(sc);
    const lbl = useShort ? sceneStatusShort(sc) : sceneStatusLabel(sc);
    return '<span class="status-inline"><span class="status-sq" data-st="' + k + '" aria-hidden="true"></span><span>' + escH(lbl) + '</span></span>';
  }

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

  function syncDraftDot() {
    const fab = document.getElementById('fabQuickMine');
    if (fab && S() && S().hasMineDraft) {
      fab.classList.toggle('has-draft', !!S().hasMineDraft());
    }
  }

  function hideDetailOverlays() {
    const sd = document.getElementById('sceneDetailOverlay');
    const wd = document.getElementById('wordDetailOverlay');
    if (sd) sd.hidden = true;
    if (wd) wd.hidden = true;
    activeSceneId = null;
    sdEditMode = false;
    sdHideTargets = false;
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
    syncDraftDot();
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
      syncDraftDot();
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

    // Exit Edit mode cleanly before popping detail overlay
    if (sd && !sd.hidden && sdEditMode) {
      sdEditMode = false;
      sdEditTarget = null;
      sdEditSlot = null;
      renderSceneDetail();
      return true;
    }
    if (wd && !wd.hidden && W() && typeof W().isEditing === 'function' && W().isEditing()) {
      W().exitEditIfOpen();
      return true;
    }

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

  // ===== HOME (LIVING CHINESE FIRST, NO KPI DASHBOARD OR DUPLICATE CAPTURE) =====
  function renderHome() {
    const el = document.getElementById('tab-home');
    if (!el) return;
    const scenes = S().getScenes().filter(s => !s._archived);
    const sents = S().getAllSentences().filter(s => !s.archived);
    const words = S().getWordsIndex();
    const ready = scenes.filter(s => !s.exported && !s._localOnly).length;
    const cols = S().getCollections();
    const hasDraft = S().hasMineDraft();
    syncDraftDot();

    const hero = scenes[0] || null;
    const heroSent = hero && hero.sentences && hero.sentences[0] ? hero.sentences[0] : (sents[0] || null);
    const recentWords = words.slice(0, 4);
    const recentSents = sents.slice(0, 3);

    let html = '';

    if (hasDraft) {
      html +=
        '<button type="button" class="home-draft-link" onclick="openQuickMine()">' +
          '<span>Resume Draft · Unfinished capture saved</span>' +
          ico('arrowRight', 15) +
        '</button>';
    }

    if (hero) {
      html +=
        '<article>' +
          '<button type="button" class="home-hero-plate" data-open-scene="' + escA(hero.id) + '" aria-label="Open scene ' + escA(hero._title) + '" style="border:none;padding:0;cursor:pointer;text-align:left">' +
            (hero.image
              ? '<img src="' + hero.image + '" alt="' + escA(hero._title) + '">'
              : '<div class="no-img" style="width:100%;height:100%;font-size:48px">' + escH(sceneFallbackChar(hero)) + '</div>') +
          '</button>' +
          '<div class="home-hero-body">' +
            '<div class="home-hero-meta">' +
              '<span style="font-weight:600;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escH(hero._title) + '</span>' +
              sceneStatusInline(hero, false) +
            '</div>' +
            (heroSent
              ? '<div class="home-hero-line-row">' +
                  '<div class="home-hero-zh" lang="zh-Hans" data-open-scene="' + escA(hero.id) + '" style="cursor:pointer">' +
                    normalizeRevealHtml(heroSent.revealHtml, heroSent.plain) +
                  '</div>' +
                  '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-6px -8px 0 0" data-speak="' + escA(heroSent.plain) + '" aria-label="Speak sentence">' + ico('volume', 17) + '</button>' +
                '</div>' +
                (heroSent.pinyinHtml ? '<div class="home-hero-py">' + heroSent.pinyinHtml + '</div>' : '') +
                ((heroSent.hint || hero.meaning) ? '<div class="home-hero-gloss">' + escH(heroSent.hint || hero.meaning) + '</div>' : '')
              : '') +
            '<div class="home-hero-foot">' +
              '<button type="button" class="text-link" onclick="openExportSettings()">' +
                (ready > 0 ? 'Export ' + ready + ' ready ' : 'Anki &amp; backup ') + ico('arrowRight', 13) +
              '</button>' +
              '<button type="button" class="text-link-muted" data-open-scene="' + escA(hero.id) + '">Open scene ' + ico('arrowRight', 13) + '</button>' +
            '</div>' +
          '</div>' +
        '</article>';
    } else {
      html +=
        '<section class="ed-section" style="padding:28px var(--pad-x);border-bottom:1px solid var(--line)">' +
          '<div style="font-family:var(--font-display);font-size:1.75rem;font-weight:700;color:var(--text);line-height:1.15">Begin Your Library</div>' +
          '<p style="font-size:0.875rem;color:var(--text-2);margin-top:8px;line-height:1.5">Capture screenshots from Chinese games, dramas, or books to read dialogue in context and build Anki cards.</p>' +
          '<div style="margin-top:16px">' +
            '<button type="button" class="btn btn-primary" onclick="openQuickMine()">' + ico('mine', 16) + '<span>Capture scene</span></button>' +
          '</div>' +
        '</section>';
    }

    // 2x2 hairline-ruled Recent words cross-grid
    html +=
      '<section class="ed-section" style="padding:16px 0 0">' +
        '<div class="ed-head" style="padding:0 var(--pad-x) 10px">' +
          '<h2 class="ed-title">Recent words</h2>' +
          '<button type="button" class="text-link-muted" onclick="switchTab(\'words\')">All words ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        (recentWords.length
          ? '<div class="home-word-grid">' + recentWords.map(w =>
              '<button type="button" class="home-word-card" data-open-word="' + escA(w.headword) + '">' +
                '<div class="hw-top">' +
                  '<span class="hw-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
                  '<span class="hw-count">' + w.encounterCount + '×</span>' +
                '</div>' +
                (w.pinyinHtml ? '<div class="hw-py">' + w.pinyinHtml + '</div>' : '') +
                (w.meaning ? '<div class="hw-mean">' + escH(w.meaning) + '</div>' : '') +
              '</button>'
            ).join('') + '</div>'
          : '<div class="mini" style="padding:0 var(--pad-x) 16px">Words appear automatically from your mined cloze targets.</div>') +
      '</section>';

    // Quiet Saved Sentences below the fold
    if (recentSents.length) {
      html +=
        '<section class="ed-section" style="padding:16px var(--pad-x) 4px">' +
          '<div class="ed-head" style="padding-bottom:6px">' +
            '<h2 class="ed-title">Saved sentences</h2>' +
            '<button type="button" class="text-link-muted" onclick="switchTab(\'sentences\')">All ' + ico('arrowRight', 13) + '</button>' +
          '</div>' +
          recentSents.map(s =>
            '<div class="dialogue-row">' +
              '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px">' +
                '<div style="flex:1;min-width:0;cursor:pointer" data-open-scene="' + escA(s.sceneId) + '">' +
                  '<div class="dialogue-zh" lang="zh-Hans" style="font-size:1.0625rem">' + escH(s.plain) + '</div>' +
                  (s.pinyinHtml ? '<div class="dialogue-py">' + s.pinyinHtml + '</div>' : '') +
                  '<div class="mini" style="margin-top:3px">' + escH(s.sceneTitle) + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
              '</div>' +
            '</div>'
          ).join('') +
        '</section>';
    }

    // Quiet Collections rows below the fold
    html +=
      '<section class="ed-section" style="padding:16px var(--pad-x) 12px">' +
        '<div class="ed-head" style="padding-bottom:6px">' +
          '<h2 class="ed-title">Collections</h2>' +
          '<button type="button" class="text-link-muted" onclick="switchTab(\'collections\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'new\')" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span class="status-inline"><span class="status-sq" data-st="ready" aria-hidden="true"></span><span>Ready for Anki</span></span>' +
          '<span class="mini" style="font-variant-numeric:tabular-nums">' + ready + '</span>' +
        '</div>' +
        (cols.slice(0, 3).map(c =>
          '<div class="sent-row" onclick="switchTab(\'collections\')" style="display:flex;justify-content:space-between;align-items:center">' +
            '<span>' + escH(c.name) + '</span>' +
            '<span class="mini" style="font-variant-numeric:tabular-nums">' + c.items.length + '</span>' +
          '</div>'
        ).join('')) +
      '</section>';

    el.innerHTML = html;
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
        tabState.scenes.layout = tabState.scenes.layout === 'list' ? 'grid' : 'list';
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
    const all = S().getScenes();
    const counts = {
      all: all.filter(s => !s._archived).length,
      new: all.filter(s => !s._archived && !s.exported && !s._localOnly).length,
      exported: all.filter(s => !s._archived && s.exported).length,
      local: all.filter(s => !s._archived && s._localOnly).length,
      archived: all.filter(s => s._archived).length
    };
    const items = [['all', 'Active'], ['new', 'Ready'], ['exported', 'Exported'], ['local', 'Local'], ['archived', 'Archived']];
    bar.innerHTML = items.map(([k, lbl]) => {
      const act = st.filter === k;
      return '<button type="button" class="filter-tab' + (act ? ' active' : '') + '" aria-pressed="' + act + '" data-scene-filter="' + k + '">' +
        lbl + ' <span class="tab-cnt">' + counts[k] + '</span>' +
      '</button>';
    }).join('');
  }

  function renderScenes() {
    const el = document.getElementById('tab-scenes');
    if (!el) return;
    bindScenesTabOnce(el);
    const st = tabState.scenes;
    const existingInput = document.getElementById('scenesSearchIn');
    if (!existingInput) {
      el.innerHTML =
        '<div class="toolbar-open" style="padding:12px var(--pad-x) 0">' +
          '<div style="display:flex;gap:8px;margin-bottom:8px;align-items:center">' +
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
      box.innerHTML =
        '<div style="padding:28px var(--pad-x);text-align:center">' +
          '<div class="mini" style="margin-bottom:14px">No matching scenes yet.</div>' +
          '<button type="button" class="btn btn-primary btn-sm" onclick="openQuickMine()">' + ico('mine', 15) + '<span>Capture scene</span></button>' +
        '</div>';
      return;
    }
    if (layout === 'grid') {
      box.innerHTML = '<div class="scene-grid">' + list.map(sc => {
        const firstPlain = sc.sentences && sc.sentences[0] && sc.sentences[0].plain ? sc.sentences[0].plain : '';
        return '<div class="scene-tile" data-open-scene="' + escA(sc.id) + '" style="cursor:pointer">' +
          '<div class="scene-media" style="aspect-ratio:16/9;overflow:hidden;background:var(--bg-elev)">' +
            (sc.image
              ? '<img src="' + sc.image + '" alt="' + escA(sc._title) + '" style="width:100%;height:100%;object-fit:cover;display:block">'
              : '<div class="no-img" style="height:100%">' + escH(sceneFallbackChar(sc)) + '</div>') +
          '</div>' +
          '<div class="scene-tile-body" style="padding:8px 10px 10px">' +
            '<div class="scene-tile-title" style="font-size:0.8125rem;font-weight:600;color:var(--text)">' + escH(sc._title) + '</div>' +
            (firstPlain ? '<div lang="zh-Hans" style="font-family:var(--font-hanzi);font-size:0.78125rem;color:var(--text-2);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escH(firstPlain) + '</div>' : '') +
            '<div style="margin-top:4px">' + sceneStatusInline(sc, true) + '</div>' +
          '</div>' +
        '</div>';
      }).join('') + '</div>';
      return;
    }
    box.innerHTML = list.map(sc => {
      const firstPlain = sc.sentences && sc.sentences[0] && sc.sentences[0].plain ? sc.sentences[0].plain : '';
      const nLines = (sc.sentences || []).length;
      return '<figure class="plate-figure" data-open-scene="' + escA(sc.id) + '" style="margin:0;cursor:pointer">' +
        '<div class="plate-img-wrap">' +
          (sc.image
            ? '<img src="' + sc.image + '" alt="' + escA(sc._title) + '">'
            : '<div class="no-img" style="height:100%;font-size:42px">' + escH(sceneFallbackChar(sc)) + '</div>') +
        '</div>' +
        '<figcaption class="plate-caption">' +
          '<div class="plate-cap-head">' +
            '<span class="plate-cap-title">' + escH(sc._title) + '</span>' +
            sceneStatusInline(sc, true) +
          '</div>' +
          (firstPlain ? '<div class="plate-cap-zh" lang="zh-Hans">' + escH(firstPlain) + '</div>' : '') +
          '<div class="plate-cap-meta">' + nLines + (nLines === 1 ? ' line' : ' lines') + ' · ' + escH(S().fmtDate(sc.createdAt)) + '</div>' +
        '</figcaption>' +
      '</figure>';
    }).join('');
  }

  // ===== SCENE DETAIL (READING-FIRST + BORDERED EDIT / DONE TOGGLE) =====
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
      sdEditMode = false;
      sdHideTargets = false;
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
    sdEditMode = false;
    sdHideTargets = false;
    sdEditTarget = null;
    sdEditSlot = null;
    syncBodyLock();
    return true;
  }

  function toggleSceneImgMode(mode) { sceneImgMode = mode; renderSceneDetail(); }
  function toggleSdEditMode() {
    sdEditMode = !sdEditMode;
    if (!sdEditMode) { sdEditTarget = null; sdEditSlot = null; }
    renderSceneDetail();
  }
  function toggleSdHideTargets() {
    sdHideTargets = !sdHideTargets;
    renderSceneDetail();
  }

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
    sdEditMode = false;
    sdEditTarget = null;
    sdEditSlot = null;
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
    sdEditMode = false;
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

  // Inline Scene Detail Sentence / Cloze Editor
  function startSdEditSentence(sceneId, sentenceId) {
    const cards = global.loadCards();
    const c = cards.find(x => x.id === sceneId);
    if (!c) return;
    const sent = (c.sentences || []).find(s => s.id === sentenceId);
    if (!sent) return;
    sdEditMode = true;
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
    sdEditMode = true;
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
    return '<div style="padding:12px;border:1px solid var(--primary);border-radius:2px;margin:10px 0;background:var(--surface-inset)">' +
      '<textarea id="sdEditTa" placeholder="' + (isNew ? 'New Chinese line...' : 'Edit Chinese line...') + '" oninput="onSdEditInput(this.value)">' + escH(sdEditSlot.text) + '</textarea>' +
      global.renderBlankBarHtml(sdEditSlot, 'setSdEditActiveGroup', 'toggleSdEditCharMode', null) +
      '<div class="chips" id="sdEditChips"></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:8px">' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer"><input type="checkbox" ' + (sdEditSlot.splitClozes ? 'checked ' : '') + 'onchange="window._sdToggleSplit(this.checked)"> Split clozes</label>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer"><input type="checkbox" ' + (sdEditSlot.mergeAdjacent !== false ? 'checked ' : '') + 'onchange="window._sdToggleMerge(this.checked)"> Merge adjacent</label>' +
      '</div>' +
      '<div id="sdEditPreview"></div>' +
      '<input id="sdEditPy" type="text" placeholder="Pinyin" value="' + escA(sdEditSlot.pinyin) + '" oninput="window._sdSetPy(this.value)" style="margin-bottom:8px">' +
      '<input id="sdEditHint" type="text" placeholder="Line hint / meaning (optional)" value="' + escA(sdEditSlot.hint || '') + '" oninput="window._sdSetHint(this.value)" style="margin-bottom:8px">' +
      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;margin-bottom:10px"><input type="checkbox" ' + (sdEditSlot.frontHint ? 'checked ' : '') + 'onchange="window._sdSetFh(this.checked)"> Show hint inside [ ___ ] on Front</label>' +
      '<div class="row-gap">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex:1" onclick="cancelSdEditSentence()">Cancel</button>' +
        '<button type="button" class="btn btn-primary btn-sm" style="flex:1" onclick="saveSdEditSentence()">' + (isNew ? 'Add Sentence' : 'Save Sentence') + '</button>' +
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
    const firstPlain = sc.sentences && sc.sentences[0] ? sc.sentences[0].plain : '';
    const wordSet = new Set();
    (sc.sentences || []).forEach(s => {
      S().extractSentenceWords(s).forEach(tok => wordSet.add(S().resolveHeadword(tok)));
    });
    const wordsIdx = S().getWordsIndex();
    const wordMap = new Map();
    wordsIdx.forEach(w => wordMap.set(w.headword, w));
    const words = Array.from(wordSet);
    const ocrText = (sc.sentences || []).map(s => s.plain || '').filter(Boolean).join('\n');

    const readingHtml =
      '<div class="sd-title-block">' +
        '<h2 class="sd-title">' + escH(sc._title || 'Untitled Scene') + '</h2>' +
        '<div class="sd-meta-line">' +
          escH([(sc.sentences || []).length + ((sc.sentences || []).length === 1 ? ' line' : ' lines'), words.length + (words.length === 1 ? ' word' : ' words'), S().fmtDate(sc.createdAt)].join(' · ')) +
        '</div>' +
        ((sc.meaning && sc.meaning !== sc._title) ? '<p style="font-size:0.875rem;color:var(--text-2);margin-top:6px;line-height:1.45">' + escH(sc.meaning) + '</p>' : '') +
        (sc.hmm ? '<div class="memory-cue"><strong>Memory cue:</strong> ' + escH(sc.hmm) + '</div>' : '') +
        (sc._notes ? '<p style="font-size:0.8125rem;color:var(--muted);margin-top:8px;line-height:1.45"><strong style="color:var(--text-2);font-weight:600">Note:</strong> ' + escH(sc._notes) + '</p>' : '') +
      '</div>' +

      '<section class="ed-section" style="padding:14px var(--pad-x) 4px">' +
        '<div class="ed-head" style="padding-bottom:6px">' +
          '<h3 class="ed-title">Dialogue (' + (sc.sentences || []).length + ')</h3>' +
          '<button type="button" class="text-link-muted" id="sdHideTargetsBtn">' +
            ico(sdHideTargets ? 'eye' : 'eyeOff', 14) + '<span>' + (sdHideTargets ? 'Show targets' : 'Hide targets') + '</span>' +
          '</button>' +
        '</div>' +
        (sc.sentences || []).map((s, idx) => {
          const sid = s.id || (sc.id + '_s' + idx);
          const tWords = S().extractSentenceWords(s);
          return '<div class="dialogue-row">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
              '<div style="flex:1;min-width:0">' +
                '<div class="dialogue-zh" lang="zh-Hans">' +
                  (sdHideTargets
                    ? (s.maskedHtml || escH(s.plain))
                    : normalizeRevealHtml(s.revealHtml, s.plain)) +
                '</div>' +
                (!sdHideTargets && s.pinyinHtml ? '<div class="dialogue-py">' + s.pinyinHtml + '</div>' : '') +
                (s.hint ? '<div class="dialogue-hint">' + escH(s.hint) + '</div>' : '') +
              '</div>' +
              '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
            '</div>' +
            (tWords.length
              ? '<div class="dialogue-targets">' + tWords.map(tok => {
                  const hw = S().resolveHeadword(tok);
                  const wObj = wordMap.get(hw);
                  return '<button type="button" class="target-gloss-link" data-open-word="' + escA(hw) + '">' +
                    '<strong lang="zh-Hans">' + escH(tok) + '</strong>' +
                    ((!sdHideTargets && wObj && wObj.pinyin) ? ' <span>' + escH(wObj.pinyin) + '</span>' : '') +
                  '</button>';
                }).join('') + '</div>'
              : '') +
          '</div>';
        }).join('') +
      '</section>' +

      (words.length
        ? '<section class="ed-section" style="padding:14px var(--pad-x) 8px">' +
            '<div class="ed-head" style="padding-bottom:6px">' +
              '<h3 class="ed-title">Words in this scene (' + words.length + ')</h3>' +
            '</div>' +
            words.map(hw => {
              const wObj = wordMap.get(hw);
              return '<div class="sent-row" data-open-word="' + escA(hw) + '" style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">' +
                '<div style="min-width:0;flex:1">' +
                  '<span lang="zh-Hans" style="font-family:var(--font-hanzi-serif);font-size:1.1875rem;font-weight:700;color:var(--text)">' + escH(hw) + '</span>' +
                  ((wObj && wObj.pinyinHtml) ? ' <span style="font-size:0.8125rem;margin-left:6px">' + wObj.pinyinHtml + '</span>' : '') +
                  ((wObj && wObj.meaning) ? '<div class="mini" style="margin-top:2px">' + escH(wObj.meaning) + '</div>' : '') +
                '</div>' +
                (wObj ? '<span class="mini" style="font-variant-numeric:tabular-nums;flex-shrink:0">' + wObj.encounterCount + '×</span>' : '') +
              '</div>';
            }).join('') +
          '</section>'
        : '') +

      '<details class="disclosure-block" style="padding:0 var(--pad-x)">' +
        '<summary><span>Raw scene text (OCR)</span>' + ico('chevronDown', 15) + '</summary>' +
        '<pre class="disclosure-body" lang="zh-Hans" style="white-space:pre-wrap;font-family:var(--font-hanzi);margin:0 0 12px">' + escH(ocrText || 'No text recorded') + '</pre>' +
      '</details>';

    const editHtml =
      '<div class="edit-panel">' +
        '<div class="edit-panel-head">' +
          '<span style="font-size:0.8125rem;font-weight:700;color:var(--text)">Editing scene</span>' +
          (sc.image ? '<button type="button" class="btn btn-ghost btn-xs" onclick="editSceneImage(\'' + escA(sc.id) + '\')">' + ico('edit', 13) + '<span>Edit Image</span></button>' : '') +
        '</div>' +

        '<div style="margin-bottom:14px">' +
          '<label for="sdTitleIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Title / Meaning</label>' +
          '<input id="sdTitleIn" type="text" value="' + escA(sc.meaning || sc._title) + '" placeholder="Scene title / meaning..." style="margin-bottom:10px">' +
          '<label for="sdHmmIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Memory Cue (Actor / Prop / Set)</label>' +
          '<input id="sdHmmIn" type="text" value="' + escA(sc.hmm || '') + '" placeholder="Optional memory cue..." style="margin-bottom:10px">' +
          '<label for="sdNotesIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Personal Notes</label>' +
          '<textarea id="sdNotesIn" rows="3" placeholder="Game/episode context, notes..." style="margin-bottom:10px">' + escH(sc._notes) + '</textarea>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
            '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer"><input id="sdFrontHintChk" type="checkbox"' + (sc.sceneFrontHint ? ' checked' : '') + '> Meaning in [ ___ ] on Front</label>' +
            '<select id="sdContextSel" style="width:auto;font-size:12px;padding:6px 26px 6px 8px">' +
              '<option value="off"' + ((sc.contextMode || 'off') === 'off' ? ' selected' : '') + '>Context: Off</option>' +
              '<option value="front"' + (sc.contextMode === 'front' ? ' selected' : '') + '>Context: Front masked</option>' +
              '<option value="back"' + (sc.contextMode === 'back' ? ' selected' : '') + '>Context: Back only</option>' +
            '</select>' +
          '</div>' +
          '<label class="toggle-row" style="padding:6px 0"><span>Local only (skip Anki export)</span><input id="sdLocalChk" type="checkbox" style="width:18px;height:18px"' + (sc._localOnly ? ' checked' : '') + '></label>' +
          '<div class="row-gap" style="margin-top:10px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-primary btn-sm" style="flex:1" onclick="saveSceneMetaDetail(\'' + escA(sc.id) + '\')">Save Changes</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" onclick="toggleArchiveScene(\'' + escA(sc.id) + '\')">' + (sc._archived ? 'Unarchive' : 'Archive') + '</button>' +
            '<button type="button" class="btn btn-danger btn-sm" onclick="deleteSceneSafe(\'' + escA(sc.id) + '\')">Delete</button>' +
          '</div>' +
        '</div>' +

        '<div style="border-top:1px solid var(--line);padding-top:12px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">' +
            '<span style="font-size:0.8125rem;font-weight:700;color:var(--text)">Sentences (' + (sc.sentences || []).length + ')</span>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-sd-add="' + escA(sc.id) + '">+ Add Sentence</button>' +
          '</div>' +
          (sc.sentences || []).map((s, idx) => {
            const sid = s.id || (sc.id + '_s' + idx);
            if (sdEditTarget && sdEditTarget.sceneId === sc.id && !sdEditTarget.isNew && sdEditTarget.sentenceId === sid && sdEditSlot) {
              return renderSdInlineEditorHtml(false);
            }
            const tWords = S().extractSentenceWords(s);
            return '<div class="sent-row" style="cursor:default">' +
              '<div lang="zh-Hans" style="font-family:var(--font-hanzi);font-size:1rem;font-weight:600;color:var(--text)">' + escH(s.plain) + '</div>' +
              '<div class="mini" style="margin-top:2px">' + (tWords.length ? 'Target: ' + escH(tWords.join(', ')) : 'No cloze yet') + (s.hint ? ' · ' + escH(s.hint) : '') + '</div>' +
              '<div class="row-gap" style="margin-top:6px">' +
                '<button type="button" class="btn btn-ghost btn-xs" data-sd-edit="' + escA(sid) + '">Edit line</button>' +
                ((sc.sentences || []).length > 1 ? '<button type="button" class="btn btn-danger btn-xs" data-sd-del="' + escA(sid) + '">Delete</button>' : '') +
              '</div>' +
            '</div>';
          }).join('') +
          ((sdEditTarget && sdEditTarget.sceneId === sc.id && sdEditTarget.isNew && sdEditSlot) ? renderSdInlineEditorHtml(true) : '') +
        '</div>' +
      '</div>';

    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex-shrink:0;border-color:transparent;background:transparent;box-shadow:none;padding-left:2px" onclick="window._handleAndroidBack()">' + ico('back', 16) + '<span>Scenes</span></button>' +
        '<div style="flex:1;min-width:0"></div>' +
        '<div style="display:flex;gap:4px;flex-shrink:0;align-items:center">' +
          (firstPlain ? '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="border-color:transparent" data-speak="' + escA(firstPlain) + '" aria-label="Speak first sentence">' + ico('volume', 17) + '</button>' : '') +
          '<button type="button" id="sdEditToggleBtn" class="btn btn-edit btn-sm" aria-pressed="' + sdEditMode + '">' + (sdEditMode ? 'Done' : 'Edit') + '</button>' +
        '</div>' +
      '</div>' +
      '<div style="max-width:var(--max-w);margin:0 auto">' +
        '<div class="sd-hero-photo">' +
          (shownImg
            ? '<img src="' + shownImg + '" alt="' + escA(sc._title) + '">'
            : '<div class="no-img" style="width:100%;height:100%;font-size:52px">' + escH(sceneFallbackChar(sc)) + '</div>') +
        '</div>' +
        '<div class="sd-photo-bar">' +
          (hasOrig
            ? '<div class="seg-inline" role="group" aria-label="Image subtitle mode">' +
                '<button type="button" class="' + (sceneImgMode === 'original' ? 'active' : '') + '" onclick="toggleSceneImgMode(\'original\')">Original</button>' +
                '<button type="button" class="' + (sceneImgMode === 'masked' ? 'active' : '') + '" onclick="toggleSceneImgMode(\'masked\')">Masked</button>' +
              '</div>'
            : '<span class="mini">' + escH(S().fmtDate(sc.createdAt)) + '</span>') +
          sceneStatusInline(sc, false) +
        '</div>' +
        (sdEditMode ? editHtml : readingHtml) +
      '</div>';

    if (sdEditMode && sdEditTarget && sdEditSlot) renderSdEditChips();
  }

  // Delegated listeners for Scene Detail actions
  function bindSceneDetailOnce() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || ov._dmBound) return;
    ov._dmBound = true;
    ov.addEventListener('click', e => {
      if (!activeSceneId) return;
      if (e.target.closest('#sdEditToggleBtn')) { toggleSdEditMode(); return; }
      if (e.target.closest('#sdHideTargetsBtn')) { toggleSdHideTargets(); return; }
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
        '<div class="toolbar-open" style="padding:12px var(--pad-x) 10px;border-bottom:1px solid var(--line)">' +
          '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px">' +
            '<span class="ed-title">Sentences</span>' +
            '<span id="sentsCountLbl" class="mini" style="font-variant-numeric:tabular-nums">0</span>' +
          '</div>' +
          '<div class="search-field">' +
            '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
            '<input id="sentsSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Filter Hanzi, Pinyin, word, scene...">' +
          '</div>' +
        '</div>' +
        '<div id="sentsResultsBox" style="padding:0 var(--pad-x)"></div>';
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
    if (lbl) lbl.textContent = all.length + (all.length === 1 ? ' line' : ' lines');
    if (!all.length) {
      box.innerHTML = '<div class="mini" style="padding:24px 0;text-align:center">No matching sentences yet.</div>';
      return;
    }
    box.innerHTML = all.map(s =>
      '<div class="dialogue-row" style="' + (st.focusSentenceId === s.sentenceId ? 'box-shadow:inset 2px 0 0 var(--primary);padding-left:10px;' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
          '<div style="flex:1;min-width:0">' +
            '<div class="dialogue-zh" lang="zh-Hans" data-open-scene="' + escA(s.sceneId) + '" style="cursor:pointer">' + escH(s.plain) + '</div>' +
            (s.pinyinHtml ? '<div class="dialogue-py">' + s.pinyinHtml + '</div>' : '') +
            (s.hint ? '<div class="dialogue-hint">' + escH(s.hint) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
        '</div>' +
        '<div class="dialogue-targets" style="justify-content:space-between;align-items:center">' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px 12px">' +
            s.targetWords.map(w => '<button type="button" class="target-gloss-link" data-open-word="' + escA(S().resolveHeadword(w)) + '"><strong lang="zh-Hans">' + escH(w) + '</strong></button>').join('') +
          '</div>' +
          '<button type="button" class="text-link-muted" data-open-scene="' + escA(s.sceneId) + '">' + escH(s.sceneTitle) + ' ' + ico('arrowRight', 12) + '</button>' +
        '</div>' +
      '</div>'
    ).join('');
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
      '<section class="ed-section" style="padding:16px var(--pad-x) 4px">' +
        '<div class="ed-head" style="padding-bottom:6px"><h2 class="ed-title">Library buckets</h2></div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'new\')" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span class="status-inline"><span class="status-sq" data-st="ready" aria-hidden="true"></span><span>Ready for Anki</span></span>' +
          '<span class="mini" style="font-variant-numeric:tabular-nums">' + ready + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'local\')" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span class="status-inline"><span class="status-sq" data-st="local" aria-hidden="true"></span><span>Local-only notes</span></span>' +
          '<span class="mini" style="font-variant-numeric:tabular-nums">' + local + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</div>' +
        '<div class="sent-row" onclick="openScenesWithFilter(\'archived\')" style="display:flex;justify-content:space-between;align-items:center">' +
          '<span class="status-inline"><span class="status-sq" data-st="archived" aria-hidden="true"></span><span>Archived scenes</span></span>' +
          '<span class="mini" style="font-variant-numeric:tabular-nums">' + arch + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</div>' +
      '</section>' +
      '<section class="ed-section" style="padding:16px var(--pad-x) 4px">' +
        '<div class="ed-head" style="padding-bottom:6px"><h2 class="ed-title">Custom collections</h2><span class="mini" style="font-variant-numeric:tabular-nums">' + cols.length + '</span></div>' +
        (cols.length
          ? cols.map(c => {
              const wordCount = c.items.filter(it => it.type === 'word').length;
              return '<div class="sent-row" style="cursor:default;display:flex;justify-content:space-between;align-items:center">' +
                '<strong style="font-size:0.9375rem;color:var(--text)">' + escH(c.name) + '</strong>' +
                '<span class="mini" style="font-variant-numeric:tabular-nums">' + wordCount + ' word(s) · ' + c.items.length + ' total</span>' +
              '</div>';
            }).join('')
          : '<div class="mini" style="padding:10px 0">Assign words to collections inside Word Detail (Edit mode).</div>') +
      '</section>' +
      '<section class="ed-section" style="padding:16px var(--pad-x)">' +
        '<button type="button" class="text-link" onclick="openExportSettings()">' + ico('export', 15) + '<span>Open Export &amp; Backup</span>' + ico('arrowRight', 13) + '</button>' +
      '</section>';
  }

  // ===== GLOBAL SEARCH (PERSISTENT INPUT) =====
  function ensureGlobalSearchShell(ov) {
    if (document.getElementById('globalSearchIn')) return;
    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm" style="flex-shrink:0;border-color:transparent;background:transparent;box-shadow:none;padding-left:2px" onclick="closeGlobalSearch()">' + ico('back', 16) + '<span>Close</span></button>' +
        '<div class="search-field" style="flex:1;min-width:0">' +
          '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
          '<input id="globalSearchIn" type="search" placeholder="Search scenes, words, Pinyin...">' +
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
      html = '<div class="mini" style="padding:12px 0">Type Hanzi, Pinyin, meaning, notes, or collection name to jump straight to any record.</div>';
    } else {
      if (words.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Words (' + words.length + ')</div>' +
          words.map(w =>
            '<div class="sent-row" data-open-word="' + escA(w.headword) + '" style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">' +
              '<div><strong lang="zh-Hans" style="font-family:var(--font-hanzi-serif);font-size:1.125rem;color:var(--text)">' + escH(w.headword) + '</strong>' + (w.pinyin ? ' <span class="mini" style="margin-left:6px">' + escH(w.pinyin) + '</span>' : '') + '</div>' +
              '<span class="mini" style="font-variant-numeric:tabular-nums">' + w.encounterCount + '×</span>' +
            '</div>'
          ).join('') + '</section>';
      }
      if (scenes.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Scenes (' + scenes.length + ')</div>' +
          scenes.map(s => '<div class="sent-row" data-open-scene="' + escA(s.id) + '"><strong>' + escH(s._title) + '</strong></div>').join('') + '</section>';
      }
      if (sents.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Sentences (' + sents.length + ')</div>' +
          sents.map(s => '<div class="sent-row" lang="zh-Hans" data-go-sentence="' + escA(s.sentenceId) + '">' + escH(s.plain) + '</div>').join('') + '</section>';
      }
      if (cols.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Collections (' + cols.length + ')</div>' +
          cols.map(c => '<div class="sent-row" onclick="closeGlobalSearch();switchTab(\'collections\')"><strong>' + escH(c.name) + '</strong> <span class="mini">(' + c.items.length + ')</span></div>').join('') + '</section>';
      }
      if (!scenes.length && !words.length && !sents.length && !cols.length) {
        html = '<div class="mini" style="padding:12px 0">No matches found.</div>';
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
  global.toggleSdEditMode = toggleSdEditMode;
  global.toggleSdHideTargets = toggleSdHideTargets;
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
    syncDraftDot();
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
