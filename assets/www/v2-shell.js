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

  const tabState = {
    home: { scrollTop: 0 },
    scenes: { scrollTop: 0, query: '', filter: 'all', layout: 'list' },
    words: { scrollTop: 0, query: '', filter: 'all', sort: 'recent', focusWord: '' },
    sentences: { scrollTop: 0, query: '', focusSentenceId: '' },
    collections: { scrollTop: 0, activeCollectionId: null, showCreate: false, renaming: false, addQuery: '' }
  };

  function S() { return global.DM2; }
  function W() { return global.DM2Words; }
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
    const t = String((sc && sc._title) || '').trim();
    const m = t.match(/[\u4e00-\u9fff]/);
    return m ? m[0] : '景';
  }
  function layoutBtnHtml(layout) {
    return ico(layout === 'list' ? 'grid' : 'list', 15) + '<span>' + (layout === 'list' ? 'Grid' : 'Feed') + '</span>';
  }

  function safeHtml(html) {
    return typeof global.safeCardHtml === 'function' ? global.safeCardHtml(html) : escH(html);
  }

  // Normalize legacy inline #e2c685 highlights into theme-aware .cloze-mark spans
  function normalizeRevealHtml(html, fallbackPlain) {
    const raw = String(html || '');
    if (!raw) return escH(fallbackPlain || '');
    const normalized = raw.replace(/<span\s+style="color:\s*#e2c685;\s*text-decoration:\s*underline">/gi, '<span class="cloze-mark">');
    return safeHtml(normalized);
  }

  function zeroedExportedDecks() {
    return { reading: 0, listening: 0, speaking: 0 };
  }

  function normalizeSourceTypeVal(raw, defaultValue) {
    if (global.DMBatch && typeof global.DMBatch.normalizeSourceType === 'function') {
      return global.DMBatch.normalizeSourceType(raw, defaultValue);
    }
    if (raw == null) return defaultValue;
    const s = String(raw).replace(/\u200B/g, '').replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g, '');
    if (!s) return defaultValue;
    const folded = s.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).toLowerCase();
    return folded === 'native' ? 'native' : 'ai';
  }

  function sentSourceType(s) {
    if (!s || s.sourceType == null) return 'native';
    return normalizeSourceTypeVal(s.sourceType, 'native');
  }

  function effectiveSourceType(sc, s) {
    if (S() && typeof S().getEffectiveSourceType === 'function' && S().getEffectiveSourceType(sc, s) === 'ai') return 'ai';
    const isAi = v => {
      if (v == null) return false;
      if (global.DMBatch && typeof global.DMBatch.normalizeSourceType === 'function') {
        return global.DMBatch.normalizeSourceType(v, 'native') === 'ai';
      }
      const str = String(v).replace(/\u200B/g, '').replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g, '');
      if (!str) return false;
      const folded = str.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).toLowerCase();
      return folded !== 'native';
    };
    return ((sc && isAi(sc.sourceType)) || (s && isAi(s.sourceType))) ? 'ai' : 'native';
  }

  function cardIsStudied(sc) {
    if (S() && typeof S().isCardStudied === 'function') return S().isCardStudied(sc);
    return !(sc && sc.studied === false);
  }

  function cardNeedsCloze(sc) {
    if (S() && typeof S().cardNeedsCloze === 'function') {
      if (sc && sc._localOnly) return false;
      return S().cardNeedsCloze(sc);
    }
    if (!sc || sc._localOnly) return false;
    if (Array.isArray(sc.targetDecks) && sc.targetDecks.length > 0 && !sc.targetDecks.includes('speaking') && !sc.targetDecks.includes('legacy')) {
      return false;
    }
    return true;
  }

  function cardTargetWords(sc) {
    if (S() && typeof S().getCardTargetWords === 'function') return S().getCardTargetWords(sc);
    if (!sc || typeof sc.targetWord !== 'string' || !sc.targetWord.trim()) return [];
    return sc.targetWord.split(/[\s,，、;；\/]+/).map(t => t.replace(/^[^\u4e00-\u9fffA-Za-z0-9]+|[^\u4e00-\u9fffA-Za-z0-9]+$/g, '')).filter(Boolean);
  }

  function effSentTargetWords(sc, s) {
    if (S() && typeof S().getEffectiveSentenceTargetWords === 'function') return S().getEffectiveSentenceTargetWords(sc, s);
    const out = [];
    const seen = new Set();
    const add = w => { if (w && !seen.has(w)) { seen.add(w); out.push(w); } };
    if (S() && typeof S().extractSentenceWords === 'function') S().extractSentenceWords(s).forEach(add);
    cardTargetWords(sc).forEach(add);
    return out;
  }

  function normExportedDecks(raw) {
    if (S() && typeof S().normalizeExportedDecks === 'function') return S().normalizeExportedDecks(raw);
    const d = (raw && typeof raw === 'object') ? raw : {};
    const ok = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : 0;
    return { reading: ok(d.reading), listening: ok(d.listening), speaking: ok(d.speaking) };
  }

  function sceneDeckMarksHtml(sc) {
    if (!sc) return '';
    const ed = normExportedDecks(sc.exportedDecks);
    const targets = Array.isArray(sc.targetDecks) ? sc.targetDecks : [];
    const hasAny = ed.reading > 0 || ed.listening > 0 || ed.speaking > 0 || targets.some(d => d === 'reading' || d === 'listening' || d === 'speaking');
    if (!hasAny) return '';
    const defs = [['reading', 'R', 'Reading'], ['listening', 'L', 'Listening'], ['speaking', 'S', 'Speaking']];
    const parts = [];
    defs.forEach(([k, ch, lbl]) => {
      const done = ed[k] > 0;
      const targeted = targets.includes(k);
      if (!done && !targeted) return;
      parts.push('<span class="sc-dk' + (done ? ' is-done' : '') + '" title="' + lbl + (done ? ' exported' : ' queued') + '">' + ch + '</span>');
    });
    return parts.length ? ('<span class="sc-micro-decks" aria-label="Deck export status">' + parts.join('·') + '</span>') : '';
  }

  function sceneRowMicroHtml(sc) {
    if (!sc) return '';
    const bits = [];
    if (effectiveSourceType(sc) === 'ai') bits.push('<span class="sc-micro sc-micro--ai">AI</span>');
    const dk = sceneDeckMarksHtml(sc);
    if (dk) bits.push(dk);
    return bits.join(' ');
  }

  function markSceneReady(sceneId) {
    const cards = global.loadCards();
    const c = cards.find(x => x && x.id === sceneId);
    if (!c) return;
    c.studied = true;
    if (!global.saveCards(cards)) return;
    S().recordActivity('Marked ready: ' + ((c.meaning || '').trim() || 'Scene'));
    if (typeof global.refreshUI === 'function') global.refreshUI();
    if (activeSceneId === sceneId) renderSceneDetail();
    toastMsg('Marked Ready for Anki');
  }

  function sceneStatusKey(sc) {
    if (!sc) return 'ready';
    if (sc._archived) return 'archived';
    if (sc._localOnly) return 'local';
    if (!cardIsStudied(sc)) return 'unstudied';
    if (sc.exported) return 'exported';
    return 'ready';
  }

  function sceneStatusLabel(sc) {
    const k = sceneStatusKey(sc);
    if (k === 'archived') return 'Archived';
    if (k === 'local') return 'Local note';
    if (k === 'unstudied') return 'To Study';
    if (k === 'exported') return 'Exported';
    return 'Ready for Anki';
  }

  function sceneStatusShort(sc) {
    const k = sceneStatusKey(sc);
    if (k === 'archived') return 'Archived';
    if (k === 'local') return 'Local';
    if (k === 'unstudied') return 'To Study';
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
    } else if (wd && !wd.hidden && W() && typeof W().getActiveChar === 'function' && W().getActiveChar()) {
      navStack.push({ type: 'char', id: W().getActiveChar(), scrollTop: wd.scrollTop || 0 });
    } else if (wd && !wd.hidden && W() && W().getActiveWord()) {
      navStack.push({ type: 'word', id: W().getActiveWord(), scrollTop: wd.scrollTop || 0 });
    } else {
      saveCurrentTabScroll();
      navStack.push({
        type: 'tab',
        tab: activeTab,
        scrollTop: tabState[activeTab].scrollTop || 0,
        collectionId: activeTab === 'collections' ? (tabState.collections.activeCollectionId || null) : null
      });
    }
    if (navStack.length > 40) navStack.shift();
  }

  function syncBodyLock() {
    const anyOpen = ['quickMineOverlay', 'exportSettingsOverlay', 'sceneDetailOverlay', 'wordDetailOverlay', 'searchStubOverlay', 'shotDialog', 'readerTokenSheet'].some(id => {
      const el = document.getElementById(id);
      return el && !el.hidden;
    });
    const cd = document.getElementById('carouselDialog');
    const carOpen = !!(cd && cd.style && cd.style.display === 'flex');
    document.body.classList.toggle('overlay-open', anyOpen || carOpen);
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
    if (W()) {
      W().clearActiveWord();
      if (typeof W().clearActiveChar === 'function') W().clearActiveChar();
    }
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
    if (ov) {
      if (S() && typeof S().consumeCorruptDraftWarning === 'function' && S().consumeCorruptDraftWarning()) {
        toastMsg('Saved draft was damaged and backed up to dragonmine_draft_v2_corrupt_backup');
      } else if (S() && typeof S().consumeDraftError === 'function') {
        const openDraftErr = S().consumeDraftError();
        if (openDraftErr === 'quota_text_only') toastMsg('Draft text saved (image omitted: storage full)');
        else if (openDraftErr === 'quota_preserved') toastMsg('Storage full — previous draft kept');
        else if (openDraftErr) toastMsg('Could not save draft');
      }
      if (typeof global.resetMineSavedState === 'function') global.resetMineSavedState();
      if (typeof global.applyMinePrefsToForm === 'function') {
        const hasDraft = !!(S() && typeof S().hasMineDraft === 'function' && S().hasMineDraft());
        global.applyMinePrefsToForm({ uiOnly: hasDraft });
      }
      if (typeof global.updateQuickMineDismissLabel === 'function') global.updateQuickMineDismissLabel();
      ov.hidden = false;
      syncBodyLock();
      if (typeof global._flushPendingSharedText === 'function') global._flushPendingSharedText();
    }
  }
  function closeQuickMine() {
    const ov = document.getElementById('quickMineOverlay');
    if (ov && !ov.hidden) {
      if (global._savingScene) return true;
      if (typeof global._closeReaderInspectorIfOpen === 'function') global._closeReaderInspectorIfOpen();
      if (typeof document !== 'undefined' && document.body && document.body.classList) {
        document.body.classList.remove('reader-sheet-open');
      }
      if (typeof global._closeShotIfOpen === 'function') global._closeShotIfOpen();
      const wasSaved = typeof global.isMineSavedStateOpen === 'function' && !!global.isMineSavedStateOpen();
      const hasDraft = !!(S() && typeof S().hasMineDraft === 'function' && S().hasMineDraft());
      const hasRbDirty = !!(typeof global._hasReadingOrBatchDirty === 'function' && global._hasReadingOrBatchDirty());
      const wasDirty = !wasSaved && (hasDraft || hasRbDirty);
      if (typeof global.resetMineSavedState === 'function') global.resetMineSavedState();
      if (S() && S().saveMineDraftNow) S().saveMineDraftNow();
      const corruptDraft = !!(S() && typeof S().consumeCorruptDraftWarning === 'function' && S().consumeCorruptDraftWarning());
      const draftErr = (S() && typeof S().consumeDraftError === 'function') ? S().consumeDraftError() : '';
      ov.hidden = true;
      syncBodyLock();
      syncDraftDot();
      if (activeTab === 'home') renderHome();
      if (corruptDraft) {
        toastMsg('Saved draft was damaged and backed up to dragonmine_draft_v2_corrupt_backup');
      } else if (draftErr === 'quota_text_only') {
        toastMsg('Draft text saved (image omitted: storage full)');
      } else if (draftErr === 'quota_preserved') {
        toastMsg('Storage full — previous draft kept');
      } else if (draftErr) {
        toastMsg('Could not save draft');
      } else if (wasDirty && typeof toastMsg === 'function') {
        toastMsg('Draft saved');
      }
      return true;
    }
    return false;
  }

  function openExportSettings() {
    const ov = document.getElementById('exportSettingsOverlay');
    if (ov) {
      ov.hidden = false;
      syncBodyLock();
      const pf = document.getElementById('exportPreflightBox');
      if (pf) { pf.hidden = true; pf.innerHTML = ''; }
      if (typeof global.syncExportDeckCounts === 'function') global.syncExportDeckCounts();
      if (typeof global.syncExportRevertBar === 'function') global.syncExportRevertBar();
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
    if (global._closeModalIfOpen && global._closeModalIfOpen()) return true;
    if (global._closeShotIfOpen && global._closeShotIfOpen()) return true;
    if (closeGlobalSearch()) return true;
    if (closeExportSettings()) return true;
    if (global._closeReaderInspectorIfOpen && global._closeReaderInspectorIfOpen()) return true;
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
        if (prev.type === 'char' && W() && typeof W().openCharDetail === 'function') {
          W().openCharDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
          return true;
        }
        if (prev.type === 'word' && W()) {
          W().openWordDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
          return true;
        }
        if (prev.type === 'tab') {
          if (prev.tab === 'collections') {
            tabState.collections.activeCollectionId = prev.collectionId || null;
            tabState.collections.renaming = false;
            tabState.collections.addQuery = '';
          }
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
      if (prev.type === 'char' && W() && typeof W().openCharDetail === 'function') {
        W().openCharDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
      if (prev.type === 'word' && W()) {
        W().openWordDetail(prev.id, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
      if (prev.type === 'tab') {
        if (prev.tab === 'collections') {
          tabState.collections.activeCollectionId = prev.collectionId || null;
          tabState.collections.renaming = false;
          tabState.collections.addQuery = '';
        }
        switchTab(prev.tab, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        return true;
      }
    }
    if (activeTab === 'collections' && tabState.collections.activeCollectionId) {
      tabState.collections.activeCollectionId = null;
      tabState.collections.renaming = false;
      tabState.collections.addQuery = '';
      renderCollections();
      return true;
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
    const ready = scenes.filter(s => !s.exported && !s._localOnly && cardIsStudied(s)).length;
    const cols = S().getCollections();
    const hasDraft = S().hasMineDraft();
    syncDraftDot();

    const hero = scenes[0] || null;
    const heroSent = hero && hero.sentences && hero.sentences[0] ? hero.sentences[0] : (sents[0] || null);
    const recentWords = words.slice(0, 4);
    const recentSents = sents.slice(0, 3);

    let html = '<div class="home-grid"><div class="home-col-primary">';

    if (hasDraft) {
      html +=
        '<button type="button" class="home-draft-link" onclick="openQuickMine()">' +
          '<span>Resume Draft · Unfinished capture saved</span>' +
          ico('arrowRight', 15) +
        '</button>';
    }

    if (hero) {
      const heroImgUrl = mediaUrl(hero.image);
      html +=
        '<article>' +
          '<button type="button" class="home-hero-plate" data-open-scene="' + escA(hero.id) + '" aria-label="Open scene ' + escA(hero._title) + '">' +
            (heroImgUrl
              ? '<img src="' + escA(heroImgUrl) + '" alt="' + escA(hero._title) + '">'
              : '<span class="no-img" style="width:100%;height:100%;font-size:48px">' + escH(sceneFallbackChar(hero)) + '</span>') +
          '</button>' +
          '<div class="home-hero-body">' +
            '<div class="home-hero-meta">' +
              '<span style="font-weight:600;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escH(hero._title) + '</span>' +
              sceneStatusInline(hero, false) +
            '</div>' +
            (heroSent
              ? '<div class="home-hero-line-row">' +
                  '<button type="button" class="home-hero-zh home-hero-zh-btn" lang="zh-Hans" data-open-scene="' + escA(hero.id) + '">' +
                    normalizeRevealHtml(heroSent.revealHtml, heroSent.plain) +
                  '</button>' +
                  '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(heroSent.plain) + '" aria-label="Speak sentence">' + ico('volume', 17) + '</button>' +
                '</div>' +
                (heroSent.pinyinHtml ? '<div class="home-hero-py">' + safeHtml(heroSent.pinyinHtml) + '</div>' : '') +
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
        '<section class="ed-section home-empty-section">' +
          '<div class="home-empty-title">Begin Your Library</div>' +
          '<p class="home-empty-copy">Capture screenshots from Chinese games, dramas, or books to read dialogue in context and build Anki cards.</p>' +
          '<div class="home-empty-cta">' +
            '<button type="button" class="btn btn-primary" onclick="openQuickMine()">' + ico('mine', 16) + '<span>Capture scene</span></button>' +
          '</div>' +
        '</section>';
    }

    html += '</div><div class="home-col-secondary">';

    // 2x2 hairline-ruled Recent words cross-grid
    html +=
      '<section class="ed-section home-section-pad">' +
        '<div class="ed-head">' +
          '<h2 class="ed-title">Recent words</h2>' +
          '<button type="button" class="text-link-muted" onclick="switchTab(\'words\')">All words ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        (recentWords.length
          ? '<div class="home-word-grid">' + recentWords.map(w =>
              '<button type="button" class="home-word-card" data-open-word="' + escA(w.headword) + '">' +
                '<span class="hw-top">' +
                  '<span class="hw-zi" lang="zh-Hans">' + escH(w.headword) + '</span>' +
                  '<span class="hw-count">' + w.encounterCount + '×</span>' +
                '</span>' +
                (w.pinyinHtml ? '<span class="hw-py">' + safeHtml(w.pinyinHtml) + '</span>' : '') +
                (w.meaning ? '<span class="hw-mean">' + escH(w.meaning) + '</span>' : '') +
              '</button>'
            ).join('') + '</div>'
          : '<div class="mini" style="padding:0 var(--pad-x) 16px">Words appear automatically from your mined targets.</div>') +
      '</section>';

    // Quiet Saved Sentences below the fold
    if (recentSents.length) {
      html +=
        '<section class="ed-section home-section-pad-x">' +
          '<div class="ed-head">' +
            '<h2 class="ed-title">Saved sentences</h2>' +
            '<button type="button" class="text-link-muted" onclick="switchTab(\'sentences\')">All ' + ico('arrowRight', 13) + '</button>' +
          '</div>' +
          recentSents.map(s =>
            '<div class="dialogue-row dialogue-row--flush">' +
              '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px">' +
                '<button type="button" class="row-btn-plain" style="flex:1;min-width:0" data-open-scene="' + escA(s.sceneId) + '">' +
                  '<span class="dialogue-zh" style="display:block;font-size:1.0625rem" lang="zh-Hans">' + escH(s.plain) + '</span>' +
                  (s.pinyinHtml ? '<span class="dialogue-py" style="display:block">' + safeHtml(s.pinyinHtml) + '</span>' : '') +
                  '<span class="mini" style="display:block;margin-top:3px">' + escH(s.sceneTitle) + '</span>' +
                '</button>' +
                '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
              '</div>' +
            '</div>'
          ).join('') +
        '</section>';
    }

    // Quiet Collections rows below the fold
    html +=
      '<section class="ed-section home-section-pad-x" style="padding-bottom:12px">' +
        '<div class="ed-head">' +
          '<h2 class="ed-title">Collections</h2>' +
          '<button type="button" class="text-link-muted" onclick="switchTab(\'collections\')">All ' + ico('arrowRight', 13) + '</button>' +
        '</div>' +
        '<button type="button" class="sent-row col-row-btn" onclick="openScenesWithFilter(\'new\')">' +
          '<span class="status-inline"><span class="status-sq" data-st="ready" aria-hidden="true"></span><span>Ready for Anki</span></span>' +
          '<span class="mini col-row-meta">' + ready + '</span>' +
        '</button>' +
        (cols.slice(0, 3).map(c =>
          '<button type="button" class="sent-row col-row-btn" data-open-col="' + escA(c.id) + '">' +
            '<span class="col-row-name">' + escH(c.name) + '</span>' +
            '<span class="mini col-row-meta">' + countCollectionItems(c) + ' ' + ico('arrowRight', 12) + '</span>' +
          '</button>'
        ).join('')) +
      '</section>';

    html += '</div></div>';
    el.innerHTML = html;
  }

  // ===== SCENES LIBRARY =====
  function filterScenesList() {
    const st = tabState.scenes;
    const q = (st.query || '').trim();
    const qLower = q.toLowerCase();
    return S().getScenes().filter(sc => {
      if (st.filter === 'all' && sc._archived) return false;
      if (st.filter === 'new' && (sc._archived || sc.exported || sc._localOnly || !cardIsStudied(sc))) return false;
      if (st.filter === 'unstudied' && (sc._archived || sc._localOnly || cardIsStudied(sc))) return false;
      if (st.filter === 'exported' && (sc._archived || !sc.exported)) return false;
      if (st.filter === 'local' && (sc._archived || !sc._localOnly)) return false;
      if (st.filter === 'archived' && !sc._archived) return false;
      if (!q) return true;
      const blob = [sc._title, sc.meaning, sc.hmm, sc._notes, sc.targetWord || '', ...(sc.sentences || []).map(s => (s.plain || '') + ' ' + effSentTargetWords(sc, s).join(' ') + ' ' + (s.hint || ''))].join(' ').toLowerCase();
      if (blob.includes(qLower)) return true;
      return (sc.sentences || []).some(s => S().matchesPinyinQuery(s.pinyin || '', q));
    });
  }

  function syncScenesSearchClearBtn() {
    const clr = document.getElementById('scenesSearchClear');
    if (clr) clr.hidden = !(tabState.scenes.query && tabState.scenes.query.length > 0);
  }

  let scenesBound = false;
  function bindScenesTabOnce(el) {
    if (scenesBound || !el) return;
    scenesBound = true;
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'scenesSearchIn') {
        tabState.scenes.query = e.target.value;
        syncScenesSearchClearBtn();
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
      if (e.target.closest('#scenesSearchClear')) {
        tabState.scenes.query = '';
        const inp = document.getElementById('scenesSearchIn');
        if (inp) { inp.value = ''; inp.focus(); }
        syncScenesSearchClearBtn();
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
      new: all.filter(s => !s._archived && !s.exported && !s._localOnly && cardIsStudied(s)).length,
      unstudied: all.filter(s => !s._archived && !s._localOnly && !cardIsStudied(s)).length,
      exported: all.filter(s => !s._archived && s.exported).length,
      local: all.filter(s => !s._archived && s._localOnly).length,
      archived: all.filter(s => s._archived).length
    };
    const items = [['all', 'Active'], ['new', 'Ready']];
    if (counts.unstudied > 0 || st.filter === 'unstudied') items.push(['unstudied', 'To Study']);
    items.push(['exported', 'Exported'], ['local', 'Local'], ['archived', 'Archived']);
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
        '<div class="toolbar-open ledger-sticky">' +
          '<div class="words-search-row">' +
            '<div class="search-field">' +
              '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
              '<input id="scenesSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Search scenes, Hanzi...">' +
              '<button type="button" id="scenesSearchClear" class="search-clear" aria-label="Clear scene search"' + (st.query ? '' : ' hidden') + '>' + ico('close', 14) + '</button>' +
            '</div>' +
            '<button type="button" id="scenesLayoutBtn" class="btn btn-ghost btn-sm" style="flex-shrink:0;white-space:nowrap">' + layoutBtnHtml(st.layout) + '</button>' +
          '</div>' +
          '<div id="scenesFilterBar" class="filter-rail"></div>' +
        '</div>' +
        '<div id="scenesResultsBox"></div>';
    } else if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
      existingInput.value = st.query || '';
    }
    syncScenesSearchClearBtn();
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
        const imgUrl = mediaUrl(sc.image);
        const microHtml = sceneRowMicroHtml(sc);
        return '<button type="button" class="scene-tile" data-open-scene="' + escA(sc.id) + '">' +
          '<span class="scene-media">' +
            (imgUrl
              ? '<img src="' + escA(imgUrl) + '" alt="' + escA(sc._title) + '">'
              : '<span class="no-img">' + escH(sceneFallbackChar(sc)) + '</span>') +
          '</span>' +
          '<span class="scene-tile-body">' +
            '<span class="scene-tile-title">' + escH(sc._title) + '</span>' +
            (firstPlain ? '<span class="scene-tile-zh" lang="zh-Hans">' + escH(firstPlain) + '</span>' : '') +
            '<span class="scene-tile-st">' + sceneStatusInline(sc, true) + microHtml + '</span>' +
          '</span>' +
        '</button>';
      }).join('') + '</div>';
      return;
    }
    box.innerHTML = list.map(sc => {
      const firstPlain = sc.sentences && sc.sentences[0] && sc.sentences[0].plain ? sc.sentences[0].plain : '';
      const nLines = (sc.sentences || []).length;
      const imgUrl = mediaUrl(sc.image);
      const microHtml = sceneRowMicroHtml(sc);
      return '<button type="button" class="scene-ledger-row" data-open-scene="' + escA(sc.id) + '">' +
        '<span class="scene-ledger-thumb">' +
          (imgUrl
            ? '<img src="' + escA(imgUrl) + '" alt="' + escA(sc._title) + '">'
            : '<span class="no-img">' + escH(sceneFallbackChar(sc)) + '</span>') +
        '</span>' +
        '<span class="scene-ledger-body">' +
          '<span class="scene-ledger-head">' +
            '<span class="scene-ledger-title">' + escH(sc._title) + '</span>' +
            sceneStatusInline(sc, true) +
          '</span>' +
          (firstPlain ? '<span class="scene-ledger-zh" lang="zh-Hans">' + escH(firstPlain) + '</span>' : '') +
          '<span class="scene-ledger-meta">' + nLines + (nLines === 1 ? ' line' : ' lines') + ' · ' + escH(S().fmtDate(sc.createdAt)) + (microHtml ? ' ' + microHtml : '') + '</span>' +
        '</span>' +
      '</button>';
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
    const rawCtx = document.getElementById('sdContextSel') ? document.getElementById('sdContextSel').value : 'default';
    const ctxMode = ['off', 'front', 'back'].includes(rawCtx) ? rawCtx : 'default';
    const localOnly = !!(document.getElementById('sdLocalChk') && document.getElementById('sdLocalChk').checked);
    const srcEl = document.getElementById('sdSourceSel');
    const prevSource = effectiveSourceType(scView);
    const hasAiSent = Array.isArray(scView.sentences) && scView.sentences.some(s => s && effectiveSourceType(null, s) === 'ai');
    const normSrc = v => {
      if (global.DMBatch && typeof global.DMBatch.normalizeSourceType === 'function') {
        return global.DMBatch.normalizeSourceType(v, 'native');
      }
      if (v == null) return 'native';
      const str = String(v).replace(/\u200B/g, '').replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g, '');
      if (!str) return 'native';
      const folded = str.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).toLowerCase();
      return folded === 'native' ? 'native' : 'ai';
    };
    const sourceType = srcEl ? normSrc(srcEl.value) : prevSource;
    const studiedEl = document.getElementById('sdStudiedChk');
    const studied = studiedEl ? !!studiedEl.checked : cardIsStudied(scView);
    const dkIds = [['reading', 'sdDeckReadingChk'], ['listening', 'sdDeckListeningChk'], ['speaking', 'sdDeckSpeakingChk'], ['legacy', 'sdDeckLegacyChk']];
    const hasDeckInputs = dkIds.some(([, id]) => !!document.getElementById(id));
    const nextTargetDecks = hasDeckInputs
      ? dkIds.filter(([, id]) => { const el = document.getElementById(id); return !!(el && el.checked); }).map(([k]) => k)
      : (Array.isArray(scView.targetDecks) ? scView.targetDecks.slice() : []);

    const blockingAiSent = hasAiSent;
    if ((sourceType === 'ai' || blockingAiSent) && nextTargetDecks.includes('speaking')) {
      syncSdAiSpeakWarn();
      toastMsg(sourceType === 'ai'
        ? 'AI variations cannot target 3. Chinese Speaking. Uncheck Speaking or switch Source to Native.'
        : 'AI-tagged line(s) in this scene cannot target 3. Chinese Speaking. Toggle those line(s) to Native or uncheck Speaking first.');
      return;
    }

    const scCheck = Object.assign({}, scView, { _localOnly: localOnly, targetDecks: nextTargetDecks.length ? nextTargetDecks : undefined });
    if (!localOnly && cardNeedsCloze(scCheck) && !S().sceneHasAllClozes(scView)) {
      toastMsg('Cloze at least 1 word on each sentence before enabling Anki export.');
      return;
    }

    const cards = global.loadCards();
    const c = cards.find(x => x.id === sceneId);
    if (c) {
      const prevMeaning = c.meaning || '';
      const prevHmm = c.hmm || '';
      const prevFh = !!c.sceneFrontHint;
      const prevCtx = ['off', 'front', 'back'].includes(c.contextMode) ? c.contextMode : 'default';
      const prevDecksKey = Array.isArray(c.targetDecks) ? c.targetDecks.slice().sort().join(',') : '';
      const nextDecksKey = nextTargetDecks.slice().sort().join(',');
      const decksChanged = nextDecksKey !== prevDecksKey;
      const contentChanged = (title !== prevMeaning) || (hmm !== prevHmm) || (frontHint !== prevFh) || (ctxMode !== prevCtx) || (sourceType !== prevSource);
      c.meaning = title;
      c.hmm = hmm;
      c.sceneFrontHint = frontHint;
      c.studied = studied;
      c.sourceType = sourceType === 'ai' ? 'ai' : 'native';
      if (hasDeckInputs) {
        if (nextTargetDecks.length) c.targetDecks = nextTargetDecks;
        else delete c.targetDecks;
      }
      if (ctxMode === 'default') delete c.contextMode;
      else c.contextMode = ctxMode;
      if (contentChanged) {
        (c.sentences || []).forEach(s => {
          if (s.hint) return;
          const cue = c.sceneFrontHint ? c.meaning : '';
          const safeCue = cue.replace(/:{2,}/g, ':').replace(/[{}]/g, '');
          s.ankiCloze = (s.ankiCloze || '').replace(/\{\{c(\d+)::([^}]*?)\}\}/g, (_, n, body) => '{{c' + n + '::' + body.split('::')[0] + (safeCue ? '::' + safeCue : '') + '}}');
          s.maskedHtml = (s.maskedHtml || '').replace(/<span class="blank">.*?<\/span>/g, () => '<span class="blank">' + (cue ? '[ ' + escH(cue) + ' ]' : '[ ___ ]') + '</span>');
          s.widgetTeaser = (s.ankiCloze || s.plain || '').replace(/\{\{c\d+::([^}]*?)\}\}/g, () => ' ' + (cue ? '[' + cue + ']' : '[ ___ ]') + ' ').trim();
        });
        c.exported = false;
        c.exportedDecks = zeroedExportedDecks();
      } else if (decksChanged && S() && typeof S().isCardFullyExportedForTargets === 'function') {
        c.exported = !!S().isCardFullyExportedForTargets(c);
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
    const removedSentIds = (sc.sentences || []).map(s => s && s.id).filter(Boolean);
    const nSent = (sc.sentences || []).length;
    if (!confirm('Delete this scene and its ' + nSent + ' associated sentence(s)? This cannot be undone.')) return;
    cards.splice(idx, 1);
    if (!global.saveCards(cards)) return;
    S().deleteSceneMeta(sceneId, removedSentIds);
    S().recordActivity('Deleted scene (' + nSent + ' sentences)');
    sdEditMode = false;
    back();
    if (typeof global.refreshUI === 'function') global.refreshUI();
    if (typeof global.scheduleMediaGc === 'function') global.scheduleMediaGc();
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
    if (typeof global.updateSlotTextPreservingClozes === 'function') {
      global.updateSlotTextPreservingClozes(sdEditSlot, val);
    } else {
      sdEditSlot.text = val;
      sdEditSlot.clozedIdx = [];
      sdEditSlot.clozeGroups = {};
    }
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
    const cards = global.loadCards();
    const card = cards.find(x => x.id === sdEditTarget.sceneId);
    if (!card) return;
    const needsCloze = !localOnly && cardNeedsCloze(Object.assign({}, card, { _localOnly: !!localOnly }));
    const cg = sdEditSlot.clozeGroups || {};
    if (needsCloze && !Object.keys(cg).some(k => cg[k] > 0)) {
      toastMsg('Tap at least 1 word to cloze');
      return;
    }
    sdEditSlot._sceneMeaning = card.meaning || '';
    sdEditSlot._sceneFrontHint = !!card.sceneFrontHint;
    const recs = global.buildSentenceRecords(sdEditSlot, { allowEmptyCloze: !needsCloze });
    if (sdEditTarget.isNew) {
      recs.forEach(r => { r.id = global.freshId(); });
      card.sentences.push(...recs);
    } else {
      const sIdx = card.sentences.findIndex(s => s.id === sdEditTarget.sentenceId);
      if (sIdx < 0) return;
      const prevSent = card.sentences[sIdx];
      const hasPrevSrc = prevSent && prevSent.sourceType !== undefined && prevSent.sourceType !== null;
      const normSrc = v => {
        if (global.DMBatch && typeof global.DMBatch.normalizeSourceType === 'function') {
          return global.DMBatch.normalizeSourceType(v, 'native');
        }
        const str = String(v).replace(/\u200B/g, '').replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g, '');
        if (!str) return 'native';
        const folded = str.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).toLowerCase();
        return folded === 'native' ? 'native' : 'ai';
      };
      const prevSourceType = hasPrevSrc ? normSrc(prevSent.sourceType) : '';
      recs.forEach((r, i) => {
        r.id = i === 0 ? prevSent.id : global.freshId();
        if (prevSourceType) r.sourceType = prevSourceType;
      });
      card.sentences.splice(sIdx, 1, ...recs);
    }
    card.exported = false;
    card.exportedDecks = zeroedExportedDecks();
    if (!global.saveCards(cards)) return;
    const msg = sdEditTarget.isNew ? 'Sentence added' : 'Sentence updated';
    S().recordActivity(msg + ' in "' + ((card.meaning || '').trim() || 'Scene') + '"');
    sdEditTarget = null;
    sdEditSlot = null;
    if (typeof global.refreshUI === 'function') global.refreshUI();
    renderSceneDetail();
    toastMsg(msg);
  }

  function setSdSentenceSource(sceneId, sentenceId, rawSrc) {
    if (!sceneId || !sentenceId) return;
    const nextSrc = normalizeSourceTypeVal(rawSrc, 'native');
    const cards = global.loadCards();
    const card = cards.find(x => x && x.id === sceneId);
    if (!card || !Array.isArray(card.sentences)) return;
    const sent = card.sentences.find((s, idx) => s && ((s.id || (card.id + '_s' + idx)) === sentenceId));
    if (!sent) return;
    if (sentSourceType(sent) === nextSrc && sent.sourceType === nextSrc) return;
    sent.sourceType = nextSrc;
    card.exported = false;
    card.exportedDecks = zeroedExportedDecks();
    if (!global.saveCards(cards)) return;
    S().recordActivity('Marked line as ' + (nextSrc === 'ai' ? 'AI' : 'Native'));
    const ov = document.getElementById('sceneDetailOverlay');
    if (ov) {
      const rows = Array.from(ov.querySelectorAll('[data-sd-sent-row]'));
      const row = rows.find(el => el.getAttribute('data-sd-sent-row') === sentenceId);
      if (row) {
        Array.from(row.querySelectorAll('[data-sd-sent-src]')).forEach(btn => {
          const isMatch = btn.getAttribute('data-sd-sent-src') === nextSrc;
          btn.classList.toggle('active', isMatch);
          btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });
        const badge = row.querySelector('[data-sd-sent-ai-badge]');
        if (badge) badge.hidden = (nextSrc !== 'ai');
      }
    }
    syncSdAiSpeakWarn();
    syncDraftDot();
    renderActiveTab();
    if (typeof global.syncExportDeckCounts === 'function') global.syncExportDeckCounts();
    const spEl = document.getElementById('sdDeckSpeakingChk');
    const spActive = (spEl && spEl.checked) || (Array.isArray(card.targetDecks) && card.targetDecks.includes('speaking'));
    if (nextSrc === 'ai' && spActive) {
      toastMsg('Line marked AI — Speaking export is blocked until changed or unchecked');
    } else {
      toastMsg(nextSrc === 'ai' ? 'Line marked AI' : 'Line marked Native');
    }
  }

  function pruneDeletedSentenceFromCollections(sceneId, sentenceId) {
    if (!sentenceId || !S()) return;
    try {
      if (typeof S().loadMeta === 'function' && typeof S().saveMeta === 'function') {
        const meta = S().loadMeta();
        if (meta && Array.isArray(meta.collections)) {
          let changed = false;
          meta.collections.forEach(col => {
            if (!col || !Array.isArray(col.items)) return;
            let colChanged = false;
            col.items = col.items.filter(it => {
              if (!it || it.type !== 'sentence' || it.id !== sentenceId) return true;
              const keep = !!(it.sceneId && (!sceneId || it.sceneId !== sceneId));
              if (!keep) colChanged = true;
              return keep;
            });
            if (colChanged) {
              col.updatedAt = Date.now();
              changed = true;
            }
          });
          if (changed) S().saveMeta(meta);
          return;
        }
      }
      if (typeof S().getCollections === 'function' && typeof S().removeCollectionItem === 'function') {
        S().getCollections().forEach(col => {
          if (col && Array.isArray(col.items) && col.items.some(it => it && it.type === 'sentence' && it.id === sentenceId && (!it.sceneId || (sceneId && it.sceneId === sceneId)))) {
            if (!col.items.some(it => it && it.type === 'sentence' && it.id === sentenceId && it.sceneId && (!sceneId || it.sceneId !== sceneId))) {
              S().removeCollectionItem(col.id, 'sentence', sentenceId);
            }
          }
        });
      }
    } catch (_) {}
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
    card.exportedDecks = zeroedExportedDecks();
    if (!global.saveCards(cards)) return;
    pruneDeletedSentenceFromCollections(card.id, sentenceId);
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
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;min-height:44px"><input type="checkbox" ' + (sdEditSlot.splitClozes ? 'checked ' : '') + 'onchange="window._sdToggleSplit(this.checked)"> Split clozes</label>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;min-height:44px"><input type="checkbox" ' + (sdEditSlot.mergeAdjacent !== false ? 'checked ' : '') + 'onchange="window._sdToggleMerge(this.checked)"> Merge adjacent</label>' +
      '</div>' +
      '<div id="sdEditPreview"></div>' +
      '<input id="sdEditPy" type="text" placeholder="Pinyin" value="' + escA(sdEditSlot.pinyin) + '" oninput="window._sdSetPy(this.value)" style="margin-bottom:8px">' +
      '<input id="sdEditHint" type="text" placeholder="Line hint / meaning (optional)" value="' + escA(sdEditSlot.hint || '') + '" oninput="window._sdSetHint(this.value)" style="margin-bottom:8px">' +
      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;min-height:44px;margin-bottom:6px"><input type="checkbox" ' + (sdEditSlot.frontHint ? 'checked ' : '') + 'onchange="window._sdSetFh(this.checked)"> Show hint inside [ ___ ] on Front</label>' +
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
    const shownImgUrl = mediaUrl(shownImg);
    const sdCtx = ['off', 'front', 'back'].includes(sc.contextMode) ? sc.contextMode : 'default';
    const ctxLabel = sdCtx === 'front' ? 'Ctx: Front masked' : (sdCtx === 'back' ? 'Ctx: Back only' : (sdCtx === 'off' ? 'Ctx: Off' : 'Ctx: Default'));
    const firstPlain = sc.sentences && sc.sentences[0] ? sc.sentences[0].plain : '';
    const sdSource = effectiveSourceType(sc);
    const sdStudied = cardIsStudied(sc);
    const sdTargetDecks = Array.isArray(sc.targetDecks) ? sc.targetDecks : [];
    const sdNeedsCloze = cardNeedsCloze(sc);
    const wordSet = new Set();
    cardTargetWords(sc).forEach(tok => wordSet.add(S().resolveHeadword(tok)));
    (sc.sentences || []).forEach(s => {
      effSentTargetWords(sc, s).forEach(tok => wordSet.add(S().resolveHeadword(tok)));
    });
    const wordsIdx = S().getWordsIndex();
    const wordMap = new Map();
    wordsIdx.forEach(w => wordMap.set(w.headword, w));
    const words = Array.from(wordSet);
    const ocrText = (sc.sentences || []).map(s => s.plain || '').filter(Boolean).join('\n');

    const metaParts = [
      (sc.sentences || []).length + ((sc.sentences || []).length === 1 ? ' line' : ' lines'),
      words.length + (words.length === 1 ? ' word' : ' words'),
      S().fmtDate(sc.createdAt),
      ctxLabel
    ];
    if (sc.sceneFrontHint) metaParts.push('Front hint');
    if (sdSource === 'ai') metaParts.push('AI variation');
    if (!sc._localOnly && !sc._archived && !sdStudied) metaParts.push('To Study');
    if (sdTargetDecks.length) {
      const dkLblMap = Object.create(null);
      dkLblMap.reading = 'Reading';
      dkLblMap.listening = 'Listening';
      dkLblMap.speaking = 'Speaking';
      dkLblMap.legacy = 'Legacy';
      metaParts.push('Decks: ' + sdTargetDecks.map(d => Object.prototype.hasOwnProperty.call(dkLblMap, d) ? dkLblMap[d] : d).join(' / '));
    }

    const sdDeckMarks = sceneDeckMarksHtml(sc);
    const titleTargetWords = cardTargetWords(sc);
    const titleBlockHtml =
      '<div class="sd-title-block">' +
        '<div class="sd-title-row">' +
          '<h2 class="sd-title">' + escH(sc._title || 'Untitled Scene') + '</h2>' +
          (sdSource === 'ai' ? '<span class="sc-micro sc-micro--ai">AI</span>' : '') +
        '</div>' +
        '<div class="sd-meta-line">' +
          escH(metaParts.join(' · ')) +
        '</div>' +
        (sdDeckMarks ? '<div class="sd-deck-marks">' + sdDeckMarks + '</div>' : '') +
        (titleTargetWords.length
          ? '<div class="sd-target-line"><span class="mini">Target:</span> ' + titleTargetWords.map(tok => {
              const hw = S().resolveHeadword(tok);
              return '<button type="button" class="target-gloss-link" data-open-word="' + escA(hw) + '"><strong lang="zh-Hans">' + escH(tok) + '</strong></button>';
            }).join(' ') + '</div>'
          : '') +
        ((!sc._localOnly && !sc._archived && !sdStudied)
          ? '<div class="sd-mark-ready-row">' +
              '<span class="mini">Held in To Study — not queued for export yet.</span>' +
              '<button type="button" class="btn btn-outline btn-xs" data-sd-mark-ready="' + escA(sc.id) + '">Mark Ready</button>' +
            '</div>'
          : '') +
        ((sc.meaning && sc.meaning !== sc._title) ? '<p style="font-size:0.875rem;color:var(--text-2);margin-top:6px;line-height:1.45">' + escH(sc.meaning) + '</p>' : '') +
        (sc.hmm ? '<div class="memory-cue"><strong>Memory cue:</strong> ' + escH(sc.hmm) + '</div>' : '') +
        (sc._notes ? '<p style="font-size:0.8125rem;color:var(--muted);margin-top:8px;line-height:1.45"><strong style="color:var(--text-2);font-weight:600">Note:</strong> ' + escH(sc._notes) + '</p>' : '') +
      '</div>';

    const readingHtml =
      '<section class="ed-section sd-section-pad">' +
        '<div class="ed-head sd-ed-head">' +
          '<h3 class="ed-title">Dialogue (' + (sc.sentences || []).length + ')</h3>' +
          '<button type="button" class="text-link-muted" id="sdHideTargetsBtn">' +
            ico(sdHideTargets ? 'eye' : 'eyeOff', 14) + '<span>' + (sdHideTargets ? 'Show targets' : 'Hide targets') + '</span>' +
          '</button>' +
        '</div>' +
        (sc.sentences || []).map((s, idx) => {
          const lineSentWords = S().extractSentenceWords(s);
          const tWords = lineSentWords.length ? lineSentWords : (idx === 0 ? effSentTargetWords(sc, s) : []);
          const lineIsAi = !!(s && s.sourceType != null && sentSourceType(s) === 'ai');
          return '<div class="dialogue-row">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
              '<div style="flex:1;min-width:0">' +
                '<div class="dialogue-zh" lang="zh-Hans">' +
                  (sdHideTargets
                    ? (s.maskedHtml ? safeHtml(s.maskedHtml) : escH(s.plain))
                    : normalizeRevealHtml(s.revealHtml, s.plain)) +
                '</div>' +
                (!sdHideTargets && s.pinyinHtml ? '<div class="dialogue-py">' + safeHtml(s.pinyinHtml) + '</div>' : '') +
                (s.hint ? '<div class="dialogue-hint">' + escH(s.hint) + '</div>' : '') +
              '</div>' +
              '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
            '</div>' +
            ((tWords.length || lineIsAi)
              ? '<div class="dialogue-targets">' + tWords.map(tok => {
                  const hw = S().resolveHeadword(tok);
                  const wObj = wordMap.get(hw);
                  return '<button type="button" class="target-gloss-link" data-open-word="' + escA(hw) + '">' +
                    '<strong lang="zh-Hans">' + escH(tok) + '</strong>' +
                    ((!sdHideTargets && wObj && wObj.pinyin) ? ' <span>' + escH(wObj.pinyin) + '</span>' : '') +
                  '</button>';
                }).join('') + (lineIsAi ? '<span class="sc-micro sc-micro--ai">AI</span>' : '') + '</div>'
              : '') +
          '</div>';
        }).join('') +
      '</section>' +

      (words.length
        ? '<section class="ed-section" style="padding:12px var(--pad-x) 8px">' +
            '<div class="ed-head" style="padding:0 0 6px">' +
              '<h3 class="ed-title">Words in this scene (' + words.length + ')</h3>' +
            '</div>' +
            words.map(hw => {
              const wObj = wordMap.get(hw);
              return '<button type="button" class="sent-row row-btn-plain sd-word-row" data-open-word="' + escA(hw) + '">' +
                '<span style="min-width:0;flex:1">' +
                  '<span lang="zh-Hans" style="font-family:var(--font-hanzi-serif);font-size:1.1875rem;font-weight:700;color:var(--text)">' + escH(hw) + '</span>' +
                  ((wObj && wObj.pinyinHtml) ? ' <span style="font-size:0.8125rem;margin-left:6px">' + safeHtml(wObj.pinyinHtml) + '</span>' : '') +
                  ((wObj && wObj.meaning) ? '<span class="mini" style="display:block;margin-top:2px">' + escH(wObj.meaning) + '</span>' : '') +
                '</span>' +
                (wObj ? '<span class="mini" style="font-variant-numeric:tabular-nums;flex-shrink:0">' + wObj.encounterCount + '×</span>' : '') +
              '</button>';
            }).join('') +
          '</section>'
        : '') +

      '<details class="disclosure-block" style="padding:0 var(--pad-x)">' +
        '<summary><span>Raw scene text (OCR)</span>' + ico('chevronDown', 15) + '</summary>' +
        '<pre class="disclosure-body" lang="zh-Hans" style="white-space:pre-wrap;font-family:var(--font-hanzi);margin:0 0 12px">' + escH(ocrText || 'No text recorded') + '</pre>' +
      '</details>';

    const sdHasAiSent = Array.isArray(sc.sentences) && sc.sentences.some(s => s && sentSourceType(s) === 'ai');
    const sdShowAiSpeakWarn = (sdSource === 'ai' || sdHasAiSent) && sdTargetDecks.includes('speaking');
    const sdAiSpeakWarnText = sdSource === 'ai'
      ? 'AI variations cannot target 3. Chinese Speaking. Uncheck Speaking or switch Source to Native.'
      : 'AI-tagged line(s) in this scene cannot target 3. Chinese Speaking. Toggle those line(s) to Native or uncheck Speaking.';
    const editHtml =
      '<div class="edit-panel">' +
        '<div class="edit-panel-head">' +
          '<span style="font-size:0.8125rem;font-weight:700;color:var(--text)">Editing scene</span>' +
          (sc.image ? '<button type="button" class="btn btn-ghost btn-xs" data-sd-action="edit-img">' + ico('edit', 13) + '<span>Edit Image</span></button>' : '') +
        '</div>' +

        '<div style="margin-bottom:14px">' +
          '<label for="sdTitleIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Title / Meaning</label>' +
          '<input id="sdTitleIn" type="text" value="' + escA(sc.meaning || '') + '" placeholder="' + escA(sc._title || 'Scene title / meaning...') + '" style="margin-bottom:10px">' +
          '<label for="sdHmmIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Memory Cue (Actor / Prop / Set)</label>' +
          '<input id="sdHmmIn" type="text" value="' + escA(sc.hmm || '') + '" placeholder="Optional memory cue..." style="margin-bottom:10px">' +
          '<label for="sdNotesIn" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Personal Notes</label>' +
          '<textarea id="sdNotesIn" rows="3" placeholder="Game/episode context, notes..." style="margin-bottom:10px">' + escH(sc._notes) + '</textarea>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
            '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer;min-height:44px"><input id="sdFrontHintChk" type="checkbox"' + (sc.sceneFrontHint ? ' checked' : '') + '> Meaning in [ ___ ] on Front</label>' +
            '<select id="sdContextSel" style="width:auto;font-size:12px;padding:6px 26px 6px 8px">' +
              '<option value="default"' + (sdCtx === 'default' ? ' selected' : '') + '>Context: Use export setting</option>' +
              '<option value="off"' + (sdCtx === 'off' ? ' selected' : '') + '>Context: Off</option>' +
              '<option value="front"' + (sdCtx === 'front' ? ' selected' : '') + '>Context: Front masked</option>' +
              '<option value="back"' + (sdCtx === 'back' ? ' selected' : '') + '>Context: Back only</option>' +
            '</select>' +
          '</div>' +
          '<div class="sd-prov-edit">' +
            '<label for="sdSourceSel" class="mini" style="display:block;margin-bottom:4px;font-weight:600">Source Provenance</label>' +
            '<select id="sdSourceSel" style="margin-bottom:8px">' +
              '<option value="native"' + (sdSource === 'native' ? ' selected' : '') + '>Source: Native (mined dialogue)</option>' +
              '<option value="ai"' + (sdSource === 'ai' ? ' selected' : '') + '>Source: AI variation (Reading / Listening only)</option>' +
            '</select>' +
            '<div class="mini" style="margin-bottom:4px;font-weight:600">Target Decks (leave all unchecked for any eligible deck)</div>' +
            '<div class="sd-decks-grid">' +
              '<label class="mine-adv-check"><input id="sdDeckReadingChk" type="checkbox"' + (sdTargetDecks.includes('reading') ? ' checked' : '') + '><span>Reading</span></label>' +
              '<label class="mine-adv-check"><input id="sdDeckListeningChk" type="checkbox"' + (sdTargetDecks.includes('listening') ? ' checked' : '') + '><span>Listening</span></label>' +
              '<label class="mine-adv-check"><input id="sdDeckSpeakingChk" type="checkbox"' + (sdTargetDecks.includes('speaking') ? ' checked' : '') + '><span>Speaking</span></label>' +
              '<label class="mine-adv-check"><input id="sdDeckLegacyChk" type="checkbox"' + (sdTargetDecks.includes('legacy') ? ' checked' : '') + '><span>Legacy</span></label>' +
            '</div>' +
            '<div id="sdAiSpeakWarn" class="batch-warn-banner" role="alert"' + (sdShowAiSpeakWarn ? '' : ' hidden') + '>' + escH(sdAiSpeakWarnText) + '</div>' +
          '</div>' +
          '<label class="toggle-row" style="padding:6px 0"><span>Already studied (ready for export)</span><input id="sdStudiedChk" type="checkbox" style="width:18px;height:18px"' + (sdStudied ? ' checked' : '') + '></label>' +
          '<label class="toggle-row" style="padding:6px 0"><span>Local only (skip Anki export)</span><input id="sdLocalChk" type="checkbox" style="width:18px;height:18px"' + (sc._localOnly ? ' checked' : '') + '></label>' +
          '<div class="row-gap" style="margin-top:10px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-primary btn-sm" style="flex:1" data-sd-action="save-meta">Save Changes</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-sd-action="toggle-archive">' + (sc._archived ? 'Unarchive' : 'Archive') + '</button>' +
          '</div>' +
          '<div class="danger-zone">' +
            '<span class="mini">Permanently remove scene</span>' +
            '<button type="button" class="btn btn-danger btn-sm btn-split-danger" data-sd-action="delete-scene">Delete</button>' +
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
            const tWords = effSentTargetWords(sc, s);
            const sIsAi = sentSourceType(s) === 'ai';
            return '<div class="sent-row" style="cursor:default" data-sd-sent-row="' + escA(sid) + '">' +
              '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px">' +
                '<div lang="zh-Hans" style="flex:1;min-width:0;overflow-wrap:anywhere;font-family:var(--font-hanzi);font-size:1rem;font-weight:600;color:var(--text)">' + escH(s.plain) + '</div>' +
                '<span class="sc-micro sc-micro--ai" data-sd-sent-ai-badge="' + escA(sid) + '"' + (sIsAi ? '' : ' hidden') + '>AI</span>' +
              '</div>' +
              '<div class="mini" style="margin-top:2px">' + (tWords.length ? 'Target: ' + escH(tWords.join(', ')) : (sdNeedsCloze ? 'No cloze yet' : 'Reading / Listening line')) + (s.hint ? ' · ' + escH(s.hint) : '') + '</div>' +
              '<div class="row-gap" style="margin-top:6px;flex-wrap:wrap;align-items:center">' +
                '<div class="seg-inline" role="group" aria-label="Line provenance">' +
                  '<button type="button" class="' + (!sIsAi ? 'active' : '') + '" aria-pressed="' + (!sIsAi ? 'true' : 'false') + '" data-sd-sent-src-id="' + escA(sid) + '" data-sd-sent-src="native">Native</button>' +
                  '<button type="button" class="' + (sIsAi ? 'active' : '') + '" aria-pressed="' + (sIsAi ? 'true' : 'false') + '" data-sd-sent-src-id="' + escA(sid) + '" data-sd-sent-src="ai">AI</button>' +
                '</div>' +
                '<button type="button" class="btn btn-ghost btn-xs" data-sd-edit="' + escA(sid) + '">Edit line</button>' +
                ((sc.sentences || []).length > 1 ? '<button type="button" class="btn btn-danger btn-xs btn-split-danger" data-sd-del="' + escA(sid) + '">Delete</button>' : '') +
              '</div>' +
            '</div>';
          }).join('') +
          ((sdEditTarget && sdEditTarget.sceneId === sc.id && sdEditTarget.isNew && sdEditSlot) ? renderSdInlineEditorHtml(true) : '') +
        '</div>' +
      '</div>';

    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm overlay-back-btn" onclick="window._handleAndroidBack()">' + ico('back', 16) + '<span>Scenes</span></button>' +
        '<div style="flex:1;min-width:0"></div>' +
        '<div style="display:flex;gap:4px;flex-shrink:0;align-items:center">' +
          (firstPlain ? (function() {
            const r = typeof global.getTtsRate === 'function' ? global.getTtsRate() : 1.0;
            const slow = r === 0.75;
            return '<button type="button" class="btn btn-subtle btn-sm tts-rate-btn' + (slow ? ' is-slow' : '') + '" data-toggle-tts-rate="1" aria-pressed="' + (slow ? 'true' : 'false') + '" aria-label="Toggle speech speed">' + (slow ? '0.75×' : '1×') + '</button>' +
              '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="border-color:transparent" data-speak="' + escA(firstPlain) + '" aria-label="Speak first sentence">' + ico('volume', 17) + '</button>';
          })() : '') +
          '<button type="button" id="sdEditToggleBtn" class="btn btn-edit btn-sm" aria-pressed="' + sdEditMode + '">' + (sdEditMode ? 'Done' : 'Edit') + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="sd-wrap">' +
        '<div class="sd-layout">' +
          '<div class="sd-left-col">' +
            '<div class="sd-hero-photo">' +
              (shownImgUrl
                ? '<img src="' + escA(shownImgUrl) + '" alt="' + escA(sc._title) + '">'
                : '<div class="no-img" style="width:100%;height:100%;font-size:52px">' + escH(sceneFallbackChar(sc)) + '</div>') +
            '</div>' +
            '<div class="sd-photo-bar">' +
              (hasOrig
                ? '<div class="seg-inline" role="group" aria-label="Image subtitle mode">' +
                    '<button type="button" class="' + (sceneImgMode === 'original' ? 'active' : '') + '" data-sd-img-mode="original">Original</button>' +
                    '<button type="button" class="' + (sceneImgMode === 'masked' ? 'active' : '') + '" data-sd-img-mode="masked">Masked</button>' +
                  '</div>'
                : '<span class="mini">' + escH(S().fmtDate(sc.createdAt)) + '</span>') +
              sceneStatusInline(sc, false) +
            '</div>' +
            (sdEditMode ? '' : titleBlockHtml) +
          '</div>' +
          '<div class="sd-right-col">' +
            (sdEditMode ? editHtml : readingHtml) +
          '</div>' +
        '</div>' +
      '</div>';

    if (sdEditMode && sdEditTarget && sdEditSlot) renderSdEditChips();
  }

  function syncSdAiSpeakWarn() {
    const warn = document.getElementById('sdAiSpeakWarn');
    if (!warn) return;
    const srcEl = document.getElementById('sdSourceSel');
    const spEl = document.getElementById('sdDeckSpeakingChk');
    const spChecked = !!(spEl && spEl.checked);
    const cardIsAi = !!(srcEl && normalizeSourceTypeVal(srcEl.value, 'native') === 'ai');
    let hasAiSent = false;
    if (activeSceneId && S() && typeof S().getScenes === 'function') {
      const scView = S().getScenes().find(x => x && x.id === activeSceneId);
      if (scView && Array.isArray(scView.sentences)) {
        hasAiSent = scView.sentences.some(s => s && sentSourceType(s) === 'ai');
      }
    }
    if (spChecked && cardIsAi) {
      warn.textContent = 'AI variations cannot target 3. Chinese Speaking. Uncheck Speaking or switch Source to Native.';
      warn.hidden = false;
    } else if (spChecked && hasAiSent) {
      warn.textContent = 'AI-tagged line(s) in this scene cannot target 3. Chinese Speaking. Toggle those line(s) to Native or uncheck Speaking.';
      warn.hidden = false;
    } else {
      warn.hidden = true;
    }
  }

  // Delegated listeners for Scene Detail actions
  function bindSceneDetailOnce() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || ov._dmBound) return;
    ov._dmBound = true;
    ov.addEventListener('change', e => {
      if (e.target && (e.target.id === 'sdSourceSel' || e.target.id === 'sdDeckSpeakingChk')) {
        syncSdAiSpeakWarn();
      }
    });
    ov.addEventListener('click', e => {
      if (!activeSceneId) return;
      const sentSrcBtn = e.target.closest('[data-sd-sent-src]');
      if (sentSrcBtn) {
        setSdSentenceSource(activeSceneId, sentSrcBtn.getAttribute('data-sd-sent-src-id') || '', sentSrcBtn.getAttribute('data-sd-sent-src') || 'native');
        return;
      }
      const readyBtn = e.target.closest('[data-sd-mark-ready]');
      if (readyBtn) { markSceneReady(readyBtn.getAttribute('data-sd-mark-ready')); return; }
      if (e.target.closest('#sdEditToggleBtn')) { toggleSdEditMode(); return; }
      if (e.target.closest('#sdHideTargetsBtn')) { toggleSdHideTargets(); return; }
      const imgModeBtn = e.target.closest('[data-sd-img-mode]');
      if (imgModeBtn) { toggleSceneImgMode(imgModeBtn.getAttribute('data-sd-img-mode')); return; }
      const actBtn = e.target.closest('[data-sd-action]');
      if (actBtn) {
        const act = actBtn.getAttribute('data-sd-action');
        if (act === 'edit-img') editSceneImage(activeSceneId);
        else if (act === 'save-meta') saveSceneMetaDetail(activeSceneId);
        else if (act === 'toggle-archive') toggleArchiveScene(activeSceneId);
        else if (act === 'delete-scene') deleteSceneSafe(activeSceneId);
        return;
      }
      const addBtn = e.target.closest('[data-sd-add]');
      if (addBtn) { startSdAddSentence(activeSceneId); return; }
      const editBtn = e.target.closest('[data-sd-edit]');
      if (editBtn) { startSdEditSentence(activeSceneId, editBtn.getAttribute('data-sd-edit')); return; }
      const delBtn = e.target.closest('[data-sd-del]');
      if (delBtn) { deleteSdSentence(activeSceneId, delBtn.getAttribute('data-sd-del')); return; }
    });
  }

  // ===== SENTENCES (PERSISTENT SEARCH INPUT) =====
  function syncSentsSearchClearBtn() {
    const clr = document.getElementById('sentsSearchClear');
    if (clr) clr.hidden = !(tabState.sentences.query && tabState.sentences.query.length > 0);
  }

  let sentsBound = false;
  function bindSentsTabOnce(el) {
    if (sentsBound || !el) return;
    sentsBound = true;
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'sentsSearchIn') {
        tabState.sentences.query = e.target.value;
        tabState.sentences.focusSentenceId = '';
        syncSentsSearchClearBtn();
        renderSentencesListOnly();
      }
    });
    el.addEventListener('click', e => {
      if (e.target.closest('#sentsSearchClear')) {
        tabState.sentences.query = '';
        tabState.sentences.focusSentenceId = '';
        const inp = document.getElementById('sentsSearchIn');
        if (inp) { inp.value = ''; inp.focus(); }
        syncSentsSearchClearBtn();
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
        '<div class="toolbar-open ledger-sticky sents-toolbar">' +
          '<div class="sents-toolbar-head">' +
            '<span class="ed-title">Sentences</span>' +
            '<span id="sentsCountLbl" class="mini" style="font-variant-numeric:tabular-nums">0</span>' +
          '</div>' +
          '<div class="search-field">' +
            '<span class="search-ico" aria-hidden="true">' + ico('search', 15) + '</span>' +
            '<input id="sentsSearchIn" type="search" value="' + escA(st.query) + '" placeholder="Filter Hanzi, Pinyin, word, scene...">' +
            '<button type="button" id="sentsSearchClear" class="search-clear" aria-label="Clear sentence search"' + (st.query ? '' : ' hidden') + '>' + ico('close', 14) + '</button>' +
          '</div>' +
        '</div>' +
        '<div id="sentsResultsBox"></div>';
    } else if (document.activeElement !== existingInput && existingInput.value !== (st.query || '')) {
      existingInput.value = st.query || '';
    }
    syncSentsSearchClearBtn();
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
      const hay = (s.plain + ' ' + (s.targetWord || '') + ' ' + (Array.isArray(s.targetWords) ? s.targetWords.join(' ') : '') + ' ' + s.sceneTitle + ' ' + s.hint).toLowerCase();
      return hay.includes(qLower) || S().matchesPinyinQuery(s.pinyin, q);
    });
    const lbl = document.getElementById('sentsCountLbl');
    if (lbl) lbl.textContent = all.length + (all.length === 1 ? ' line' : ' lines');
    if (!all.length) {
      box.innerHTML = '<div class="mini" style="padding:24px var(--pad-x);text-align:center">No matching sentences yet.</div>';
      return;
    }
    box.innerHTML = all.map(s => {
      const isFocused = st.focusSentenceId === s.sentenceId && (!st.focusSceneId || st.focusSceneId === s.sceneId);
      const tWords = Array.isArray(s.targetWords) ? s.targetWords : [];
      return '<div class="dialogue-row' + (isFocused ? ' is-focused' : '') + '" data-sentence-id="' + escA(s.sentenceId) + '" data-scene-id="' + escA(s.sceneId) + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
          '<div style="flex:1;min-width:0">' +
            '<button type="button" class="dialogue-zh row-btn-plain" lang="zh-Hans" data-open-scene="' + escA(s.sceneId) + '">' + escH(s.plain) + '</button>' +
            (s.pinyinHtml ? '<div class="dialogue-py">' + safeHtml(s.pinyinHtml) + '</div>' : '') +
            (s.hint ? '<div class="dialogue-hint">' + escH(s.hint) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="btn btn-ghost btn-icon btn-sm" style="flex-shrink:0;margin:-4px -6px 0 0" data-speak="' + escA(s.plain) + '" aria-label="Speak sentence">' + ico('volume', 16) + '</button>' +
        '</div>' +
        '<div class="dialogue-targets" style="justify-content:space-between;align-items:center">' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center">' +
            tWords.map(w => '<button type="button" class="target-gloss-link" data-open-word="' + escA(S().resolveHeadword(w)) + '"><strong lang="zh-Hans">' + escH(w) + '</strong></button>').join('') +
            (s.sourceType === 'ai' ? '<span class="sc-micro sc-micro--ai">AI</span>' : '') +
          '</div>' +
          '<button type="button" class="text-link-muted" data-open-scene="' + escA(s.sceneId) + '">' + escH(s.sceneTitle) + ' ' + ico('arrowRight', 12) + '</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  // ===== COLLECTIONS =====
  let collectionsBound = false;

  function openCollection(colId, opts) {
    opts = opts || {};
    const id = typeof colId === 'string' ? colId.trim() : '';
    const col = id ? S().getCollectionById(id) : null;
    if (!col) { toastMsg('Collection not found'); return; }
    closeGlobalSearch();
    if (activeTab === 'collections' && tabState.collections.activeCollectionId === col.id) return;
    if (!opts.skipHistory) pushCurrentView();
    tabState.collections.activeCollectionId = col.id;
    tabState.collections.renaming = false;
    tabState.collections.addQuery = '';
    tabState.collections.showCreate = false;
    switchTab('collections', { skipHistory: true, resetScroll: true });
  }

  function getCollectionCounts(col) {
    const items = (col && Array.isArray(col.items)) ? col.items : [];
    const seenWords = new Set();
    let otherCount = 0;
    items.forEach(it => {
      if (!it || !it.id) return;
      if (it.type === 'word') {
        const hw = S().resolveHeadword(it.id);
        if (hw) seenWords.add(hw);
      } else {
        otherCount++;
      }
    });
    const wordCount = seenWords.size;
    return { wordCount: wordCount, otherCount: otherCount, total: wordCount + otherCount };
  }

  function countCollectionItems(col) {
    return getCollectionCounts(col).total;
  }

  function formatCollectionMeta(col) {
    const c = getCollectionCounts(col);
    if (c.otherCount > 0) return c.wordCount + (c.wordCount === 1 ? ' word' : ' words') + ' · ' + c.total + ' total';
    return c.wordCount + (c.wordCount === 1 ? ' word' : ' words');
  }

  function buildCollectionItemSets(col) {
    const wordSet = new Set();
    (col.items || []).forEach(it => {
      if (it && it.type === 'word') wordSet.add(S().resolveHeadword(it.id));
    });
    return wordSet;
  }

  function renderCollectionAddWordResults(col) {
    const listEl = document.getElementById('colAddWordList');
    if (!listEl || !col) return;
    const q = (tabState.collections.addQuery || '').trim();
    if (!q) {
      listEl.innerHTML = '<div class="mini col-add-hint">Type Hanzi, Pinyin, or meaning to add words.</div>';
      return;
    }
    const qLower = q.toLowerCase();
    const existing = buildCollectionItemSets(col);
    const matches = S().getWordsIndex({ includeArchived: true }).filter(w => {
      if (existing.has(w.headword)) return false;
      return w.headword.toLowerCase().includes(qLower)
        || (w.aliases || []).some(a => a.toLowerCase().includes(qLower))
        || (w.meaning || '').toLowerCase().includes(qLower)
        || (w.notes || '').toLowerCase().includes(qLower)
        || S().matchesPinyinQuery(w.pinyinSearch, q);
    }).slice(0, 6);
    if (!matches.length) {
      listEl.innerHTML = '<div class="mini col-add-hint">No unadded matching words.</div>';
      return;
    }
    listEl.innerHTML = matches.map(w =>
      '<button type="button" class="sent-row col-row-btn col-add-row" data-col-add-word="' + escA(w.headword) + '">' +
        '<span class="col-item-main">' +
          '<span class="col-item-head">' +
            '<span class="col-item-zh" lang="zh-Hans">' + escH(w.headword) + '</span>' +
            (w.pinyin ? '<span class="mini col-item-py">' + escH(w.pinyin) + '</span>' : '') +
          '</span>' +
          (w.meaning ? '<span class="mini col-item-sub">' + escH(w.meaning) + '</span>' : '') +
        '</span>' +
        '<span class="col-add-cta">' + ico('plus', 13) + '<span>Add</span></span>' +
      '</button>'
    ).join('');
  }

  function renderCollectionItemsBox(col) {
    const box = document.getElementById('colItemsBox');
    const metaLbl = document.getElementById('colMetaLbl');
    if (metaLbl && col) metaLbl.textContent = formatCollectionMeta(col);
    if (!box || !col) return;
    const rawItems = Array.isArray(col.items) ? col.items : [];
    const wordMap = new Map();
    S().getWordsIndex({ includeArchived: true }).forEach(w => wordMap.set(w.headword, w));
    const sceneMap = new Map();
    S().getScenes().forEach(s => sceneMap.set(s.id, s));
    const sentMap = new Map();
    const sentBareMap = new Map();
    S().getAllSentences().forEach(s => {
      sentMap.set(s.sceneId + ':' + s.sentenceId, s);
      if (!sentBareMap.has(s.sentenceId)) sentBareMap.set(s.sentenceId, s);
    });

    const seenWords = new Set();
    const rows = [];
    rawItems.forEach(it => {
      if (!it || !it.id) return;
      if (it.type === 'word') {
        const hw = S().resolveHeadword(it.id);
        if (!hw || seenWords.has(hw)) return;
        seenWords.add(hw);
        const w = wordMap.get(hw);
        const safeStatus = (w && S().WORD_STATUSES.includes(w.status)) ? w.status : 'new';
        const statusLbl = (S().WORD_STATUS_LABELS && Object.prototype.hasOwnProperty.call(S().WORD_STATUS_LABELS, safeStatus)) ? S().WORD_STATUS_LABELS[safeStatus] : 'New';
        rows.push(
          '<div class="col-item-row">' +
            '<button type="button" class="col-item-open" data-open-word="' + escA(hw) + '">' +
              '<span class="col-item-head">' +
                '<span class="col-item-zh" lang="zh-Hans">' + escH(hw) + '</span>' +
                (w && w.pinyinHtml ? '<span class="col-item-py">' + safeHtml(w.pinyinHtml) + '</span>' : (w && w.pinyin ? '<span class="mini col-item-py">' + escH(w.pinyin) + '</span>' : '')) +
              '</span>' +
              (w && w.meaning ? '<span class="col-item-sub">' + escH(w.meaning) + '</span>' : '<span class="mini col-item-sub">Word</span>') +
            '</button>' +
            '<span class="col-item-side">' +
              (w ? '<span class="word-row-status status-text--' + safeStatus + '"><span class="status-mark status-mark--' + safeStatus + '" aria-hidden="true"></span><span>' + escH(statusLbl) + '</span></span>' : '') +
              '<button type="button" class="btn btn-ghost btn-icon btn-sm col-remove-btn" data-col-remove-type="word" data-col-remove-id="' + escA(hw) + '" aria-label="Remove ' + escA(hw) + ' from collection">' + ico('close', 14) + '</button>' +
            '</span>' +
          '</div>'
        );
      } else if (it.type === 'scene') {
        const sc = sceneMap.get(it.id);
        rows.push(
          '<div class="col-item-row">' +
            (sc
              ? '<button type="button" class="col-item-open" data-open-scene="' + escA(sc.id) + '">' +
                  '<span class="col-item-title">' + escH(sc._title) + '</span>' +
                  '<span class="col-item-sub">' + sceneStatusInline(sc, true) + '</span>' +
                '</button>'
              : '<div class="col-item-open col-item-missing">' +
                  '<span class="col-item-title">Scene (' + escH(it.id) + ')</span>' +
                  '<span class="mini col-item-sub">No longer in library</span>' +
                '</div>') +
            '<button type="button" class="btn btn-ghost btn-icon btn-sm col-remove-btn" data-col-remove-type="scene" data-col-remove-id="' + escA(it.id) + '" aria-label="Remove scene from collection">' + ico('close', 14) + '</button>' +
          '</div>'
        );
      } else if (it.type === 'sentence') {
        const s = (it.sceneId && sentMap.get(it.sceneId + ':' + it.id)) || sentBareMap.get(it.id);
        rows.push(
          '<div class="col-item-row">' +
            (s
              ? '<button type="button" class="col-item-open" data-go-sentence="' + escA(s.sentenceId) + '" data-go-scene="' + escA(s.sceneId) + '">' +
                  '<span class="col-item-zh" lang="zh-Hans">' + escH(s.plain) + '</span>' +
                  '<span class="mini col-item-sub">' + escH(s.sceneTitle) + (s.archived ? ' · Archived' : '') + '</span>' +
                '</button>'
              : '<div class="col-item-open col-item-missing">' +
                  '<span class="col-item-title">Sentence (' + escH(it.id) + ')</span>' +
                  '<span class="mini col-item-sub">No longer in library</span>' +
                '</div>') +
            '<button type="button" class="btn btn-ghost btn-icon btn-sm col-remove-btn" data-col-remove-type="sentence" data-col-remove-id="' + escA(it.id) + '" aria-label="Remove sentence from collection">' + ico('close', 14) + '</button>' +
          '</div>'
        );
      }
    });

    if (!rows.length) {
      box.innerHTML = '<div class="mini col-empty">No items in this collection yet. Search above to add words, or assign them from Word Detail.</div>';
      return;
    }
    box.innerHTML = rows.join('');
  }

  function submitCreateCollection() {
    const inp = document.getElementById('colCreateIn');
    const raw = inp ? inp.value : '';
    const clean = Array.from(raw.trim()).slice(0, 120).join('').trim();
    if (!clean) { toastMsg('Enter a collection name'); return; }
    const existed = S().getCollections().some(c => c.name.toLowerCase() === clean.toLowerCase());
    const col = S().createCollection(clean);
    if (!col) { toastMsg('Could not create collection'); return; }
    tabState.collections.showCreate = false;
    toastMsg(existed ? 'Opened existing collection' : 'Created collection');
    openCollection(col.id);
  }

  function submitRenameCollection() {
    const colId = tabState.collections.activeCollectionId;
    const inp = document.getElementById('colRenameIn');
    const val = inp ? inp.value : '';
    const res = S().renameCollection(colId, val);
    if (!res || !res.ok) {
      toastMsg((res && res.error) ? res.error : 'Could not rename collection');
      return;
    }
    tabState.collections.renaming = false;
    toastMsg('Renamed collection');
    renderCollections();
  }

  function popTrailingCollectionsList() {
    let poppedScroll = null;
    while (navStack.length) {
      const top = navStack[navStack.length - 1];
      if (top && top.type === 'tab' && top.tab === 'collections' && !top.collectionId) {
        navStack.pop();
        if (typeof top.scrollTop === 'number' && Number.isFinite(top.scrollTop)) {
          poppedScroll = Math.max(0, top.scrollTop);
        }
      } else {
        break;
      }
    }
    return poppedScroll;
  }

  function bindCollectionsTabOnce(el) {
    if (collectionsBound) return;
    collectionsBound = true;
    el.addEventListener('click', e => {
      if (e.target.closest('[data-col-toggle-create]')) {
        tabState.collections.showCreate = !tabState.collections.showCreate;
        renderCollections();
        if (tabState.collections.showCreate) {
          const inp = document.getElementById('colCreateIn');
          if (inp) inp.focus();
        }
        return;
      }
      if (e.target.closest('[data-col-create-submit]')) {
        submitCreateCollection();
        return;
      }
      if (e.target.closest('[data-col-back]')) {
        const poppedScroll = popTrailingCollectionsList();
        tabState.collections.activeCollectionId = null;
        tabState.collections.renaming = false;
        tabState.collections.addQuery = '';
        renderCollections();
        if (poppedScroll !== null) {
          tabState.collections.scrollTop = poppedScroll;
          restoreScrollY(poppedScroll);
        }
        return;
      }
      if (e.target.closest('[data-col-rename]')) {
        tabState.collections.renaming = true;
        renderCollections();
        const inp = document.getElementById('colRenameIn');
        if (inp) { inp.focus(); if (inp.select) inp.select(); }
        return;
      }
      if (e.target.closest('[data-col-rename-cancel]')) {
        tabState.collections.renaming = false;
        renderCollections();
        return;
      }
      if (e.target.closest('[data-col-rename-save]')) {
        submitRenameCollection();
        return;
      }
      if (e.target.closest('[data-col-delete]')) {
        const col = S().getCollectionById(tabState.collections.activeCollectionId);
        if (!col) return;
        const ok = global.confirm('Delete collection "' + col.name + '"? The ' + countCollectionItems(col) + ' item(s) inside will stay in your library.');
        if (!ok) return;
        const res = S().deleteCollection(col.id);
        if (!res || !res.ok) { toastMsg((res && res.error) ? res.error : 'Could not delete collection'); return; }
        const poppedScroll = popTrailingCollectionsList();
        tabState.collections.activeCollectionId = null;
        tabState.collections.renaming = false;
        tabState.collections.addQuery = '';
        toastMsg('Deleted collection');
        renderCollections();
        if (poppedScroll !== null) {
          tabState.collections.scrollTop = poppedScroll;
          restoreScrollY(poppedScroll);
        }
        if (typeof global.refreshUI === 'function') global.refreshUI();
        return;
      }
      const addBtn = e.target.closest('[data-col-add-word]');
      if (addBtn) {
        e.stopPropagation();
        const col = S().getCollectionById(tabState.collections.activeCollectionId);
        if (!col) return;
        const hw = addBtn.getAttribute('data-col-add-word') || '';
        const existing = buildCollectionItemSets(col);
        if (!hw || existing.has(S().resolveHeadword(hw))) return;
        let added = false;
        if (typeof S().toggleCollectionItemResult === 'function') {
          const r = S().toggleCollectionItemResult(col.id, 'word', hw);
          added = !!(r && r.ok && r.added);
        } else {
          added = !!S().toggleCollectionItem(col.id, 'word', hw);
        }
        if (added) {
          toastMsg('Added to collection');
          const fresh = S().getCollectionById(col.id);
          if (fresh) {
            renderCollectionItemsBox(fresh);
            renderCollectionAddWordResults(fresh);
          }
        }
        return;
      }
      const rmBtn = e.target.closest('[data-col-remove-type]');
      if (rmBtn) {
        e.stopPropagation();
        const col = S().getCollectionById(tabState.collections.activeCollectionId);
        if (!col) return;
        const type = rmBtn.getAttribute('data-col-remove-type') || '';
        const rawId = rmBtn.getAttribute('data-col-remove-id') || '';
        const res = S().removeCollectionItem(col.id, type, rawId);
        if (!res || !res.ok) { toastMsg((res && res.error) ? res.error : 'Could not remove item'); return; }
        toastMsg('Removed from collection');
        const fresh = S().getCollectionById(col.id);
        if (fresh) {
          renderCollectionItemsBox(fresh);
          renderCollectionAddWordResults(fresh);
        }
      }
    });
    el.addEventListener('input', e => {
      if (e.target && e.target.id === 'colAddWordIn') {
        tabState.collections.addQuery = e.target.value;
        const col = S().getCollectionById(tabState.collections.activeCollectionId);
        if (col) renderCollectionAddWordResults(col);
      }
    });
    el.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.target && e.target.id === 'colCreateIn' && e.key === 'Enter') {
        e.preventDefault();
        submitCreateCollection();
      } else if (e.target && e.target.id === 'colRenameIn' && e.key === 'Enter') {
        e.preventDefault();
        submitRenameCollection();
      } else if (e.target && e.target.id === 'colRenameIn' && e.key === 'Escape') {
        e.preventDefault();
        tabState.collections.renaming = false;
        renderCollections();
      }
    });
  }

  function renderCollections() {
    const el = document.getElementById('tab-collections');
    if (!el) return;
    bindCollectionsTabOnce(el);
    const st = tabState.collections;

    if (st.activeCollectionId) {
      const col = S().getCollectionById(st.activeCollectionId);
      if (col) {
        el.innerHTML =
          '<section class="ed-section col-detail-head ledger-sticky">' +
            '<button type="button" class="text-link-muted col-back-link" data-col-back>' + ico('back', 15) + '<span>Collections</span></button>' +
            '<div class="col-detail-title-row">' +
              '<div style="min-width:0;flex:1">' +
                '<h2 class="col-detail-title">' + escH(col.name) + '</h2>' +
                '<div id="colMetaLbl" class="mini col-detail-meta">' + escH(formatCollectionMeta(col)) + '</div>' +
              '</div>' +
              '<div class="col-detail-acts">' +
                '<button type="button" class="btn btn-ghost btn-xs" data-col-rename>' + ico('edit', 13) + '<span>Rename</span></button>' +
                '<button type="button" class="btn btn-danger btn-xs btn-split-danger" data-col-delete>' + ico('trash', 13) + '<span>Delete</span></button>' +
              '</div>' +
            '</div>' +
            (st.renaming
              ? '<div class="col-inline-form">' +
                  '<input id="colRenameIn" type="text" maxlength="120" value="' + escA(col.name) + '" placeholder="Collection name">' +
                  '<button type="button" class="btn btn-primary btn-sm" data-col-rename-save>Save</button>' +
                  '<button type="button" class="btn btn-ghost btn-sm" data-col-rename-cancel>Cancel</button>' +
                '</div>'
              : '') +
          '</section>' +
          '<section class="ed-section col-add-wrap">' +
            '<div class="search-field">' +
              '<span class="search-ico" aria-hidden="true">' + ico('search', 14) + '</span>' +
              '<input id="colAddWordIn" type="search" placeholder="Add a word (Hanzi, Pinyin, meaning)..." value="' + escA(st.addQuery || '') + '">' +
            '</div>' +
            '<div id="colAddWordList"></div>' +
          '</section>' +
          '<section class="ed-section col-items-section">' +
            '<div id="colItemsBox"></div>' +
          '</section>';
        renderCollectionAddWordResults(col);
        renderCollectionItemsBox(col);
        return;
      }
      st.activeCollectionId = null;
      st.renaming = false;
      st.addQuery = '';
    }

    const scenes = S().getScenes();
    const ready = scenes.filter(s => !s._archived && !s.exported && !s._localOnly && cardIsStudied(s)).length;
    const local = scenes.filter(s => !s._archived && s._localOnly).length;
    const arch = scenes.filter(s => s._archived).length;
    const cols = S().getCollections();
    el.innerHTML =
      '<section class="ed-section" style="padding:14px var(--pad-x) 4px">' +
        '<div class="ed-head" style="padding:0 0 6px"><h2 class="ed-title">Library buckets</h2></div>' +
        '<button type="button" class="sent-row col-row-btn" onclick="openScenesWithFilter(\'new\')">' +
          '<span class="status-inline"><span class="status-sq" data-st="ready" aria-hidden="true"></span><span>Ready for Anki</span></span>' +
          '<span class="mini col-row-meta">' + ready + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</button>' +
        '<button type="button" class="sent-row col-row-btn" onclick="openScenesWithFilter(\'local\')">' +
          '<span class="status-inline"><span class="status-sq" data-st="local" aria-hidden="true"></span><span>Local-only notes</span></span>' +
          '<span class="mini col-row-meta">' + local + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</button>' +
        '<button type="button" class="sent-row col-row-btn" onclick="openScenesWithFilter(\'archived\')">' +
          '<span class="status-inline"><span class="status-sq" data-st="archived" aria-hidden="true"></span><span>Archived scenes</span></span>' +
          '<span class="mini col-row-meta">' + arch + ' scene(s) ' + ico('arrowRight', 12) + '</span>' +
        '</button>' +
      '</section>' +
      '<section class="ed-section" style="padding:14px var(--pad-x) 4px">' +
        '<div class="ed-head" style="padding:0 0 6px">' +
          '<h2 class="ed-title">Custom collections</h2>' +
          '<button type="button" id="colCreateToggleBtn" class="btn btn-ghost btn-xs" data-col-toggle-create>' +
            (st.showCreate ? '<span>Cancel</span>' : (ico('plus', 13) + '<span>New</span>')) +
          '</button>' +
        '</div>' +
        (st.showCreate
          ? '<div id="colCreateForm" class="col-inline-form">' +
              '<input id="colCreateIn" type="text" maxlength="120" placeholder="Collection name (e.g. Chapter 1, Tavern)">' +
              '<button type="button" class="btn btn-primary btn-sm" data-col-create-submit>Create</button>' +
            '</div>'
          : '') +
        (cols.length
          ? '<div class="col-custom-grid">' + cols.map(c =>
              '<button type="button" class="sent-row col-row-btn" data-open-col="' + escA(c.id) + '">' +
                '<strong class="col-row-name">' + escH(c.name) + '</strong>' +
                '<span class="mini col-row-meta">' + escH(formatCollectionMeta(c)) + ' ' + ico('arrowRight', 13) + '</span>' +
              '</button>'
            ).join('') + '</div>'
          : '<div class="mini col-empty">No custom collections yet. Tap + New to group words by chapter, game, or topic.</div>') +
      '</section>' +
      '<section class="ed-section" style="padding:14px var(--pad-x)">' +
        '<button type="button" class="text-link" onclick="openExportSettings()">' + ico('export', 15) + '<span>Open Export &amp; Backup</span>' + ico('arrowRight', 13) + '</button>' +
      '</section>';
  }

  // ===== GLOBAL SEARCH (PERSISTENT INPUT) =====
  function ensureGlobalSearchShell(ov) {
    if (document.getElementById('globalSearchIn')) return;
    ov.innerHTML =
      '<div class="overlay-head">' +
        '<button type="button" class="btn btn-ghost btn-sm overlay-back-btn" onclick="closeGlobalSearch()">' + ico('back', 16) + '<span>Close</span></button>' +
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
      ? S().getScenes().filter(s => {
          const blob = [s._title, s.meaning || '', s.hmm || '', s._notes || '', s.targetWord || '', ...(s.sentences || []).map(x => (x.plain || '') + ' ' + effSentTargetWords(s, x).join(' ') + ' ' + (x.hint || ''))].join(' ').toLowerCase();
          if (blob.includes(tLower)) return true;
          return (s.sentences || []).some(x => S().matchesPinyinQuery(x.pinyin || '', term));
        }).slice(0, 8)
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
          (s.plain + ' ' + (s.targetWord || '') + ' ' + (Array.isArray(s.targetWords) ? s.targetWords.join(' ') : '') + ' ' + s.sceneTitle + ' ' + s.hint).toLowerCase().includes(tLower)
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
            '<button type="button" class="sent-row row-btn-plain" data-open-word="' + escA(w.headword) + '">' +
              '<span><strong lang="zh-Hans" style="font-family:var(--font-hanzi-serif);font-size:1.125rem;color:var(--text)">' + escH(w.headword) + '</strong>' + (w.pinyin ? ' <span class="mini" style="margin-left:6px">' + escH(w.pinyin) + '</span>' : '') + '</span>' +
              '<span class="mini" style="font-variant-numeric:tabular-nums">' + w.encounterCount + '×</span>' +
            '</button>'
          ).join('') + '</section>';
      }
      if (scenes.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Scenes (' + scenes.length + ')</div>' +
          scenes.map(s => '<button type="button" class="sent-row row-btn-plain" data-open-scene="' + escA(s.id) + '"><strong>' + escH(s._title) + '</strong>' + (effectiveSourceType(s) === 'ai' ? ' <span class="sc-micro sc-micro--ai">AI</span>' : '') + '</button>').join('') + '</section>';
      }
      if (sents.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Sentences (' + sents.length + ')</div>' +
          sents.map(s => '<button type="button" class="sent-row row-btn-plain" lang="zh-Hans" data-go-sentence="' + escA(s.sentenceId) + '" data-go-scene="' + escA(s.sceneId) + '">' + escH(s.plain) + (s.sourceType === 'ai' ? ' <span class="sc-micro sc-micro--ai" lang="en">AI</span>' : '') + '</button>').join('') + '</section>';
      }
      if (cols.length) {
        html += '<section style="margin-bottom:14px"><div class="lbl">Collections (' + cols.length + ')</div>' +
          cols.map(c => '<button type="button" class="sent-row col-row-btn" data-open-col="' + escA(c.id) + '"><span><strong>' + escH(c.name) + '</strong> <span class="mini">(' + countCollectionItems(c) + ')</span></span>' + ico('arrowRight', 12) + '</button>').join('') + '</section>';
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

  function goToSentence(sid, sceneId) {
    const targetId = typeof sid === 'string' ? sid : '';
    const targetSceneId = typeof sceneId === 'string' ? sceneId : '';
    tabState.sentences.query = '';
    tabState.sentences.focusSentenceId = targetId;
    tabState.sentences.focusSceneId = targetSceneId;
    const inp = document.getElementById('sentsSearchIn');
    if (inp) inp.value = '';
    syncSentsSearchClearBtn();
    closeGlobalSearch();
    switchTab('sentences', { keepScroll: true });
    if (!targetId) return;
    const scrollFn = () => {
      const box = document.getElementById('sentsResultsBox');
      const rows = box ? Array.from(box.querySelectorAll('[data-sentence-id]')) : [];
      const match = (targetSceneId ? rows.find(el => el.getAttribute('data-sentence-id') === targetId && el.getAttribute('data-scene-id') === targetSceneId) : null)
        || rows.find(el => el.getAttribute('data-sentence-id') === targetId);
      if (match && typeof match.scrollIntoView === 'function') {
        const reduced = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
        match.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
        return;
      }
      const allS = S().getAllSentences();
      const rec = (targetSceneId ? allS.find(s => s.sentenceId === targetId && s.sceneId === targetSceneId) : null)
        || allS.find(s => s.sentenceId === targetId);
      if (rec && rec.archived) toastMsg('Sentence is in an archived scene');
      else toastMsg('Sentence not found');
    };
    if (typeof global.requestAnimationFrame === 'function') {
      global.requestAnimationFrame(() => global.requestAnimationFrame(scrollFn));
    } else {
      setTimeout(scrollFn, 30);
    }
  }

  function bindGlobalClicksOnce() {
    if (global._dm2ClicksBound) return;
    global._dm2ClicksBound = true;
    document.addEventListener('click', e => {
      const rateEl = e.target.closest('[data-toggle-tts-rate]');
      if (rateEl) {
        e.stopPropagation();
        if (typeof global.toggleTtsRate === 'function') global.toggleTtsRate();
        return;
      }
      const speakEl = e.target.closest('[data-speak]');
      if (speakEl) {
        e.stopPropagation();
        if (typeof global.speakText === 'function') global.speakText(speakEl.getAttribute('data-speak') || '');
        return;
      }
      const pfFix = e.target.closest('[data-preflight-fix]');
      if (pfFix) {
        e.stopPropagation();
        closeExportSettings();
        openSceneDetail(pfFix.getAttribute('data-preflight-fix'));
        return;
      }
      const goSent = e.target.closest('[data-go-sentence]');
      if (goSent) {
        e.stopPropagation();
        goToSentence(goSent.getAttribute('data-go-sentence'), goSent.getAttribute('data-go-scene') || '');
        return;
      }
      const openCharEl = e.target.closest('[data-open-char]');
      if (openCharEl) {
        e.stopPropagation();
        closeGlobalSearch();
        const qm = document.getElementById('quickMineOverlay');
        if (qm && !qm.hidden) {
          closeQuickMine();
          if (!qm.hidden) return;
        }
        if (W() && typeof W().openCharDetail === 'function') W().openCharDetail(openCharEl.getAttribute('data-open-char'));
        return;
      }
      const openWordEl = e.target.closest('[data-open-word]');
      if (openWordEl) {
        e.stopPropagation();
        closeGlobalSearch();
        const qm = document.getElementById('quickMineOverlay');
        if (qm && !qm.hidden) {
          closeQuickMine();
          if (!qm.hidden) return;
        }
        if (W() && W().openWordDetail) W().openWordDetail(openWordEl.getAttribute('data-open-word'));
        return;
      }
      const openColEl = e.target.closest('[data-open-col]');
      if (openColEl) {
        e.stopPropagation();
        closeGlobalSearch();
        openCollection(openColEl.getAttribute('data-open-col'));
        return;
      }
      const openSceneEl = e.target.closest('[data-open-scene]');
      if (openSceneEl) {
        e.stopPropagation();
        closeGlobalSearch();
        openSceneDetail(openSceneEl.getAttribute('data-open-scene'));
      }
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target && e.target.closest ? e.target.closest('[data-open-col]') : null;
      if (!el || el.tagName === 'BUTTON') return;
      e.preventDefault();
      e.stopPropagation();
      closeGlobalSearch();
      openCollection(el.getAttribute('data-open-col'));
    });
  }

  // ===== EXPORTS =====
  global.DM2Nav = {
    tabState,
    pushCurrentView,
    syncBodyLock,
    closeQuickMine,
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
  global.openCollection = openCollection;
  global._handleAndroidBack = back;
  global.v2Refresh = function() {
    syncDraftDot();
    if (typeof global.syncExportDeckCounts === 'function') global.syncExportDeckCounts();
    renderActiveTab();
    if (activeSceneId) {
      const sd = document.getElementById('sceneDetailOverlay');
      if (sd && !sd.hidden) renderSceneDetail();
    }
    const wd = document.getElementById('wordDetailOverlay');
    if (wd && !wd.hidden && W()) {
      if (typeof W().getActiveChar === 'function' && W().getActiveChar()) {
        W().renderCharDetail();
      } else if (W().getActiveWord()) {
        W().renderWordDetail();
      }
    }
  };
  global.v2GetTabState = () => tabState;
  global.v2GetActiveTab = () => activeTab;

  function boot() {
    bindGlobalClicksOnce();
    bindSceneDetailOnce();
    S().migrateToV2();
    if (typeof S().consumeCorruptMetaWarning === 'function' && S().consumeCorruptMetaWarning()) {
      toastMsg('Saved metadata was damaged and backed up to dragonmine_meta_v2_corrupt_backup');
    }
    S().restoreMineDraft();
    if (typeof global.updateQuickMineDismissLabel === 'function') global.updateQuickMineDismissLabel();
    if (typeof global.updateMineAdvSummary === 'function') global.updateMineAdvSummary();
    let initialTab = 'home';
    try {
      const savedTab = global.localStorage.getItem('dragonmine_active_tab');
      if (savedTab && TABS.includes(savedTab)) initialTab = savedTab;
    } catch (_) {}
    switchTab(initialTab, { skipHistory: true });
    if (typeof global.refreshUI === 'function') global.refreshUI();
    if (typeof global.onNativeLaunch === 'function') global.onNativeLaunch();
    if (typeof global.bootstrapMedia === 'function') global.bootstrapMedia();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
