// DragonMine v2 — Hybrid Media Store (Native files/media/ on Android + IndexedDB blob store in browser)
(function(global) {
  'use strict';

  const MEDIA_REF_RE = /^media:([0-9a-f]{64}\.(?:jpg|png|webp|gif))$/;
  const MEDIA_SCHEME_RE = /^[\s\u0000-\u001f\u180e\u200b-\u200d\ufeff]*m[\t\n\r]*e[\t\n\r]*d[\t\n\r]*i[\t\n\r]*a[\t\n\r]*:/i;
  const MEDIA_FILE_RE = /^dm_([0-9a-f]{64}\.(?:jpg|png|webp|gif))$/;
  const DATA_IMG_PREFIX_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i;
  const B64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;

  const IDB_NAME = 'dragonmine_media_v1';
  const IDB_VERSION = 1;
  const IDB_STORE = 'blobs';
  const CARDS_KEY = 'dragonmine_cards_v1';
  const CARDS_CORRUPT_BACKUP_KEY = 'dragonmine_cards_v1_corrupt_backup';
  const DRAFT_KEY = 'dragonmine_draft_v2';
  const DRAFT_CORRUPT_BACKUP_KEY = 'dragonmine_draft_v2_corrupt_backup';
  const MEDIA_REF_SCAN_RE = /media:([0-9a-f]{64}\.(?:jpg|png|webp|gif))/g;
  const GC_GRACE_MS = 60000;
  const MAX_DATA_URL_LEN = 11000000;
  const MAX_BYTES = 10000000;
  const MIME_TO_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };

  let _db = null;
  let _dbPromise = null;
  let _initPromise = null;
  let _migratingPromise = null;
  const _urlCache = new Map();
  const _sizeCache = new Map();
  const _hydratingRefs = new Map();

  function getHost() {
    if (typeof window !== 'undefined' && window) return window;
    return global;
  }

  function hasNative() {
    const h = getHost();
    return !!(h && h.AndroidBridge && typeof h.AndroidBridge.saveMedia === 'function');
  }

  function hasIndexedDb() {
    const idb = (typeof indexedDB !== 'undefined' && indexedDB) ? indexedDB : getHost().indexedDB;
    return !!(idb && typeof idb.open === 'function');
  }

  function isMediaRef(s) {
    return typeof s === 'string' && MEDIA_REF_RE.test(s);
  }

  function mediaNameFromRef(refOrName) {
    if (typeof refOrName !== 'string' || !refOrName) return '';
    const rm = MEDIA_REF_RE.exec(refOrName);
    if (rm) return rm[1];
    const fm = MEDIA_FILE_RE.exec(refOrName);
    if (fm) return fm[1];
    return '';
  }

  function isDataImageUrl(s) {
    return typeof s === 'string' && /^data:image\//i.test(s);
  }

  function parseDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl) {
      throw new Error('Empty image data URL');
    }
    if (dataUrl.length > MAX_DATA_URL_LEN) {
      throw new Error('Image data URL exceeds size limit');
    }
    const prefixMatch = DATA_IMG_PREFIX_RE.exec(dataUrl);
    if (!prefixMatch) {
      throw new Error('Unsupported image data URL format');
    }
    let sub = prefixMatch[1].toLowerCase();
    if (sub === 'jpg') sub = 'jpeg';
    const mime = 'image/' + sub;
    const ext = MIME_TO_EXT[mime];
    if (!ext) throw new Error('Unsupported image MIME type');
    const b64 = dataUrl.slice(prefixMatch[0].length);
    if (!b64 || !B64_BODY_RE.test(b64) || b64.length % 4 !== 0) {
      throw new Error('Invalid base64 image payload');
    }
    const eqIdx = b64.indexOf('=');
    if (eqIdx !== -1 && (eqIdx < b64.length - 2 || b64.slice(eqIdx) !== '='.repeat(b64.length - eqIdx))) {
      throw new Error('Invalid base64 image padding');
    }
    return {
      normalized: 'data:' + mime + ';base64,' + b64,
      mime: mime,
      ext: ext,
      b64: b64
    };
  }

  function sanitizeSizeBytes(val) {
    return (typeof val === 'number' && Number.isFinite(val) && val > 0) ? Math.floor(val) : 0;
  }

  function normalizeDataUrl(dataUrl) {
    try {
      return parseDataUrl(dataUrl).normalized;
    } catch (_) {
      return '';
    }
  }

  function resolveUrl(refOrUrl) {
    if (!refOrUrl || typeof refOrUrl !== 'string') return '';
    if (!isMediaRef(refOrUrl)) return MEDIA_SCHEME_RE.test(refOrUrl) ? '' : refOrUrl;
    if (hasNative()) {
      return 'https://appassets.local/media/dm_' + refOrUrl.slice(6);
    }
    if (_urlCache.has(refOrUrl)) {
      return _urlCache.get(refOrUrl);
    }
    if (hasIndexedDb()) {
      hydrateRef(refOrUrl);
    }
    return '';
  }

  function getSizeBytes(refOrUrl) {
    if (!refOrUrl || typeof refOrUrl !== 'string') return 0;
    if (!isMediaRef(refOrUrl)) return 0;
    if (_sizeCache.has(refOrUrl)) {
      const cached = sanitizeSizeBytes(_sizeCache.get(refOrUrl));
      if (cached > 0) return cached;
      _sizeCache.delete(refOrUrl);
    }
    if (hasNative()) {
      const h = getHost();
      if (h.AndroidBridge && typeof h.AndroidBridge.getMediaSize === 'function') {
        try {
          const sz = sanitizeSizeBytes(h.AndroidBridge.getMediaSize(refOrUrl));
          if (sz > 0) _sizeCache.set(refOrUrl, sz);
          return sz;
        } catch (_) {
          return 0;
        }
      }
    }
    return 0;
  }

  function openDb() {
    if (_db) return Promise.resolve(_db);
    if (_dbPromise) return _dbPromise;
    const idb = (typeof indexedDB !== 'undefined' && indexedDB) ? indexedDB : getHost().indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      return Promise.reject(new Error('IndexedDB unavailable'));
    }
    _dbPromise = new Promise(function(resolve, reject) {
      let req;
      try {
        req = idb.open(IDB_NAME, IDB_VERSION);
      } catch (e) {
        _dbPromise = null;
        reject(e);
        return;
      }
      req.onupgradeneeded = function() {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'name' });
        }
      };
      req.onsuccess = function() {
        const db = req.result;
        _db = db;
        db.onversionchange = function() {
          try { db.close(); } catch (_) {}
          if (_db === db) {
            _db = null;
            _dbPromise = null;
            _initPromise = null;
          }
        };
        db.onclose = function() {
          if (_db === db) {
            _db = null;
            _dbPromise = null;
            _initPromise = null;
          }
        };
        resolve(db);
      };
      req.onerror = function() {
        _dbPromise = null;
        reject(req.error || new Error('Failed to open media database'));
      };
      req.onblocked = function() {
        _dbPromise = null;
        reject(new Error('Media database blocked'));
      };
    });
    return _dbPromise;
  }

  function idbGet(db, name) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(name);
      req.onsuccess = function() { resolve(req.result || null); };
      req.onerror = function() { reject(req.error || new Error('Failed to read media')); };
    });
  }

  function idbPut(db, rec) {
    return new Promise(function(resolve, reject) {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rec);
      tx.oncomplete = function() { resolve(rec); };
      tx.onerror = function() { reject(tx.error || new Error('Failed to store media')); };
      tx.onabort = function() { reject(tx.error || new Error('Media write aborted')); };
    });
  }

  function base64ToBytes(b64) {
    const h = getHost();
    const atobFn = typeof atob === 'function' ? atob : h.atob;
    if (typeof atobFn !== 'function') throw new Error('atob unavailable');
    const bin = atobFn(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function sha256Hex(bytes) {
    const h = getHost();
    const c = (typeof crypto !== 'undefined' && crypto) ? crypto : h.crypto;
    if (!c || !c.subtle || typeof c.subtle.digest !== 'function') {
      throw new Error('crypto.subtle unavailable');
    }
    const digest = await c.subtle.digest('SHA-256', bytes);
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function blobToDataUrl(blob) {
    return new Promise(function(resolve, reject) {
      const h = getHost();
      const FR = typeof FileReader !== 'undefined' ? FileReader : h.FileReader;
      if (typeof FR !== 'function') {
        reject(new Error('FileReader unavailable'));
        return;
      }
      const reader = new FR();
      reader.onload = function() { resolve(String(reader.result || '')); };
      reader.onerror = function() { reject(reader.error || new Error('Failed to read blob')); };
      reader.readAsDataURL(blob);
    });
  }

  function getUrlApi() {
    const h = getHost();
    return (typeof URL !== 'undefined' && URL && typeof URL.createObjectURL === 'function')
      ? URL
      : (h.URL || null);
  }

  function cacheBlobUrl(ref, blob, sizeBytes) {
    const sz = sanitizeSizeBytes(sizeBytes) || sanitizeSizeBytes(blob && blob.size);
    if (sz > 0) _sizeCache.set(ref, sz);
    if (!_urlCache.has(ref) && blob) {
      const urlApi = getUrlApi();
      if (urlApi && typeof urlApi.createObjectURL === 'function') {
        _urlCache.set(ref, urlApi.createObjectURL(blob));
      }
    }
    return _urlCache.get(ref) || '';
  }

  function collectCorruptBackupRefs(targetSet) {
    var refs = targetSet || new Set();
    var ls = (typeof localStorage !== 'undefined' && localStorage) ? localStorage : getHost().localStorage;
    if (!ls || typeof ls.getItem !== 'function') return refs;
    var keys = [CARDS_CORRUPT_BACKUP_KEY, DRAFT_CORRUPT_BACKUP_KEY];
    for (var i = 0; i < keys.length; i++) {
      try {
        var raw = ls.getItem(keys[i]);
        if (typeof raw !== 'string' || !raw) continue;
        MEDIA_REF_SCAN_RE.lastIndex = 0;
        var m;
        while ((m = MEDIA_REF_SCAN_RE.exec(raw)) !== null) {
          refs.add('media:' + m[1]);
        }
      } catch (e) {}
    }
    return refs;
  }

  function collectRefsFromStorage() {
    const refs = new Set();
    const ls = (typeof localStorage !== 'undefined' && localStorage) ? localStorage : getHost().localStorage;
    if (!ls || typeof ls.getItem !== 'function') return refs;
    try {
      const rawCards = ls.getItem(CARDS_KEY);
      if (rawCards) {
        const cards = JSON.parse(rawCards);
        if (Array.isArray(cards)) {
          for (let i = 0; i < cards.length; i++) {
            const c = cards[i];
            if (!c || typeof c !== 'object') continue;
            if (isMediaRef(c.image)) refs.add(c.image);
            if (isMediaRef(c.backImage)) refs.add(c.backImage);
          }
        }
      }
    } catch (_) {}
    try {
      const rawDraft = ls.getItem(DRAFT_KEY);
      if (rawDraft) {
        const d = JSON.parse(rawDraft);
        if (d && typeof d === 'object') {
          if (isMediaRef(d.image)) refs.add(d.image);
          if (isMediaRef(d.backImage)) refs.add(d.backImage);
        }
      }
    } catch (_) {}
    collectCorruptBackupRefs(refs);
    return refs;
  }

  function init() {
    if (_initPromise) return _initPromise;
    if (hasNative()) {
      _initPromise = Promise.resolve();
      return _initPromise;
    }
    _initPromise = (async function() {
      const db = await openDb();
      const refs = collectRefsFromStorage();
      for (const ref of refs) {
        if (_urlCache.has(ref)) continue;
        try {
          const name = mediaNameFromRef(ref);
          const rec = await idbGet(db, name);
          if (rec && rec.blob) {
            cacheBlobUrl(ref, rec.blob, rec.sizeBytes);
          }
        } catch (_) {}
      }
    })();
    _initPromise.catch(function() {
      _initPromise = null;
    });
    return _initPromise;
  }

  function hydrateRef(ref) {
    if (!isMediaRef(ref) || hasNative()) return Promise.resolve(resolveUrl(ref));
    if (_urlCache.has(ref)) return Promise.resolve(_urlCache.get(ref));
    if (_hydratingRefs.has(ref)) return _hydratingRefs.get(ref);
    const p = openDb().then(function(db) {
      return idbGet(db, mediaNameFromRef(ref));
    }).then(function(rec) {
      if (rec && rec.blob) {
        return cacheBlobUrl(ref, rec.blob, rec.sizeBytes);
      }
      return '';
    }).then(function(url) {
      _hydratingRefs.delete(ref);
      return url;
    }, function() {
      _hydratingRefs.delete(ref);
      return '';
    });
    _hydratingRefs.set(ref, p);
    return p;
  }

  async function putDataUrl(dataUrl) {
    const parsed = parseDataUrl(dataUrl);
    if (hasNative()) {
      const h = getHost();
      const raw = h.AndroidBridge.saveMedia(parsed.normalized);
      let obj = null;
      try {
        obj = JSON.parse(raw);
      } catch (_) {
        throw new Error('Invalid response from native saveMedia');
      }
      if (!obj || obj.error || !isMediaRef(obj.ref)) {
        throw new Error((obj && obj.error) ? String(obj.error) : 'Native saveMedia failed');
      }
      const sizeBytes = sanitizeSizeBytes(obj.sizeBytes);
      if (sizeBytes > 0) _sizeCache.set(obj.ref, sizeBytes);
      return {
        ref: obj.ref,
        url: resolveUrl(obj.ref),
        sizeBytes: sizeBytes
      };
    }

    const bytes = base64ToBytes(parsed.b64);
    if (bytes.byteLength < 1 || bytes.byteLength > MAX_BYTES) {
      throw new Error('Image byte size out of bounds');
    }
    const hex = await sha256Hex(bytes);
    const name = hex + '.' + parsed.ext;
    const ref = 'media:' + name;
    const h = getHost();
    const BlobCtor = typeof Blob !== 'undefined' ? Blob : h.Blob;
    if (typeof BlobCtor !== 'function') throw new Error('Blob unavailable');
    const blob = new BlobCtor([bytes], { type: parsed.mime });
    const db = await openDb();
    await idbPut(db, {
      name: name,
      blob: blob,
      sizeBytes: blob.size,
      updatedAt: Date.now()
    });
    const url = cacheBlobUrl(ref, blob, blob.size);
    return {
      ref: ref,
      url: url,
      sizeBytes: blob.size
    };
  }

  function sanitizeResolvedDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl || dataUrl === 'data:') return '';
    if (/^data:[^,]*,(?:)$/i.test(dataUrl)) return '';
    return dataUrl;
  }

  async function resolveDataUrl(refOrUrl) {
    if (!refOrUrl || typeof refOrUrl !== 'string') return '';
    if (!isMediaRef(refOrUrl)) return MEDIA_SCHEME_RE.test(refOrUrl) ? '' : refOrUrl;
    if (hasNative()) {
      const h = getHost();
      const fetchFn = typeof fetch === 'function' ? fetch : h.fetch;
      if (typeof fetchFn !== 'function') throw new Error('fetch unavailable');
      const res = await fetchFn(resolveUrl(refOrUrl));
      if (!res.ok) return '';
      const blob = await res.blob();
      if (!blob || blob.size === 0) return '';
      return sanitizeResolvedDataUrl(await blobToDataUrl(blob));
    }
    try {
      const db = await openDb();
      const rec = await idbGet(db, mediaNameFromRef(refOrUrl));
      if (rec && rec.blob && rec.blob.size !== 0) {
        return sanitizeResolvedDataUrl(await blobToDataUrl(rec.blob));
      }
    } catch (_) {}
    return '';
  }

  async function gc(liveRefSet) {
    let isRealSet = false;
    let isArr = false;
    if (liveRefSet && typeof liveRefSet === 'object') {
      try {
        Set.prototype.has.call(liveRefSet, undefined);
        isRealSet = true;
      } catch (_) {}
      if (!isRealSet) {
        try {
          isArr = Array.isArray(liveRefSet);
        } catch (_) {
          return 0;
        }
      }
    }
    if (!isArr && !isRealSet) return 0;
    const keepRefs = [];
    const keepNames = new Set();
    const collect = raw => {
      const name = mediaNameFromRef(raw);
      if (!name || keepNames.has(name)) return;
      keepNames.add(name);
      keepRefs.push('media:' + name);
    };
    try {
      if (isRealSet) {
        if (typeof liveRefSet[Symbol.iterator] !== 'function') return 0;
        Set.prototype.forEach.call(liveRefSet, collect);
      } else {
        for (let i = 0; i < liveRefSet.length; i++) {
          collect(liveRefSet[i]);
        }
      }
    } catch (_) {
      return 0;
    }
    var backupRefs = collectCorruptBackupRefs();
    backupRefs.forEach(function(bRef) {
      collect(bRef);
    });
    if (hasNative()) {
      const h = getHost();
      if (!h.AndroidBridge || typeof h.AndroidBridge.pruneUnusedMedia !== 'function') return 0;
      try {
        const rawDeleted = h.AndroidBridge.pruneUnusedMedia(JSON.stringify(keepRefs));
        const deleted = (typeof rawDeleted === 'number' && Number.isFinite(rawDeleted) && rawDeleted > 0) ? Math.floor(rawDeleted) : 0;
        if (deleted > 0) {
          for (const key of Array.from(_sizeCache.keys())) {
            const kName = mediaNameFromRef(key);
            if (!kName || !keepNames.has(kName)) _sizeCache.delete(key);
          }
        }
        return deleted;
      } catch (_) {
        return 0;
      }
    }
    const db = await openDb();
    const deletedNames = [];
    await new Promise(function(resolve, reject) {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const now = Date.now();
      const req = store.openCursor();
      req.onsuccess = function() {
        const cursor = req.result;
        if (!cursor) return;
        const rec = cursor.value;
        const name = rec && typeof rec.name === 'string' ? rec.name : '';
        const updatedAt = rec ? (Number(rec.updatedAt) || 0) : 0;
        if (name && !keepNames.has(name) && (now - updatedAt > GC_GRACE_MS)) {
          deletedNames.push(name);
          cursor.delete();
        }
        cursor.continue();
      };
      req.onerror = function() { reject(req.error || new Error('Media GC cursor error')); };
      tx.oncomplete = function() { resolve(); };
      tx.onerror = function() { reject(tx.error || new Error('Media GC transaction failed')); };
      tx.onabort = function() { reject(tx.error || new Error('Media GC aborted')); };
    });
    const urlApi = getUrlApi();
    for (let i = 0; i < deletedNames.length; i++) {
      const ref = 'media:' + deletedNames[i];
      if (_urlCache.has(ref)) {
        const objUrl = _urlCache.get(ref);
        _urlCache.delete(ref);
        if (urlApi && typeof urlApi.revokeObjectURL === 'function') {
          try { urlApi.revokeObjectURL(objUrl); } catch (_) {}
        }
      }
      _sizeCache.delete(ref);
    }
    return deletedNames.length;
  }

  async function ingestCardImages(record, putCache) {
    if (!record || typeof record !== 'object') return { changed: false, failed: 0 };
    const origImg = record.image;
    const origBack = record.backImage;
    const imgIsData = isDataImageUrl(origImg);
    const backIsData = isDataImageUrl(origBack);
    if (!imgIsData && !backIsData) return { changed: false, failed: 0 };

    const cache = putCache || new Map();
    let nextImg = origImg;
    let nextBack = origBack;
    let failed = 0;

    async function storeOne(rawVal) {
      const key = normalizeDataUrl(rawVal) || rawVal;
      if (cache.has(key)) return cache.get(key);
      const saved = await putDataUrl(rawVal);
      if (!saved || !isMediaRef(saved.ref)) throw new Error('Invalid saved media ref');
      cache.set(key, saved.ref);
      return saved.ref;
    }

    if (imgIsData) {
      try {
        nextImg = await storeOne(origImg);
      } catch (_) {
        failed++;
      }
    }
    if (backIsData) {
      if (imgIsData && origBack === origImg && isMediaRef(nextImg)) {
        nextBack = nextImg;
      } else {
        try {
          nextBack = await storeOne(origBack);
        } catch (_) {
          failed++;
        }
      }
    }

    if (failed > 0) {
      return { changed: false, failed: failed };
    }
    let changed = false;
    if (imgIsData && nextImg !== origImg) {
      record.image = nextImg;
      changed = true;
    }
    if (backIsData && nextBack !== origBack) {
      record.backImage = nextBack;
      changed = true;
    }
    return { changed: changed, failed: 0 };
  }

  function migrateLocalStorage(loadCardsFn, saveCardsFn) {
    if (_migratingPromise) return _migratingPromise;
    _migratingPromise = (async function() {
      const ls = (typeof localStorage !== 'undefined' && localStorage) ? localStorage : getHost().localStorage;
      const readCards = typeof loadCardsFn === 'function'
        ? loadCardsFn
        : function() {
            try { return ls ? JSON.parse(ls.getItem(CARDS_KEY) || '[]') : []; } catch (_) { return []; }
          };
      const writeCards = typeof saveCardsFn === 'function'
        ? saveCardsFn
        : function(list) {
            try { if (ls) { ls.setItem(CARDS_KEY, JSON.stringify(list)); return true; } } catch (_) {}
            return false;
          };

      let migratedCount = 0;
      let failedCount = 0;
      let draftReplacement = null;
      const putCache = new Map();

      // 1. Migrate dragonmine_cards_v1 (re-reading before write to avoid clobbering concurrent edits)
      const snapshot = readCards();
      if (Array.isArray(snapshot) && snapshot.length) {
        const replacements = new Map();
        for (let i = 0; i < snapshot.length; i++) {
          const c = snapshot[i];
          if (!c || typeof c !== 'object' || !c.id) continue;
          const origImg = c.image;
          const origBack = c.backImage;
          if (!isDataImageUrl(origImg) && !isDataImageUrl(origBack)) continue;
          const clone = { image: origImg, backImage: origBack };
          const res = await ingestCardImages(clone, putCache);
          if (res.failed > 0) {
            failedCount += res.failed;
          } else if (res.changed) {
            replacements.set(c.id, {
              origImg: origImg,
              origBack: origBack,
              nextImg: clone.image,
              nextBack: clone.backImage
            });
          }
        }
        if (replacements.size > 0) {
          const latest = readCards();
          if (Array.isArray(latest)) {
            let anyChanged = false;
            let batchMigrated = 0;
            for (let i = 0; i < latest.length; i++) {
              const c = latest[i];
              if (!c || typeof c !== 'object' || !replacements.has(c.id)) continue;
              const r = replacements.get(c.id);
              if (c.image === r.origImg && c.backImage === r.origBack) {
                c.image = r.nextImg;
                c.backImage = r.nextBack;
                anyChanged = true;
                batchMigrated++;
              }
            }
            if (anyChanged) {
              let savedOk = false;
              try { savedOk = writeCards(latest) !== false; } catch (_) { savedOk = false; }
              if (savedOk) migratedCount += batchMigrated;
              else failedCount += batchMigrated;
            }
          } else {
            failedCount += replacements.size;
          }
        }
      }

      // 2. Migrate dragonmine_draft_v2 (re-reading before write to avoid clobbering concurrent edits)
      if (ls && typeof ls.getItem === 'function') {
        try {
          const rawDraft = ls.getItem(DRAFT_KEY);
          if (rawDraft) {
            const d = JSON.parse(rawDraft);
            if (d && typeof d === 'object' && (isDataImageUrl(d.image) || isDataImageUrl(d.backImage))) {
              const origImg = d.image;
              const origBack = d.backImage;
              const clone = { image: origImg, backImage: origBack };
              const res = await ingestCardImages(clone, putCache);
              if (res.failed > 0) {
                failedCount += res.failed;
              } else if (res.changed) {
                const latestRaw = ls.getItem(DRAFT_KEY);
                if (latestRaw) {
                  const latestDraft = JSON.parse(latestRaw);
                  if (latestDraft && typeof latestDraft === 'object' && (latestDraft.image || '') === (origImg || '') && (latestDraft.backImage || '') === (origBack || '')) {
                    latestDraft.image = clone.image || '';
                    latestDraft.backImage = clone.backImage || '';
                    try {
                      ls.setItem(DRAFT_KEY, JSON.stringify(latestDraft));
                      migratedCount++;
                      draftReplacement = {
                        origImg: origImg || '',
                        origBack: origBack || '',
                        nextImg: clone.image || '',
                        nextBack: clone.backImage || ''
                      };
                    } catch (_) {
                      failedCount++;
                    }
                  }
                }
              }
            }
          }
        } catch (_) {}
      }

      return { migratedCount: migratedCount, failedCount: failedCount, draftReplacement: draftReplacement };
    })();
    const clearMigrating = function() {
      _migratingPromise = null;
    };
    _migratingPromise.then(clearMigrating, clearMigrating);
    return _migratingPromise;
  }

  global.DM_MEDIA = {
    MEDIA_REF_RE: MEDIA_REF_RE,
    IDB_NAME: IDB_NAME,
    IDB_STORE: IDB_STORE,
    GC_GRACE_MS: GC_GRACE_MS,
    isMediaRef: isMediaRef,
    mediaNameFromRef: mediaNameFromRef,
    isDataImageUrl: isDataImageUrl,
    normalizeDataUrl: normalizeDataUrl,
    hasNative: hasNative,
    init: init,
    hydrateRef: hydrateRef,
    putDataUrl: putDataUrl,
    resolveUrl: resolveUrl,
    getSizeBytes: getSizeBytes,
    resolveDataUrl: resolveDataUrl,
    ingestCardImages: ingestCardImages,
    migrateLocalStorage: migrateLocalStorage,
    gc: gc
  };
})(typeof window !== 'undefined' ? window : globalThis);
