// DragonMine v2 — Milestone 1: 5-Section Nav, Home, Scene Library, Scene Detail, Cross-Nav
(function() {
  const META_KEY = 'dragonmine_meta_v2';
  const TABS = ['home', 'scenes', 'words', 'sentences', 'collections'];
  let activeTab = 'home';
  let navStack = []; // [{ type:'tab', tab }, { type:'scene', id }]
  let activeSceneId = null;
  let sceneImgMode = 'masked'; // 'masked' | 'original'

  const tabState = {
    home: { scrollTop: 0 },
    scenes: { scrollTop: 0, query: '', filter: 'all', layout: 'grid' },
    words: { scrollTop: 0, query: '', focusWord: '' },
    sentences: { scrollTop: 0, query: '', focusSentenceId: '' },
    collections: { scrollTop: 0 }
  };

  function loadMeta() {
    try {
      const raw = localStorage.getItem(META_KEY);
      if (!raw) return { schemaVersion: 0, sceneMeta: {}, activity: [] };
      const m = JSON.parse(raw);
      return {
        schemaVersion: Number(m.schemaVersion || 0),
        sceneMeta: (m.sceneMeta && typeof m.sceneMeta === 'object') ? m.sceneMeta : {},
        activity: Array.isArray(m.activity) ? m.activity : []
      };
    } catch (e) {
      return { schemaVersion: 0, sceneMeta: {}, activity: [] };
    }
  }

  function saveMeta(m) {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(m));
      return true;
    } catch (e) {
      toast('Storage full! Clear exported cards or backup JSON.');
      return false;
    }
  }

  function migrateToV2() {
    const cards = loadCards();
    let changed = false;
    cards.forEach((c, idx) => {
      if (!c.id) { c.id = 'dm_' + (c.createdAt || Date.now()) + '_' + idx; changed = true; }
      if (!c.createdAt) { c.createdAt = Date.now(); changed = true; }
      if (!Array.isArray(c.sentences)) { c.sentences = []; changed = true; }
    });
    if (changed) saveCards(cards);

    const meta = loadMeta();
    if (meta.schemaVersion < 2) {
      meta.schemaVersion = 2;
      cards.forEach(c => {
        if (!meta.sceneMeta[c.id]) {
          meta.sceneMeta[c.id] = {
            title: (c.meaning || '').trim(),
            notes: '',
            archived: false,
            localOnly: false,
            updatedAt: c.createdAt || Date.now()
          };
        }
      });
      saveMeta(meta);
    }
  }

  function getSceneMeta(id) {
    const meta = loadMeta();
    return meta.sceneMeta[id] || { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
  }

  function setSceneMeta(id, patch) {
    const meta = loadMeta();
    const cur = meta.sceneMeta[id] || { title: '', notes: '', archived: false, localOnly: false, updatedAt: 0 };
    meta.sceneMeta[id] = Object.assign({}, cur, patch, { updatedAt: Date.now() });
    return saveMeta(meta);
  }

  function recordActivity(text) {
    const meta = loadMeta();
    meta.activity.unshift({ text: text, ts: Date.now() });
    meta.activity = meta.activity.slice(0, 15);
    saveMeta(meta);
  }

  function isSceneArchived(c) { return !!(c && getSceneMeta(c.id).archived); }
  function isSceneLocalOnly(c) { return !!(c && getSceneMeta(c.id).localOnly); }
  window.isSceneArchived = isSceneArchived;
  window.isSceneLocalOnly = isSceneLocalOnly;

  function getScenes() {
    const cards = loadCards();
    const meta = loadMeta().sceneMeta;
    return cards.map(c => {
      const m = meta[c.id] || {};
      return Object.assign({}, c, {
        _title: (m.title || c.meaning || '').trim() || 'Untitled Scene',
        _notes: m.notes || '',
        _archived: !!m.archived,
        _localOnly: !!m.localOnly
      });
    });
  }

  function getAllSentences() {
    const out = [];
    getScenes().forEach(sc => {
      (sc.sentences || []).forEach((s, idx) => {
        out.push({
          sentenceId: s.sentenceId || (sc.id + '_s' + idx),
          sceneId: sc.id,
          sceneTitle: sc._title,
          plain: s.plain || '',
          cloze: s.cloze || '',
          pinyinHtml: s.pinyinHtml || '',
          targetWord: s.targetWord || '',
          hint: s.hint || '',
          exported: !!sc.exported,
          archived: sc._archived,
          createdAt: sc.createdAt || 0
        });
      });
    });
    return out;
  }

  function getDerivedWords() {
    const map = new Map();
    getScenes().forEach(sc => {
      (sc.sentences || []).forEach(s => {
        const w = (s.targetWord || '').trim();
        if (!w) return;
        if (!map.has(w)) {
          map.set(w, {
            word: w,
            count: 0,
            sceneIds: new Set(),
            sampleMeaning: sc.meaning || '',
            samplePlain: s.plain || '',
            lastSeen: sc.createdAt || 0
          });
        }
        const entry = map.get(w);
        entry.count++;
        entry.sceneIds.add(sc.id);
        if ((sc.createdAt || 0) >= entry.lastSeen) {
          entry.lastSeen = sc.createdAt || 0;
          if (sc.meaning) entry.sampleMeaning = sc.meaning;
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => b.lastSeen - a.lastSeen);
  }

  function sceneBadgeHtml(sc) {
    if (sc._archived) return '<span class="tag" style="background:rgba(154,173,161,0.16);color:var(--muted);border-color:rgba(154,173,161,0.3)">ARCHIVED</span>';
    if (sc._localOnly) return '<span class="tag">LOCAL</span>';
    return sc.exported ? '<span class="tag">EXPORTED</span>' : '<span class="tag tag-gold">NEW</span>';
  }

  function fmtDate(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; }
  }

  // ===== NAVIGATION & BACK STACK =====
  function saveScroll(tab) {
    tabState[tab].scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
  }
  function restoreScroll(tab) {
    const y = (tabState[tab] && tabState[tab].scrollTop) || 0;
    setTimeout(() => window.scrollTo(0, y), 0);
  }

  window.switchTab = function(tab, opts) {
    if (!TABS.includes(tab)) { if (tab === 'mine') { openQuickMine(); return; } if (tab === 'export') { openExportSettings(); return; } tab = 'home'; }
    opts = opts || {};
    if (!opts.skipHistory && activeTab !== tab) {
      saveScroll(activeTab);
      navStack.push({ type: 'tab', tab: activeTab });
      if (navStack.length > 30) navStack.shift();
    }
    activeTab = tab;
    TABS.forEach(t => {
      const p = document.getElementById('tab-' + t);
      const n = document.getElementById('nav-' + t);
      if (p) p.classList.toggle('active', t === tab);
      if (n) n.classList.toggle('active', t === tab);
    });
    try { localStorage.setItem('dragonmine_active_tab', tab); } catch (e) {}
    renderActiveTab();
    if (!opts.keepScroll) restoreScroll(tab);
  };

  function renderActiveTab() {
    if (activeTab === 'home') renderHome();
    else if (activeTab === 'scenes') renderScenes();
    else if (activeTab === 'words') renderWords();
    else if (activeTab === 'sentences') renderSentences();
    else if (activeTab === 'collections') renderCollections();
  }

  window.openQuickMine = function() {
    const ov = document.getElementById('quickMineOverlay');
    if (ov) { ov.hidden = false; document.body.classList.add('overlay-open'); }
  };
  window.closeQuickMine = function() {
    const ov = document.getElementById('quickMineOverlay');
    if (ov && !ov.hidden) { ov.hidden = true; syncBodyLock(); return true; }
    return false;
  };
  window.openExportSettings = function() {
    const ov = document.getElementById('exportSettingsOverlay');
    if (ov) { ov.hidden = false; document.body.classList.add('overlay-open'); if (typeof renderDeckList === 'function') renderDeckList(); }
  };
  window.closeExportSettings = function() {
    const ov = document.getElementById('exportSettingsOverlay');
    if (ov && !ov.hidden) { ov.hidden = true; syncBodyLock(); return true; }
    return false;
  };
  window.openGlobalSearch = function() {
    const ov = document.getElementById('searchStubOverlay');
    if (ov) {
      ov.hidden = false;
      document.body.classList.add('overlay-open');
      renderGlobalSearch('');
      setTimeout(() => { const i = document.getElementById('globalSearchIn'); if (i) i.focus(); }, 40);
    }
  };
  window.closeGlobalSearch = function() {
    const ov = document.getElementById('searchStubOverlay');
    if (ov && !ov.hidden) { ov.hidden = true; syncBodyLock(); return true; }
    return false;
  };

  function syncBodyLock() {
    const anyOpen = ['quickMineOverlay', 'exportSettingsOverlay', 'sceneDetailOverlay', 'searchStubOverlay'].some(id => {
      const el = document.getElementById(id);
      return el && !el.hidden;
    });
    document.body.classList.toggle('overlay-open', anyOpen);
  }

  window._handleAndroidBack = function() {
    if (window._closeModalIfOpen && window._closeModalIfOpen()) return true;
    if (window._closeShotIfOpen && window._closeShotIfOpen()) return true;
    const sd = document.getElementById('sceneDetailOverlay');
    if (sd && !sd.hidden) { closeSceneDetail(); return true; }
    if (closeGlobalSearch()) return true;
    if (closeExportSettings()) return true;
    if (closeQuickMine()) return true;
    if (navStack.length > 0) {
      const prev = navStack.pop();
      if (prev.type === 'scene') { openSceneDetail(prev.id, { skipHistory: true }); return true; }
      if (prev.type === 'tab') { switchTab(prev.tab, { skipHistory: true }); return true; }
    }
    if (activeTab !== 'home') { switchTab('home', { skipHistory: true }); return true; }
    return false;
  };

  // ===== HOME =====
  function renderHome() {
    const el = document.getElementById('tab-home');
    if (!el) return;
    const scenes = getScenes().filter(s => !s._archived);
    const sents = getAllSentences().filter(s => !s.archived);
    const words = getDerivedWords();
    const ready = scenes.filter(s => !s.exported && !s._localOnly).length;
    const stats = loadStats();
    const settings = loadSettings();
    const meta = loadMeta();

    const recentScenes = scenes.slice(0, 8);
    const recentWords = words.slice(0, 6);
    const recentSents = sents.slice(0, 4);
    const hasDraft = !!(typeof currentImageData !== 'undefined' && currentImageData) || (typeof sentenceSlots !== 'undefined' && sentenceSlots.some(s => s.text && s.text.trim()));

    el.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div class="lbl" style="margin:0">Learning Overview</div>
          <span class="mini">Streak ${stats.streak}d • Today ${stats.todayCount}/${settings.dailyGoal}</span>
        </div>
        <div class="stat-grid">
          <div class="stat-box" onclick="switchTab('scenes')"><div class="stat-num">${scenes.length}</div><div class="stat-lbl">Scenes</div></div>
          <div class="stat-box" onclick="switchTab('words')"><div class="stat-num">${words.length}</div><div class="stat-lbl">Words</div></div>
          <div class="stat-box" onclick="switchTab('sentences')"><div class="stat-num">${sents.length}</div><div class="stat-lbl">Sentences</div></div>
          <div class="stat-box" onclick="openExportSettings()"><div class="stat-num" style="color:var(--gold2)">${ready}</div><div class="stat-lbl">Ready Anki</div></div>
        </div>
        <div class="row-gap" style="margin-top:10px">
          <button class="btn btn-gold" style="flex:1" onclick="openQuickMine()">${hasDraft ? '⛏️ Resume Draft' : '⛏️ Quick Mine'}</button>
          <button class="btn btn-jade" style="flex:1" onclick="openExportSettings()">📦 Export (${ready})</button>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div class="lbl" style="margin:0">Recent Scenes</div>
          <button class="btn btn-ghost btn-xs" onclick="switchTab('scenes')">All Scenes →</button>
        </div>
        ${recentScenes.length ? `<div class="home-strip">${recentScenes.map(sc => `
          <div class="home-scene-tile" onclick="openSceneDetail('${escAttr(sc.id)}')">
            ${sc.image ? `<img src="${sc.image}" alt="">` : '<div class="no-img">🖼️</div>'}
            <div class="tile-cap">${escHtml(sc._title)}</div>
          </div>`).join('')}</div>` : '<div class="mini">No scenes yet. Tap Quick Mine to capture your first screenshot.</div>'}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div class="lbl" style="margin:0">Recently Added Words</div>
          <button class="btn btn-ghost btn-xs" onclick="switchTab('words')">All Words →</button>
        </div>
        ${recentWords.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${recentWords.map(w => `
          <button class="chip-link" onclick="goToWord('${escAttr(w.word)}')"><b>${escHtml(w.word)}</b> <span class="mini">×${w.count}</span></button>`).join('')}</div>` : '<div class="mini">Words appear automatically from your mined cloze targets.</div>'}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div class="lbl" style="margin:0">Recently Saved Sentences</div>
          <button class="btn btn-ghost btn-xs" onclick="switchTab('sentences')">All Sentences →</button>
        </div>
        ${recentSents.length ? recentSents.map(s => `
          <div class="sent-row" onclick="openSceneDetail('${escAttr(s.sceneId)}')">
            <div style="font-size:15px;font-weight:700">${escHtml(s.plain)}</div>
            <div class="mini">${escHtml(s.sceneTitle)} • ${s.targetWord ? 'Target: ' + escHtml(s.targetWord) : ''}</div>
          </div>`).join('') : '<div class="mini">No sentences saved yet.</div>'}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div class="lbl" style="margin:0">Shortcuts &amp; Activity</div>
          <button class="btn btn-ghost btn-xs" onclick="switchTab('collections')">Collections →</button>
        </div>
        <div class="row-gap" style="margin-bottom:8px">
          <button class="btn btn-ghost btn-sm" style="flex:1" onclick="switchTab('scenes');setSceneFilter('new')">Ready to Export</button>
          <button class="btn btn-ghost btn-sm" style="flex:1" onclick="switchTab('scenes');setSceneFilter('local')">Local Scenes</button>
        </div>
        ${meta.activity.length ? meta.activity.slice(0, 4).map(a => `<div class="mini" style="padding:3px 0">• ${escHtml(a.text)} (${fmtDate(a.ts)})</div>`).join('') : '<div class="mini">Activity log updates as you mine and edit scenes.</div>'}
      </div>
    `;
  }

  // ===== SCENES LIBRARY =====
  window.setSceneFilter = function(f) { tabState.scenes.filter = f; renderScenes(); };
  window.setSceneLayout = function(l) { tabState.scenes.layout = l; renderScenes(); };
  window.onSceneSearch = function(q) { tabState.scenes.query = q; renderScenesListOnly(); };

  function filterScenesList() {
    const st = tabState.scenes;
    const q = (st.query || '').trim().toLowerCase();
    return getScenes().filter(sc => {
      if (st.filter === 'all' && sc._archived) return false;
      if (st.filter === 'new' && (sc._archived || sc.exported || sc._localOnly)) return false;
      if (st.filter === 'exported' && (sc._archived || !sc.exported)) return false;
      if (st.filter === 'local' && (sc._archived || !sc._localOnly)) return false;
      if (st.filter === 'archived' && !sc._archived) return false;
      if (!q) return true;
      const blob = [sc._title, sc.meaning, sc.hmm, sc._notes, ...(sc.sentences || []).map(s => (s.plain || '') + ' ' + (s.targetWord || '') + ' ' + (s.hint || ''))].join(' ').toLowerCase();
      return blob.includes(q);
    });
  }

  function renderScenes() {
    const el = document.getElementById('tab-scenes');
    if (!el) return;
    const st = tabState.scenes;
    el.innerHTML = `
      <div class="card" style="padding:10px 12px">
        <div style="display:flex;gap:6px;margin-bottom:8px">
          <input id="scenesSearchIn" type="text" value="${escAttr(st.query)}" placeholder="Search scenes, Hanzi, words, notes..." oninput="onSceneSearch(this.value)" style="flex:1">
          <button class="btn btn-ghost btn-sm" onclick="setSceneLayout('${st.layout === 'grid' ? 'list' : 'grid'}')">${st.layout === 'grid' ? '☰ List' : '⊞ Grid'}</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          ${[['all','Active'],['new','New'],['exported','Exported'],['local','Local'],['archived','Archived']].map(([k,lbl]) =>
            `<button class="btn ${st.filter === k ? 'btn-gold' : 'btn-ghost'} btn-xs" onclick="setSceneFilter('${k}')">${lbl}</button>`
          ).join('')}
        </div>
      </div>
      <div id="scenesResultsBox"></div>
    `;
    renderScenesListOnly();
  }

  function renderScenesListOnly() {
    const box = document.getElementById('scenesResultsBox');
    if (!box) return;
    const list = filterScenesList();
    const layout = tabState.scenes.layout;
    if (!list.length) {
      box.innerHTML = '<div class="card"><div class="mini">No matching scenes. Tap ⛏️ Mine to capture one.</div></div>';
      return;
    }
    if (layout === 'grid') {
      box.innerHTML = `<div class="scene-grid">${list.map(sc => `
        <div class="scene-tile" onclick="openSceneDetail('${escAttr(sc.id)}')">
          ${sc.image ? `<img src="${sc.image}" alt="">` : '<div class="no-img">🖼️</div>'}
          <div class="scene-tile-body">
            <div class="scene-tile-title">${escHtml(sc._title)}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
              <span class="mini">${(sc.sentences || []).length} line(s)</span>
              ${sceneBadgeHtml(sc)}
            </div>
          </div>
        </div>`).join('')}</div>`;
    } else {
      box.innerHTML = list.map(sc => `
        <div class="card-item" onclick="openSceneDetail('${escAttr(sc.id)}')" style="display:flex;gap:10px;align-items:center;cursor:pointer">
          ${sc.image ? `<img src="${sc.image}" style="width:88px;height:64px;object-fit:cover;border-radius:8px;margin:0;flex-shrink:0">` : ''}
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(sc._title)}</div>
            <div class="mini">${(sc.sentences || []).length} sentence(s) • ${fmtDate(sc.createdAt)}</div>
            <div style="margin-top:4px">${sceneBadgeHtml(sc)}</div>
          </div>
        </div>`).join('');
    }
  }

  // ===== SCENE DETAIL =====
  window.openSceneDetail = function(sceneId, opts) {
    opts = opts || {};
    const sc = getScenes().find(x => x.id === sceneId);
    if (!sc) { toast('Scene not found'); return; }
    if (!opts.skipHistory) {
      saveScroll(activeTab);
      if (activeSceneId && !document.getElementById('sceneDetailOverlay').hidden) {
        navStack.push({ type: 'scene', id: activeSceneId });
      } else {
        navStack.push({ type: 'tab', tab: activeTab });
      }
    }
    activeSceneId = sceneId;
    sceneImgMode = 'masked';
    const ov = document.getElementById('sceneDetailOverlay');
    ov.hidden = false;
    document.body.classList.add('overlay-open');
    renderSceneDetail();
  };

  window.closeSceneDetail = function() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || ov.hidden) return false;
    ov.hidden = true;
    activeSceneId = null;
    syncBodyLock();
    renderActiveTab();
    return true;
  };

  window.toggleSceneImgMode = function(mode) { sceneImgMode = mode; renderSceneDetail(); };

  window.saveSceneMetaDetail = function(sceneId) {
    const title = (document.getElementById('sdTitleIn').value || '').trim();
    const notes = (document.getElementById('sdNotesIn').value || '').trim();
    const localOnly = !!document.getElementById('sdLocalChk').checked;
    const cards = loadCards();
    const c = cards.find(x => x.id === sceneId);
    if (c) {
      c.meaning = title;
      if (!saveCards(cards)) return;
    }
    setSceneMeta(sceneId, { title: title, notes: notes, localOnly: localOnly });
    recordActivity('Updated scene: ' + (title || 'Untitled'));
    refreshUI();
    renderSceneDetail();
    toast('Scene updated');
  };

  window.toggleArchiveScene = function(sceneId) {
    const cur = getSceneMeta(sceneId);
    const next = !cur.archived;
    setSceneMeta(sceneId, { archived: next });
    recordActivity((next ? 'Archived' : 'Unarchived') + ' scene');
    refreshUI();
    renderSceneDetail();
    toast(next ? 'Scene archived' : 'Scene restored');
  };

  window.deleteSceneSafe = function(sceneId) {
    const cards = loadCards();
    const idx = cards.findIndex(x => x.id === sceneId);
    if (idx < 0) return;
    const sc = cards[idx];
    const nSent = (sc.sentences || []).length;
    if (!confirm('Delete this scene and its ' + nSent + ' associated sentence(s)? This cannot be undone.')) return;
    cards.splice(idx, 1);
    if (!saveCards(cards)) return;
    recordActivity('Deleted scene (' + nSent + ' sentences)');
    closeSceneDetail();
    refreshUI();
    toast('Scene deleted');
  };

  window.editSceneImage = function(sceneId) {
    const cards = loadCards();
    const idx = cards.findIndex(x => x && x.id === sceneId);
    if (idx < 0) { toast('Scene not found'); return; }
    editCardImage(idx);
  };

  function renderSceneDetail() {
    const ov = document.getElementById('sceneDetailOverlay');
    if (!ov || !activeSceneId) return;
    const sc = getScenes().find(x => x.id === activeSceneId);
    if (!sc) { closeSceneDetail(); return; }
    const hasOrig = sc.backImage && sc.backImage !== sc.image;
    const shownImg = (sceneImgMode === 'original' && hasOrig) ? sc.backImage : sc.image;
    const words = Array.from(new Set((sc.sentences || []).map(s => (s.targetWord || '').trim()).filter(Boolean)));
    const ocrText = (sc.sentences || []).map(s => s.plain || '').filter(Boolean).join('\n');

    ov.innerHTML = `
      <div class="overlay-head">
        <button class="btn btn-ghost btn-sm" onclick="window._handleAndroidBack()">← Back</button>
        <strong style="color:var(--gold2);font-size:15px">Scene Detail</strong>
        ${sceneBadgeHtml(sc)}
      </div>
      <div class="wrap" style="padding-top:10px;padding-bottom:32px">
        <div class="card">
          ${shownImg ? `<img src="${shownImg}" style="width:100%;max-height:280px;object-fit:contain;border-radius:10px;background:#080d0a">` : '<div class="mini">No image</div>'}
          <div class="row-gap" style="margin-top:8px">
            ${hasOrig ? `<button class="btn ${sceneImgMode==='masked'?'btn-gold':'btn-ghost'} btn-xs" onclick="toggleSceneImgMode('masked')">Masked</button>
            <button class="btn ${sceneImgMode==='original'?'btn-gold':'btn-ghost'} btn-xs" onclick="toggleSceneImgMode('original')">Original</button>` : ''}
            <button class="btn btn-jade btn-xs" onclick="editSceneImage('${escAttr(sc.id)}')">✏️ Edit Image</button>
          </div>
        </div>

        <div class="card">
          <div class="lbl">Scene Metadata</div>
          <input id="sdTitleIn" type="text" value="${escAttr(sc.meaning || sc._title)}" placeholder="Scene title / meaning..." style="margin-bottom:8px">
          <textarea id="sdNotesIn" rows="2" placeholder="Personal notes, game/episode context..." style="margin-bottom:8px">${escHtml(sc._notes)}</textarea>
          <label class="toggle-row" style="padding:4px 0"><span>Local only (skip Anki export)</span><input id="sdLocalChk" type="checkbox" ${sc._localOnly ? 'checked' : ''}></label>
          <div class="row-gap" style="margin-top:8px">
            <button class="btn btn-gold btn-sm" style="flex:1" onclick="saveSceneMetaDetail('${escAttr(sc.id)}')">Save Changes</button>
            <button class="btn btn-ghost btn-sm" onclick="toggleArchiveScene('${escAttr(sc.id)}')">${sc._archived ? 'Unarchive' : 'Archive'}</button>
            <button class="btn btn-danger btn-sm" onclick="deleteSceneSafe('${escAttr(sc.id)}')">Delete</button>
          </div>
        </div>

        <div class="card">
          <div class="lbl">OCR / Scene Text</div>
          <pre style="white-space:pre-wrap;font-family:inherit;font-size:14px;margin:0;color:var(--text)">${escHtml(ocrText || 'No text recorded')}</pre>
        </div>

        <div class="card">
          <div class="lbl">Associated Sentences (${(sc.sentences || []).length})</div>
          ${(sc.sentences || []).map((s, idx) => `
            <div class="sent-row">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                <div style="flex:1" onclick="goToSentence('${escAttr(s.sentenceId || (sc.id + '_s' + idx))}')">
                  <div style="font-size:16px;font-weight:700">${escHtml(s.plain)}</div>
                  <div class="mini">${s.targetWord ? 'Target: <b>' + escHtml(s.targetWord) + '</b>' : ''} ${s.hint ? '• Hint: ' + escHtml(s.hint) : ''}</div>
                </div>
                <button class="btn btn-ghost btn-xs" onclick="speakLine('${escAttr(s.plain)}')">▶</button>
              </div>
            </div>`).join('')}
        </div>

        <div class="card">
          <div class="lbl">Associated Vocabulary (${words.length})</div>
          ${words.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${words.map(w => `
            <button class="chip-link" onclick="goToWord('${escAttr(w)}')">${escHtml(w)}</button>`).join('')}</div>` : '<div class="mini">No target words marked yet.</div>'}
        </div>
      </div>
    `;
  }

  // ===== CROSS-NAV & PLACEHOLDER TABS (MILESTONE 1) =====
  window.goToWord = function(w) {
    closeSceneDetail(); closeGlobalSearch();
    tabState.words.query = w; tabState.words.focusWord = w;
    switchTab('words');
  };
  window.goToSentence = function(sid) {
    closeSceneDetail(); closeGlobalSearch();
    tabState.sentences.focusSentenceId = sid;
    switchTab('sentences');
  };

  function renderWords() {
    const el = document.getElementById('tab-words');
    if (!el) return;
    const st = tabState.words;
    const q = (st.query || '').trim().toLowerCase();
    const all = getDerivedWords().filter(w => !q || w.word.toLowerCase().includes(q) || (w.sampleMeaning || '').toLowerCase().includes(q));
    el.innerHTML = `
      <div class="card" style="padding:10px 12px">
        <div class="lbl">Words (${all.length}) <span class="mini">Milestone 2 expands Word Detail</span></div>
        <input type="text" value="${escAttr(st.query)}" placeholder="Filter Hanzi or meaning..." oninput="tabStateWordsQuery(this.value)">
      </div>
      ${all.length ? all.map(w => `
        <div class="card-item" style="${st.focusWord === w.word ? 'border-color:var(--gold)' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong style="font-size:18px;color:var(--gold2)">${escHtml(w.word)}</strong>
            <span class="mini">${w.count}× • ${w.sceneIds.size} scene(s)</span>
          </div>
          <div class="mini" style="margin:4px 0">${escHtml(w.sampleMeaning || w.samplePlain)}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${Array.from(w.sceneIds).slice(0, 3).map(sid => `<button class="btn btn-ghost btn-xs" onclick="openSceneDetail('${escAttr(sid)}')">View Scene</button>`).join('')}
          </div>
        </div>`).join('') : '<div class="card"><div class="mini">No matching words yet.</div></div>'}
    `;
  }
  window.tabStateWordsQuery = function(v) { tabState.words.query = v; tabState.words.focusWord = ''; renderWords(); };

  function renderSentences() {
    const el = document.getElementById('tab-sentences');
    if (!el) return;
    const st = tabState.sentences;
    const q = (st.query || '').trim().toLowerCase();
    const all = getAllSentences().filter(s => !s.archived && (!q || s.plain.toLowerCase().includes(q) || s.targetWord.toLowerCase().includes(q) || s.sceneTitle.toLowerCase().includes(q)));
    el.innerHTML = `
      <div class="card" style="padding:10px 12px">
        <div class="lbl">Sentences (${all.length}) <span class="mini">Milestone 3 expands Sentence Detail</span></div>
        <input type="text" value="${escAttr(st.query)}" placeholder="Filter sentences, target word, scene..." oninput="tabStateSentsQuery(this.value)">
      </div>
      ${all.length ? all.map(s => `
        <div class="card-item" style="${st.focusSentenceId === s.sentenceId ? 'border-color:var(--gold)' : ''}">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <div style="font-size:16px;font-weight:700">${escHtml(s.plain)}</div>
            <button class="btn btn-ghost btn-xs" onclick="speakLine('${escAttr(s.plain)}')">▶</button>
          </div>
          <div class="mini" style="margin-top:4px">${escHtml(s.sceneTitle)} ${s.targetWord ? '• Target: ' + escHtml(s.targetWord) : ''}</div>
          <div style="margin-top:6px"><button class="btn btn-ghost btn-xs" onclick="openSceneDetail('${escAttr(s.sceneId)}')">Open Scene →</button></div>
        </div>`).join('') : '<div class="card"><div class="mini">No matching sentences yet.</div></div>'}
    `;
  }
  window.tabStateSentsQuery = function(v) { tabState.sentences.query = v; tabState.sentences.focusSentenceId = ''; renderSentences(); };

  function renderCollections() {
    const el = document.getElementById('tab-collections');
    if (!el) return;
    const scenes = getScenes();
    const ready = scenes.filter(s => !s._archived && !s.exported && !s._localOnly).length;
    const local = scenes.filter(s => !s._archived && s._localOnly).length;
    const arch = scenes.filter(s => s._archived).length;
    el.innerHTML = `
      <div class="card">
        <div class="lbl">Smart Buckets <span class="mini">Custom Collections in Milestone 4</span></div>
        <div class="sent-row" onclick="switchTab('scenes');setSceneFilter('new')"><b>Ready for Anki</b><div class="mini">${ready} scene(s) queued for export</div></div>
        <div class="sent-row" onclick="switchTab('scenes');setSceneFilter('local')"><b>Local-Only Scenes</b><div class="mini">${local} scene(s) kept outside Anki</div></div>
        <div class="sent-row" onclick="switchTab('scenes');setSceneFilter('archived')"><b>Archived Scenes</b><div class="mini">${arch} archived scene(s)</div></div>
      </div>
      <div class="card">
        <div class="lbl">Anki &amp; Backup Tools</div>
        <button class="btn btn-gold" onclick="openExportSettings()">Open Export &amp; Backup</button>
      </div>
    `;
  }

  window.renderGlobalSearch = function(q) {
    const ov = document.getElementById('searchStubOverlay');
    if (!ov) return;
    const term = (q || '').trim().toLowerCase();
    const scenes = term ? getScenes().filter(s => (s._title + ' ' + s._notes).toLowerCase().includes(term)).slice(0, 6) : [];
    const words = term ? getDerivedWords().filter(w => (w.word + ' ' + w.sampleMeaning).toLowerCase().includes(term)).slice(0, 8) : [];
    const sents = term ? getAllSentences().filter(s => (s.plain + ' ' + s.targetWord).toLowerCase().includes(term)).slice(0, 8) : [];
    ov.innerHTML = `
      <div class="overlay-head">
        <button class="btn btn-ghost btn-sm" onclick="closeGlobalSearch()">← Close</button>
        <input id="globalSearchIn" type="text" value="${escAttr(q)}" placeholder="Search scenes, words, sentences..." oninput="renderGlobalSearch(this.value)" style="flex:1">
      </div>
      <div class="wrap" style="padding-top:10px">
        ${!term ? '<div class="mini">Type Hanzi, meaning, or scene notes to jump straight to any record.</div>' : ''}
        ${scenes.length ? `<div class="card"><div class="lbl">Scenes</div>${scenes.map(s => `<div class="sent-row" onclick="closeGlobalSearch();openSceneDetail('${escAttr(s.id)}')"><b>${escHtml(s._title)}</b></div>`).join('')}</div>` : ''}
        ${words.length ? `<div class="card"><div class="lbl">Words</div><div style="display:flex;flex-wrap:wrap;gap:6px">${words.map(w => `<button class="chip-link" onclick="goToWord('${escAttr(w.word)}')">${escHtml(w.word)}</button>`).join('')}</div></div>` : ''}
        ${sents.length ? `<div class="card"><div class="lbl">Sentences</div>${sents.map(s => `<div class="sent-row" onclick="goToSentence('${escAttr(s.sentenceId)}')">${escHtml(s.plain)}</div>`).join('')}</div>` : ''}
        ${term && !scenes.length && !words.length && !sents.length ? '<div class="mini">No matches found.</div>' : ''}
      </div>
    `;
    const inp = document.getElementById('globalSearchIn');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  };

  function escAttr(s) { return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;'); }
  window.v2Refresh = function() { renderActiveTab(); if (activeSceneId) renderSceneDetail(); };
  window.v2RecordActivity = recordActivity;
  window.v2GetTabState = function() { return tabState; };
  window.v2GetActiveTab = function() { return activeTab; };

  document.addEventListener('DOMContentLoaded', () => {
    migrateToV2();
    switchTab('home', { skipHistory: true });
  });
})();
