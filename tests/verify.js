'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WWW = path.join(ROOT, 'assets', 'www');
const SRC = path.join(ROOT, 'src', 'com', 'nara', 'dragonmine', 'v2');
const SDK = process.env.ANDROID_HOME || '/opt/android-sdk';
const AAPT2 = path.join(SDK, 'build-tools', '35.0.0', 'aapt2');
const D8 = path.join(SDK, 'cmdline-tools', 'latest', 'bin', 'd8');
const ANDROID_JAR = path.join(SDK, 'platforms', 'android-34', 'android.jar');

const JS_FILES = ['dm-icons.js', 'dm-media.js', 'dm-batch.js', 'dm-freq.js', 'dm-reader.js', 'v2-store.js', 'v2-words.js', 'v2-shell.js', 'shot-editor.js', 'ocr-helper.js', 'pinyin_dict.js'];
const JAVA_FILES = [
  'ApkgBuilder.java',
  'ApkgFileProvider.java',
  'DragonWidget4x1Provider.java',
  'DragonWidget4x2Provider.java',
  'MainActivity.java',
  'ReminderReceiver.java',
  'WidgetState.java',
];

let passed = 0;
const asyncPending = [];
function test(name, fn) {
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      asyncPending.push(
        res.then(() => {
          passed++;
          console.log('  PASS:', name);
        }, err => {
          console.error('  FAIL:', name);
          console.error('   ', err && err.stack ? err.stack : err);
          process.exitCode = 1;
        })
      );
      return;
    }
    passed++;
    console.log('  PASS:', name);
  } catch (err) {
    console.error('  FAIL:', name);
    console.error('   ', err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

console.log('=== DragonMine v2 Verification Suite (v2.0-m2) ===');

test('All standalone JS files pass node --check (and v2-m1.js removed)', () => {
  assert(!fs.existsSync(path.join(WWW, 'v2-m1.js')), 'legacy v2-m1.js must be removed');
  for (const f of JS_FILES) {
    execFileSync('node', ['--check', path.join(WWW, f)], { stdio: 'pipe' });
  }
});

test('Inline <script> blocks in index.html and migrate.html pass node --check', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm2_inline_'));
  try {
    for (const htmlFile of ['index.html', 'migrate.html']) {
      const html = fs.readFileSync(path.join(WWW, htmlFile), 'utf8');
      const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      let idx = 0;
      while ((match = re.exec(html)) !== null) {
        const body = match[1].trim();
        if (!body) continue;
        const tmpJs = path.join(tmpDir, `${htmlFile}.${idx++}.js`);
        fs.writeFileSync(tmpJs, body, 'utf8');
        execFileSync('node', ['--check', tmpJs], { stdio: 'pipe' });
      }
      assert(idx > 0, `expected at least one inline script in ${htmlFile}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Full Android build (aapt2 + javac + d8) succeeds cleanly', () => {
  assert(fs.existsSync(AAPT2), `aapt2 not found at ${AAPT2}`);
  assert(fs.existsSync(D8), `d8 not found at ${D8}`);
  assert(fs.existsSync(ANDROID_JAR), `android.jar not found at ${ANDROID_JAR}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm2_build_'));
  try {
    const compiledDir = path.join(tmpDir, 'compiled');
    const genDir = path.join(tmpDir, 'gen');
    const classesDir = path.join(tmpDir, 'classes');
    const dexDir = path.join(tmpDir, 'dex');
    for (const d of [compiledDir, genDir, classesDir, dexDir]) fs.mkdirSync(d, { recursive: true });

    const flatZip = path.join(compiledDir, 'res.zip');
    execFileSync(AAPT2, ['compile', '--dir', path.join(ROOT, 'res'), '-o', flatZip], { stdio: 'pipe' });

    const linkedApk = path.join(tmpDir, 'linked.apk');
    execFileSync(AAPT2, [
      'link',
      '-o', linkedApk,
      '-I', ANDROID_JAR,
      '-A', path.join(ROOT, 'assets'),
      '--manifest', path.join(ROOT, 'AndroidManifest.xml'),
      '--java', genDir,
      flatZip,
    ], { stdio: 'pipe' });

    const rJava = path.join(genDir, 'com', 'nara', 'dragonmine', 'v2', 'R.java');
    assert(fs.existsSync(rJava), 'aapt2 did not generate R.java');

    const javaPaths = [rJava, ...JAVA_FILES.map(f => path.join(SRC, f))];
    execFileSync('javac', [
      '-encoding', 'UTF-8',
      '--release', '11',
      '-cp', ANDROID_JAR,
      '-d', classesDir,
      ...javaPaths,
    ], { stdio: 'pipe' });

    const classFiles = [];
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.class')) classFiles.push(full);
      }
    })(classesDir);
    assert(classFiles.length > 0, 'no .class files compiled');

    execFileSync(D8, ['--lib', ANDROID_JAR, '--min-api', '23', '--output', dexDir, ...classFiles], { stdio: 'pipe' });
    const dexPath = path.join(dexDir, 'classes.dex');
    assert(fs.existsSync(dexPath) && fs.statSync(dexPath).size > 0, 'd8 did not emit classes.dex');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Hygiene: no keystores, APKs, zips, or PNG screenshots inside repo (outside res/)', () => {
  const forbidden = /\.(jks|keystore|p12|pem|apk|aab|idsig|zip)$/i;
  const imageRe = /\.(png|jpe?g|webp)$/i;
  const found = [];
  const strayImages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const rel = path.relative(ROOT, full).replace(/\\/g, '/');
        if (forbidden.test(entry.name)) found.push(rel);
        if (imageRe.test(entry.name) && !rel.startsWith('res/') && rel !== 'assets/www/dragon_bg.jpg') {
          strayImages.push(rel);
        }
      }
    }
  })(ROOT);
  assert.strictEqual(found.length, 0, 'forbidden artifacts found in repo: ' + found.join(', '));
  assert.strictEqual(strayImages.length, 0, 'stray image files found in repo: ' + strayImages.join(', '));
});

test('AndroidManifest.xml, MainActivity, ApkgFileProvider, and ApkgBuilder invariants', () => {
  const manifest = fs.readFileSync(path.join(ROOT, 'AndroidManifest.xml'), 'utf8');
  assert(manifest.includes('package="com.nara.dragonmine.v2"'), 'manifest package mismatch');
  assert(manifest.includes('android:versionCode="21"'), 'manifest versionCode mismatch');
  assert(manifest.includes('android:versionName="2.0-m2"'), 'manifest versionName mismatch');
  assert(manifest.includes('android:allowBackup="false"'), 'allowBackup must be false');
  assert(manifest.includes('android:authorities="com.nara.dragonmine.v2.files"'), 'provider authority mismatch');
  assert(/android:name="\.ReminderReceiver"\s+android:exported="false"/.test(manifest), 'ReminderReceiver must be exported=false');

  const mainJava = fs.readFileSync(path.join(SRC, 'MainActivity.java'), 'utf8');
  assert(!/@Override\s+public\s+boolean\s+shouldOverrideUrlLoading\s*\(\s*WebView\s+\w+\s*,\s*WebResourceRequest/.test(mainJava),
    'must omit @Override above shouldOverrideUrlLoading(WebView, WebResourceRequest) for android-23');
  assert(mainJava.includes('view.clearHistory()'), 'MainActivity must clear history on APP_URL load');
  assert(!mainJava.includes('webView.canGoBack()'), 'MainActivity onBackPressed must not goBack into migrate.html');
  for (const tok of [
    'https://appassets.local/www/index.html',
    'file:///android_asset/www/migrate.html',
    'fileMigrated_v116',
    'pendingMigrationJson',
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'exportBackupJson',
    'font/woff2',
    '.woff2',
  ]) {
    assert(mainJava.includes(tok), `MainActivity.java missing ${tok}`);
  }

  const providerJava = fs.readFileSync(path.join(SRC, 'ApkgFileProvider.java'), 'utf8');
  assert(providerJava.includes('AUTHORITY = "com.nara.dragonmine.v2.files"'), 'ApkgFileProvider AUTHORITY mismatch');
  assert(providerJava.includes('DragonMine_[A-Za-z0-9_-]+\\\\.(?:apkg|json)'), 'ApkgFileProvider filename regex mismatch');

  const apkgJava = fs.readFileSync(path.join(SRC, 'ApkgBuilder.java'), 'utf8');
  assert(apkgJava.includes('com.nara.dragonmine/'), 'ApkgBuilder must preserve v1 GUID namespace');
  assert(apkgJava.includes('guid text not null unique'), 'notes.guid must be unique');
  for (const fld of ['Text', 'Image', 'Pinyin', 'Meaning', 'HMM', 'TTS', 'BackImage', 'TargetWord', 'WordTTS', 'BackContext']) {
    assert(apkgJava.includes(`"${fld}"`), `ApkgBuilder Cloze schema missing field ${fld}`);
  }
});

test('index.html asset refs exist, no speakLine/blurBox bugs, static HTML IDs unique', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  assert(!html.includes('v2-m1.js'), 'index.html must not reference v2-m1.js');
  const scriptSrcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/gi)].map(m => m[1]);
  assert(scriptSrcs.length > 0, 'expected external script tags in index.html');
  for (const src of scriptSrcs) {
    if (/^https?:|^data:/i.test(src)) continue;
    assert(fs.existsSync(path.join(WWW, src)), `missing asset referenced by index.html: ${src}`);
  }
  const linkHrefs = [...html.matchAll(/<link[^>]+href="([^"]+)"/gi)].map(m => m[1]);
  assert(linkHrefs.includes('dm-theme.css'), 'index.html must load dm-theme.css');
  for (const href of linkHrefs) {
    if (/^https?:|^data:/i.test(href)) continue;
    assert(fs.existsSync(path.join(WWW, href)), `missing stylesheet referenced by index.html: ${href}`);
  }
  const themeCss = fs.readFileSync(path.join(WWW, 'dm-theme.css'), 'utf8');
  const cssUrls = [...themeCss.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)].map(m => m[1]);
  assert(cssUrls.length >= 4, 'expected 4 offline font url() declarations (latin + latin-ext) in dm-theme.css');
  for (const u of cssUrls) {
    assert(!/^https?:|^data:/i.test(u), `dm-theme.css must not use external url(): ${u}`);
    const assetPath = path.join(WWW, u);
    assert(fs.existsSync(assetPath) && fs.statSync(assetPath).size > 0, `missing or empty CSS asset: ${u}`);
  }
  assert(html.includes('<meta name="color-scheme" content="light">'), 'index.html must declare light color-scheme default');

  const shotJs = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  assert(!shotJs.includes('blurBox('), 'shot-editor.js must not call undefined blurBox()');
  const shellJs = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const wordsJs = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  assert(!shellJs.includes('speakLine(') && !wordsJs.includes('speakLine('), 'must not call undefined speakLine()');

  const staticHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const ids = [...staticHtml.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const seen = new Set();
  const dups = [];
  for (const id of ids) {
    if (seen.has(id)) dups.push(id);
    seen.add(id);
  }
  assert.strictEqual(dups.length, 0, 'duplicate HTML IDs in index.html: ' + dups.join(', '));
});

test('UI files contain zero cartoon emoji slop', () => {
  const uiFiles = ['index.html', 'dm-theme.css', 'dm-icons.js', 'dm-media.js', 'dm-batch.js', 'dm-freq.js', 'dm-reader.js', 'v2-shell.js', 'v2-words.js', 'shot-editor.js'];
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]|&#x1F[0-9A-Fa-f]+;/gu;
  const hits = [];
  for (const f of uiFiles) {
    const src = fs.readFileSync(path.join(WWW, f), 'utf8');
    const found = src.match(emojiRe);
    if (found) hits.push(`${f}: ${[...new Set(found)].join(' ')}`);
  }
  assert.strictEqual(hits.length, 0, 'emoji characters/entities found in UI files -> ' + hits.join('; '));
});

test('ocr-helper.js registers window.runDragonOcr in Node VM', () => {
  const src = fs.readFileSync(path.join(WWW, 'ocr-helper.js'), 'utf8');
  const sandbox = { window: { location: { href: 'https://appassets.local/www/index.html' } }, URL, console };
  sandbox.self = sandbox.window;
  vm.runInNewContext(src, sandbox, { filename: 'ocr-helper.js' });
  assert.strictEqual(typeof sandbox.window.runDragonOcr, 'function', 'window.runDragonOcr should be a function');
});

test('v2-store.js unit tests: migration v3, Pinyin search, duplicates, merge/unmerge round-trip', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mem = new Map();
  const ls = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k)
  };
  const cardsData = [
    {
      id: 'sc_1',
      createdAt: 1730000000000,
      exported: false,
      meaning: "Don't rush",
      sentences: [
        { id: 's_1', plain: '先别着急！', pinyin: 'xiān bié zháo jí', targetWord: '先别 着急', ankiCloze: '{{c1::先别}}{{c2::着急}}' }
      ]
    },
    {
      id: 'sc_2',
      createdAt: 1730086400000,
      exported: true,
      meaning: 'Worried (OCR typo)',
      sentences: [
        { id: 's_2', plain: '我很着争。', pinyin: 'wǒ hěn zháo jí', targetWord: '着争', ankiCloze: '{{c1::着争}}' }
      ]
    },
    {
      id: 'sc_3',
      createdAt: 1730172800000,
      exported: false,
      meaning: 'Green tea',
      sentences: [
        { id: 's_3', plain: '绿茶好喝', pinyin: 'lǜ chá hǎo hē', targetWord: '绿茶', ankiCloze: '{{c1::绿茶}}' }
      ]
    }
  ];
  ls.setItem('dragonmine_cards_v1', JSON.stringify(cardsData));
  ls.setItem('dragonmine_meta_v2', JSON.stringify({
    schemaVersion: 2,
    sceneMeta: { sc_1: { title: "Don't rush", notes: 'ch1', archived: false, localOnly: false } },
    activity: []
  }));

  const dictPy = { '先别': 'xiān bié', '着急': 'zháo jí', '着争': 'zháo jí', '绿茶': 'lǜ chá', '绿': 'lǜ' };
  const sandbox = {
    window: null,
    localStorage: ls,
    console,
    Date,
    loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
    saveCards: c => { ls.setItem('dragonmine_cards_v1', JSON.stringify(c)); return true; },
    autoPinyin: t => dictPy[t] || '',
    colorPinyinHtml: p => p,
    escHtml: s => String(s || ''),
    toast: () => {},
    freshId: () => 'id_' + Math.random().toString(36).slice(2, 8),
  };
  sandbox.window = sandbox;
  vm.runInNewContext(storeSrc, sandbox, { filename: 'v2-store.js' });
  const DM2 = sandbox.DM2;

  const migrated = DM2.migrateToV2();
  assert.strictEqual(migrated.schemaVersion, 5, 'schemaVersion should upgrade from 2 to 5');
  assert.strictEqual(typeof migrated.wordMeta, 'object');
  assert(Array.isArray(migrated.collections));

  // Pinyin normalization & matching
  assert(DM2.matchesPinyinQuery('zháo jí', 'zháo jí'), 'tone-marked match failed');
  assert(DM2.matchesPinyinQuery('zháo jí', 'zhao ji'), 'ASCII spaced match failed');
  assert(DM2.matchesPinyinQuery('zháo jí', 'zhaoji'), 'ASCII compact match failed');
  assert(DM2.matchesPinyinQuery('zháo jí', 'zhao2ji2'), 'tone-numbered match failed');
  assert(DM2.matchesPinyinQuery('lǜ chá', 'lv cha'), 'v->u match failed');
  assert(!DM2.matchesPinyinQuery('zháo jí', 'māo'), 'negative pinyin match failed');

  // Word index splits multi-blank targetWord
  const words = DM2.getWordsIndex();
  const hws = words.map(w => w.headword);
  assert(hws.includes('先别') && hws.includes('着急') && hws.includes('着争') && hws.includes('绿茶'),
    'missing extracted words: ' + hws.join(', '));
  const zj = words.find(w => w.headword === '着急');
  assert.strictEqual(zj.encounterCount, 1);

  // Duplicate detection finds same-pinyin pair (着急 / 着争)
  const dups = DM2.detectWordDuplicates(words);
  assert(dups.pairs.some(p => (p.a === '着急' && p.b === '着争') || (p.a === '着争' && p.b === '着急')),
    'expected duplicate pair 着急 <-> 着争');

  // Collections & merge/unmerge round-trip
  const col = DM2.createCollection('Boss Fight');
  DM2.setWordMeta('着争', { notes: 'OCR typo note', status: 'learning' });
  DM2.toggleCollectionItem(col.id, 'word', '着争');

  const mRes = DM2.mergeWords('着急', '着争');
  assert(mRes.ok, 'mergeWords failed');
  let afterMerge = DM2.getWordsIndex();
  const merged = afterMerge.find(w => w.headword === '着急');
  assert(merged, 'target missing after merge');
  assert.strictEqual(merged.encounterCount, 2, 'merged encounterCount should combine to 2');
  assert.strictEqual(merged.status, 'learning', 'should retain higher familiarity status');
  assert(merged.notes.includes('OCR typo note'), 'should merge notes');
  assert(merged.aliases.includes('着争'), 'should record alias');
  assert(merged.collectionIds.includes(col.id), 'should migrate collection membership');
  assert(!afterMerge.some(w => w.headword === '着争'), 'source should be folded into target');

  const uRes = DM2.unmergeWord('着急', '着争');
  assert(uRes.ok, 'unmergeWord failed');
  let afterUnmerge = DM2.getWordsIndex();
  const restored = afterUnmerge.find(w => w.headword === '着争');
  assert(restored, 'alias should reappear after unmerge');
  assert.strictEqual(restored.encounterCount, 1);
  assert.strictEqual(restored.status, 'learning', 'status snapshot should be restored');
  assert(restored.notes.includes('OCR typo note'), 'notes snapshot should be restored');
  assert(restored.collectionIds.includes(col.id), 'collection membership snapshot should be restored');

  // Preserves user-authored wordMeta even when scene is archived
  DM2.setSceneMeta('sc_3', { archived: true });
  DM2.setWordMeta('绿茶', { notes: 'keep me', status: 'familiar' });
  const afterArchive = DM2.getWordsIndex();
  const tea = afterArchive.find(w => w.headword === '绿茶');
  assert(tea, 'word with user metadata must not be silently dropped when scene archived');
  assert.strictEqual(tea.encounterCount, 0);
  assert.strictEqual(tea.archivedEncounterCount, 1);
});

test('index.html parseBackupPayload validates v1 and v2 (including localOnly un-clozed scenes)', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const m = html.match(/function ensureSentenceIds[\s\S]*?function freshId/);
  const m2 = html.match(/function cleanCardMarkup[\s\S]*?function importBackupJson/);
  assert(m && m2, 'could not locate backup validator functions in index.html');
  const sandbox = { escHtml: s => String(s || '') };
  sandbox.window = sandbox;
  vm.runInNewContext(
    m[0].replace(/function freshId$/, '') + '\n' +
    m2[0].replace(/function importBackupJson$/, ''),
    sandbox
  );
  const v1Cards = [{
    id: 'dm_1', createdAt: 1, exported: false, meaning: 'Hi',
    sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }]
  }];
  assert.strictEqual(sandbox.validateBackup({ version: 1, cards: v1Cards }).length, 1);
  const v2Payload = {
    version: 2,
    cards: [{ id: 'dm_loc', createdAt: 2, exported: false, meaning: 'Local', sentences: [{ id: 's2', plain: '测试', ankiCloze: '' }] }],
    meta: { schemaVersion: 3, sceneMeta: { dm_loc: { localOnly: true } }, wordMeta: {}, collections: [] }
  };
  const parsed = sandbox.parseBackupPayload(v2Payload);
  assert.strictEqual(parsed.cards.length, 1);
  assert.strictEqual(parsed.cards[0].sentences[0].ankiCloze, '测试');
  assert.throws(() => sandbox.parseBackupPayload({ version: 1, cards: v2Payload.cards }), 'v1 backup must reject empty cloze');
});

test('dm-media.js unit tests: bare VM safety, ref regex, resolveUrl, normalizeDataUrl, native bridge', async () => {
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const bareSandbox = { console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error };
  vm.runInNewContext(mediaSrc, bareSandbox, { filename: 'dm-media.js' });
  const M = bareSandbox.DM_MEDIA;
  assert(M && typeof M.isMediaRef === 'function', 'DM_MEDIA must register in bare Node VM without window/indexedDB');
  assert.strictEqual(M.hasNative(), false, 'hasNative must be false without AndroidBridge');

  const shaA = 'a'.repeat(64);
  const shaB = '0123456789abcdef'.repeat(4);
  const validJpg = `media:${shaA}.jpg`;
  const validPng = `media:${shaB}.png`;
  const validWebp = `media:${shaA}.webp`;
  const validGif = `media:${shaA}.gif`;
  assert(M.isMediaRef(validJpg), 'valid jpg ref rejected');
  assert(M.isMediaRef(validPng), 'valid png ref rejected');
  assert(M.isMediaRef(validWebp), 'valid webp ref rejected');
  assert(M.isMediaRef(validGif), 'valid gif ref rejected');
  assert(!M.isMediaRef(`media:${'A'.repeat(64)}.jpg`), 'uppercase hex must be rejected');
  assert(!M.isMediaRef(`media:${shaA}.svg`), 'svg extension must be rejected');
  assert(!M.isMediaRef(`media:../${shaA}.jpg`), 'path traversal must be rejected');
  assert(!M.isMediaRef(`media:${shaA}.jpg\n`), 'trailing newline must be rejected');
  assert(!M.isMediaRef(`dm_${shaA}.jpg`), 'disk filename prefix must not pass isMediaRef');
  assert(!M.isMediaRef(''), 'empty string must be rejected');
  assert(!M.isMediaRef(null), 'null must be rejected');

  // resolveUrl & resolveDataUrl passthrough & reject malformed/uppercase media: refs
  assert.strictEqual(M.resolveUrl(''), '');
  assert.strictEqual(M.resolveUrl('data:image/png;base64,AA=='), 'data:image/png;base64,AA==');
  assert.strictEqual(M.resolveUrl('blob:http://127.0.0.1/abc'), 'blob:http://127.0.0.1/abc');
  assert.strictEqual(M.resolveUrl('/__fixture__/scene.png'), '/__fixture__/scene.png');
  assert.strictEqual(M.resolveUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.strictEqual(M.resolveUrl(validJpg), '', 'uncached media: ref must return empty string in browser mode');
  assert.strictEqual(M.resolveUrl('media:../evil.jpg'), '', 'malformed media: ref must return empty string from resolveUrl');
  assert.strictEqual(M.resolveUrl(`MEDIA:${shaA}.jpg`), '', 'uppercase MEDIA: ref must return empty string from resolveUrl');
  assert.strictEqual(await M.resolveDataUrl('media:../evil.jpg'), '', 'malformed media: ref must return empty string from resolveDataUrl');
  assert.strictEqual(await M.resolveDataUrl(`MEDIA:${shaA}.jpg`), '', 'uppercase MEDIA: ref must return empty string from resolveDataUrl');
  assert.strictEqual(await M.resolveDataUrl('data:image/png;base64,AA=='), 'data:image/png;base64,AA==');

  // normalizeDataUrl lowercases header, maps image/jpg -> image/jpeg, and enforces strict base64 length/padding
  assert.strictEqual(M.normalizeDataUrl('DATA:IMAGE/JPG;BASE64,AA=='), 'data:image/jpeg;base64,AA==');
  assert.strictEqual(M.normalizeDataUrl('Data:Image/PNG;Base64,QUJD'), 'data:image/png;base64,QUJD');
  assert.strictEqual(M.normalizeDataUrl('data:image/svg+xml;base64,AA=='), '', 'SVG data URL must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,not valid!'), '', 'invalid base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,A'), '', 'len % 4 === 1 base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,AAAAA'), '', 'len % 4 === 1 base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,AAA'), '', 'non-multiple-of-4 base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,A='), '', 'bad padding base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,A=AA'), '', 'misplaced padding base64 must be rejected');
  assert.strictEqual(M.normalizeDataUrl('data:image/png;base64,AA==='), '', 'excess padding base64 must be rejected');

  // gc(undefined) fails closed without deleting anything
  assert.strictEqual(await M.gc(undefined), 0, 'gc(undefined) must return 0 without opening DB');

  // Native bridge backend
  let lastSavedDataUrl = '';
  let lastPruneJson = '';
  let pruneCalls = 0;
  let failSave = false;
  let mockSaveSize = 4096;
  let mockGetSize = 4096;
  let getSizeCalls = 0;
  const mockLsMap = new Map();
  let throwDraftSet = false;
  const mockLs = {
    getItem: k => mockLsMap.has(k) ? mockLsMap.get(k) : null,
    setItem: (k, v) => {
      if (throwDraftSet && k === 'dragonmine_draft_v2') throw new Error('QuotaExceededError');
      mockLsMap.set(k, String(v));
    }
  };
  const nativeSandbox = { console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error, window: null, localStorage: mockLs };
  nativeSandbox.window = nativeSandbox;
  nativeSandbox.AndroidBridge = {
    saveMedia: d => {
      lastSavedDataUrl = d;
      if (failSave) return JSON.stringify({ error: 'Disk full' });
      return JSON.stringify({ ref: validJpg, sizeBytes: mockSaveSize });
    },
    getMediaSize: ref => { getSizeCalls++; return ref === validJpg ? mockGetSize : 0; },
    pruneUnusedMedia: json => { pruneCalls++; lastPruneJson = json; return 2; }
  };
  vm.runInNewContext(mediaSrc, nativeSandbox, { filename: 'dm-media.js' });
  const NM = nativeSandbox.DM_MEDIA;
  assert.strictEqual(NM.hasNative(), true);
  assert.strictEqual(NM.resolveUrl(validJpg), `https://appassets.local/media/dm_${shaA}.jpg`);
  assert.strictEqual(await NM.gc(undefined), 0, 'native gc(undefined) must return 0');
  assert.strictEqual(pruneCalls, 0, 'native gc(undefined) must not invoke pruneUnusedMedia');

  // Sanitize Infinity, NaN, and negative sizeBytes in putDataUrl & getSizeBytes
  for (const badSz of [Infinity, NaN, -42]) {
    mockSaveSize = badSz;
    mockGetSize = badSz;
    const badSaved = await NM.putDataUrl('data:image/png;base64,AA==');
    assert.strictEqual(badSaved.sizeBytes, 0, `putDataUrl must sanitize ${String(badSz)} to 0`);
    assert.strictEqual(NM.getSizeBytes(validJpg), 0, `getSizeBytes must sanitize ${String(badSz)} to 0`);
  }
  mockSaveSize = 4096;
  mockGetSize = 4096;

  const saved = await NM.putDataUrl('DATA:IMAGE/JPG;BASE64,AA==');
  assert.strictEqual(lastSavedDataUrl, 'data:image/jpeg;base64,AA==', 'native saveMedia must receive normalized lowercase jpeg header');
  assert.strictEqual(saved.ref, validJpg);
  assert.strictEqual(saved.url, `https://appassets.local/media/dm_${shaA}.jpg`);
  assert.strictEqual(saved.sizeBytes, 4096);
  const callsBeforeCache = getSizeCalls;
  assert.strictEqual(NM.getSizeBytes(validJpg), 4096);
  assert.strictEqual(getSizeCalls, callsBeforeCache, 'valid sizeBytes should be cached');
  failSave = true;
  await assert.rejects(() => NM.putDataUrl('data:image/png;base64,AA=='), /Disk full/);
  failSave = false;

  // migrateLocalStorage: writeCards returning false reports migratedCount===0 & failedCount>0
  const dataPng = 'data:image/png;base64,AA==';
  const cardsForMig = [{ id: 'mig_1', image: dataPng, backImage: '', sentences: [] }];
  const failWriteRes = await NM.migrateLocalStorage(() => JSON.parse(JSON.stringify(cardsForMig)), () => false);
  assert.strictEqual(failWriteRes.migratedCount, 0, 'failed writeCards must report migratedCount === 0');
  assert.strictEqual(failWriteRes.failedCount, 1, 'failed writeCards must increment failedCount');
  assert.strictEqual(failWriteRes.draftReplacement, null);

  // migrateLocalStorage: draft migration returns draftReplacement; failing draft setItem increments failedCount
  mockLsMap.set('dragonmine_draft_v2', JSON.stringify({ image: dataPng, backImage: '', meaning: 'hi' }));
  throwDraftSet = true;
  const failDraftRes = await NM.migrateLocalStorage(() => [], () => true);
  assert.strictEqual(failDraftRes.migratedCount, 0, 'failed draft setItem must report migratedCount === 0');
  assert.strictEqual(failDraftRes.failedCount, 1, 'failed draft setItem must increment failedCount');
  assert.strictEqual(failDraftRes.draftReplacement, null);
  throwDraftSet = false;
  const okDraftRes = await NM.migrateLocalStorage(() => [], () => true);
  assert.strictEqual(okDraftRes.migratedCount, 1);
  assert.strictEqual(okDraftRes.failedCount, 0);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(okDraftRes.draftReplacement)), {
    origImg: dataPng,
    origBack: '',
    nextImg: validJpg,
    nextBack: ''
  });
  assert.strictEqual(JSON.parse(mockLsMap.get('dragonmine_draft_v2')).image, validJpg);

  const deleted = await NM.gc(new Set([validPng, 'invalid']));
  assert.strictEqual(deleted, 2);
  assert.deepStrictEqual(JSON.parse(lastPruneJson), [validPng]);
  const callsAfterGc = getSizeCalls;
  mockGetSize = 0;
  assert.strictEqual(NM.getSizeBytes(validJpg), 0, 'native gc must evict pruned ref from _sizeCache');
  assert.strictEqual(getSizeCalls, callsAfterGc + 1);
});

test('v2-store.js Collections CRUD & restoreMineDraft (media: refs + default contextMode)', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mem = new Map();
  const ls = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k)
  };
  const cardsData = [
    {
      id: 'sc_1',
      createdAt: 1730000000000,
      exported: false,
      meaning: 'Test scene',
      sentences: [{ id: 's_1', plain: '你好', pinyin: 'nǐ hǎo', targetWord: '你好', ankiCloze: '{{c1::你好}}' }]
    }
  ];
  ls.setItem('dragonmine_cards_v1', JSON.stringify(cardsData));

  const els = {
    meaningInput: { value: '' },
    hmmInput: { value: '' },
    sceneContextSelect: { value: 'default' },
    sceneFrontHintChk: { checked: false },
    mineLocalOnlyChk: { checked: false }
  };
  let draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  const sandbox = {
    window: null,
    localStorage: ls,
    document: { getElementById: id => els[id] || null },
    console,
    Date,
    loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
    saveCards: c => { ls.setItem('dragonmine_cards_v1', JSON.stringify(c)); return true; },
    autoPinyin: () => '',
    colorPinyinHtml: p => p,
    escHtml: s => String(s || ''),
    toast: () => {},
    freshId: () => 'id_' + Math.random().toString(36).slice(2, 8),
    _getMineDraftVars: () => draftState,
    _setMineDraftVars: d => {
      if (d.currentImageData !== undefined) draftState.currentImageData = d.currentImageData;
      if (d.currentBackImageData !== undefined) draftState.currentBackImageData = d.currentBackImageData;
      if (Array.isArray(d.sentenceSlots)) draftState.sentenceSlots = d.sentenceSlots;
    },
    updateImagePreview: () => {},
    renderSentences: () => {}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(storeSrc, sandbox, { filename: 'v2-store.js' });
  const DM2 = sandbox.DM2;
  assert.strictEqual(DM2.SCHEMA_VERSION, 5, 'SCHEMA_VERSION must be 5');

  const c1 = DM2.createCollection('Chapter One');
  const c2 = DM2.createCollection('Chapter Two');
  assert.strictEqual(DM2.getCollectionById(c1.id).name, 'Chapter One');
  assert.strictEqual(DM2.getCollectionById('missing_id'), null);

  // createCollection caps names at 120 chars cleanly
  const cCap = DM2.createCollection('Z'.repeat(150));
  assert.strictEqual(cCap.name.length, 120, 'createCollection must cap name at 120 chars');

  // renameCollection validations, non-string rejection, case-only rename, and >120-char self-no-op
  assert.strictEqual(DM2.renameCollection(c1.id, '   ').ok, false);
  assert.strictEqual(DM2.renameCollection(c1.id, 'chapter two').ok, false);
  assert.strictEqual(DM2.renameCollection(c1.id, 123).ok, false, 'renameCollection must reject non-string newName');
  assert.strictEqual(DM2.renameCollection([c1.id], 'Valid').ok, false, 'renameCollection must reject non-string colId');
  assert.strictEqual(DM2.renameCollection(null, 'Valid').ok, false, 'renameCollection must reject null colId');
  assert.strictEqual(DM2.renameCollection(c1.id, 'X'.repeat(121)).ok, false, 'renameCollection must reject >120-char new name');
  assert.strictEqual(DM2.renameCollection(c1.id, 'Chapter One').ok, true);
  assert.strictEqual(DM2.renameCollection(c1.id, 'chapter one').ok, true);
  assert.strictEqual(DM2.getCollectionById(c1.id).name, 'chapter one');
  assert.strictEqual(DM2.renameCollection(c1.id, '  Chapter 1  ').ok, true);
  assert.strictEqual(DM2.getCollectionById(c1.id).name, 'Chapter 1');

  const legacyLongName = 'L'.repeat(140);
  const rawMeta = JSON.parse(ls.getItem('dragonmine_meta_v2'));
  rawMeta.collections.push({ id: 'col_long', name: legacyLongName, description: '', tags: [], favorite: false, items: [], createdAt: 1, updatedAt: 1 });
  ls.setItem('dragonmine_meta_v2', JSON.stringify(rawMeta));
  assert.strictEqual(DM2.renameCollection('col_long', legacyLongName).ok, true, 'existing >120-char collection must allow self-no-op rename');

  // removeCollectionItem explicit + idempotent + alias resolution
  DM2.setWordMeta('你好', { notes: 'Greeting note', status: 'familiar' });
  DM2.toggleCollectionItem(c1.id, 'word', '你好');
  DM2.toggleCollectionItem(c1.id, 'scene', 'sc_1');
  assert.strictEqual(DM2.removeCollectionItem(c1.id, 'bogus', '你好').ok, false);
  const rm1 = DM2.removeCollectionItem(c1.id, 'word', '你好');
  assert.strictEqual(rm1.ok, true);
  assert.strictEqual(rm1.removed, true);
  const rm2 = DM2.removeCollectionItem(c1.id, 'word', '你好');
  assert.strictEqual(rm2.ok, true);
  assert.strictEqual(rm2.removed, false);
  assert.strictEqual(DM2.getCollectionById(c1.id).items.length, 1);

  // removeCollectionItem resolves merged alias to canonical headword
  DM2.setWordMeta('你好', { aliases: ['妳好'] });
  DM2.toggleCollectionItem(c1.id, 'word', '你好');
  const rmAlias = DM2.removeCollectionItem(c1.id, 'word', '妳好');
  assert.strictEqual(rmAlias.ok, true);
  assert.strictEqual(rmAlias.removed, true);
  assert.strictEqual(DM2.getCollectionById(c1.id).items.length, 1);

  // removeCollectionItem removes imported unnormalized raw alias entries
  const metaWithRawAlias = JSON.parse(ls.getItem('dragonmine_meta_v2'));
  const c1Entry = metaWithRawAlias.collections.find(c => c.id === c1.id);
  c1Entry.items.push({ type: 'word', id: '妳好', addedAt: 1 });
  ls.setItem('dragonmine_meta_v2', JSON.stringify(metaWithRawAlias));
  const rmRawAlias = DM2.removeCollectionItem(c1.id, 'word', '你好');
  assert.strictEqual(rmRawAlias.ok, true);
  assert.strictEqual(rmRawAlias.removed, true, 'removeCollectionItem must remove imported raw alias matching resolved headword');
  assert.strictEqual(DM2.getCollectionById(c1.id).items.length, 1);

  // deleteCollection preserves words and scenes
  const delRes = DM2.deleteCollection(c1.id);
  assert.strictEqual(delRes.ok, true);
  assert.strictEqual(delRes.removedName, 'Chapter 1');
  assert.strictEqual(delRes.itemCount, 1);
  assert.strictEqual(DM2.getCollectionById(c1.id), null);
  assert.strictEqual(DM2.deleteCollection(c1.id).ok, false);
  assert.strictEqual(DM2.getWordMeta('你好').notes, 'Greeting note', 'deleting collection must preserve wordMeta');
  assert.strictEqual(sandbox.loadCards().length, 1, 'deleting collection must preserve scenes');
  assert.strictEqual(DM2.getCollectionById(c2.id).name, 'Chapter Two', 'other collections must stay intact');

  // restoreMineDraft accepts valid media: refs & defaults contextMode to 'default'
  const refFront = `media:${'b'.repeat(64)}.jpg`;
  const refBack = `media:${'c'.repeat(64)}.png`;
  ls.setItem('dragonmine_draft_v2', JSON.stringify({
    image: refFront,
    backImage: refBack,
    meaning: 'Draft test',
    contextMode: 'bogus',
    slots: [{ text: '你好' }]
  }));
  assert.strictEqual(DM2.restoreMineDraft(), true);
  assert.strictEqual(draftState.currentImageData, refFront);
  assert.strictEqual(draftState.currentBackImageData, refBack);
  assert.strictEqual(els.sceneContextSelect.value, 'default');

  // Invalid media ref and SVG data URL are dropped cleanly; valid explicit contextMode restored
  draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  ls.setItem('dragonmine_draft_v2', JSON.stringify({
    image: 'media:../evil.jpg',
    meaning: 'Bad img',
    contextMode: 'back',
    slots: [{ text: '你好' }]
  }));
  assert.strictEqual(DM2.restoreMineDraft(), true);
  assert.strictEqual(draftState.currentImageData, '');
  assert.strictEqual(els.sceneContextSelect.value, 'back');

  draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  ls.setItem('dragonmine_draft_v2', JSON.stringify({
    image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    meaning: 'SVG img',
    contextMode: 'default',
    slots: [{ text: '你好' }]
  }));
  assert.strictEqual(DM2.restoreMineDraft(), true);
  assert.strictEqual(draftState.currentImageData, '', 'restoreMineDraft must reject data:image/svg+xml;base64,...');
});

test('dm-media.js M2-i3 regressions', async () => {
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const shaA = 'a'.repeat(64);
  const shaB = '0123456789abcdef'.repeat(4);
  const validJpg = `media:${shaA}.jpg`;
  const validPng = `media:${shaB}.png`;
  const dataPng = 'data:image/png;base64,AA==';

  const bareSandbox = { console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error, window: null };
  bareSandbox.window = bareSandbox;
  vm.runInNewContext(mediaSrc, bareSandbox, { filename: 'dm-media.js' });
  const M = bareSandbox.DM_MEDIA;
  for (const bad of ['  media:abc.jpg', `\tMEDIA:${shaA}.jpg`, `\nMEDIA:${shaA}.jpg`]) {
    assert.strictEqual(M.resolveUrl(bad), '', `resolveUrl must return '' for ${JSON.stringify(bad)}`);
    assert.strictEqual(await M.resolveDataUrl(bad), '', `resolveDataUrl must return '' for ${JSON.stringify(bad)}`);
  }

  let pruneCalls = 0;
  let mockPruneReturn = 0;
  const lsMap = new Map();
  const ls = {
    getItem: k => lsMap.has(k) ? lsMap.get(k) : null,
    setItem: (k, v) => lsMap.set(k, String(v))
  };
  const nativeSandbox = { console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error, window: null, localStorage: ls };
  nativeSandbox.window = nativeSandbox;
  nativeSandbox.AndroidBridge = {
    saveMedia: () => JSON.stringify({ ref: validJpg, sizeBytes: 1024 }),
    getMediaSize: () => 1024,
    pruneUnusedMedia: () => { pruneCalls++; return mockPruneReturn; }
  };
  vm.runInNewContext(mediaSrc, nativeSandbox, { filename: 'dm-media.js' });
  const NM = nativeSandbox.DM_MEDIA;

  assert.strictEqual(await NM.gc(`media:${shaA}.jpg`), 0, 'gc must reject bare string iterable');
  assert.strictEqual(await NM.gc(new Map([['a', validPng]])), 0, 'gc must reject Map iterable');
  assert.strictEqual(await NM.gc({}), 0, 'gc must reject plain object');
  assert.strictEqual(pruneCalls, 0, 'rejected gc inputs must not invoke pruneUnusedMedia');

  mockPruneReturn = -5;
  assert.strictEqual(await NM.gc([validPng]), 0, 'gc must clamp negative native return to 0');
  assert.strictEqual(pruneCalls, 1);
  mockPruneReturn = NaN;
  assert.strictEqual(await NM.gc([validPng]), 0, 'gc must clamp NaN native return to 0');
  mockPruneReturn = Infinity;
  assert.strictEqual(await NM.gc([validPng]), 0, 'gc must clamp Infinity native return to 0');

  let readCount = 0;
  let saveCalled = false;
  const nonArrRes = await NM.migrateLocalStorage(
    () => (++readCount === 1 ? [{ id: 'c1', image: dataPng, backImage: '', sentences: [] }] : null),
    () => { saveCalled = true; return true; }
  );
  assert.strictEqual(nonArrRes.migratedCount, 0);
  assert.strictEqual(saveCalled, false, 'non-array re-read must not call saveCards');

  lsMap.set('dragonmine_draft_v2', JSON.stringify({ image: dataPng, meaning: 'draft' }));
  let draftSetCount = 0;
  const origGet = ls.getItem;
  ls.getItem = k => {
    if (k === 'dragonmine_draft_v2' && ++draftSetCount >= 2) {
      return JSON.stringify({ image: dataPng, backImage: '', meaning: 'draft edited' });
    }
    return origGet(k);
  };
  const draftRes = await NM.migrateLocalStorage(() => [], () => true);
  ls.getItem = origGet;
  assert.strictEqual(draftRes.migratedCount, 1, 'draft with undefined vs empty-string backImage must migrate');
  assert.strictEqual(JSON.parse(lsMap.get('dragonmine_draft_v2')).image, validJpg);
  assert.strictEqual(JSON.parse(lsMap.get('dragonmine_draft_v2')).backImage, '');

  let unhandled = null;
  const onUnhandled = err => { unhandled = err; };
  process.on('unhandledRejection', onUnhandled);
  try {
    await assert.rejects(() => NM.migrateLocalStorage(() => { throw new Error('boom'); }, () => true), /boom/);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(unhandled, null, 'rejected migrateLocalStorage must not emit unhandledRejection');
    const afterRes = await NM.migrateLocalStorage(() => [], () => true);
    assert.strictEqual(afterRes.migratedCount, 0, '_migratingPromise must clear after rejection');
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
});

test('v2-store.js M2-i3 regressions', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mem = new Map();
  const ls = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k)
  };
  const els = {
    meaningInput: { value: '' },
    hmmInput: { value: '' },
    sceneContextSelect: { value: 'default' },
    sceneFrontHintChk: { checked: false },
    mineLocalOnlyChk: { checked: false }
  };
  let draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  const sandbox = {
    window: null,
    localStorage: ls,
    document: { getElementById: id => els[id] || null },
    console,
    Date,
    loadCards: () => [],
    saveCards: () => true,
    autoPinyin: () => '',
    colorPinyinHtml: p => p,
    escHtml: s => String(s || ''),
    toast: () => {},
    freshId: () => 'id_' + Math.random().toString(36).slice(2, 8),
    _getMineDraftVars: () => draftState,
    _setMineDraftVars: d => {
      if (d.currentImageData !== undefined) draftState.currentImageData = d.currentImageData;
      if (d.currentBackImageData !== undefined) draftState.currentBackImageData = d.currentBackImageData;
      if (Array.isArray(d.sentenceSlots)) draftState.sentenceSlots = d.sentenceSlots;
    },
    updateImagePreview: () => {},
    renderSentences: () => {}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(storeSrc, sandbox, { filename: 'v2-store.js' });
  const DM2 = sandbox.DM2;

  const surCol = DM2.createCollection('𠮷'.repeat(125));
  assert(surCol, 'surrogate collection must be created');
  assert.strictEqual(Array.from(surCol.name).length, 120, 'createCollection must cap by codepoints (120)');
  assert(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(surCol.name), 'no lone surrogate allowed');
  assert.strictEqual(DM2.renameCollection(surCol.id, '𠮷'.repeat(120)).ok, true);
  assert.strictEqual(DM2.renameCollection(surCol.id, '𠮷'.repeat(121)).ok, false);

  assert.strictEqual(DM2.getCollectionById([surCol.id]), null);
  assert.strictEqual(DM2.getCollectionById({ toString: () => surCol.id }), null);
  assert.strictEqual(DM2.deleteCollection([surCol.id]).ok, false);
  assert.strictEqual(DM2.deleteCollection({ toString: () => surCol.id }).ok, false);
  assert(DM2.getCollectionById(surCol.id), 'collection must survive non-string deleteCollection calls');

  const badImgs = [
    'data:image/png;base64,',
    'data:image/png;base64,AAA',
    'data:image/png;base64,A=AA',
    'data:image/png;base64,AA===',
    'data:image/png;base64,not!valid',
    '  media:' + 'a'.repeat(64) + '.jpg'
  ];
  for (const bad of badImgs) {
    draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
    ls.setItem('dragonmine_draft_v2', JSON.stringify({ image: bad, meaning: 'x', slots: [{ text: '你好' }] }));
    assert.strictEqual(DM2.restoreMineDraft(), true);
    assert.strictEqual(draftState.currentImageData, '', `restoreMineDraft must reject ${bad}`);
  }
  draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  ls.setItem('dragonmine_draft_v2', JSON.stringify({ image: 'data:image/png;base64,AA==', meaning: 'ok', slots: [{ text: '你好' }] }));
  assert.strictEqual(DM2.restoreMineDraft(), true);
  assert.strictEqual(draftState.currentImageData, 'data:image/png;base64,AA==');
});

test('shot-editor.js M2-i3 Oscillation Guard', async () => {
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const makeCtx = canvasEl => ({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    drawImage(src) {
      if (src && src._tag) canvasEl._tag = src._tag;
      else if (src && src.dataTag) canvasEl._tag = src.dataTag;
      if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
    },
    fillRect() { canvasEl._masked = true; },
    strokeRect() {},
    setLineDash() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    save() {},
    restore() {},
    clearRect() {},
    getImageData(_x, _y, w, h) { return { width: w, height: h, dataTag: canvasEl._tag, masked: !!canvasEl._masked }; },
    putImageData(imgData) { canvasEl.width = imgData.width; canvasEl.height = imgData.height; canvasEl._tag = imgData.dataTag; canvasEl._masked = !!imgData.masked; }
  });
  const makeEl = (id, tag) => {
    const listeners = {};
    const attrs = {};
    const el = {
      id,
      tagName: tag || 'BUTTON',
      hidden: false,
      disabled: false,
      value: '18',
      textContent: '',
      innerHTML: id === 'shotNoteOcr' ? '<svg></svg><span>OCR</span>' : '',
      dataset: {},
      style: {},
      parentElement: { clientWidth: 360 },
      width: 0,
      height: 0,
      _tag: '',
      _masked: false,
      focus() {},
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k]; },
      setPointerCapture() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      dispatch(ev, arg) { (listeners[ev] || []).forEach(fn => fn(arg)); },
      toDataURL() { return 'data:image/jpeg;base64,' + Buffer.from(el._tag + (el._masked ? ':m' : ':c')).toString('base64'); }
    };
    if (tag === 'CANVAS') {
      const c = makeCtx(el);
      el.getContext = () => c;
    }
    return el;
  };
  const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => {
    const b = makeEl('tool_' + t, 'BUTTON');
    b.dataset.tool = t;
    return b;
  });
  const els = {
    shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), {
      hidden: true,
      querySelectorAll: sel => sel === '[data-tool]' ? toolEls : []
    }),
    shotCanvas: makeEl('shotCanvas', 'CANVAS'),
    shotCancel: makeEl('shotCancel', 'BUTTON'),
    shotHint: makeEl('shotHint', 'P'),
    shotWidth: makeEl('shotWidth', 'INPUT'),
    shotUndo: makeEl('shotUndo', 'BUTTON'),
    shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
    shotCrop: makeEl('shotCrop', 'BUTTON'),
    shotUse: makeEl('shotUse', 'BUTTON'),
    shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'),
    shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
    shotNoteSend: makeEl('shotNoteSend', 'BUTTON'),
    shotNote: makeEl('shotNote', 'TEXTAREA'),
    editShot: makeEl('editShot', 'BUTTON'),
    quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false })
  };
  const createdImages = [];
  const docListeners = {};
  const toasts = [];
  let ocrCalls = 0;
  function MockImage() {
    const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, _tag: '', _src: '' };
    Object.defineProperty(img, 'src', {
      get() { return img._src; },
      set(v) { img._src = v; img._tag = v.includes('back') ? 'bi' : 'img'; }
    });
    createdImages.push(img);
    return img;
  }
  const sandbox = {
    window: null,
    document: {
      getElementById: id => els[id] || null,
      createElement: t => makeEl('tmp', t.toUpperCase()),
      body: { classList: { add() {}, remove() {} } },
      addEventListener: (ev, fn) => { (docListeners[ev] = docListeners[ev] || []).push(fn); }
    },
    Image: MockImage,
    currentImageData: 'data:image/png;base64,ZnJvbnQ=',
    currentBackImageData: 'data:image/png;base64,YmFjaw==',
    sentenceSlots: [{ text: '' }],
    autoPinyin: () => '',
    renderSentences: () => {},
    updateImagePreview: () => {},
    loadCards: () => [{ id: 'c1', image: 'front', backImage: 'back', sentences: [] }],
    saveCards: () => true,
    refreshUI: () => {},
    toast: m => toasts.push(m),
    runDragonOcr: async () => { ocrCalls++; return '中文'; },
    DM_MEDIA: { resolveUrl: v => v, putDataUrl: async d => ({ ref: 'media:' + 'a'.repeat(64) + '.jpg', url: d, sizeBytes: 10 }) },
    innerHeight: 800,
    console, Array, Math, Number, String, JSON, Buffer, Promise
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  vm.runInNewContext(shotSrc, sandbox, { filename: 'shot-editor.js' });

  const mutators = [...toolEls, els.shotWidth, els.shotUndo, els.shotBtmStrip, els.shotCrop, els.shotUse, els.shotNoteOcr, els.shotNoteClear, els.shotNoteSend, els.shotNote];
  assert.strictEqual(sandbox.window._closeShotIfOpen(), false, 'idle _closeShotIfOpen must return false');

  // 1. needsBack = true -> all 13 mutators locked while loading
  els.editShot.onclick();
  const frontImg = createdImages.pop();
  frontImg.naturalWidth = 100; frontImg.naturalHeight = 50; frontImg._tag = 'img';
  frontImg.onload();
  assert.strictEqual(els.shotDialog.hidden, false);
  for (const m of mutators) assert.strictEqual(m.disabled, true, `${m.id} must be disabled while backImage loads`);
  assert.strictEqual(els.shotCancel.disabled, false, 'shotCancel must remain enabled while loading');
  assert.strictEqual(els.shotHint.textContent, 'Loading original image...');
  assert.strictEqual(els.shotCanvas.style.pointerEvents, 'none');

  // Invoking mutator handlers while locked produces zero mutations
  els.shotBtmStrip.onclick();
  els.shotUndo.onclick();
  els.shotCrop.onclick();
  els.shotNoteClear.onclick();
  els.shotNoteSend.onclick();
  await els.shotNoteOcr.onclick();
  toolEls[0].onclick();
  els.shotCanvas.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10, preventDefault() {} });
  els.shotCanvas.dispatch('pointermove', { pointerId: 1, clientX: 20, clientY: 20 });
  els.shotCanvas.dispatch('pointerup', { pointerId: 1, clientX: 20, clientY: 20 });
  assert.strictEqual(ocrCalls, 0);

  // 2. Matching bi.onload unlocks mutators, resets history (undo disabled), preserves clean tag
  const backImg = createdImages.pop();
  backImg.naturalWidth = 100; backImg.naturalHeight = 50; backImg._tag = 'bi';
  backImg.onload();
  assert.strictEqual(els.shotUse.disabled, false);
  assert.strictEqual(els.shotBtmStrip.disabled, false);
  assert.strictEqual(els.shotUndo.disabled, true, 'history must reset on bi.onload');
  assert.strictEqual(els.shotHint.textContent, 'Drag a box over the subtitles to hide them completely.');
  els.shotBtmStrip.onclick();
  assert.strictEqual(els.shotUndo.disabled, false);
  els.shotUndo.onclick();
  assert.strictEqual(els.shotUndo.disabled, true);
  let capturedPuts = [];
  sandbox.DM_MEDIA.putDataUrl = async d => { capturedPuts.push(d); return { ref: 'media:' + (capturedPuts.length === 1 ? 'a' : 'b').repeat(64) + '.jpg' }; };
  // Use image after masking should send clean 'bi' (not 'img') as back
  els.shotBtmStrip.onclick();
  await els.shotUse.onclick();
  assert.strictEqual(capturedPuts.length, 2, 'front and unmasked back must both be uploaded');
  assert(Buffer.from(capturedPuts[1].split(',')[1], 'base64').toString().startsWith('bi:'), 'back image must come from bi, not masked front');

  // 3. Mismatched bi.onload keeps mutators disabled with exact message
  sandbox.currentImageData = 'data:image/png;base64,ZnJvbnQy';
  sandbox.currentBackImageData = 'data:image/png;base64,YmFjazI=';
  toasts.length = 0;
  els.editShot.onclick();
  const f2 = createdImages.pop();
  f2.naturalWidth = 100; f2.naturalHeight = 50; f2._tag = 'img';
  f2.onload();
  const b2 = createdImages.pop();
  b2.naturalWidth = 80; b2.naturalHeight = 50; b2._tag = 'bi';
  b2.onload();
  for (const m of mutators) assert.strictEqual(m.disabled, true, `${m.id} must stay disabled on mismatch`);
  assert.strictEqual(els.shotCancel.disabled, false);
  assert.strictEqual(els.shotHint.textContent, 'Original image size does not match front image');
  assert(toasts.includes('Original image size does not match front image'));

  // 4. Close and reopen with !needsBack unlocks cleanly
  els.shotCancel.onclick();
  sandbox.currentImageData = 'data:image/png;base64,c2FtZQ==';
  sandbox.currentBackImageData = '';
  els.editShot.onclick();
  const f3 = createdImages.pop();
  f3.naturalWidth = 100; f3.naturalHeight = 50; f3._tag = 'img';
  f3.onload();
  assert.strictEqual(els.shotUse.disabled, false);
  assert.strictEqual(els.shotBtmStrip.disabled, false);
  els.shotCancel.onclick();

  // 5. Stale src !== currentImageData in card-edit mode calls close() and restores draft
  sandbox.window._shotDraft = ['draftFront', 'draftBack', [], 'draftFront'];
  sandbox.window._editingCardImgId = 'c1';
  sandbox.currentImageData = 'cardFront';
  sandbox.currentBackImageData = '';
  els.editShot.onclick();
  const f4 = createdImages.pop();
  sandbox.currentImageData = 'changedFront';
  f4.onload();
  assert.strictEqual(sandbox.window._editingCardImgId, '');
  assert.strictEqual(sandbox.currentImageData, 'draftFront');
  assert.strictEqual(els.shotDialog.hidden, true);

  // 6. Escape during pending img.onload cancels draft open
  sandbox.currentImageData = 'draftFront';
  sandbox.currentBackImageData = '';
  els.editShot.onclick();
  const f5 = createdImages.pop();
  assert.strictEqual(els.shotDialog.hidden, true);
  (docListeners.keydown || []).forEach(fn => fn({ key: 'Escape' }));
  f5.onload();
  assert.strictEqual(els.shotDialog.hidden, true, 'canceled pending load must not open dialog');
  assert.strictEqual(sandbox.window._closeShotIfOpen(), false);
});

test('index.html + v2-shell.js M2-i3 regressions', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');

  // runPendingMigration: reservedIds, blank ID, 32-char ts cap, concurrent collision re-suffix, zero _-prefixed leaked keys
  const migMatch = html.match(/async function runPendingMigration\(\)[\s\S]*?\n\}/);
  assert(migMatch, 'runPendingMigration must exist in index.html');
  const lsMem = new Map([['dragonmine_cards_v1', '[]']]);
  let injected = false;
  const migSandbox = {
    window: null,
    localStorage: {
      getItem: k => lsMem.has(k) ? lsMem.get(k) : null,
      setItem: (k, v) => lsMem.set(k, String(v))
    },
    ensureSentenceIds: arr => arr,
    toast: () => {},
    JSON, Set, WeakMap, Map, Array, String, Math, Object, console
  };
  migSandbox.window = migSandbox;
  migSandbox.AndroidBridge = {
    consumeMigrationJson: () => JSON.stringify({
      cards: JSON.stringify([
        { createdAt: 100, sentences: [] },
        { id: 'dm_mig_0_100', createdAt: 100, sentences: [] },
        { id: '   ', createdAt: 'x'.repeat(200), sentences: [] }
      ])
    })
  };
  migSandbox.DM_MEDIA = {
    ingestCardImages: async c => {
      if (!injected) {
        injected = true;
        lsMem.set('dragonmine_cards_v1', JSON.stringify([{ id: c.id, createdAt: 999, sentences: [] }]));
      }
      return { changed: false, failed: 0 };
    }
  };
  vm.runInNewContext(migMatch[0], migSandbox);
  await migSandbox.runPendingMigration();
  const savedCards = JSON.parse(lsMem.get('dragonmine_cards_v1'));
  assert.strictEqual(savedCards.length, 4, 'all 4 cards (3 migrated + 1 concurrent) must survive');
  const seenIds = new Set();
  for (const c of savedCards) {
    assert(/^[A-Za-z0-9_-]{1,100}$/.test(c.id), `invalid card id: ${c.id}`);
    assert(!seenIds.has(c.id), `duplicate card id: ${c.id}`);
    seenIds.add(c.id);
    for (const k of Object.keys(c)) {
      assert(!k.startsWith('_'), `leaked temp property: ${k}`);
    }
  }

  // updateImagePreview: malformed media:, non-finite getSizeBytes, valid 2048 bytes
  const prevMatch = html.match(/function updateImagePreview\(\)[\s\S]*?\n\}/);
  assert(prevMatch, 'updateImagePreview must exist in index.html');
  const prevEls = {
    imgPreview: { style: {}, removeAttribute() {}, src: '' },
    imgEmpty: { style: {} },
    imgClearRow: { style: {} },
    imgInfo: { textContent: '' }
  };
  let mockSize = 0;
  const sha = 'a'.repeat(64);
  const prevSandbox = {
    window: null,
    document: { getElementById: id => prevEls[id] || null },
    mediaUrl: () => '',
    currentImageData: '  media:bad',
    Math, Number
  };
  prevSandbox.window = prevSandbox;
  prevSandbox.DM_MEDIA = {
    isMediaRef: s => new RegExp('^media:[0-9a-f]{64}\\.(?:jpg|png|webp|gif)$').test(s),
    getSizeBytes: () => mockSize
  };
  vm.runInNewContext(prevMatch[0], prevSandbox);
  prevSandbox.updateImagePreview();
  assert.strictEqual(prevEls.imgInfo.textContent, 'Saved image');
  prevSandbox.currentImageData = `media:${sha}.jpg`;
  for (const badSz of [Infinity, NaN, -1]) {
    mockSize = badSz;
    prevSandbox.updateImagePreview();
    assert.strictEqual(prevEls.imgInfo.textContent, 'Saved image', `must sanitize ${String(badSz)}`);
  }
  mockSize = 2048;
  prevSandbox.updateImagePreview();
  assert.strictEqual(prevEls.imgInfo.textContent, '~2 KB JPEG');

  // exportBackupJson: malformed media: refs warned & cleared even with or without DM_MEDIA
  const expMatch = html.match(/async function exportBackupJson\(\)[\s\S]*?\n\}/);
  assert(expMatch, 'exportBackupJson must exist in index.html');
  let confirmMsg = '';
  let exportedJson = '';
  const expCards = [{ id: 'e1', image: '  media:../evil.jpg', backImage: 'MEDIA:abc.jpg', sentences: [] }];
  const expSandbox = {
    window: null,
    _exportingBackup: false,
    loadCards: () => expCards,
    loadStats: () => ({}),
    loadSettings: () => ({}),
    toast: () => {},
    confirm: m => { confirmMsg = m; return true; },
    navigator: {},
    Blob: class MockBlob { constructor(parts) { exportedJson = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {} }) },
    setTimeout: () => {},
    Date, Map, JSON, Object, RegExp, console
  };
  expSandbox.window = expSandbox;
  vm.runInNewContext(expMatch[0], expSandbox);
  await expSandbox.exportBackupJson();
  assert(confirmMsg.includes('2 screenshot(s)'), `expected 2 screenshot(s) warning, got: ${confirmMsg}`);
  const parsedExp = JSON.parse(exportedJson);
  assert.strictEqual(parsedExp.cards[0].image, '');
  assert.strictEqual(parsedExp.cards[0].backImage, '');

  // closeQuickMine guard in v2-shell.js
  const cqmMatch = shellSrc.match(/function closeQuickMine\(\)[\s\S]*?\n  \}/);
  assert(cqmMatch, 'closeQuickMine must exist in v2-shell.js');
  const ov = { hidden: false };
  let draftSaved = false;
  const cqmSandbox = {
    global: { _savingScene: true },
    document: { getElementById: id => id === 'quickMineOverlay' ? ov : null },
    S: () => ({ saveMineDraftNow: () => { draftSaved = true; } }),
    syncBodyLock: () => {},
    syncDraftDot: () => {},
    activeTab: 'scenes',
    renderHome: () => {}
  };
  vm.runInNewContext(cqmMatch[0], cqmSandbox);
  assert.strictEqual(cqmSandbox.closeQuickMine(), true, 'closeQuickMine must return true when open & saving');
  assert.strictEqual(ov.hidden, false, 'quickMineOverlay must remain open while saving');
  assert.strictEqual(draftSaved, false);

  // index.html source checks for save-lock invariants
  assert(html.includes('window._savingScene = false;') && html.includes('window._savingScene = true;'), 'must sync window._savingScene');
  assert(html.includes('#quickMineOverlay .overlay-head button'), 'must lock Quick Mine overlay header buttons during save');
  assert(html.includes('saveBtnWasDisabled'), 'must preserve pre-disabled saveSceneBtn state');
  assert(html.includes('if (!window._editingCardImgId)'), 'commitSavedSceneCard must skip clearImage during card image edit');
  for (const fn of ['toggleChip', 'setSlotActiveGroup', 'toggleSlotCharMode', 'removeSentenceSlot', 'onSentenceInput']) {
    const m = html.match(new RegExp(`function ${fn}\\([^)]*\\)\\s*\\{\\s*if \\(_savingScene\\) return;`));
    assert(m, `${fn} must guard with if (_savingScene) return;`);
  }
});

test('M2-i4 regressions: unified media scheme guard, strict base64, gc/migrate hardening, save-race guards', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const wordsSrc = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const shaA = 'a'.repeat(64);
  const validJpg = `media:${shaA}.jpg`;
  const validPng = `media:${'b'.repeat(64)}.png`;
  const dataPng = 'data:image/png;base64,AA==';

  // 1. Unified media: scheme guard rejects all C0 (0x00..0x1f), MVS, ZWSP/ZWNJ/ZWJ, BOM, and ASCII whitespace
  const badPrefixes = ['  ', '\u180e', '\u200b', '\u200c', '\u200d', '\ufeff'];
  for (let cp = 0x00; cp <= 0x1f; cp++) badPrefixes.push(String.fromCharCode(cp));
  const badRefs = badPrefixes.map(p => `${p}media:${shaA}.jpg`).concat([`\u0001MEDIA:../evil.jpg`]);

  const bareMediaSb = { console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error, window: null };
  bareMediaSb.window = bareMediaSb;
  vm.runInNewContext(mediaSrc, bareMediaSb, { filename: 'dm-media.js' });
  const BM = bareMediaSb.DM_MEDIA;
  for (const bad of badRefs) {
    assert.strictEqual(BM.resolveUrl(bad), '', `dm-media resolveUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(await BM.resolveDataUrl(bad), '', `dm-media resolveDataUrl must reject ${JSON.stringify(bad)}`);
  }

  // index.html mediaUrl fallback (DM_MEDIA absent)
  const idxMediaMatch = html.match(/function mediaUrl\(x\)[\s\S]*?\n\}/);
  assert(idxMediaMatch, 'index.html mediaUrl must exist');
  const idxMediaSb = { window: {} };
  vm.runInNewContext(idxMediaMatch[0], idxMediaSb);
  for (const bad of badRefs) {
    assert.strictEqual(idxMediaSb.mediaUrl(bad), '', `index.html mediaUrl must reject ${JSON.stringify(bad)}`);
  }

  // v2-shell.js and v2-words.js fallback mediaUrl (DM_MEDIA absent)
  for (const [label, src] of [['v2-shell.js', shellSrc], ['v2-words.js', wordsSrc]]) {
    const mm = src.match(/function mediaUrl\(x\)[\s\S]*?\n  \}/);
    assert(mm, `${label} mediaUrl must exist`);
    const sb = { global: {} };
    vm.runInNewContext(mm[0], sb);
    for (const bad of badRefs) {
      assert.strictEqual(sb.mediaUrl(bad), '', `${label} mediaUrl must reject ${JSON.stringify(bad)}`);
    }
    assert.strictEqual(sb.mediaUrl(dataPng), dataPng, `${label} mediaUrl must pass through data:image`);
  }

  // index.html updateImagePreview treats C0/ZWSP/BOM media: as malformed ('Saved image', 0 bytes)
  const prevMatch = html.match(/function updateImagePreview\(\)[\s\S]*?\n\}/);
  assert(prevMatch, 'updateImagePreview must exist');
  const prevEls = {
    imgPreview: { style: {}, removeAttribute() {}, src: '' },
    imgEmpty: { style: {} },
    imgClearRow: { style: {} },
    imgInfo: { textContent: '' }
  };
  const prevSb = {
    window: {},
    document: { getElementById: id => prevEls[id] || null },
    mediaUrl: () => '',
    currentImageData: '',
    Math, Number
  };
  vm.runInNewContext(prevMatch[0], prevSb);
  for (const bad of ['\u0001media:../evil.jpg', '\u200bmedia:abc.jpg', '\ufeffMEDIA:abc.jpg']) {
    prevSb.currentImageData = bad;
    prevSb.updateImagePreview();
    assert.strictEqual(prevEls.imgInfo.textContent, 'Saved image', `updateImagePreview must reject ${JSON.stringify(bad)}`);
  }

  // index.html exportBackupJson warns & strips C0/ZWSP/BOM media: refs
  const expMatch = html.match(/async function exportBackupJson\(\)[\s\S]*?\n\}/);
  assert(expMatch, 'exportBackupJson must exist');
  let confirmMsg = '';
  let exportedJson = '';
  const expSb = {
    window: {},
    _exportingBackup: false,
    loadCards: () => [{ id: 'c1', image: `\u0001media:${shaA}.jpg`, backImage: `\u200bmedia:${shaA}.jpg`, sentences: [] }],
    loadStats: () => ({}),
    loadSettings: () => ({}),
    toast: () => {},
    confirm: m => { confirmMsg = m; return true; },
    navigator: {},
    Blob: class MockBlob { constructor(parts) { exportedJson = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {} }) },
    setTimeout: () => {},
    Date, Map, JSON, Object, RegExp, console
  };
  vm.runInNewContext(expMatch[0], expSb);
  await expSb.exportBackupJson();
  assert(confirmMsg.includes('2 screenshot(s)'), `expected 2 screenshot(s) warning, got: ${confirmMsg}`);
  const parsedExp = JSON.parse(exportedJson);
  assert.strictEqual(parsedExp.cards[0].image, '');
  assert.strictEqual(parsedExp.cards[0].backImage, '');

  // shot-editor.js fallback media: regex unified
  assert(
    shotSrc.includes('/^[\\s\\u0000-\\u001f\\u180e\\u200b-\\u200d\\ufeff]*m[\\t\\n\\r]*e[\\t\\n\\r]*d[\\t\\n\\r]*i[\\t\\n\\r]*a[\\t\\n\\r]*:/i'),
    'shot-editor.js must use unified media: scheme regex'
  );

  // 2. parseBackupPayload strict base64 mod-4 and padding validation (pure { escHtml } VM)
  const m = html.match(/function ensureSentenceIds[\s\S]*?function freshId/);
  const m2 = html.match(/function cleanCardMarkup[\s\S]*?function importBackupJson/);
  assert(m && m2, 'parseBackupPayload extraction boundaries must stay intact');
  const parseSb = { escHtml: s => String(s || '') };
  parseSb.window = parseSb;
  vm.runInNewContext(
    m[0].replace(/function freshId$/, '') + '\n' +
    m2[0].replace(/function importBackupJson$/, ''),
    parseSb
  );
  const makeBackup = img => ({
    version: 2,
    cards: [{ id: 'b1', createdAt: 1, exported: false, image: img, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }]
  });
  for (const badB64 of ['A', 'AA', 'AAA', 'A=', 'AAAAA=', 'AA===', 'A=AA']) {
    assert.throws(
      () => parseSb.parseBackupPayload(makeBackup(`data:image/png;base64,${badB64}`)),
      /Invalid image/,
      `parseBackupPayload must reject base64 ${JSON.stringify(badB64)}`
    );
  }
  for (const goodB64 of ['AA==', 'AAA=', 'AAAA']) {
    const ok = parseSb.parseBackupPayload(makeBackup(`data:image/png;base64,${goodB64}`));
    assert.strictEqual(ok.cards.length, 1, `parseBackupPayload must accept base64 ${JSON.stringify(goodB64)}`);
  }
  assert(html.includes('some images could not be migrated'), 'importBackupJson must warn when ingestCardImages reports failures');

  // 3. dm-media.js gc() rejects spoofed non-iterable Set, avoids Number() coercion, and migrateLocalStorage counts non-array re-read failures
  let pruneCalls = 0;
  let mockPruneRet = 0;
  let getSizeCalls = 0;
  let mockSize = 2048;
  const nativeSb = {
    console, Map, Set, Symbol, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  nativeSb.window = nativeSb;
  nativeSb.AndroidBridge = {
    saveMedia: () => JSON.stringify({ ref: validJpg, sizeBytes: 2048 }),
    getMediaSize: () => { getSizeCalls++; return mockSize; },
    pruneUnusedMedia: () => { pruneCalls++; return mockPruneRet; }
  };
  vm.runInNewContext(mediaSrc, nativeSb, { filename: 'dm-media.js' });
  const NM = nativeSb.DM_MEDIA;
  await NM.putDataUrl(dataPng);
  const callsCached = getSizeCalls;
  assert.strictEqual(NM.getSizeBytes(validJpg), 2048);
  assert.strictEqual(getSizeCalls, callsCached, 'sizeBytes should be cached before gc');

  const fakeSet = { [Symbol.toStringTag]: 'Set' };
  assert.strictEqual(await BM.gc(fakeSet), 0, 'browser gc must reject non-iterable fake Set without throwing');
  assert.strictEqual(await NM.gc(fakeSet), 0, 'native gc must reject non-iterable fake Set without throwing');
  assert.strictEqual(pruneCalls, 0, 'fake Set must not invoke pruneUnusedMedia');

  mockSize = 0;
  for (const badRet of ['3.9', true, [5], -5, NaN, Infinity]) {
    mockPruneRet = badRet;
    assert.strictEqual(await NM.gc([validPng]), 0, `native gc must return 0 for ${JSON.stringify(badRet)}`);
    assert.strictEqual(NM.getSizeBytes(validJpg), 2048, `native gc must NOT evict _sizeCache for ${JSON.stringify(badRet)}`);
    assert.strictEqual(getSizeCalls, callsCached, 'cache must remain intact after ignored return');
  }
  mockPruneRet = 2;
  assert.strictEqual(await NM.gc([validPng]), 2, 'native gc must return positive finite number');
  assert.strictEqual(NM.getSizeBytes(validJpg), 0, 'native gc must evict _sizeCache on real positive deletion count');
  assert.strictEqual(getSizeCalls, callsCached + 1);

  for (const badRead2 of [null, {}]) {
    let rc = 0;
    let saveCalled = false;
    const res = await NM.migrateLocalStorage(
      () => (++rc === 1 ? [
        { id: 'm1', image: dataPng, backImage: '', sentences: [] },
        { id: 'm2', image: 'data:image/png;base64,AAA=', backImage: '', sentences: [] }
      ] : badRead2),
      () => { saveCalled = true; return true; }
    );
    assert.strictEqual(saveCalled, false, `must not writeCards when re-read returns ${JSON.stringify(badRead2)}`);
    assert.strictEqual(res.migratedCount, 0);
    assert.strictEqual(res.failedCount, 2, `failedCount must equal replacements.size (2) for re-read ${JSON.stringify(badRead2)}`);
  }

  // 4. Static & VM assertions for save-race guards
  const carMatch = html.match(/function carApplyLines\(\)[\s\S]*?\n\}/);
  assert(carMatch, 'carApplyLines must exist');
  assert(/function carApplyLines\(\)\s*\{\s*if \(_savingScene\) return;/.test(carMatch[0]), 'carApplyLines must guard entry with _savingScene');
  assert(carMatch[0].includes('pickToken !== _imagePickGen || window._editingCardImgId || _savingScene'), 'carApplyLines post-await must guard _savingScene');

  const ocrMatch = html.match(/async function runMineOcr\(\)[\s\S]*?\n\}/);
  assert(ocrMatch, 'runMineOcr must exist');
  assert(ocrMatch[0].includes('_unlockOcrBtnAfterSave = btn'), 'runMineOcr finally must defer unlock via _unlockOcrBtnAfterSave during save');
  let resolveOcr;
  const ocrBtn = { disabled: false, innerHTML: '<span>OCR</span>', textContent: '' };
  let ocrSlots = [{ text: '' }];
  let ocrRendered = false;
  const ocrToasts = [];
  const ocrSb = {
    _savingScene: false,
    _unlockOcrBtnAfterSave: null,
    currentBackImageData: '',
    currentImageData: dataPng,
    sentenceSlots: ocrSlots,
    mediaUrl: x => x,
    document: { getElementById: id => id === 'ocrShotBtn' ? ocrBtn : null },
    window: { runDragonOcr: () => new Promise(r => { resolveOcr = r; }) },
    onSentenceInput: (i, t) => { ocrSlots[i].text = t; },
    addSentenceSlot: t => ocrSlots.push({ text: t }),
    renderSentences: () => { ocrRendered = true; },
    toast: msg => ocrToasts.push(msg),
    String, Math
  };
  vm.runInNewContext(ocrMatch[0], ocrSb);
  const ocrPromise = ocrSb.runMineOcr();
  assert.strictEqual(ocrBtn.disabled, true);
  ocrSb._savingScene = true;
  resolveOcr('晚到的字幕');
  await ocrPromise;
  assert.strictEqual(ocrSlots.length, 1, 'late OCR resolving mid-save must not add sentence slots');
  assert.strictEqual(ocrSlots[0].text, '', 'late OCR resolving mid-save must not overwrite sentence text');
  assert.strictEqual(ocrRendered, false, 'late OCR resolving mid-save must not re-render sentences');
  assert.strictEqual(ocrToasts.length, 0, 'late OCR resolving mid-save must not toast');
  assert.strictEqual(ocrBtn.disabled, true, 'late OCR resolving mid-save must keep button disabled');
  assert.strictEqual(ocrBtn.innerHTML, '<span>OCR</span>', 'late OCR resolving mid-save must restore button label');
  assert.strictEqual(ocrSb._unlockOcrBtnAfterSave, ocrBtn, 'late OCR must hand button unlock to saveSceneCard');

  const saveMatch = html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/);
  assert(saveMatch, 'saveSceneCard must exist');
  assert(/catch\s*\(\s*e\s*\)\s*\{[\s\S]*?Could not save scene:/.test(saveMatch[0]), 'saveSceneCard async IIFE must catch errors and toast');
  assert(saveMatch[0].includes('if (_unlockOcrBtnAfterSave)'), 'saveSceneCard finally must release _unlockOcrBtnAfterSave');

  assert(/shotUse'\)\.onclick=async\(\)=>\{\s*if\(drag\|\|crop\|\|_shotSaving\|\|!backReady\|\|window\._savingScene\)return;/.test(shotSrc), 'shotUse.onclick must guard window._savingScene');
  assert(/editShot'\)\.onclick=\(\)=>\{\s*if\(window\._savingScene\)return;/.test(shotSrc), 'editShot.onclick must guard window._savingScene');
  assert(/img\.onload=\(\)=>\{\s*if\(n!==generation\)return;\s*if\(window\._savingScene\)\{close\(\);return;\}/.test(shotSrc), 'shot-editor img.onload must close & return when window._savingScene');
});

test('M2-i5 regressions: gc real Set brand check, WHATWG media scheme guard, save/OCR/carousel/onerror races', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const wordsSrc = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const shaA = 'a'.repeat(64);
  const validJpg = `media:${shaA}.jpg`;
  const dataPng = 'data:image/png;base64,AA==';

  // 1. gc() real Set internal-slot brand check & safe iteration (native + browser + cross-realm)
  let pruneCalls = 0;
  let lastPruneArg = null;
  let idbOpenCalls = 0;
  const nativeSb = {
    console, Map, Set, Symbol, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  nativeSb.window = nativeSb;
  nativeSb.AndroidBridge = {
    saveMedia: () => JSON.stringify({ ref: validJpg, sizeBytes: 1024 }),
    getMediaSize: () => 1024,
    pruneUnusedMedia: arg => { pruneCalls++; lastPruneArg = JSON.parse(arg); return 1; }
  };
  vm.runInNewContext(mediaSrc, nativeSb, { filename: 'dm-media.js' });
  const NM = nativeSb.DM_MEDIA;

  const browserSb = {
    console, Map, Set, Symbol, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} },
    indexedDB: { open: () => { idbOpenCalls++; throw new Error('IDB should not open'); } }
  };
  browserSb.window = browserSb;
  vm.runInNewContext(mediaSrc, browserSb, { filename: 'dm-media.js' });
  const BM = browserSb.DM_MEDIA;

  const spoofIterSet = { [Symbol.toStringTag]: 'Set', *[Symbol.iterator]() {} };
  const throwingTagObj = {};
  Object.defineProperty(throwingTagObj, Symbol.toStringTag, { get() { throw new Error('tag boom'); } });
  const throwingIterFake = { [Symbol.toStringTag]: 'Set' };
  Object.defineProperty(throwingIterFake, Symbol.iterator, { get() { throw new Error('iter getter exploded'); } });
  const realSetThrowingIter = new Set([validJpg]);
  Object.defineProperty(realSetThrowingIter, Symbol.iterator, { get() { throw new Error('real set iter throw'); } });

  for (const [label, bad] of [
    ['spoof iterable Set', spoofIterSet],
    ['throwing Symbol.toStringTag getter', throwingTagObj],
    ['throwing fake Symbol.iterator getter', throwingIterFake],
    ['real Set with throwing Symbol.iterator', realSetThrowingIter]
  ]) {
    assert.strictEqual(await NM.gc(bad), 0, `native gc must return 0 for ${label}`);
    assert.strictEqual(await BM.gc(bad), 0, `browser gc must return 0 for ${label}`);
  }
  assert.strictEqual(pruneCalls, 0, 'invalid/throwing Set inputs must never invoke pruneUnusedMedia');
  assert.strictEqual(idbOpenCalls, 0, 'invalid/throwing Set inputs must never touch IndexedDB');

  const crossRealmSet = vm.runInNewContext('new Set([ref])', { ref: validJpg });
  assert.strictEqual(await NM.gc(crossRealmSet), 1, 'native gc must accept cross-realm real Set');
  assert.strictEqual(pruneCalls, 1);
  assert.deepStrictEqual(lastPruneArg, [validJpg]);

  // 2. All 7 media scheme regex literals are byte-for-byte identical and block WHATWG tab/LF/CR bypasses
  const expectedLiteral = '/^[\\s\\u0000-\\u001f\\u180e\\u200b-\\u200d\\ufeff]*m[\\t\\n\\r]*e[\\t\\n\\r]*d[\\t\\n\\r]*i[\\t\\n\\r]*a[\\t\\n\\r]*:/i';
  const rePattern = /\/\^\[\\s\\u0000-\\u001f\\u180e\\u200b-\\u200d\\ufeff\]\*m\[\\t\\n\\r\]\*e\[\\t\\n\\r\]\*d\[\\t\\n\\r\]\*i\[\\t\\n\\r\]\*a\[\\t\\n\\r\]\*:\/i/g;
  const counts = {
    'dm-media.js': (mediaSrc.match(rePattern) || []).length,
    'index.html': (html.match(rePattern) || []).length,
    'shot-editor.js': (shotSrc.match(rePattern) || []).length,
    'v2-shell.js': (shellSrc.match(rePattern) || []).length,
    'v2-words.js': (wordsSrc.match(rePattern) || []).length
  };
  assert.deepStrictEqual(counts, {
    'dm-media.js': 1,
    'index.html': 3,
    'shot-editor.js': 1,
    'v2-shell.js': 1,
    'v2-words.js': 1
  }, `expected 7 exact WHATWG media regex literals across 5 files, got ${JSON.stringify(counts)}`);
  for (const [name, src] of [['dm-media.js', mediaSrc], ['index.html', html], ['shot-editor.js', shotSrc], ['v2-shell.js', shellSrc], ['v2-words.js', wordsSrc]]) {
    assert(!src.includes('*media:/i'), `${name} must not retain old prefix-only *media:/i regex`);
    assert(src.includes(expectedLiteral), `${name} must contain exact WHATWG media regex literal`);
  }

  const whatwgBad = [
    'm\tedia:x.jpg',
    'me\ndia:x.jpg',
    'me\rdia:x.jpg',
    'm\ne\rd\ti\na:x.jpg',
    'media\t:x.jpg',
    '  Me\tDiA:x.jpg',
    '\u0001media:x.jpg',
    '\u200bMEDIA:x.jpg'
  ];
  const fnSb = { window: {}, global: {}, console, String, RegExp };
  vm.runInNewContext(html.match(/function mediaUrl\(x\)[\s\S]*?\n\}/)[0], fnSb);
  const shellMu = shellSrc.match(/function mediaUrl\(x\)[\s\S]*?\n  \}/)[0];
  vm.runInNewContext(shellMu + '\nthis.shellMediaUrl = mediaUrl;', fnSb);
  const wordsMu = wordsSrc.match(/function mediaUrl\(x\)[\s\S]*?\n  \}/)[0];
  vm.runInNewContext(wordsMu + '\nthis.wordsMediaUrl = mediaUrl;', fnSb);
  const shotResolveLine = shotSrc.match(/const resolve=v=>[^;]+;/)[0];
  vm.runInNewContext(shotResolveLine + '\nthis.shotResolve = resolve;', fnSb);

  const prevSb = {
    currentImageData: '',
    mediaUrl: () => '',
    window: { DM_MEDIA: { isMediaRef: () => false, getSizeBytes: () => 0 } },
    document: { getElementById: id => prevEls[id] },
    Math, Number
  };
  const prevEls = {
    imgPreview: { src: '', style: {}, removeAttribute() { this.src = ''; } },
    imgEmpty: { style: {} },
    imgClearRow: { style: {} },
    imgInfo: { textContent: '' }
  };
  vm.runInNewContext(html.match(/function updateImagePreview\(\)[\s\S]*?\n\}/)[0], prevSb);

  for (const bad of whatwgBad) {
    assert.strictEqual(NM.resolveUrl(bad), '', `DM_MEDIA.resolveUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(await NM.resolveDataUrl(bad), '', `DM_MEDIA.resolveDataUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(fnSb.mediaUrl(bad), '', `index.html mediaUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(fnSb.shellMediaUrl(bad), '', `v2-shell mediaUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(fnSb.wordsMediaUrl(bad), '', `v2-words mediaUrl must reject ${JSON.stringify(bad)}`);
    assert.strictEqual(fnSb.shotResolve(bad), '', `shot-editor fallback resolve must reject ${JSON.stringify(bad)}`);
    prevSb.currentImageData = bad;
    prevSb.updateImagePreview();
    assert.strictEqual(prevEls.imgInfo.textContent, 'Saved image', `updateImagePreview must treat ${JSON.stringify(bad)} as malformed`);
  }
  assert.strictEqual(fnSb.shotResolve({ toString: () => 'media:x.jpg' }), '', 'shot-editor fallback resolve must guard non-string values');

  const expMatch = html.match(/async function exportBackupJson\(\)[\s\S]*?\n\}/);
  let expMsg = '';
  let expJson = '';
  const expSb = {
    _exportingBackup: false,
    window: {},
    loadCards: () => whatwgBad.map((bad, i) => ({ id: 'w' + i, image: bad, backImage: '', sentences: [] })),
    loadMeta: () => ({}),
    loadStats: () => ({}),
    loadSettings: () => ({}),
    toast: () => {},
    confirm: m => { expMsg = m; return true; },
    Blob: class MockBlob { constructor(parts) { expJson = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {} }) },
    setTimeout: () => {},
    Date, Map, JSON, Object, RegExp, console
  };
  vm.runInNewContext(expMatch[0], expSb);
  await expSb.exportBackupJson();
  assert(expMsg.includes(`${whatwgBad.length} screenshot(s)`), `exportBackupJson must warn for all ${whatwgBad.length} WHATWG bypasses, got: ${expMsg}`);
  const expCards = JSON.parse(expJson).cards;
  for (let i = 0; i < whatwgBad.length; i++) {
    assert.strictEqual(expCards[i].image, '', `exportBackupJson must strip ${JSON.stringify(whatwgBad[i])}`);
  }

  // 3. runMineOcr() ignores stale completion/rejection/status after _imagePickGen++ (post-save cleared form)
  const ocrMatch = html.match(/async function runMineOcr\(\)[\s\S]*?\n\}/);
  let resolveLateOcr, rejectLateOcr, statusCb;
  const ocrBtn = { disabled: false, innerHTML: '<span>OCR</span>', textContent: '' };
  const ocrSlots = [{ text: '' }];
  let ocrRendered = false;
  const ocrToasts = [];
  const ocrSb = {
    _savingScene: false,
    _imagePickGen: 1,
    _unlockOcrBtnAfterSave: null,
    currentBackImageData: '',
    currentImageData: dataPng,
    sentenceSlots: ocrSlots,
    mediaUrl: x => x,
    document: { getElementById: id => id === 'ocrShotBtn' ? ocrBtn : null },
    window: { runDragonOcr: (_src, onSt) => { statusCb = onSt; return new Promise((r, j) => { resolveLateOcr = r; rejectLateOcr = j; }); } },
    onSentenceInput: (i, t) => { ocrSlots[i].text = t; },
    addSentenceSlot: t => ocrSlots.push({ text: t }),
    renderSentences: () => { ocrRendered = true; },
    toast: msg => ocrToasts.push(msg),
    String, Math
  };
  vm.runInNewContext(ocrMatch[0], ocrSb);
  const ocrP1 = ocrSb.runMineOcr();
  ocrSb._imagePickGen = 2;
  ocrSb.currentImageData = '';
  statusCb('50%');
  assert.strictEqual(ocrBtn.textContent, 'OCR...', 'status callback must skip updates after _imagePickGen changes');
  resolveLateOcr('幽灵句子');
  await ocrP1;
  assert.strictEqual(ocrSlots[0].text, '', 'stale OCR completion after post-save form clear must leave slots[0] empty');
  assert.strictEqual(ocrRendered, false);
  assert.strictEqual(ocrToasts.length, 0, 'stale OCR completion must not toast');
  assert.strictEqual(ocrBtn.disabled, false, 'stale OCR completion after save ended must unlock button');
  assert.strictEqual(ocrBtn.innerHTML, '<span>OCR</span>');

  ocrSb.currentImageData = dataPng;
  const ocrP2 = ocrSb.runMineOcr();
  ocrSb._imagePickGen = 3;
  ocrSb.currentImageData = '';
  rejectLateOcr(new Error('stale fail'));
  await ocrP2;
  assert.strictEqual(ocrToasts.length, 0, 'stale OCR rejection after _imagePickGen++ must not toast');
  assert.strictEqual(ocrBtn.disabled, false);

  // 4. saveSceneCard() guards window._editingCardImgId and catches sync commitSavedSceneCard throw
  const saveMatch = html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/);
  let commitCalls = 0;
  const saveToasts = [];
  const saveSb = {
    _savingScene: false,
    _unlockOcrBtnAfterSave: null,
    window: { _editingCardImgId: 'card_1', _savingScene: false },
    sentenceSlots: [{ text: '你好', clozeGroups: { 0: 1 } }],
    currentImageData: validJpg,
    currentBackImageData: '',
    document: { getElementById: id => ({ value: id === 'sceneContextSelect' ? 'default' : 'hello', checked: false }), querySelectorAll: () => [] },
    buildSentenceRecords: () => [{ text: '你好' }],
    freshId: () => 'id1',
    commitSavedSceneCard: () => { commitCalls++; throw new Error('SYNC_BOOM'); },
    toast: msg => saveToasts.push(msg),
    Date, Object, RegExp
  };
  vm.runInNewContext(saveMatch[0], saveSb);
  saveSb.saveSceneCard();
  assert.strictEqual(commitCalls, 0, 'saveSceneCard must bail out while window._editingCardImgId is set');
  saveSb.window._editingCardImgId = '';
  saveSb.saveSceneCard();
  assert.strictEqual(commitCalls, 1, 'saveSceneCard must run commitSavedSceneCard when not editing card image');
  assert.strictEqual(saveToasts[0], 'Could not save scene: SYNC_BOOM', 'sync commitSavedSceneCard throw must be caught and toasted');

  // 5. carApplyLines() checks _savingScene before calling persistMediaDataUrl
  const carMatch = html.match(/function carApplyLines\(\)[\s\S]*?\n\}/);
  let persistCalls = 0;
  let mockCarImg = null;
  const carSb = {
    _savingScene: false,
    _imagePickGen: 0,
    carMainIdx: 0,
    carSlides: ['data:image/png;base64,AA=='],
    sentenceSlots: [{ text: '' }],
    currentImageData: '',
    currentBackImageData: '',
    window: { _editingCardImgId: '' },
    document: {
      getElementById: id => id === 'carNote' ? { value: '' } : null,
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toDataURL: () => dataPng })
    },
    Image: function MockImg() { mockCarImg = this; this.width = 10; this.height = 10; },
    persistMediaDataUrl: async () => { persistCalls++; return validJpg; },
    onSentenceInput: () => {},
    addSentenceSlot: () => {},
    renderSentences: () => {},
    updateImagePreview: () => {},
    closeCarousel: () => {},
    toast: () => {},
    String, Math
  };
  vm.runInNewContext(carMatch[0], carSb);
  carSb.carApplyLines();
  assert(mockCarImg && typeof mockCarImg.onload === 'function', 'carApplyLines must assign _img.onload');
  carSb._savingScene = true;
  await mockCarImg.onload();
  assert.strictEqual(persistCalls, 0, 'carApplyLines _img.onload must check _savingScene before persistMediaDataUrl');

  // 6. shot-editor.js img.onerror closes silently when window._savingScene is true
  assert(
    /img\.onerror=\(\)=>\{if\(n!==generation\)return;if\(window\._savingScene\)\{close\(\);return;\}close\(\);toast\('Could not open screenshot'\);\};/.test(shotSrc),
    'shot-editor.js img.onerror must close silently during window._savingScene'
  );
});

test('M2-i6 regressions: gc iterator/proxy hardening, shot-editor busy/draft-race/saveCards-throw, index.html guards', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const wordsSrc = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);
  const validJpg = `media:${shaA}.jpg`;
  const validPng = `media:${shaB}.png`;
  const dataPng = 'data:image/png;base64,AA==';

  // 1. dm-media.js gc(): spoofed own empty [Symbol.iterator] on Set/Array + revoked Proxies (native + IDB)
  const nativeKeepCalls = [];
  const nativeSb = {
    console, Map, Set, Symbol, Proxy, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  nativeSb.window = nativeSb;
  nativeSb.AndroidBridge = {
    saveMedia: () => JSON.stringify({ ref: validJpg, sizeBytes: 100 }),
    getMediaSize: () => 100,
    pruneUnusedMedia: arg => { nativeKeepCalls.push(JSON.parse(arg).slice().sort()); return 0; }
  };
  vm.runInNewContext(mediaSrc, nativeSb, { filename: 'dm-media.js' });
  const NM = nativeSb.DM_MEDIA;

  const idbRows = new Map([
    [`${shaA}.jpg`, { name: `${shaA}.jpg`, blob: {}, sizeBytes: 10, updatedAt: 1 }],
    [`${shaB}.png`, { name: `${shaB}.png`, blob: {}, sizeBytes: 10, updatedAt: 1 }]
  ]);
  let idbOpenCalls = 0;
  const makeMockIdb = () => ({
    open: () => {
      idbOpenCalls++;
      const req = {
        result: {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction: () => {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                openCursor: () => {
                  const keys = Array.from(idbRows.keys());
                  let idx = 0;
                  const creq = { onsuccess: null, onerror: null, result: null };
                  const step = () => {
                    if (idx >= keys.length) {
                      creq.result = null;
                      if (creq.onsuccess) creq.onsuccess();
                      if (tx.oncomplete) tx.oncomplete();
                      return;
                    }
                    const k = keys[idx++];
                    creq.result = {
                      value: idbRows.get(k),
                      delete() { idbRows.delete(k); },
                      continue() { Promise.resolve().then(step); }
                    };
                    if (creq.onsuccess) creq.onsuccess();
                  };
                  Promise.resolve().then(step);
                  return creq;
                }
              })
            };
            return tx;
          }
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null
      };
      Promise.resolve().then(() => { if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  });
  const browserSb = {
    console, Map, Set, Symbol, Proxy, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} },
    indexedDB: makeMockIdb()
  };
  browserSb.window = browserSb;
  vm.runInNewContext(mediaSrc, browserSb, { filename: 'dm-media.js' });
  const BM = browserSb.DM_MEDIA;

  const revArr = Proxy.revocable([], {}); revArr.revoke();
  const revSet = Proxy.revocable(new Set([validJpg]), {}); revSet.revoke();
  const revObj = Proxy.revocable({}, {}); revObj.revoke();
  for (const [label, rev] of [['revoked Array proxy', revArr.proxy], ['revoked Set proxy', revSet.proxy], ['revoked Object proxy', revObj.proxy]]) {
    assert.strictEqual(await NM.gc(rev), 0, `native gc must return 0 for ${label}`);
    assert.strictEqual(await BM.gc(rev), 0, `browser gc must return 0 for ${label}`);
  }
  assert.strictEqual(nativeKeepCalls.length, 0, 'revoked proxies must never invoke pruneUnusedMedia');
  assert.strictEqual(idbOpenCalls, 0, 'revoked proxies must never open IDB');

  const emptyIterSet = new Set([validJpg, validPng]);
  Object.defineProperty(emptyIterSet, Symbol.iterator, { value: () => ({ next: () => ({ done: true }) }) });
  const emptyIterArr = [validJpg, validPng];
  Object.defineProperty(emptyIterArr, Symbol.iterator, { value: () => ({ next: () => ({ done: true }) }) });
  const expectedKeep = [validJpg, validPng].sort();

  assert.strictEqual(await NM.gc(emptyIterSet), 0);
  assert.strictEqual(await NM.gc(emptyIterArr), 0);
  assert.deepStrictEqual(nativeKeepCalls, [expectedKeep, expectedKeep], 'native gc must preserve refs despite emptied own [Symbol.iterator]');

  assert.strictEqual(await BM.gc(emptyIterSet), 0);
  assert.strictEqual(idbRows.size, 2, 'IDB gc must retain all refs for Set with emptied own [Symbol.iterator]');
  assert.strictEqual(await BM.gc(emptyIterArr), 0);
  assert.strictEqual(idbRows.size, 2, 'IDB gc must retain all refs for Array with emptied own [Symbol.iterator]');

  // 2. shot-editor.js: _isShotBusy, draft-mode shotUse races, saveCards sync throw, bi.onload/onerror mid-save
  const makeCtx = canvasEl => ({
    fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
    drawImage(src) {
      if (src && src._tag) canvasEl._tag = src._tag;
      else if (src && src.dataTag) canvasEl._tag = src.dataTag;
      if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
    },
    fillRect() { canvasEl._masked = true; },
    strokeRect() {}, setLineDash() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
    save() {}, restore() {}, clearRect() {},
    getImageData(_x, _y, w, h) { return { width: w, height: h, dataTag: canvasEl._tag, masked: !!canvasEl._masked }; },
    putImageData(d) { canvasEl.width = d.width; canvasEl.height = d.height; canvasEl._tag = d.dataTag; canvasEl._masked = !!d.masked; }
  });
  const makeEl = (id, tag) => {
    const el = {
      id, tagName: tag || 'BUTTON', hidden: false, disabled: false, value: '18', textContent: '',
      innerHTML: '', dataset: {}, style: {}, parentElement: { clientWidth: 360 },
      width: 0, height: 0, _tag: '', _masked: false,
      focus() {}, setAttribute() {}, getAttribute() { return null; }, setPointerCapture() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
      addEventListener() {},
      toDataURL() { return 'data:image/jpeg;base64,' + Buffer.from(el._tag + (el._masked ? ':m' : ':c')).toString('base64'); }
    };
    if (tag === 'CANVAS') { const c = makeCtx(el); el.getContext = () => c; }
    return el;
  };
  const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => Object.assign(makeEl('tool_' + t, 'BUTTON'), { dataset: { tool: t } }));
  const els = {
    shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), { hidden: true, querySelectorAll: sel => sel === '[data-tool]' ? toolEls : [] }),
    shotCanvas: makeEl('shotCanvas', 'CANVAS'), shotCancel: makeEl('shotCancel', 'BUTTON'),
    shotHint: makeEl('shotHint', 'P'), shotWidth: makeEl('shotWidth', 'INPUT'),
    shotUndo: makeEl('shotUndo', 'BUTTON'), shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
    shotCrop: makeEl('shotCrop', 'BUTTON'), shotUse: makeEl('shotUse', 'BUTTON'),
    shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'), shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
    shotNoteSend: makeEl('shotNoteSend', 'BUTTON'), shotNote: Object.assign(makeEl('shotNote', 'TEXTAREA'), { value: '' }),
    editShot: makeEl('editShot', 'BUTTON'),
    quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false })
  };
  const createdImages = [];
  const shotToasts = [];
  let draftSavedCount = 0;
  let mockPickGen = 0;
  let saveCardsFn = () => true;
  let putFn = async () => ({ ref: validJpg });
  function MockImg() {
    const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, _tag: '', _src: '' };
    Object.defineProperty(img, 'src', {
      get() { return img._src; },
      set(v) { img._src = v; img._tag = v.includes('back') ? 'bi' : 'img'; }
    });
    createdImages.push(img);
    return img;
  }
  const shotSb = {
    window: null,
    document: {
      getElementById: id => els[id] || null,
      createElement: t => makeEl('tmp', t.toUpperCase()),
      body: { classList: { add() {}, remove() {} } },
      addEventListener: () => {}
    },
    Image: MockImg,
    currentImageData: 'data:image/png;base64,ZnJvbnQ=',
    currentBackImageData: '',
    sentenceSlots: [{ text: '' }],
    autoPinyin: () => '',
    renderSentences: () => {},
    updateImagePreview: () => {},
    loadCards: () => [{ id: 'card_1', image: 'front', backImage: '', sentences: [] }],
    saveCards: cards => saveCardsFn(cards),
    refreshUI: () => {},
    toast: m => shotToasts.push(m),
    DM_MEDIA: { resolveUrl: v => v, putDataUrl: d => putFn(d) },
    _getImagePickGen: () => mockPickGen,
    _savingScene: false,
    _editingCardImgId: '',
    v2SaveMineDraft: () => { draftSavedCount++; },
    innerHeight: 800,
    console, Array, Math, Number, String, JSON, Buffer, Promise
  };
  shotSb.window = shotSb;
  shotSb.addEventListener = () => {};
  vm.runInNewContext(shotSrc, shotSb, { filename: 'shot-editor.js' });

  // _isShotBusy lifecycle
  assert.strictEqual(shotSb.window._isShotBusy(), false, '_isShotBusy must be false when idle');
  els.editShot.onclick();
  const lf = createdImages.pop();
  assert.strictEqual(shotSb.window._isShotBusy(), true, '_isShotBusy must be true while loading');
  lf.onload();
  assert.strictEqual(shotSb.window._isShotBusy(), true, '_isShotBusy must be true while dialog open');
  els.shotCancel.onclick();
  assert.strictEqual(shotSb.window._isShotBusy(), false, '_isShotBusy must be false after close');

  // Helper to open draft Shot Editor with optional back image
  const openDraftEditor = (hasBack) => {
    shotSb.window._savingScene = false;
    shotSb.window._editingCardImgId = '';
    shotSb.currentImageData = 'data:image/png;base64,ZnJvbnQ=';
    shotSb.currentBackImageData = hasBack ? 'data:image/png;base64,YmFjaw==' : '';
    draftSavedCount = 0;
    shotToasts.length = 0;
    els.editShot.onclick();
    const f = createdImages.pop();
    f.naturalWidth = 100; f.naturalHeight = 50; f._tag = 'img';
    f.onload();
    if (hasBack) {
      const b = createdImages.pop();
      b.naturalWidth = 100; b.naturalHeight = 50; b._tag = 'bi';
      b.onload();
    }
  };

  // M2f: draft shotUse bails out if _savingScene turns true or _getImagePickGen changes (front & back awaits)
  for (const [label, hasBack, failAt, mutate] of [
    ['front await + _savingScene', false, 1, () => { shotSb.window._savingScene = true; shotSb.currentImageData = ''; shotSb.currentBackImageData = ''; }],
    ['front await + _imagePickGen', false, 1, () => { mockPickGen++; shotSb.currentImageData = ''; shotSb.currentBackImageData = ''; }],
    ['back await + _savingScene', true, 2, () => { shotSb.window._savingScene = true; shotSb.currentImageData = ''; shotSb.currentBackImageData = ''; }],
    ['back await + _imagePickGen', true, 2, () => { mockPickGen++; shotSb.currentImageData = ''; shotSb.currentBackImageData = ''; }]
  ]) {
    openDraftEditor(hasBack);
    if (hasBack) els.shotBtmStrip.onclick();
    let putCount = 0;
    let resolveGate;
    putFn = () => {
      putCount++;
      if (putCount === failAt) return new Promise(r => { resolveGate = r; });
      return Promise.resolve({ ref: validJpg });
    };
    const p = els.shotUse.onclick();
    await new Promise(r => setImmediate(r));
    assert.strictEqual(shotSb.window._isShotBusy(), true, `${label}: _isShotBusy must remain true during save`);
    assert(typeof resolveGate === 'function', `${label}: expected pending putDataUrl #${failAt}`);
    mutate();
    resolveGate({ ref: failAt === 1 ? validJpg : validPng });
    await p;
    assert.strictEqual(putCount, failAt, `${label}: must not proceed to next putDataUrl after abort`);
    assert.strictEqual(shotSb.currentImageData, '', `${label}: must never resurrect currentImageData`);
    assert.strictEqual(shotSb.currentBackImageData, '', `${label}: must never resurrect currentBackImageData`);
    assert.strictEqual(draftSavedCount, 0, `${label}: must never rewrite draft`);
    assert.strictEqual(els.shotDialog.hidden, true, `${label}: must close dialog`);
    assert.strictEqual(shotSb.window._isShotBusy(), false, `${label}: _isShotBusy must reset after abort`);
  }

  // Normal draft shotUse still commits when neither _savingScene nor _imagePickGen changed
  openDraftEditor(false);
  putFn = async () => ({ ref: validJpg });
  await els.shotUse.onclick();
  assert.strictEqual(shotSb.currentImageData, validJpg, 'normal draft shotUse must save ref');
  assert.strictEqual(draftSavedCount, 1, 'normal draft shotUse must save draft');

  // L3d: synchronous saveCards throws (Error, string, null) are caught cleanly
  for (const [label, errVal, expectedToast] of [
    ['Error throw', new Error('SHOT_BOOM'), 'Could not save image: SHOT_BOOM'],
    ['string throw', 'STR_BOOM', 'Could not save image: Error'],
    ['null throw', null, 'Could not save image: Error']
  ]) {
    shotSb.window._savingScene = false;
    shotSb.window._shotDraft = ['draftKeep', '', [], 'draftKeep'];
    shotSb.window._editingCardImgId = 'card_1';
    shotSb.currentImageData = 'data:image/png;base64,Y2FyZA==';
    shotSb.currentBackImageData = '';
    shotToasts.length = 0;
    saveCardsFn = () => { throw errVal; };
    els.editShot.onclick();
    createdImages.pop().onload();
    await els.shotUse.onclick();
    assert.strictEqual(shotToasts[0], expectedToast, `${label}: expected toast ${expectedToast}, got ${shotToasts[0]}`);
    assert.strictEqual(els.shotUse.disabled, false, `${label}: #shotUse must re-enable after caught throw`);
    assert.strictEqual(els.shotDialog.hidden, false, `${label}: dialog must remain open on saveCards throw`);
    els.shotCancel.onclick();
    assert.strictEqual(shotSb.currentImageData, 'draftKeep', `${label}: cancel must restore draft`);
  }

  // M2i: bi.onerror, bi.onload mismatch, and bi.onload match close silently when window._savingScene === true
  for (const [label, fire] of [
    ['bi.onerror mid-save', b => b.onerror()],
    ['bi.onload mismatch mid-save', b => { b.naturalWidth = 80; b.naturalHeight = 50; b.onload(); }],
    ['bi.onload match mid-save', b => { b.naturalWidth = 100; b.naturalHeight = 50; b.onload(); }]
  ]) {
    shotSb.window._savingScene = false;
    shotSb.window._editingCardImgId = '';
    shotSb.currentImageData = 'data:image/png;base64,ZnJvbnQ=';
    shotSb.currentBackImageData = 'data:image/png;base64,YmFjaw==';
    shotToasts.length = 0;
    els.editShot.onclick();
    const f = createdImages.pop();
    f.naturalWidth = 100; f.naturalHeight = 50;
    f.onload();
    const b = createdImages.pop();
    shotSb.window._savingScene = true;
    fire(b);
    assert.strictEqual(els.shotDialog.hidden, true, `${label}: dialog must close`);
    assert.strictEqual(shotToasts.length, 0, `${label}: must not toast mid-save`);
    assert.strictEqual(shotSb.window._isShotBusy(), false, `${label}: _isShotBusy must be false after close`);
  }

  // 3. index.html: _getImagePickGen, saveSceneCard _isShotBusy guard, runMineOcr startImg status guard,
  //    handleImagePick img.onload pre-canvas guard, carApplyLines _editingCardImgId guard, updateImagePreview exotic values
  assert(html.includes('window._getImagePickGen = () => _imagePickGen;'), 'index.html must expose window._getImagePickGen');

  let commitCalls = 0;
  let shotBusy = true;
  const saveSb = {
    _savingScene: false,
    _unlockOcrBtnAfterSave: null,
    window: { _editingCardImgId: '', _savingScene: false, _isShotBusy: () => shotBusy },
    sentenceSlots: [{ text: '你好', clozeGroups: { 0: 1 } }],
    currentImageData: validJpg,
    currentBackImageData: '',
    document: { getElementById: id => ({ value: id === 'sceneContextSelect' ? 'default' : 'hi', checked: false }), querySelectorAll: () => [] },
    buildSentenceRecords: () => [{ text: '你好' }],
    freshId: () => 'id1',
    commitSavedSceneCard: () => { commitCalls++; },
    toast: () => {},
    Date, Object, RegExp
  };
  vm.runInNewContext(html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/)[0], saveSb);
  saveSb.saveSceneCard();
  assert.strictEqual(commitCalls, 0, 'saveSceneCard must be blocked while window._isShotBusy() is true');
  shotBusy = false;
  saveSb.saveSceneCard();
  assert.strictEqual(commitCalls, 1, 'saveSceneCard must proceed once window._isShotBusy() is false');

  let ocrStatusCb, resolveOcr2;
  const ocrBtn2 = { disabled: false, innerHTML: '<span>OCR</span>', textContent: '' };
  const ocrSb2 = {
    _savingScene: false,
    _imagePickGen: 5,
    _unlockOcrBtnAfterSave: null,
    currentBackImageData: '',
    currentImageData: validJpg,
    sentenceSlots: [{ text: '' }],
    mediaUrl: x => x,
    document: { getElementById: id => id === 'ocrShotBtn' ? ocrBtn2 : null },
    window: { runDragonOcr: (_src, onSt) => { ocrStatusCb = onSt; return new Promise(r => { resolveOcr2 = r; }); } },
    onSentenceInput: () => {}, addSentenceSlot: () => {}, renderSentences: () => {}, toast: () => {},
    String, Math
  };
  vm.runInNewContext(html.match(/async function runMineOcr\(\)[\s\S]*?\n\}/)[0], ocrSb2);
  const ocrP = ocrSb2.runMineOcr();
  ocrSb2.currentImageData = validPng; // swap without bumping _imagePickGen
  ocrStatusCb('CROP_FLASH');
  assert.strictEqual(ocrBtn2.textContent, 'OCR...', 'runMineOcr status callback must ignore updates after startImg changes');
  resolveOcr2('忽略');
  await ocrP;

  const pickMatch = html.match(/function handleImagePick\(ev\)[\s\S]*?\n\}/);
  assert(pickMatch, 'handleImagePick must exist in index.html');
  let canvasDraws = 0, pickPersists = 0, pickImg = null;
  const pickSb = {
    _savingScene: false,
    _imagePickGen: 0,
    currentImageData: '',
    currentBackImageData: '',
    window: { _editingCardImgId: '', _shotHistory: [], _shotLastSrc: '' },
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() { canvasDraws++; } }), toDataURL: () => { canvasDraws++; return dataPng; } }) },
    FileReader: function() { this.readAsDataURL = () => { this.onload({ target: { result: dataPng } }); }; },
    Image: function() { pickImg = this; this.naturalWidth = 100; this.naturalHeight = 50; this.width = 100; this.height = 50; },
    persistMediaDataUrl: async () => { pickPersists++; return validJpg; },
    updateImagePreview: () => {},
    toast: () => {},
    Math, RegExp
  };
  vm.runInNewContext(pickMatch[0], pickSb);
  for (const [label, mutate] of [
    ['_savingScene', () => { pickSb._savingScene = true; }],
    ['pickToken stale', () => { pickSb._imagePickGen++; }],
    ['_editingCardImgId', () => { pickSb.window._editingCardImgId = 'c1'; }]
  ]) {
    pickSb._savingScene = false;
    pickSb.window._editingCardImgId = '';
    canvasDraws = 0; pickPersists = 0;
    pickSb.handleImagePick({ target: { files: [{ size: 10, type: 'image/png' }], value: 'x' } });
    mutate();
    await pickImg.onload();
    assert.strictEqual(canvasDraws, 0, `handleImagePick img.onload must skip canvas when ${label}`);
    assert.strictEqual(pickPersists, 0, `handleImagePick img.onload must skip persistMediaDataUrl when ${label}`);
  }
  pickSb._savingScene = false;
  pickSb.window._editingCardImgId = '';
  canvasDraws = 0; pickPersists = 0;
  pickSb.handleImagePick({ target: { files: [{ size: 10, type: 'image/png' }], value: 'x' } });
  await pickImg.onload();
  assert.strictEqual(pickPersists, 1, 'handleImagePick img.onload must persist normally when idle');

  let carClosed = false, carToasts = 0, carAdded = 0;
  const carSb = {
    _savingScene: false,
    _imagePickGen: 0,
    carMainIdx: 0,
    carSlides: [dataPng],
    sentenceSlots: [{ text: '' }],
    window: { _editingCardImgId: 'card_edit' },
    document: { getElementById: () => ({ value: '测试行' }) },
    onSentenceInput: () => { carAdded++; },
    addSentenceSlot: () => { carAdded++; },
    renderSentences: () => {},
    closeCarousel: () => { carClosed = true; },
    toast: () => { carToasts++; },
    String
  };
  vm.runInNewContext(html.match(/function carApplyLines\(\)[\s\S]*?\n\}/)[0], carSb);
  carSb.carApplyLines();
  assert.strictEqual(carAdded, 0, 'carApplyLines must not mutate sentenceSlots while _editingCardImgId is set');
  assert.strictEqual(carClosed, false, 'carApplyLines must not close carousel while _editingCardImgId is set');
  assert.strictEqual(carToasts, 0, 'carApplyLines must not toast while _editingCardImgId is set');

  const prevEls = {
    imgPreview: { src: '', style: {}, removeAttribute() { this.src = ''; } },
    imgEmpty: { style: {} },
    imgClearRow: { style: {} },
    imgInfo: { textContent: '' }
  };
  const prevSb = {
    currentImageData: '',
    mediaUrl: () => '',
    window: { DM_MEDIA: { isMediaRef: () => false, getSizeBytes: () => 0 } },
    document: { getElementById: id => prevEls[id] },
    Math, Number
  };
  vm.runInNewContext(html.match(/function updateImagePreview\(\)[\s\S]*?\n\}/)[0], prevSb);
  for (const exotic of [Symbol('media:x'), Object.create(null)]) {
    prevSb.currentImageData = exotic;
    prevSb.updateImagePreview();
    assert.strictEqual(prevEls.imgInfo.textContent, 'Saved image', 'updateImagePreview must handle exotic non-strings without throwing');
  }

  // Exact 7 WHATWG media regex literals remain byte-for-byte identical
  const rePattern = /\/\^\[\\s\\u0000-\\u001f\\u180e\\u200b-\\u200d\\ufeff\]\*m\[\\t\\n\\r\]\*e\[\\t\\n\\r\]\*d\[\\t\\n\\r\]\*i\[\\t\\n\\r\]\*a\[\\t\\n\\r\]\*:\/i/g;
  assert.deepStrictEqual({
    'dm-media.js': (mediaSrc.match(rePattern) || []).length,
    'index.html': (html.match(rePattern) || []).length,
    'shot-editor.js': (shotSrc.match(rePattern) || []).length,
    'v2-shell.js': (shellSrc.match(rePattern) || []).length,
    'v2-words.js': (wordsSrc.match(rePattern) || []).length
  }, {
    'dm-media.js': 1,
    'index.html': 3,
    'shot-editor.js': 1,
    'v2-shell.js': 1,
    'v2-words.js': 1
  }, 'all 7 WHATWG media regex literals must remain byte-for-byte identical');
});

test('M2-i7 regressions: openPickGen snapshot, native launch/pending/save busy guards, clearImage/closeQuickMine cancel, shot-editor error hardening', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const refA = `media:${'a'.repeat(64)}.jpg`;
  const refC = `media:${'c'.repeat(64)}.jpg`;

  // Shared shot-editor.js sandbox
  const makeCtx = canvasEl => ({
    fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
    drawImage(src) {
      if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
    },
    fillRect() {}, strokeRect() {}, setLineDash() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
    save() {}, restore() {}, clearRect() {},
    getImageData(_x, _y, w, h) { return { width: w, height: h }; },
    putImageData(d) { canvasEl.width = d.width; canvasEl.height = d.height; }
  });
  let throwRender = false;
  const makeEl = (id, tag) => {
    const el = {
      id, tagName: tag || 'BUTTON', hidden: false, disabled: false, value: '18', textContent: '',
      innerHTML: '', dataset: {}, style: {}, parentElement: { clientWidth: 360 },
      width: 0, height: 0,
      focus() {}, setAttribute() {}, getAttribute() { return null; }, setPointerCapture() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
      addEventListener() {},
      toDataURL() { return 'data:image/jpeg;base64,AAAA'; }
    };
    if (tag === 'CANVAS') {
      const baseCtx = makeCtx(el);
      const origDraw = baseCtx.drawImage;
      baseCtx.drawImage = function(...args) {
        if (throwRender) throw new Error('RENDER_BOOM');
        return origDraw.apply(this, args);
      };
      el.getContext = () => baseCtx;
    }
    return el;
  };
  const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => Object.assign(makeEl('tool_' + t, 'BUTTON'), { dataset: { tool: t } }));
  const els = {
    shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), { hidden: true, querySelectorAll: sel => sel === '[data-tool]' ? toolEls : [] }),
    shotCanvas: makeEl('shotCanvas', 'CANVAS'), shotCancel: makeEl('shotCancel', 'BUTTON'),
    shotHint: makeEl('shotHint', 'P'), shotWidth: makeEl('shotWidth', 'INPUT'),
    shotUndo: makeEl('shotUndo', 'BUTTON'), shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
    shotCrop: makeEl('shotCrop', 'BUTTON'), shotUse: makeEl('shotUse', 'BUTTON'),
    shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'), shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
    shotNoteSend: makeEl('shotNoteSend', 'BUTTON'), shotNote: Object.assign(makeEl('shotNote', 'TEXTAREA'), { value: '' }),
    editShot: makeEl('editShot', 'BUTTON'),
    quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false })
  };
  const createdImages = [];
  const shotToasts = [];
  let draftSavedCount = 0;
  let mockPickGen = 1;
  let saveCardsFn = () => true;
  let throwOnImgSrc = false;
  let draftSaveHook = null;
  function MockImg() {
    const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, _src: '' };
    Object.defineProperty(img, 'src', {
      get() { return img._src; },
      set(v) { if (throwOnImgSrc) throw new Error('SRC_SET_BOOM'); img._src = v; }
    });
    createdImages.push(img);
    return img;
  }
  const shotSb = {
    window: null,
    document: {
      getElementById: id => els[id] || null,
      createElement: t => makeEl('tmp', t.toUpperCase()),
      body: { classList: { add() {}, remove() {} } },
      addEventListener: () => {}
    },
    Image: MockImg,
    currentImageData: refA,
    currentBackImageData: '',
    sentenceSlots: [{ text: '' }],
    autoPinyin: () => '',
    renderSentences: () => {},
    updateImagePreview: () => {},
    loadCards: () => [{ id: 'card_1', image: refA, backImage: '', sentences: [] }],
    saveCards: cards => saveCardsFn(cards),
    refreshUI: () => {},
    toast: m => shotToasts.push(m),
    DM_MEDIA: { resolveUrl: v => v, putDataUrl: async () => ({ ref: refA }) },
    _getImagePickGen: () => mockPickGen,
    _savingScene: false,
    _editingCardImgId: '',
    v2SaveMineDraft: () => { draftSavedCount++; if (draftSaveHook) draftSaveHook(); },
    innerHeight: 800,
    console, Array, Math, Number, String, JSON, Buffer, Promise
  };
  shotSb.window = shotSb;
  shotSb.addEventListener = () => {};
  vm.runInNewContext(shotSrc, shotSb, { filename: 'shot-editor.js' });

  // 1a. openPickGen captured at editShot.onclick open time (not save-click time)
  els.editShot.onclick();
  createdImages.pop().onload();
  assert.strictEqual(els.shotDialog.hidden, false);
  mockPickGen = 2;
  shotSb.currentImageData = refC;
  draftSavedCount = 0;
  shotToasts.length = 0;
  await els.shotUse.onclick();
  assert.strictEqual(shotSb.currentImageData, refC, 'stale shotDialog must not overwrite newer refC after _imagePickGen changed while open');
  assert.strictEqual(draftSavedCount, 0, 'stale shotUse must not call v2SaveMineDraft');
  assert.strictEqual(shotToasts.length, 0, 'stale shotUse must close silently');
  assert.strictEqual(els.shotDialog.hidden, true);
  assert.strictEqual(shotSb.window._isShotBusy(), false);

  // 1b. _openPickGen also guards img.onload even if image string matches
  shotSb.currentImageData = refA;
  mockPickGen = 3;
  els.editShot.onclick();
  const sameSrcLoad = createdImages.pop();
  mockPickGen = 4;
  sameSrcLoad.onload();
  assert.strictEqual(els.shotDialog.hidden, true, 'img.onload must abort when _imagePickGen changed during loading');
  assert.strictEqual(shotSb.window._isShotBusy(), false);

  // 1c. Re-check isStaleSave() right after applyNoteToSentences(true)
  shotSb.window._savingScene = false;
  shotSb.currentImageData = refC;
  shotSb.sentenceSlots = [{ text: '' }];
  els.shotNote.value = '新句子';
  draftSavedCount = 0;
  draftSaveHook = () => { shotSb.window._savingScene = true; shotSb.currentImageData = ''; };
  els.editShot.onclick();
  createdImages.pop().onload();
  await els.shotUse.onclick();
  draftSaveHook = null;
  assert.strictEqual(shotSb.currentImageData, '', 'shotUse must not overwrite currentImageData if applyNoteToSentences triggered _savingScene');
  assert.strictEqual(draftSavedCount, 1, 'only applyNoteToSentences should have called v2SaveMineDraft');
  assert.strictEqual(els.shotDialog.hidden, true);
  shotSb.window._savingScene = false;
  els.shotNote.value = '';

  // 2. onNativeLaunch() defers sharedImage while _isShotBusy() and usePendingShot() refuses & toasts
  const pendingBtn = { hidden: true };
  const launchToasts = [];
  let confirmCalls = 0;
  let launchDraftSaves = 0;
  const launchSb = {
    window: null,
    _savingScene: false,
    _imagePickGen: 10,
    _editingCardImgId: '',
    _pendingShot: '',
    _shotHistory: [],
    _shotLastSrc: '',
    _isShotBusy: () => true,
    currentImageData: refA,
    currentBackImageData: '',
    sentenceSlots: [{ text: '' }],
    document: { getElementById: id => id === 'pendingShotBtn' ? pendingBtn : null },
    AndroidBridge: { consumeLaunchPayload: () => JSON.stringify({ sharedImage: refC }) },
    confirm: () => { confirmCalls++; return true; },
    toast: m => launchToasts.push(m),
    updateImagePreview: () => {},
    persistMediaDataUrl: async x => x,
    v2SaveMineDraft: () => { launchDraftSaves++; },
    openQuickMine: () => {},
    JSON, RegExp
  };
  launchSb.window = launchSb;
  vm.runInNewContext(
    html.match(/function usePendingShot\(\)[\s\S]*?\n\}/)[0] + '\n' +
    html.match(/window\.onNativeLaunch = function\(\)[\s\S]*?\n\};/)[0],
    launchSb
  );
  launchSb.window.onNativeLaunch();
  assert.strictEqual(launchSb.currentImageData, refA, 'onNativeLaunch must not overwrite currentImageData while _isShotBusy');
  assert.strictEqual(launchSb.window._pendingShot, refC, 'onNativeLaunch must defer sharedImage to _pendingShot while _isShotBusy');
  assert.strictEqual(pendingBtn.hidden, false, 'pendingShotBtn must become visible');
  assert.strictEqual(launchSb._imagePickGen, 10, 'onNativeLaunch must not bump _imagePickGen when deferred');
  assert.strictEqual(confirmCalls, 0, 'onNativeLaunch must not prompt confirm while _isShotBusy');

  launchSb.usePendingShot();
  assert.strictEqual(launchSb.currentImageData, refA, 'usePendingShot must refuse while _isShotBusy');
  assert.strictEqual(launchSb.window._pendingShot, refC, 'usePendingShot must preserve _pendingShot while _isShotBusy');
  assert.strictEqual(launchSb._imagePickGen, 10);
  assert.strictEqual(launchToasts[0], 'Finish or cancel the image editor first');

  launchSb.window._isShotBusy = () => false;
  launchSb.usePendingShot();
  assert.strictEqual(launchSb.currentImageData, refC, 'usePendingShot must apply once _isShotBusy is false');
  assert.strictEqual(pendingBtn.hidden, true);
  assert.strictEqual(launchSb._imagePickGen, 11);
  assert.strictEqual(launchDraftSaves, 1);

  // 3a. clearImage() calls _closeShotIfOpen() in draft mode only (clears hidden _shotLoading)
  let closeCalls = 0;
  shotSb.window._editingCardImgId = '';
  shotSb.currentImageData = refA;
  els.editShot.onclick();
  assert.strictEqual(els.shotDialog.hidden, true);
  assert.strictEqual(shotSb.window._isShotBusy(), true, 'hidden _shotLoading must report busy');
  const clearSb = {
    _imagePickGen: 0,
    currentImageData: refA,
    currentBackImageData: '',
    window: {
      _editingCardImgId: '',
      _shotHistory: [],
      _shotLastSrc: '',
      _closeShotIfOpen: () => { closeCalls++; return shotSb.window._closeShotIfOpen(); }
    },
    document: { getElementById: () => ({ value: 'x' }) },
    updateImagePreview: () => {},
    v2SaveMineDraft: () => {}
  };
  vm.runInNewContext(html.match(/function clearImage\(\)[\s\S]*?\n\}/)[0], clearSb);
  clearSb.clearImage();
  assert.strictEqual(closeCalls, 1, 'clearImage must call _closeShotIfOpen in draft mode');
  assert.strictEqual(shotSb.window._isShotBusy(), false, 'clearImage must clear hidden _shotLoading');

  clearSb.window._editingCardImgId = 'card_1';
  clearSb.clearImage();
  assert.strictEqual(closeCalls, 1, 'clearImage must not call _closeShotIfOpen while _editingCardImgId is set');

  // 3b. closeQuickMine() calls _closeShotIfOpen() in both draft and card-edit modes (restoring draft before saveMineDraftNow)
  const qmOv = { hidden: false };
  const events = [];
  const cqmSb = {
    global: {
      _savingScene: false,
      _closeShotIfOpen: () => { events.push('close:' + shotSb.window._editingCardImgId); return shotSb.window._closeShotIfOpen(); }
    },
    document: { getElementById: id => id === 'quickMineOverlay' ? qmOv : null },
    S: () => ({ saveMineDraftNow: () => events.push('save:' + shotSb.currentImageData) }),
    syncBodyLock: () => {},
    syncDraftDot: () => {},
    activeTab: 'scenes',
    renderHome: () => {}
  };
  vm.runInNewContext(shellSrc.match(/function closeQuickMine\(\)[\s\S]*?\n  \}/)[0], cqmSb);

  // Draft hidden _shotLoading
  shotSb.window._editingCardImgId = '';
  shotSb.currentImageData = refA;
  els.editShot.onclick();
  assert.strictEqual(shotSb.window._isShotBusy(), true);
  assert.strictEqual(cqmSb.closeQuickMine(), true);
  assert.strictEqual(qmOv.hidden, true);
  assert.strictEqual(shotSb.window._isShotBusy(), false, 'closeQuickMine must clear draft hidden _shotLoading');
  assert.deepStrictEqual(events, ['close:', 'save:' + refA]);

  // Card-edit hidden _shotLoading
  events.length = 0;
  qmOv.hidden = false;
  shotSb.window._shotDraft = ['DRAFT_RESTORED', '', [], 'DRAFT_RESTORED'];
  shotSb.window._editingCardImgId = 'card_1';
  shotSb.currentImageData = refC;
  els.editShot.onclick();
  assert.strictEqual(shotSb.window._isShotBusy(), true);
  assert.strictEqual(cqmSb.closeQuickMine(), true);
  assert.strictEqual(shotSb.window._isShotBusy(), false, 'closeQuickMine must clear card-edit hidden _shotLoading');
  assert.strictEqual(shotSb.window._editingCardImgId, '', 'closeQuickMine must clear _editingCardImgId');
  assert.strictEqual(shotSb.currentImageData, 'DRAFT_RESTORED');
  assert.deepStrictEqual(events, ['close:card_1', 'save:DRAFT_RESTORED']);

  // 4. saveSceneCard() toasts when blocked by window._isShotBusy()
  const saveToasts = [];
  let commitCalls = 0;
  const saveSb = {
    _savingScene: false,
    window: { _editingCardImgId: '', _isShotBusy: () => true },
    sentenceSlots: [{ text: '你好', clozeGroups: { 0: 1 } }],
    commitSavedSceneCard: () => { commitCalls++; },
    toast: m => saveToasts.push(m)
  };
  vm.runInNewContext(html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/)[0], saveSb);
  saveSb.saveSceneCard();
  assert.strictEqual(commitCalls, 0);
  assert.strictEqual(saveToasts[0], 'Finish or cancel the image editor first');

  // 5. shotUse.onclick catch (e) handles throwing .message getter, throwing Proxy, throwing toString, and Symbol message
  const throwingGetterErr = {};
  Object.defineProperty(throwingGetterErr, 'message', { get() { throw new Error('getter boom'); } });
  const throwingProxyErr = new Proxy({}, { get() { throw new Error('proxy boom'); } });
  const throwingToStrErr = { message: { toString() { throw new Error('toString boom'); } } };
  const symbolMsgErr = { message: Symbol('x') };
  for (const [label, errVal] of [
    ['throwing .message getter', throwingGetterErr],
    ['throwing Proxy', throwingProxyErr],
    ['message throwing toString', throwingToStrErr],
    ['Symbol message', symbolMsgErr]
  ]) {
    shotSb.window._savingScene = false;
    shotSb.window._shotDraft = ['KEEP', '', [], 'KEEP'];
    shotSb.window._editingCardImgId = 'card_1';
    shotSb.currentImageData = refA;
    shotSb.currentBackImageData = '';
    shotToasts.length = 0;
    saveCardsFn = () => { throw errVal; };
    els.editShot.onclick();
    createdImages.pop().onload();
    await els.shotUse.onclick();
    assert.strictEqual(shotToasts[0], 'Could not save image: Error', `${label}: must toast safe fallback message`);
    assert.strictEqual(els.shotUse.disabled, false, `${label}: must re-enable #shotUse`);
    assert.strictEqual(els.shotDialog.hidden, false, `${label}: must keep dialog open`);
    els.shotCancel.onclick();
  }

  // 6. editShot.onclick wraps img.src setter throw and clears _shotLoading
  shotSb.window._savingScene = false;
  shotSb.window._editingCardImgId = '';
  shotSb.currentImageData = refA;
  shotToasts.length = 0;
  throwOnImgSrc = true;
  els.editShot.onclick();
  throwOnImgSrc = false;
  assert.strictEqual(shotSb.window._isShotBusy(), false, 'img.src setter throw must reset _shotLoading');
  assert.strictEqual(els.shotDialog.hidden, true);
  assert.strictEqual(shotToasts[0], 'Could not open screenshot');

  // 7. shotUse.onclick resets _shotSaving if render() throws on entry
  shotSb.currentImageData = refA;
  shotToasts.length = 0;
  throwRender = false;
  els.editShot.onclick();
  createdImages.pop().onload();
  assert.strictEqual(els.shotDialog.hidden, false);
  throwRender = true;
  await els.shotUse.onclick();
  throwRender = false;
  assert.strictEqual(shotToasts[0], 'Could not save image: RENDER_BOOM', 'render throw in shotUse must be caught and toasted');
  assert.strictEqual(els.shotUse.disabled, false, 'render throw fallback must re-enable #shotUse');
  els.shotDialog.hidden = true;
  assert.strictEqual(shotSb.window._isShotBusy(), false, '_shotSaving must be false after render throw so hiding dialog yields not busy');
});

test('M2-i8 regressions: addSentenceSlot/onNativeLaunch sharedText queue & flush, payload validation, async persist guards, shot-editor finally/Proxy/bi hardening', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const refA = `media:${'a'.repeat(64)}.jpg`;
  const refC = `media:${'c'.repeat(64)}.jpg`;
  const dataPng = 'data:image/png;base64,AAAA';

  // Helper to build a real index.html shared-text/save sandbox
  function makeLaunchSandbox(opts) {
    opts = opts || {};
    const pendingBtn = { hidden: true };
    const domEls = {
      pendingShotBtn: pendingBtn,
      meaningInput: { value: '' },
      hmmInput: { value: '' },
      sceneContextSelect: { value: 'default' },
      sceneFrontHintChk: { checked: false },
      mineLocalOnlyChk: { checked: false },
      saveSceneBtn: { disabled: false },
      'tab-mine': { querySelectorAll: () => [] }
    };
    const toasts = [];
    const cards = [];
    const draftSaves = [];
    let openQmCalls = 0;
    let draftCleared = 0;
    let confirmCalls = 0;
    const sb = {
      window: null,
      _savingScene: false,
      _pendingSharedText: '',
      _unlockOcrBtnAfterSave: null,
      _imagePickGen: 0,
      _editingCardImgId: '',
      _pendingShot: '',
      _shotHistory: [],
      _shotLastSrc: '',
      _isShotBusy: () => false,
      currentImageData: opts.currentImageData || '',
      currentBackImageData: '',
      sentenceSlots: opts.sentenceSlots || [{ text: '', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }],
      document: {
        getElementById: id => domEls[id] || null,
        querySelector: () => null,
        querySelectorAll: () => []
      },
      AndroidBridge: { consumeLaunchPayload: () => '{}' },
      confirm: () => { confirmCalls++; return true; },
      toast: m => toasts.push(m),
      autoPinyin: s => s ? 'py:' + s : '',
      ensureSlotGroups: s => { s.clozeGroups = s.clozeGroups || {}; s.clozedIdx = s.clozedIdx || []; return s; },
      renderSentences: () => {},
      renderChipsAndPinyin: () => {},
      updateImagePreview: () => {},
      clearImage: () => { sb.currentImageData = ''; sb.currentBackImageData = ''; },
      loadCards: () => cards.slice(),
      saveCards: next => { cards.length = 0; next.forEach(c => cards.push(c)); return true; },
      recordMinedToday: () => {},
      refreshUI: () => {},
      buildSentenceRecords: slot => [{ plain: slot.text.trim(), targetWord: slot.text.trim() }],
      freshId: () => 'id_' + Math.random().toString(36).slice(2, 8),
      persistMediaDataUrl: opts.persistMediaDataUrl || (async x => x),
      DM_MEDIA: opts.DM_MEDIA || { putDataUrl: async () => ({ ref: refC }) },
      v2SaveMineDraft: () => { draftSaves.push(sb.sentenceSlots.map(s => s.text)); },
      v2ClearMineDraft: () => { draftCleared++; },
      openQuickMine: () => { openQmCalls++; },
      Date, JSON, RegExp, Object, Array, String, Math, Promise
    };
    sb.window = sb;
    const fns = [
      html.match(/function addSentenceSlot\(initialText\)[\s\S]*?\n\}/)[0],
      html.match(/function onSentenceInput\(idx, val\)[\s\S]*?\n\}/)[0],
      html.match(/function commitSavedSceneCard\(card, localOnly\)[\s\S]*?\n\}/)[0],
      html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/)[0],
      html.match(/function applySharedTextToDraft\(rawText\)[\s\S]*?\n\}/)[0],
      html.match(/window\._flushPendingSharedText = function \(\)[\s\S]*?\n\};/)[0],
      html.match(/function usePendingShot\(\)[\s\S]*?\n\}/)[0],
      html.match(/window\.onNativeLaunch = function\(\)[\s\S]*?\n\};/)[0]
    ].join('\n');
    vm.runInNewContext(fns, sb);
    return { sb, pendingBtn, toasts, cards, draftSaves, getOpenQmCalls: () => openQmCalls, getDraftCleared: () => draftCleared, getConfirmCalls: () => confirmCalls };
  }

  // 1. addSentenceSlot() returns early when _savingScene === true
  {
    const h = makeLaunchSandbox({ sentenceSlots: [{ text: '原句', clozeGroups: { 0: 1 } }] });
    h.sb._savingScene = true;
    h.sb.addSentenceSlot('不应加入');
    assert.deepStrictEqual(h.sb.sentenceSlots.map(s => s.text), ['原句'], 'addSentenceSlot must return early while _savingScene is true');
    assert.strictEqual(h.draftSaves.length, 0, 'addSentenceSlot must not write draft while _savingScene is true');
    h.sb._savingScene = false;
    h.sb.addSentenceSlot('允许加入');
    assert.deepStrictEqual(h.sb.sentenceSlots.map(s => s.text), ['原句', '允许加入']);
    assert.strictEqual(h.draftSaves.length, 1);
  }

  // 2. onNativeLaunch() sharedText mid-save (real saveSceneCard + commitSavedSceneCard) is deferred & flushed in finally
  {
    let resolvePersist;
    const h = makeLaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: [{ text: '原句', clozeGroups: { 0: 1 }, clozedIdx: [], activeGroup: 1, charMode: false, pinyin: 'yuan', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }],
      persistMediaDataUrl: () => new Promise(r => { resolvePersist = r; })
    });
    h.sb.saveSceneCard();
    assert.strictEqual(h.sb._savingScene, true, 'saveSceneCard must set _savingScene while awaiting persistMediaDataUrl');
    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: '不能丢失的分享文本' });
    h.sb.window.onNativeLaunch();
    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: '第二条分享文本' });
    h.sb.window.onNativeLaunch();
    assert.deepStrictEqual(h.sb.sentenceSlots.map(s => s.text), ['原句'], 'sharedText must not mutate sentenceSlots mid-save');
    assert.strictEqual(h.draftSaves.length, 0, 'queued sharedText must not save draft mid-save');
    assert.strictEqual(h.getOpenQmCalls(), 0, 'onNativeLaunch must not open Quick Mine while saving');
    assert.strictEqual(h.toasts[0], 'Shared text queued — finish current action first');
    resolvePersist(refC);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(h.sb._savingScene, false);
    assert.deepStrictEqual(Array.from(h.cards[0].sentences, s => s.plain), ['原句'], 'saved card must contain only pre-save sentences');
    assert.strictEqual(h.getDraftCleared(), 1);
    assert.deepStrictEqual(Array.from(h.sb.sentenceSlots, s => s.text), ['不能丢失的分享文本', '第二条分享文本'], 'queued sharedText must split across fresh slots after saveSceneCard finally');
    assert(h.draftSaves.length >= 1, 'flushed sharedText must persist to draft');
  }

  // 3. Combined sharedImage + sharedText while busy + malformed/non-string payloads
  {
    const h = makeLaunchSandbox({ currentImageData: refA });
    h.sb.window._isShotBusy = () => true;
    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedImage: refC, sharedText: '  排队文本  ' });
    h.sb.window.onNativeLaunch();
    assert.strictEqual(h.sb.currentImageData, refA);
    assert.strictEqual(h.sb.window._pendingShot, refC);
    assert.strictEqual(h.pendingBtn.hidden, false);
    assert.deepStrictEqual(h.sb.sentenceSlots.map(s => s.text), ['']);
    assert.strictEqual(h.getOpenQmCalls(), 0);
    assert.strictEqual(h.toasts[0], 'Shared image & text queued — finish current action first');
    assert.strictEqual(h.getConfirmCalls(), 0);

    // Malformed / non-string payloads are ignored safely
    h.sb.window._isShotBusy = () => false;
    h.sb.window._pendingShot = '';
    h.pendingBtn.hidden = true;
    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedImage: 12345, sharedText: 67890 });
    h.sb.window.onNativeLaunch();
    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedImage: '   ', sharedText: '  \n\t ' });
    h.sb.window.onNativeLaunch();
    h.sb.AndroidBridge.consumeLaunchPayload = () => 'null';
    h.sb.window.onNativeLaunch();
    assert.strictEqual(h.sb.currentImageData, refA);
    assert.strictEqual(h.sb.window._pendingShot, '');
    assert.strictEqual(h.pendingBtn.hidden, true);
    assert.deepStrictEqual(Array.from(h.sb.sentenceSlots, s => s.text), ['']);
    // Flush queued text once idle
    assert.strictEqual(h.sb.window._flushPendingSharedText(), true);
    assert.deepStrictEqual(Array.from(h.sb.sentenceSlots, s => s.text), ['排队文本']);
    assert.strictEqual(h.sb.window._flushPendingSharedText(), false, 'second flush must be a no-op');
  }

  // 4. Async persistMediaDataUrl().then() in usePendingShot() and onNativeLaunch() skips overwrite if busy
  {
    let resolveP1;
    const h1 = makeLaunchSandbox({
      currentImageData: '',
      persistMediaDataUrl: () => new Promise(r => { resolveP1 = r; })
    });
    h1.sb.window._pendingShot = dataPng;
    h1.sb.usePendingShot();
    assert.strictEqual(h1.sb.currentImageData, dataPng);
    h1.sb._savingScene = true;
    resolveP1(refC);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(h1.sb.currentImageData, dataPng, 'usePendingShot .then must skip overwrite while _savingScene');

    let resolveP2;
    const h2 = makeLaunchSandbox({
      currentImageData: '',
      persistMediaDataUrl: () => new Promise(r => { resolveP2 = r; })
    });
    h2.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedImage: dataPng });
    h2.sb.window.onNativeLaunch();
    assert.strictEqual(h2.sb.currentImageData, dataPng);
    h2.sb.window._isShotBusy = () => true;
    resolveP2(refC);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(h2.sb.currentImageData, dataPng, 'onNativeLaunch .then must skip overwrite while _isShotBusy');
  }

  // 5. Real shot-editor.js integration:
  //    (a) sharedText during open draft #shotDialog preserves #shotNote AND flushes on close()
  //    (b) sharedText during card-edit with QM hidden does NOT flush on close(), flushes on openQuickMine()
  //    (c) finally render() throw when entry render() succeeded resets _shotSaving & #shotUse.disabled (0 rejections)
  //    (d) polymorphic Proxy e.message (string twice then Symbol) reads once with zero crash
  //    (e) bi.src setter throw recovers cleanly & stale bi.onload / bi.onerror / bi.src close silently
  {
    const makeCtx = canvasEl => ({
      fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      drawImage(src) {
        if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
      },
      fillRect() {}, strokeRect() {}, setLineDash() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
      save() {}, restore() {}, clearRect() {},
      getImageData(_x, _y, w, h) { return { width: w, height: h }; },
      putImageData(d) { canvasEl.width = d.width; canvasEl.height = d.height; }
    });
    let renderCalls = 0;
    let throwOnRenderCall = -1;
    const makeEl = (id, tag) => {
      const el = {
        id, tagName: tag || 'BUTTON', hidden: false, disabled: false, value: '18', textContent: '',
        innerHTML: '', dataset: {}, style: {}, parentElement: { clientWidth: 360 },
        width: 0, height: 0,
        focus() {}, setAttribute() {}, getAttribute() { return null; }, setPointerCapture() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
        addEventListener() {},
        toDataURL() { return 'data:image/jpeg;base64,AAAA'; }
      };
      if (tag === 'CANVAS') {
        const baseCtx = makeCtx(el);
        const origDraw = baseCtx.drawImage;
        baseCtx.drawImage = function(...args) {
          if (id === 'shotCanvas') {
            renderCalls++;
            if (renderCalls === throwOnRenderCall) throw new Error('FINALLY_RENDER_BOOM');
          }
          return origDraw.apply(this, args);
        };
        el.getContext = () => baseCtx;
      }
      return el;
    };
    const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => Object.assign(makeEl('tool_' + t, 'BUTTON'), { dataset: { tool: t } }));
    const els = {
      shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), { hidden: true, querySelectorAll: sel => sel === '[data-tool]' ? toolEls : [] }),
      shotCanvas: makeEl('shotCanvas', 'CANVAS'), shotCancel: makeEl('shotCancel', 'BUTTON'),
      shotHint: makeEl('shotHint', 'P'), shotWidth: makeEl('shotWidth', 'INPUT'),
      shotUndo: makeEl('shotUndo', 'BUTTON'), shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
      shotCrop: makeEl('shotCrop', 'BUTTON'), shotUse: makeEl('shotUse', 'BUTTON'),
      shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'), shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
      shotNoteSend: makeEl('shotNoteSend', 'BUTTON'), shotNote: Object.assign(makeEl('shotNote', 'TEXTAREA'), { value: '' }),
      editShot: makeEl('editShot', 'BUTTON'),
      quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false }),
      pendingShotBtn: makeEl('pendingShotBtn', 'BUTTON')
    };
    const createdImages = [];
    const shotToasts = [];
    let mockPickGen = 1;
    let saveCardsFn = () => true;
    let throwOnBiSrc = false;
    let bumpOnBiSrc = false;
    let imgCreateCount = 0;
    function MockImg() {
      const idx = ++imgCreateCount;
      const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, _src: '', _idx: idx };
      Object.defineProperty(img, 'src', {
        get() { return img._src; },
        set(v) {
          if (bumpOnBiSrc && v === 'BACK_URL') mockPickGen++;
          if (throwOnBiSrc && v === 'BACK_URL') throw new Error('BI_SRC_BOOM');
          img._src = v;
        }
      });
      createdImages.push(img);
      return img;
    }
    let openQmCalls = 0;
    const sb = {
      window: null,
      document: {
        getElementById: id => els[id] || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: t => makeEl('tmp', t.toUpperCase()),
        body: { classList: { add() {}, remove() {} } },
        addEventListener: () => {}
      },
      Image: MockImg,
      AndroidBridge: { consumeLaunchPayload: () => '{}' },
      _savingScene: false,
      _pendingSharedText: '',
      _editingCardImgId: '',
      _pendingShot: '',
      _shotHistory: [],
      _shotLastSrc: '',
      currentImageData: refA,
      currentBackImageData: '',
      sentenceSlots: [{ text: '', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }],
      ensureSlotGroups: s => { s.clozeGroups = s.clozeGroups || {}; s.clozedIdx = s.clozedIdx || []; return s; },
      autoPinyin: s => s ? 'py:' + s : '',
      renderSentences: () => {},
      renderChipsAndPinyin: () => {},
      updateImagePreview: () => {},
      loadCards: () => [{ id: 'card_1', image: refA, backImage: '', sentences: [] }],
      saveCards: cards => saveCardsFn(cards),
      refreshUI: () => {},
      toast: m => shotToasts.push(m),
      confirm: () => true,
      persistMediaDataUrl: async x => x,
      DM_MEDIA: { resolveUrl: v => v === refC ? 'BACK_URL' : v, putDataUrl: async () => ({ ref: refA }) },
      _getImagePickGen: () => mockPickGen,
      v2SaveMineDraft: () => {},
      openQuickMine: () => { openQmCalls++; els.quickMineOverlay.hidden = false; },
      innerHeight: 800,
      console, Array, Math, Number, String, JSON, Buffer, Promise, RegExp, Object
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.runInNewContext(
      shotSrc + '\n' +
      html.match(/function addSentenceSlot\(initialText\)[\s\S]*?\n\}/)[0] + '\n' +
      html.match(/function onSentenceInput\(idx, val\)[\s\S]*?\n\}/)[0] + '\n' +
      html.match(/function applySharedTextToDraft\(rawText\)[\s\S]*?\n\}/)[0] + '\n' +
      html.match(/window\._flushPendingSharedText = function \(\)[\s\S]*?\n\};/)[0] + '\n' +
      html.match(/window\.onNativeLaunch = function\(\)[\s\S]*?\n\};/)[0],
      sb
    );

    // (a) Draft #shotDialog open with #shotNote: sharedText queued, #shotNote NOT suppressed, sharedText appended on close()
    els.shotNote.value = '旧字幕';
    els.editShot.onclick();
    createdImages.pop().onload();
    assert.strictEqual(els.shotDialog.hidden, false);
    sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: '后台分享句' });
    sb.window.onNativeLaunch();
    assert.deepStrictEqual(sb.sentenceSlots.map(s => s.text), [''], 'sharedText must not touch sentenceSlots while #shotDialog is open');
    await els.shotUse.onclick();
    assert.strictEqual(els.shotDialog.hidden, true);
    assert.deepStrictEqual(Array.from(sb.sentenceSlots, s => s.text), ['旧字幕', '后台分享句'], 'shotUse must keep #shotNote AND close() must flush queued sharedText');

    // (b) Card-edit with QM hidden: sharedText queued, QM NOT popped, close() does NOT flush while QM hidden, openQuickMine() flushes
    const shellOpenSb = {
      global: sb.window,
      S: () => sb.DM2 || null,
      toastMsg: m => sb.toast && sb.toast(m),
      document: { getElementById: id => els[id] || null },
      syncBodyLock: () => {}
    };
    vm.runInNewContext(shellSrc.match(/function openQuickMine\(\)[\s\S]*?\n  \}/)[0], shellOpenSb);
    sb.sentenceSlots = [{ text: '草稿句', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }];
    els.quickMineOverlay.hidden = true;
    sb.window._shotDraft = [refA, '', [], refA];
    sb.window._editingCardImgId = 'card_1';
    openQmCalls = 0;
    sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: '卡编辑分享句' });
    sb.window.onNativeLaunch();
    assert.strictEqual(openQmCalls, 0, 'onNativeLaunch must not open Quick Mine during card-edit');
    assert.strictEqual(els.quickMineOverlay.hidden, true);
    assert.deepStrictEqual(sb.sentenceSlots.map(s => s.text), ['草稿句']);
    els.editShot.onclick();
    createdImages.pop().onload();
    els.shotCancel.onclick();
    assert.deepStrictEqual(Array.from(sb.sentenceSlots, s => s.text), ['草稿句'], 'close() must not flush while Quick Mine is hidden');
    shellOpenSb.openQuickMine();
    assert.strictEqual(els.quickMineOverlay.hidden, false);
    assert.deepStrictEqual(Array.from(sb.sentenceSlots, s => s.text), ['草稿句', '卡编辑分享句'], 'openQuickMine() must flush queued sharedText');

    // (c) finally render() throw when entry render() succeeded (0 unhandled rejections, _shotSaving=false, #shotUse enabled)
    let unhandled = null;
    const onUnhandled = err => { unhandled = err; };
    process.on('unhandledRejection', onUnhandled);
    try {
      els.quickMineOverlay.hidden = false;
      sb.window._editingCardImgId = 'card_1';
      sb.window._shotDraft = [refA, '', [], refA];
      saveCardsFn = () => false;
      shotToasts.length = 0;
      els.editShot.onclick();
      createdImages.pop().onload();
      renderCalls = 0;
      throwOnRenderCall = 2; // call 1 (entry) succeeds; call 2 (finally) throws
      await els.shotUse.onclick();
      throwOnRenderCall = -1;
      await new Promise(r => setImmediate(r));
      assert.strictEqual(unhandled, null, 'finally render() throw must not emit unhandledRejection');
      assert.strictEqual(els.shotUse.disabled, false, 'finally render() fallback must re-enable #shotUse');
      assert.strictEqual(els.shotDialog.hidden, false);
      els.shotDialog.hidden = true;
      assert.strictEqual(sb.window._isShotBusy(), false, '_shotSaving must be false after finally render() throw');
      sb.window._editingCardImgId = '';

      // (d) Polymorphic Proxy e.message (string twice then Symbol) read ONCE without crash
      let msgReads = 0;
      const polyErr = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'message') {
            msgReads++;
            return msgReads <= 2 ? 'ok' : Symbol('boom');
          }
          return undefined;
        }
      });
      sb.window._editingCardImgId = 'card_1';
      sb.window._shotDraft = [refA, '', [], refA];
      saveCardsFn = () => { throw polyErr; };
      shotToasts.length = 0;
      els.editShot.onclick();
      createdImages.pop().onload();
      await els.shotUse.onclick();
      assert.strictEqual(msgReads, 1, 'catch(e) must read e.message exactly once');
      assert.strictEqual(shotToasts[0], 'Could not save image: ok');
      assert.strictEqual(els.shotUse.disabled, false);
      els.shotCancel.onclick();

      // (e) bi.src setter throw recovers cleanly & stale _openPickGen on bi.onload / bi.onerror / bi.src closes silently
      sb.window._editingCardImgId = '';
      sb.currentImageData = refA;
      sb.currentBackImageData = refC;
      shotToasts.length = 0;
      throwOnBiSrc = true;
      els.editShot.onclick();
      createdImages.pop().onload();
      throwOnBiSrc = false;
      assert.strictEqual(els.shotDialog.hidden, false);
      assert.strictEqual(els.shotHint.textContent, 'Could not load original unmasked image');
      assert.strictEqual(els.shotUse.disabled, true);
      assert.strictEqual(els.shotCancel.disabled, false);
      assert.strictEqual(shotToasts[0], 'Could not load original unmasked image');
      els.shotCancel.onclick();

      // stale _openPickGen on bi.src setter throw closes silently
      mockPickGen = 8;
      shotToasts.length = 0;
      bumpOnBiSrc = true;
      throwOnBiSrc = true;
      els.editShot.onclick();
      createdImages.pop().onload();
      bumpOnBiSrc = false;
      throwOnBiSrc = false;
      assert.strictEqual(els.shotDialog.hidden, true, 'stale bi.src setter throw must close silently');
      assert.strictEqual(sb.window._isShotBusy(), false);
      assert.strictEqual(shotToasts.length, 0, 'stale bi.src setter throw must not toast');

      // stale _openPickGen on bi.onload (mismatch)
      mockPickGen = 10;
      shotToasts.length = 0;
      els.editShot.onclick();
      const f1 = createdImages.pop();
      f1.onload();
      const b1 = createdImages.pop();
      mockPickGen = 11;
      b1.naturalWidth = 80; b1.naturalHeight = 50;
      b1.onload();
      assert.strictEqual(els.shotDialog.hidden, true, 'stale bi.onload must close silently');
      assert.strictEqual(sb.window._isShotBusy(), false);
      assert.strictEqual(shotToasts.length, 0, 'stale bi.onload must not toast');

      // stale _openPickGen on bi.onerror
      mockPickGen = 12;
      shotToasts.length = 0;
      els.editShot.onclick();
      const f2 = createdImages.pop();
      f2.onload();
      const b2 = createdImages.pop();
      mockPickGen = 13;
      b2.onerror();
      assert.strictEqual(els.shotDialog.hidden, true, 'stale bi.onerror must close silently');
      assert.strictEqual(sb.window._isShotBusy(), false);
      assert.strictEqual(shotToasts.length, 0, 'stale bi.onerror must not toast');

      // card-edit bi.onload unaffected by _imagePickGen bump
      sb.window._editingCardImgId = 'card_1';
      sb.window._shotDraft = [refA, '', [], refA];
      mockPickGen = 20;
      shotToasts.length = 0;
      els.editShot.onclick();
      const f3 = createdImages.pop();
      f3.onload();
      const b3 = createdImages.pop();
      mockPickGen = 21;
      b3.naturalWidth = 100; b3.naturalHeight = 50;
      b3.onload();
      assert.strictEqual(els.shotDialog.hidden, false, 'card-edit bi.onload must ignore _imagePickGen bumps');
      assert.strictEqual(els.shotUse.disabled, false);
      els.shotCancel.onclick();
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
  }
});

test('M2-i9 regressions: unqueued async save slot reset, empty-slot reuse, 12-line cap preservation, FIFO onNativeLaunch, has-draft sync, shot-editor hardening', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const refA = 'media:' + 'a'.repeat(64) + '.jpg';
  const refC = 'media:' + 'c'.repeat(64) + '.jpg';
  const dataPng = 'data:image/png;base64,AA==';
  const mkSlot = (text, clozeGroups) => ({
    text, clozedIdx: [], clozeGroups: clozeGroups || {}, activeGroup: 1, charMode: false,
    pinyin: text ? 'py:' + text : '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false
  });

  function makeI9LaunchSandbox(opts) {
    opts = opts || {};
    const pendingBtn = { hidden: true };
    const qmOverlay = { hidden: true };
    const fabClasses = new Set();
    const fabEl = {
      classList: {
        toggle: (cls, force) => {
          if (force === undefined) { if (fabClasses.has(cls)) fabClasses.delete(cls); else fabClasses.add(cls); }
          else if (force) fabClasses.add(cls); else fabClasses.delete(cls);
        },
        contains: cls => fabClasses.has(cls)
      }
    };
    const domEls = {
      pendingShotBtn: pendingBtn,
      quickMineOverlay: qmOverlay,
      fabQuickMine: fabEl,
      meaningInput: { value: '' },
      hmmInput: { value: '' },
      sceneContextSelect: { value: 'default' },
      mineLocalOnlyChk: { checked: false },
      sceneFrontHintChk: { checked: false }
    };
    const toasts = [];
    const cards = [];
    const draftSaves = [];
    const renderHistory = [];
    let openQmCalls = 0;
    let draftCleared = 0;
    let saveCardsImpl = opts.saveCards || (next => { cards.length = 0; next.forEach(c => cards.push(c)); return true; });
    const sb = {
      window: null,
      _savingScene: false,
      _pendingSharedText: '',
      _unlockOcrBtnAfterSave: null,
      _imagePickGen: 0,
      _editingCardImgId: '',
      _pendingShot: '',
      _shotHistory: [],
      _shotLastSrc: '',
      _isShotBusy: () => false,
      currentImageData: opts.currentImageData || '',
      currentBackImageData: '',
      sentenceSlots: opts.sentenceSlots || [mkSlot('')],
      document: {
        getElementById: id => domEls[id] || null,
        querySelector: () => null,
        querySelectorAll: () => []
      },
      AndroidBridge: { consumeLaunchPayload: () => '{}' },
      confirm: () => true,
      toast: m => toasts.push(m),
      autoPinyin: s => s ? 'py:' + s : '',
      ensureSlotGroups: s => { s.clozeGroups = s.clozeGroups || {}; s.clozedIdx = s.clozedIdx || []; return s; },
      renderSentences: () => { renderHistory.push(sb.sentenceSlots.map(s => s && s.text)); },
      renderChipsAndPinyin: () => {},
      updateImagePreview: () => {},
      clearImage: () => { sb.currentImageData = ''; sb.currentBackImageData = ''; },
      loadCards: () => cards.slice(),
      saveCards: next => saveCardsImpl(next),
      recordMinedToday: () => {},
      refreshUI: () => { fabEl.classList.toggle('has-draft', !!(sb.DM2 && sb.DM2.hasMineDraft())); },
      buildSentenceRecords: slot => [{ plain: slot.text.trim(), targetWord: slot.text.trim() }],
      freshId: () => 'id_' + Math.random().toString(36).slice(2, 8),
      persistMediaDataUrl: opts.persistMediaDataUrl || (async x => x),
      DM_MEDIA: opts.DM_MEDIA || { putDataUrl: async () => ({ ref: refC }) },
      DM2: opts.DM2 || { hasMineDraft: () => sb.sentenceSlots.some(s => s && typeof s.text === 'string' && s.text.trim().length > 0) },
      v2SaveMineDraft: () => { draftSaves.push(sb.sentenceSlots.map(s => s && s.text)); },
      v2ClearMineDraft: () => { draftCleared++; },
      openQuickMine: opts.openQuickMine || (() => { openQmCalls++; qmOverlay.hidden = false; }),
      Date, JSON, RegExp, Object, Array, String, Math, Promise
    };
    sb.window = sb;
    if (opts.useRealOpenQuickMine) {
      const shellOpenSb = {
        global: sb.window,
        S: () => sb.DM2 || null,
        toastMsg: m => sb.toast && sb.toast(m),
        document: { getElementById: id => domEls[id] || null },
        syncBodyLock: () => {}
      };
      vm.runInNewContext(shellSrc.match(/function openQuickMine\(\)[\s\S]*?\n  \}/)[0], shellOpenSb);
      sb.openQuickMine = () => { openQmCalls++; shellOpenSb.openQuickMine(); };
    }
    const fns = [
      html.match(/function addSentenceSlot\(initialText\)[\s\S]*?\n\}/)[0],
      html.match(/function onSentenceInput\(idx, val\)[\s\S]*?\n\}/)[0],
      html.match(/function commitSavedSceneCard\(card, localOnly\)[\s\S]*?\n\}/)[0],
      html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/)[0],
      html.match(/function applySharedTextToDraft\(rawText\)[\s\S]*?\n\}/)[0],
      html.match(/window\._flushPendingSharedText = function \(\)[\s\S]*?\n\};/)[0],
      html.match(/function usePendingShot\(\)[\s\S]*?\n\}/)[0],
      html.match(/window\.onNativeLaunch = function\(\)[\s\S]*?\n\};/)[0]
    ].join('\n');
    vm.runInNewContext(fns, sb);
    return {
      sb, qmOverlay, fabEl, toasts, cards, draftSaves, renderHistory,
      getOpenQmCalls: () => openQmCalls,
      getDraftCleared: () => draftCleared,
      setSaveCards: fn => { saveCardsImpl = fn; }
    };
  }

  // 1. F1/H1/M2l — Unqueued async saveSceneCard() (zero queued sharedText)
  {
    let resolvePersist;
    const h = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: [mkSlot('异步保存原句', { 0: 1 })],
      persistMediaDataUrl: () => new Promise(r => { resolvePersist = r; })
    });
    h.sb.saveSceneCard();
    assert.strictEqual(h.sb._savingScene, true, 'saveSceneCard must hold _savingScene while persisting');
    resolvePersist(refC);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(h.sb._savingScene, false);
    assert.strictEqual(h.cards.length, 1);
    assert.strictEqual(h.cards[0].sentences[0].plain, '异步保存原句');
    assert.strictEqual(h.sb.sentenceSlots.length, 1, 'commitSavedSceneCard must leave 1 fresh blank slot while _savingScene is true');
    assert.strictEqual(h.sb.sentenceSlots[0].text, '');
    assert.deepStrictEqual(Array.from(h.renderHistory[0]), [''], 'commitSavedSceneCard must invoke renderSentences() with blank slot');
    assert.strictEqual(h.getDraftCleared(), 1);
    assert.strictEqual(h.draftSaves.length, 0, 'commitSavedSceneCard must not trigger redundant draft save before clear');
    h.sb.onSentenceInput(0, '新句子');
    assert.strictEqual(h.sb.sentenceSlots[0].text, '新句子', 'editing slot 0 after unqueued async save must not throw');
  }

  // 2. M2m / L1 — applySharedTextToDraft() & _flushPendingSharedText() edge cases
  {
    // [] -> ['空数组'], single draft save
    const hEmpty = makeI9LaunchSandbox({ sentenceSlots: [] });
    assert.strictEqual(hEmpty.sb.applySharedTextToDraft('空数组'), true);
    assert.deepStrictEqual(Array.from(hEmpty.sb.sentenceSlots, s => s.text), ['空数组']);
    assert.strictEqual(hEmpty.draftSaves.length, 1);

    // [''] -> ['单空槽'], single draft save
    const hOneBlank = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('')] });
    assert.strictEqual(hOneBlank.sb.applySharedTextToDraft('单空槽'), true);
    assert.deepStrictEqual(Array.from(hOneBlank.sb.sentenceSlots, s => s.text), ['单空槽']);
    assert.strictEqual(hOneBlank.draftSaves.length, 1);

    // ['A', ''] -> reuses slot 1
    const hReuse2 = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('A'), mkSlot('')] });
    assert.strictEqual(hReuse2.sb.applySharedTextToDraft('二槽'), true);
    assert.deepStrictEqual(Array.from(hReuse2.sb.sentenceSlots, s => s.text), ['A', '二槽']);
    assert.strictEqual(hReuse2.draftSaves.length, 1);

    // ['B1','B2','B3',''] -> reuses slot 3
    const hReuse4 = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('B1'), mkSlot('B2'), mkSlot('B3'), mkSlot('')] });
    assert.strictEqual(hReuse4.sb.applySharedTextToDraft('四槽'), true);
    assert.deepStrictEqual(Array.from(hReuse4.sb.sentenceSlots, s => s.text), ['B1', 'B2', 'B3', '四槽']);

    // Direct 12-line cap
    const b12 = Array.from({ length: 12 }, (_, i) => 'B' + (i + 1));
    const hFull = makeI9LaunchSandbox({ sentenceSlots: b12.map(t => mkSlot(t)) });
    assert.strictEqual(hFull.sb.applySharedTextToDraft('B13'), false);
    assert.deepStrictEqual(Array.from(hFull.sb.sentenceSlots, s => s.text), b12);
    assert.strictEqual(hFull.draftSaves.length, 0, 'capped applySharedTextToDraft must not call v2SaveMineDraft');
    assert.deepStrictEqual(hFull.toasts, ['Max 12 lines per scene']);

    // Queued 12-line cap preservation & drain after freeing a slot
    hFull.toasts.length = 0;
    hFull.sb._pendingSharedText = 'B13';
    assert.strictEqual(hFull.sb.window._flushPendingSharedText(), false);
    assert.strictEqual(hFull.sb._pendingSharedText, 'B13', '12-line cap must keep _pendingSharedText queued');
    assert.strictEqual(hFull.draftSaves.length, 0);
    assert.deepStrictEqual(hFull.toasts, ['Max 12 lines per scene — shared text kept queued']);
    hFull.sb.sentenceSlots.pop();
    assert.strictEqual(hFull.sb.window._flushPendingSharedText(), true);
    assert.deepStrictEqual(Array.from(hFull.sb.sentenceSlots, s => s.text), b12.slice(0, 11).concat(['B13']));
    assert.strictEqual(hFull.sb._pendingSharedText, '');

    // Null element skipped safely
    const hNullSlot = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('A'), null] });
    assert.strictEqual(hNullSlot.sb.applySharedTextToDraft('X'), true);
    assert.strictEqual(hNullSlot.sb.sentenceSlots.length, 3);
    assert.strictEqual(hNullSlot.sb.sentenceSlots[0].text, 'A');
    assert.strictEqual(hNullSlot.sb.sentenceSlots[1], null);
    assert.strictEqual(hNullSlot.sb.sentenceSlots[2].text, 'X');

    // _savingScene === true blocks applySharedTextToDraft with zero side effects
    const hBusy = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('A')] });
    hBusy.sb._savingScene = true;
    assert.strictEqual(hBusy.sb.applySharedTextToDraft('X'), false);
    assert.deepStrictEqual(Array.from(hBusy.sb.sentenceSlots, s => s.text), ['A']);
    assert.strictEqual(hBusy.toasts.length, 0);
    assert.strictEqual(hBusy.draftSaves.length, 0);
  }

  // 3. 12-line / 2-line saveSceneCard() failure vs success with queued _pendingSharedText
  {
    const l12 = Array.from({ length: 12 }, (_, i) => 'L' + (i + 1));
    // 12 lines + saveCards() returns false
    let res1;
    const h1 = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: l12.map(t => mkSlot(t, { 0: 1 })),
      persistMediaDataUrl: () => new Promise(r => { res1 = r; })
    });
    h1.setSaveCards(() => { h1.toasts.push('Could not save changes. Your saved cards are unchanged.'); return false; });
    h1.sb.saveSceneCard();
    h1.sb._pendingSharedText = 'L13';
    res1(refC);
    await new Promise(r => setImmediate(r));
    assert.deepStrictEqual(Array.from(h1.sb.sentenceSlots, s => s.text), l12);
    assert.strictEqual(h1.sb._pendingSharedText, 'L13');
    assert.deepStrictEqual(h1.toasts, ['Could not save changes. Your saved cards are unchanged.'], 'failed 12-line save toast must not be clobbered');

    // 12 lines + persistMediaDataUrl rejects
    let rej2;
    const h2 = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: l12.map(t => mkSlot(t, { 0: 1 })),
      persistMediaDataUrl: () => new Promise((_r, rej) => { rej2 = rej; })
    });
    h2.sb.saveSceneCard();
    h2.sb._pendingSharedText = 'L13';
    rej2(new Error('DISK_FULL'));
    await new Promise(r => setImmediate(r));
    assert.deepStrictEqual(Array.from(h2.sb.sentenceSlots, s => s.text), l12);
    assert.strictEqual(h2.sb._pendingSharedText, 'L13');
    assert.deepStrictEqual(h2.toasts, ['Could not save scene: DISK_FULL'], 'rejected persistMediaDataUrl toast must not be clobbered');

    // 2 lines + saveCards() returns false -> queued text still flushes, save-error toast intact
    let res3;
    const h3 = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: [mkSlot('L1', { 0: 1 }), mkSlot('L2', { 0: 1 })],
      persistMediaDataUrl: () => new Promise(r => { res3 = r; })
    });
    h3.setSaveCards(() => { h3.toasts.push('Could not save changes. Your saved cards are unchanged.'); return false; });
    h3.sb.saveSceneCard();
    h3.sb._pendingSharedText = 'L3';
    res3(refC);
    await new Promise(r => setImmediate(r));
    assert.deepStrictEqual(Array.from(h3.sb.sentenceSlots, s => s.text), ['L1', 'L2', 'L3']);
    assert.strictEqual(h3.sb._pendingSharedText, '');
    assert.deepStrictEqual(h3.toasts, ['Could not save changes. Your saved cards are unchanged.']);

    // 12 lines + save succeeds -> resets to 1 blank slot then flushes L13 into slot 0
    let res4;
    const h4 = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: l12.map(t => mkSlot(t, { 0: 1 })),
      persistMediaDataUrl: () => new Promise(r => { res4 = r; })
    });
    h4.sb.saveSceneCard();
    h4.sb._pendingSharedText = 'L13';
    res4(refC);
    await new Promise(r => setImmediate(r));
    assert.deepStrictEqual(Array.from(h4.sb.sentenceSlots, s => s.text), ['L13']);
    assert.strictEqual(h4.sb._pendingSharedText, '');
    assert.deepStrictEqual(h4.toasts, ['Saved scene card!']);
  }

  // 4. M1 — onNativeLaunch() FIFO order wired to real extracted v2-shell.js openQuickMine()
  {
    const a12 = Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i));
    // Room available
    const hRoom = makeI9LaunchSandbox({ sentenceSlots: [mkSlot('原')], useRealOpenQuickMine: true });
    hRoom.sb._pendingSharedText = 'FIRST';
    hRoom.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'SECOND' });
    hRoom.sb.window.onNativeLaunch();
    assert.deepStrictEqual(Array.from(hRoom.sb.sentenceSlots, s => s.text), ['原', 'FIRST', 'SECOND']);
    assert.strictEqual(hRoom.sb._pendingSharedText, '');
    assert.strictEqual(hRoom.qmOverlay.hidden, false);

    // 1 slot left (11 filled + 1 blank)
    const hOneLeft = makeI9LaunchSandbox({ sentenceSlots: a12.slice(0, 11).concat(['']).map(t => mkSlot(t)), useRealOpenQuickMine: true });
    hOneLeft.sb._pendingSharedText = 'FIRST';
    hOneLeft.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'SECOND' });
    hOneLeft.sb.window.onNativeLaunch();
    assert.deepStrictEqual(Array.from(hOneLeft.sb.sentenceSlots, s => s.text), a12.slice(0, 11).concat(['FIRST']));
    assert.strictEqual(hOneLeft.sb._pendingSharedText, 'SECOND');
    assert.strictEqual(hOneLeft.toasts.length, 1, 'must emit exactly 1 cap toast when 1 slot left');
    assert.strictEqual(hOneLeft.sb.window._muteNextSharedTextCapToast, undefined);

    // Full (12 lines)
    const hCap = makeI9LaunchSandbox({ sentenceSlots: a12.map(t => mkSlot(t)), useRealOpenQuickMine: true });
    hCap.sb._pendingSharedText = 'FIRST';
    hCap.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'SECOND' });
    hCap.sb.window.onNativeLaunch();
    assert.deepStrictEqual(Array.from(hCap.sb.sentenceSlots, s => s.text), a12);
    assert.strictEqual(hCap.sb._pendingSharedText, 'FIRST\nSECOND');
    assert.strictEqual(hCap.toasts.length, 1, 'must emit exactly 1 cap toast when draft is full');
    assert.strictEqual(hCap.sb.window._muteNextSharedTextCapToast, undefined);

    // Throwing openQuickMine() must still delete _muteNextSharedTextCapToast
    const hThrow = makeI9LaunchSandbox({
      sentenceSlots: a12.map(t => mkSlot(t)),
      openQuickMine: () => { throw new Error('QM_THROW'); }
    });
    hThrow.sb._pendingSharedText = 'FIRST';
    hThrow.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'SECOND' });
    hThrow.sb.window.onNativeLaunch();
    assert.strictEqual(hThrow.sb.window._muteNextSharedTextCapToast, undefined);
  }

  // 5. L_i8_1 — p.sharedImage trimming & array payload rejection
  {
    const h = makeI9LaunchSandbox();
    h.sb.AndroidBridge.consumeLaunchPayload = () => '[]';
    h.sb.window.onNativeLaunch();
    assert.strictEqual(h.getOpenQmCalls(), 0, 'array launch payload must be rejected');
    assert.strictEqual(h.sb.currentImageData, '');
    assert.strictEqual(h.toasts.length, 0);

    h.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedImage: '   ' + refC + '   ' });
    h.sb.window.onNativeLaunch();
    assert.strictEqual(h.sb.currentImageData, refC, 'sharedImage must be trimmed on store');
    assert.strictEqual(h.getOpenQmCalls(), 1);
  }

  // 6. L_i8_2 — Immediate #fabQuickMine.has-draft sync (0ms)
  {
    let resolvePersist;
    const h = makeI9LaunchSandbox({
      currentImageData: dataPng,
      sentenceSlots: [mkSlot('原句', { 0: 1 })],
      persistMediaDataUrl: () => new Promise(r => { resolvePersist = r; })
    });
    h.sb.saveSceneCard();
    h.sb._pendingSharedText = '后续草稿';
    resolvePersist(refC);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(h.fabEl.classList.contains('has-draft'), true, '#fabQuickMine must immediately sync has-draft when queued shared text flushes');
  }

  // 7. shot-editor.js hardening: syncControls double-fault recovery + editingCardId guards
  {
    const makeCtx = canvasEl => ({
      fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      drawImage(src) {
        if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
      },
      fillRect() {}, strokeRect() {}, setLineDash() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
      save() {}, restore() {}, clearRect() {},
      getImageData(_x, _y, w, h) { return { width: w, height: h }; },
      putImageData(d) { canvasEl.width = d.width; canvasEl.height = d.height; }
    });
    let renderCalls = 0;
    let throwOnRenderCall = -1;
    const makeEl = (id, tag) => {
      const el = {
        id, tagName: tag || 'BUTTON', hidden: false, disabled: false, value: '18', textContent: '',
        innerHTML: '', dataset: {}, style: { pointerEvents: '', opacity: '' }, parentElement: { clientWidth: 360 },
        width: 0, height: 0,
        focus() {}, setAttribute() {}, getAttribute() { return null; }, setPointerCapture() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
        addEventListener() {},
        toDataURL() { return 'data:image/jpeg;base64,AAAA'; }
      };
      if (tag === 'CANVAS') {
        const baseCtx = makeCtx(el);
        const origDraw = baseCtx.drawImage;
        baseCtx.drawImage = function(...args) {
          if (id === 'shotCanvas') {
            renderCalls++;
            if (renderCalls === throwOnRenderCall) throw new Error('FINALLY_RENDER_BOOM');
          }
          return origDraw.apply(this, args);
        };
        el.getContext = () => baseCtx;
      }
      return el;
    };
    const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => Object.assign(makeEl('tool_' + t, 'BUTTON'), { dataset: { tool: t } }));
    const els = {
      shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), { hidden: true, querySelectorAll: sel => sel === '[data-tool]' ? toolEls : [] }),
      shotCanvas: makeEl('shotCanvas', 'CANVAS'), shotCancel: makeEl('shotCancel', 'BUTTON'),
      shotHint: makeEl('shotHint', 'P'), shotWidth: makeEl('shotWidth', 'INPUT'),
      shotUndo: makeEl('shotUndo', 'BUTTON'), shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
      shotCrop: makeEl('shotCrop', 'BUTTON'), shotUse: makeEl('shotUse', 'BUTTON'),
      shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'), shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
      shotNoteSend: makeEl('shotNoteSend', 'BUTTON'), shotNote: Object.assign(makeEl('shotNote', 'TEXTAREA'), { value: '' }),
      editShot: makeEl('editShot', 'BUTTON'),
      quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false })
    };
    const createdImages = [];
    const shotToasts = [];
    let saveCardsFn = () => false;
    function MockImg() {
      const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, src: '' };
      createdImages.push(img);
      return img;
    }
    const sb = {
      window: null,
      document: {
        getElementById: id => els[id] || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: t => makeEl('tmp', t.toUpperCase()),
        body: { classList: { add() {}, remove() {} } },
        addEventListener: () => {}
      },
      Image: MockImg,
      _savingScene: false,
      _editingCardImgId: '',
      _shotHistory: [],
      _shotLastSrc: '',
      currentImageData: refA,
      currentBackImageData: '',
      sentenceSlots: [mkSlot('')],
      updateImagePreview: () => {},
      loadCards: () => [{ id: 'card_1', image: refA, backImage: '', sentences: [] }],
      saveCards: cards => saveCardsFn(cards),
      refreshUI: () => {},
      toast: m => shotToasts.push(m),
      DM_MEDIA: { resolveUrl: v => v === refC ? 'BACK_URL' : v, putDataUrl: async () => ({ ref: refA }) },
      _getImagePickGen: () => 1,
      v2SaveMineDraft: () => {},
      innerHeight: 800,
      console, Array, Math, Number, String, JSON, Buffer, Promise, RegExp, Object
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.runInNewContext(shotSrc, sb);

    let unhandled = null;
    const onUnhandled = err => { unhandled = err; };
    process.on('unhandledRejection', onUnhandled);
    try {
      // (a) Double-fault: finally render() throws after entry render() locked all controls
      sb.window._editingCardImgId = 'card_1';
      sb.window._shotDraft = [refA, '', [], refA];
      els.editShot.onclick();
      createdImages.pop().onload();
      renderCalls = 0;
      throwOnRenderCall = 2;
      await els.shotUse.onclick();
      throwOnRenderCall = -1;
      await new Promise(r => setImmediate(r));
      assert.strictEqual(unhandled, null);
      assert.strictEqual(els.shotUse.disabled, false);
      assert(toolEls.every(b => b.disabled === false), 'syncControls must unlock all tool buttons');
      assert.strictEqual(els.shotWidth.disabled, false);
      assert.strictEqual(els.shotNoteOcr.disabled, false);
      assert.strictEqual(els.shotNoteClear.disabled, false);
      assert.strictEqual(els.shotNoteSend.disabled, false);
      assert.strictEqual(els.shotNote.disabled, false);
      assert.strictEqual(els.shotBtmStrip.disabled, false);
      assert.strictEqual(els.shotCanvas.style.pointerEvents, '');
      assert.strictEqual(els.shotCanvas.style.opacity, '');
      assert.strictEqual(els.shotCancel.disabled, false);
      els.shotDialog.hidden = true;
      assert.strictEqual(sb.window._isShotBusy(), false);
      sb.window._editingCardImgId = '';

      // (b) img.onload returns silently when editingCardId ('') !== window._editingCardImgId ('c1')
      els.shotDialog.hidden = true;
      sb.window._editingCardImgId = '';
      sb.currentImageData = refA;
      sb.currentBackImageData = '';
      els.editShot.onclick();
      const staleFront = createdImages.pop();
      sb.window._editingCardImgId = 'c1';
      staleFront.onload();
      assert.strictEqual(els.shotDialog.hidden, true, 'mismatched editingCardId in img.onload must not open dialog');
      assert.strictEqual(sb.window._editingCardImgId, 'c1', 'mismatched editingCardId in img.onload must not clobber new owner');
      sb.window._editingCardImgId = '';

      // (c) isStaleBack() closes silently on window._savingScene === true (bi.onload & bi.onerror)
      sb.currentImageData = refA;
      sb.currentBackImageData = refC;
      shotToasts.length = 0;
      els.editShot.onclick();
      createdImages.pop().onload();
      const bSave1 = createdImages.pop();
      sb.window._savingScene = true;
      bSave1.onload();
      assert.strictEqual(els.shotDialog.hidden, true);
      assert.strictEqual(shotToasts.length, 0);
      sb.window._savingScene = false;

      els.editShot.onclick();
      createdImages.pop().onload();
      const bSave2 = createdImages.pop();
      sb.window._savingScene = true;
      bSave2.onerror();
      assert.strictEqual(els.shotDialog.hidden, true);
      assert.strictEqual(shotToasts.length, 0);
      sb.window._savingScene = false;

      // (d) isStaleBack() returns stale silently without mutating window._editingCardImgId on mismatch
      sb.window._editingCardImgId = '';
      els.editShot.onclick();
      createdImages.pop().onload();
      const bMis = createdImages.pop();
      sb.window._editingCardImgId = 'c2';
      bMis.onload();
      assert.strictEqual(sb.window._editingCardImgId, 'c2', 'mismatched editingCardId in isStaleBack must not mutate new owner');
      assert.strictEqual(shotToasts.length, 0);
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
  }
});

test('M2-i10 regressions: sync saveSceneCard flush, _flushPendingSharedText non-string guard, scoped mute flag, empty-slot _savingScene guard, FIFO re-entrancy, isStaleBack mismatch', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const refA = 'media:' + 'a'.repeat(64) + '.jpg';
  const refC = 'media:' + 'c'.repeat(64) + '.jpg';
  const mkSlot = (text, clozeGroups) => ({
    text, clozedIdx: [], clozeGroups: clozeGroups || {}, activeGroup: 1, charMode: false,
    pinyin: text ? 'py:' + text : '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false
  });

  function makeI10Sandbox(opts) {
    opts = opts || {};
    const pendingBtn = { hidden: true };
    const qmOverlay = { hidden: true };
    const fabClasses = new Set();
    const fabEl = {
      classList: {
        toggle: (cls, force) => {
          if (force === undefined) { if (fabClasses.has(cls)) fabClasses.delete(cls); else fabClasses.add(cls); }
          else if (force) fabClasses.add(cls); else fabClasses.delete(cls);
        },
        contains: cls => fabClasses.has(cls)
      }
    };
    const domEls = {
      pendingShotBtn: pendingBtn,
      quickMineOverlay: qmOverlay,
      fabQuickMine: fabEl,
      meaningInput: { value: '' },
      hmmInput: { value: '' },
      sceneContextSelect: { value: 'default' },
      mineLocalOnlyChk: { checked: false },
      sceneFrontHintChk: { checked: false }
    };
    const toasts = [];
    const cards = [];
    const draftSaves = [];
    const renderHistory = [];
    let openQmCalls = 0;
    let draftCleared = 0;
    let shotBusy = !!opts.shotBusy;
    let saveCardsImpl = opts.saveCards || (next => { cards.length = 0; next.forEach(c => cards.push(c)); return true; });
    let freshIdImpl = opts.freshId || (() => 'id_' + Math.random().toString(36).slice(2, 8));
    let toastImpl = opts.toast || (m => toasts.push(m));
    const sb = {
      window: null,
      _savingScene: false,
      _pendingSharedText: '',
      _unlockOcrBtnAfterSave: null,
      _imagePickGen: 0,
      _editingCardImgId: opts.editingCardImgId || '',
      _pendingShot: '',
      _shotHistory: [],
      _shotLastSrc: '',
      _isShotBusy: () => shotBusy,
      currentImageData: opts.currentImageData || '',
      currentBackImageData: '',
      sentenceSlots: opts.sentenceSlots || [mkSlot('')],
      document: {
        getElementById: id => domEls[id] || null,
        querySelector: () => null,
        querySelectorAll: () => []
      },
      AndroidBridge: { consumeLaunchPayload: () => '{}' },
      confirm: () => true,
      toast: m => toastImpl(m),
      autoPinyin: s => s ? 'py:' + s : '',
      ensureSlotGroups: s => { s.clozeGroups = s.clozeGroups || {}; s.clozedIdx = s.clozedIdx || []; return s; },
      renderSentences: () => { renderHistory.push(sb.sentenceSlots.map(s => s && s.text)); },
      renderChipsAndPinyin: () => {},
      updateImagePreview: () => {},
      clearImage: () => { sb.currentImageData = ''; sb.currentBackImageData = ''; },
      loadCards: () => cards.slice(),
      saveCards: next => saveCardsImpl(next),
      recordMinedToday: () => {},
      refreshUI: () => { fabEl.classList.toggle('has-draft', !!(sb.DM2 && sb.DM2.hasMineDraft())); },
      buildSentenceRecords: slot => [{ plain: slot.text.trim(), targetWord: slot.text.trim() }],
      freshId: () => freshIdImpl(),
      persistMediaDataUrl: async x => x,
      DM_MEDIA: { putDataUrl: async () => ({ ref: refC }) },
      DM2: { hasMineDraft: () => sb.sentenceSlots.some(s => s && typeof s.text === 'string' && s.text.trim().length > 0) },
      v2SaveMineDraft: () => { draftSaves.push(sb.sentenceSlots.map(s => s && s.text)); },
      v2ClearMineDraft: () => { draftCleared++; },
      openQuickMine: opts.openQuickMine || (() => { openQmCalls++; qmOverlay.hidden = false; }),
      Date, JSON, RegExp, Object, Array, String, Math, Promise
    };
    sb.window = sb;
    if (opts.useRealOpenQuickMine) {
      const shellOpenSb = {
        global: sb.window,
        document: { getElementById: id => domEls[id] || null },
        syncBodyLock: () => {}
      };
      vm.runInNewContext(shellSrc.match(/function openQuickMine\(\)[\s\S]*?\n  \}/)[0], shellOpenSb);
      sb.openQuickMine = () => { openQmCalls++; shellOpenSb.openQuickMine(); };
    }
    const fns = [
      html.match(/function addSentenceSlot\(initialText\)[\s\S]*?\n\}/)[0],
      html.match(/function onSentenceInput\(idx, val\)[\s\S]*?\n\}/)[0],
      html.match(/function commitSavedSceneCard\(card, localOnly\)[\s\S]*?\n\}/)[0],
      html.match(/function saveSceneCard\(\)[\s\S]*?\n\}/)[0],
      html.match(/function applySharedTextToDraft\(rawText\)[\s\S]*?\n\}/)[0],
      html.match(/window\._flushPendingSharedText = function \(\)[\s\S]*?\n\};/)[0],
      html.match(/window\.onNativeLaunch = function\(\)[\s\S]*?\n\};/)[0]
    ].join('\n');
    vm.runInNewContext(fns, sb);
    return {
      sb, qmOverlay, fabEl, toasts, cards, draftSaves, renderHistory,
      getOpenQmCalls: () => openQmCalls,
      getDraftCleared: () => draftCleared,
      setSaveCards: fn => { saveCardsImpl = fn; },
      setFreshId: fn => { freshIdImpl = fn; },
      setToast: fn => { toastImpl = fn; },
      setShotBusy: v => { shotBusy = !!v; }
    };
  }

  // 1. Sync saveSceneCard() (both media: ref and text-only) with 12 lines + queued _pendingSharedText
  const full12Texts = Array.from({ length: 12 }, (_, i) => 'L' + (i + 1));
  const mkFull12Slots = () => full12Texts.map(t => mkSlot(t, { 0: 1 }));
  for (const [label, img] of [['media-ref', refA], ['text-only', '']]) {
    // 1a. saveCards() === true -> flushes 第十三句 into slot 0, has-draft === true immediately, toast intact
    const hOk = makeI10Sandbox({
      currentImageData: img,
      sentenceSlots: mkFull12Slots()
    });
    hOk.sb._pendingSharedText = '第十三句';
    hOk.sb.saveSceneCard();
    assert.strictEqual(hOk.cards.length, 1, label + ' sync save must save 1 card');
    assert.deepStrictEqual(Array.from(hOk.sb.sentenceSlots, s => s.text), ['第十三句'], label + ' sync save must flush queued text into slot 0');
    assert.strictEqual(hOk.sb._pendingSharedText, '', label + ' sync save must clear _pendingSharedText');
    assert.strictEqual(hOk.fabEl.classList.contains('has-draft'), true, label + ' sync save must set #fabQuickMine.has-draft immediately');
    assert.deepStrictEqual(hOk.toasts, ['Saved scene card!'], label + ' sync save toast must stay intact');

    // 1b. saveCards() === false -> 12 lines intact, 第十三句 preserved silently, save-error toast not clobbered
    const hFail = makeI10Sandbox({
      currentImageData: img,
      sentenceSlots: mkFull12Slots()
    });
    hFail.setSaveCards(() => { hFail.toasts.push('Could not save changes. Your saved cards are unchanged.'); return false; });
    hFail.sb._pendingSharedText = '第十三句';
    hFail.sb.saveSceneCard();
    assert.strictEqual(hFail.cards.length, 0);
    assert.deepStrictEqual(Array.from(hFail.sb.sentenceSlots, s => s.text), full12Texts, label + ' failed sync save must keep 12 lines');
    assert.strictEqual(hFail.sb._pendingSharedText, '第十三句', label + ' failed sync save must preserve _pendingSharedText');
    assert.deepStrictEqual(hFail.toasts, ['Could not save changes. Your saved cards are unchanged.'], label + ' failed sync save toast must not be clobbered');

    // 1c. Sync saveSceneCard() throwing inside buildCardObj (13th freshId call) -> error toast intact, queued text preserved
    let idCalls = 0;
    const hBuildThrow = makeI10Sandbox({
      currentImageData: img,
      sentenceSlots: mkFull12Slots()
    });
    hBuildThrow.setFreshId(() => { idCalls++; if (idCalls === 13) throw new Error('BUILD_BOOM'); return 'id_' + idCalls; });
    hBuildThrow.sb._pendingSharedText = '第十三句';
    hBuildThrow.sb.saveSceneCard();
    assert.strictEqual(hBuildThrow.cards.length, 0);
    assert.deepStrictEqual(Array.from(hBuildThrow.sb.sentenceSlots, s => s.text), full12Texts);
    assert.strictEqual(hBuildThrow.sb._pendingSharedText, '第十三句', label + ' buildCardObj throw must preserve _pendingSharedText');
    assert.deepStrictEqual(hBuildThrow.toasts, ['Could not save scene: BUILD_BOOM']);

    // 1d. Sync saveSceneCard() throwing inside saveCards -> error toast intact, queued text preserved
    const hSaveThrow = makeI10Sandbox({
      currentImageData: img,
      sentenceSlots: mkFull12Slots()
    });
    hSaveThrow.setSaveCards(() => { throw new Error('SAVE_BOOM'); });
    hSaveThrow.sb._pendingSharedText = '第十三句';
    hSaveThrow.sb.saveSceneCard();
    assert.strictEqual(hSaveThrow.cards.length, 0);
    assert.deepStrictEqual(Array.from(hSaveThrow.sb.sentenceSlots, s => s.text), full12Texts);
    assert.strictEqual(hSaveThrow.sb._pendingSharedText, '第十三句', label + ' saveCards throw must preserve _pendingSharedText');
    assert.deepStrictEqual(hSaveThrow.toasts, ['Could not save scene: SAVE_BOOM']);
  }

  // 1e. Sync saveSceneCard() with _editingCardImgId set or _isShotBusy() === true (pre-call and mid-save flip) must NOT flush prematurely
  {
    const hPreEdit = makeI10Sandbox({
      currentImageData: refA,
      editingCardImgId: 'card_edit',
      sentenceSlots: [mkSlot('L1', { 0: 1 })]
    });
    hPreEdit.sb._pendingSharedText = '第十三句';
    hPreEdit.sb.saveSceneCard();
    assert.strictEqual(hPreEdit.cards.length, 0);
    assert.strictEqual(hPreEdit.sb._pendingSharedText, '第十三句');

    const hPreBusy = makeI10Sandbox({
      currentImageData: refA,
      shotBusy: true,
      sentenceSlots: [mkSlot('L1', { 0: 1 })]
    });
    hPreBusy.sb._pendingSharedText = '第十三句';
    hPreBusy.sb.saveSceneCard();
    assert.strictEqual(hPreBusy.cards.length, 0);
    assert.strictEqual(hPreBusy.sb._pendingSharedText, '第十三句');

    const hMidEdit = makeI10Sandbox({
      currentImageData: refA,
      sentenceSlots: mkFull12Slots()
    });
    hMidEdit.setSaveCards(next => { hMidEdit.cards.push(next[0]); hMidEdit.sb.window._editingCardImgId = 'card_mid'; return true; });
    hMidEdit.sb._pendingSharedText = '第十三句';
    hMidEdit.sb.saveSceneCard();
    assert.strictEqual(hMidEdit.cards.length, 1);
    assert.deepStrictEqual(Array.from(hMidEdit.sb.sentenceSlots, s => s.text), ['']);
    assert.strictEqual(hMidEdit.sb._pendingSharedText, '第十三句', 'sync save must not flush when _editingCardImgId becomes set');

    const hMidBusy = makeI10Sandbox({
      currentImageData: refA,
      sentenceSlots: mkFull12Slots()
    });
    hMidBusy.setSaveCards(next => { hMidBusy.cards.push(next[0]); hMidBusy.setShotBusy(true); return true; });
    hMidBusy.sb._pendingSharedText = '第十三句';
    hMidBusy.sb.saveSceneCard();
    assert.strictEqual(hMidBusy.cards.length, 1);
    assert.deepStrictEqual(Array.from(hMidBusy.sb.sentenceSlots, s => s.text), ['']);
    assert.strictEqual(hMidBusy.sb._pendingSharedText, '第十三句', 'sync save must not flush when _isShotBusy() becomes true');
  }

  // 2a. applySharedTextToDraft with _savingScene === true and empty slot [{ text: '' }] (does not hit addSentenceSlot)
  {
    const hEmptyBusy = makeI10Sandbox({ sentenceSlots: [mkSlot('')] });
    hEmptyBusy.sb._savingScene = true;
    assert.strictEqual(hEmptyBusy.sb.applySharedTextToDraft('BUSY_EMPTY'), false, 'applySharedTextToDraft must guard empty slot while _savingScene is true');
    assert.deepStrictEqual(Array.from(hEmptyBusy.sb.sentenceSlots, s => s.text), ['']);
    assert.strictEqual(hEmptyBusy.renderHistory.length, 0);
    assert.strictEqual(hEmptyBusy.toasts.length, 0);
    assert.strictEqual(hEmptyBusy.draftSaves.length, 0);
    assert.strictEqual(hEmptyBusy.fabEl.classList.contains('has-draft'), false);
  }

  // 2b. _flushPendingSharedText re-entry FIFO order ('FIRST\nREENTRANT') and non-string safety
  {
    const hReentry = makeI10Sandbox({
      sentenceSlots: Array.from({ length: 12 }, (_, i) => mkSlot('S' + (i + 1)))
    });
    hReentry.setToast(m => {
      hReentry.toasts.push(m);
      hReentry.sb._pendingSharedText = hReentry.sb._pendingSharedText
        ? (hReentry.sb._pendingSharedText + '\nREENTRANT')
        : 'REENTRANT';
    });
    hReentry.sb._pendingSharedText = 'FIRST';
    assert.strictEqual(hReentry.sb.window._flushPendingSharedText(), false);
    assert.strictEqual(hReentry.sb._pendingSharedText, 'FIRST\nREENTRANT', 're-entrant push during failed flush must preserve FIFO order');

    for (const badVal of [123, {}, ['x'], true]) {
      const hBad = makeI10Sandbox({ sentenceSlots: [mkSlot('A')] });
      hBad.sb._pendingSharedText = badVal;
      assert.strictEqual(hBad.sb.window._flushPendingSharedText(), false);
      assert.strictEqual(hBad.sb._pendingSharedText, '', 'non-string _pendingSharedText must clear without throwing');
      assert.deepStrictEqual(Array.from(hBad.sb.sentenceSlots, s => s.text), ['A']);
    }
  }

  // 2c. shot-editor.js isStaleBack() with mismatched editingCardId and mismatched dimensions (999x50)
  {
    const makeCtx = canvasEl => ({
      fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      drawImage(src) {
        if (src && src.naturalWidth) { canvasEl.width = src.naturalWidth; canvasEl.height = src.naturalHeight; }
      },
      fillRect() {}, strokeRect() {}, setLineDash() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
      save() {}, restore() {}, clearRect() {},
      getImageData(_x, _y, w, h) { return { width: w, height: h }; },
      putImageData(d) { canvasEl.width = d.width; canvasEl.height = d.height; }
    });
    const makeEl = (id, tag) => {
      const el = {
        id, tagName: tag || 'BUTTON', hidden: false, disabled: false, value: '18', textContent: '',
        innerHTML: '', dataset: {}, style: { pointerEvents: '', opacity: '' }, parentElement: { clientWidth: 360 },
        width: 0, height: 0,
        focus() {}, setAttribute() {}, getAttribute() { return null; }, setPointerCapture() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; },
        addEventListener() {},
        toDataURL() { return 'data:image/jpeg;base64,AAAA'; }
      };
      if (tag === 'CANVAS') el.getContext = () => makeCtx(el);
      return el;
    };
    const toolEls = ['crop', 'cover', 'blur', 'draw'].map(t => Object.assign(makeEl('tool_' + t, 'BUTTON'), { dataset: { tool: t } }));
    const els = {
      shotDialog: Object.assign(makeEl('shotDialog', 'SECTION'), { hidden: true, querySelectorAll: sel => sel === '[data-tool]' ? toolEls : [] }),
      shotCanvas: makeEl('shotCanvas', 'CANVAS'), shotCancel: makeEl('shotCancel', 'BUTTON'),
      shotHint: makeEl('shotHint', 'P'), shotWidth: makeEl('shotWidth', 'INPUT'),
      shotUndo: makeEl('shotUndo', 'BUTTON'), shotBtmStrip: makeEl('shotBtmStrip', 'BUTTON'),
      shotCrop: makeEl('shotCrop', 'BUTTON'), shotUse: makeEl('shotUse', 'BUTTON'),
      shotNoteOcr: makeEl('shotNoteOcr', 'BUTTON'), shotNoteClear: makeEl('shotNoteClear', 'BUTTON'),
      shotNoteSend: makeEl('shotNoteSend', 'BUTTON'), shotNote: Object.assign(makeEl('shotNote', 'TEXTAREA'), { value: '' }),
      editShot: makeEl('editShot', 'BUTTON'),
      quickMineOverlay: Object.assign(makeEl('quickMineOverlay', 'DIV'), { hidden: false })
    };
    const createdImages = [];
    const shotToasts = [];
    function MockImg() {
      const img = { naturalWidth: 100, naturalHeight: 50, onload: null, onerror: null, src: '' };
      createdImages.push(img);
      return img;
    }
    const sb = {
      window: null,
      document: {
        getElementById: id => els[id] || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: t => makeEl('tmp', t.toUpperCase()),
        body: { classList: { add() {}, remove() {} } },
        addEventListener: () => {}
      },
      Image: MockImg,
      _savingScene: false,
      _editingCardImgId: '',
      _shotHistory: [],
      _shotLastSrc: '',
      currentImageData: refA,
      currentBackImageData: refC,
      sentenceSlots: [mkSlot('')],
      updateImagePreview: () => {},
      loadCards: () => [{ id: 'card_1', image: refA, backImage: refC, sentences: [] }],
      saveCards: () => false,
      refreshUI: () => {},
      toast: m => shotToasts.push(m),
      DM_MEDIA: { resolveUrl: v => v === refC ? 'BACK_URL' : v, putDataUrl: async () => ({ ref: refA }) },
      _getImagePickGen: () => 1,
      v2SaveMineDraft: () => {},
      innerHeight: 800,
      console, Array, Math, Number, String, JSON, Buffer, Promise, RegExp, Object
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.runInNewContext(shotSrc, sb);

    els.editShot.onclick();
    createdImages.pop().onload();
    const bMis = createdImages.pop();
    assert.strictEqual(els.shotHint.textContent, 'Loading original image...');
    assert.strictEqual(els.shotUse.disabled, true);
    bMis.naturalWidth = 999;
    sb.window._editingCardImgId = 'c2';
    bMis.onload();
    assert.strictEqual(els.shotHint.textContent, 'Loading original image...', 'mismatched editingCardId must not overwrite shotHint on mismatched back image');
    assert.strictEqual(els.shotUse.disabled, true, 'mismatched editingCardId must leave backReady false');
    assert.strictEqual(sb.window._editingCardImgId, 'c2', 'mismatched editingCardId must stay untouched');
    assert.strictEqual(shotToasts.length, 0, 'mismatched editingCardId must not emit dimension mismatch toast');

    els.shotDialog.hidden = true;
    sb.window._editingCardImgId = '';
    els.editShot.onclick();
    createdImages.pop().onload();
    const bMisErr = createdImages.pop();
    sb.window._editingCardImgId = 'c3';
    bMisErr.onerror();
    assert.strictEqual(els.shotHint.textContent, 'Loading original image...');
    assert.strictEqual(els.shotUse.disabled, true);
    assert.strictEqual(sb.window._editingCardImgId, 'c3');
    assert.strictEqual(shotToasts.length, 0);
  }

  // 3. onNativeLaunch() preserves pre-existing _muteNextSharedTextCapToast when flushFailedHere === false
  //    and deletes its own flag when flushFailedHere === true (even if openQuickMine throws)
  {
    const hKeep = makeI10Sandbox({ sentenceSlots: [mkSlot('原')], useRealOpenQuickMine: true });
    hKeep.sb.window._muteNextSharedTextCapToast = true;
    hKeep.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'SECOND' });
    hKeep.sb.window.onNativeLaunch();
    assert.deepStrictEqual(Array.from(hKeep.sb.sentenceSlots, s => s.text), ['原', 'SECOND']);
    assert.strictEqual(hKeep.sb.window._muteNextSharedTextCapToast, true, 'onNativeLaunch must not delete pre-existing _muteNextSharedTextCapToast when flushFailedHere === false');

    let flagInsideQm = false;
    const hClearThrow = makeI10Sandbox({
      sentenceSlots: mkFull12Slots(),
      openQuickMine: () => { flagInsideQm = hClearThrow.sb.window._muteNextSharedTextCapToast; throw new Error('QM_BOOM'); }
    });
    hClearThrow.sb.AndroidBridge.consumeLaunchPayload = () => JSON.stringify({ sharedText: 'THIRTEENTH' });
    hClearThrow.sb.window.onNativeLaunch();
    assert.strictEqual(flagInsideQm, true, 'onNativeLaunch must set _muteNextSharedTextCapToast when flushFailedHere === true');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(hClearThrow.sb.window, '_muteNextSharedTextCapToast'), false, 'onNativeLaunch must delete its own _muteNextSharedTextCapToast even if openQuickMine throws');
  }
});

test('M3 P1 #8: updateSlotTextPreservingClozes unit tests & all 3 callers wired', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');

  const parts = [
    html.match(/function isHanzi\(ch\) \{[\s\S]*?\n\}/),
    html.match(/function isAlnum\(ch\) \{[^\n]+\}/),
    html.match(/function segmentChinese\(text(?:,\s*userPhrasesOpt)?\) \{[\s\S]*?\n\}/),
    html.match(/function segmentForSlot\(text, charMode\) \{[\s\S]*?\n\}/),
    html.match(/function ensureSlotGroups\(slot\) \{[\s\S]*?\n\}/),
    html.match(/function updateSlotTextPreservingClozes\(slot, newText\) \{[\s\S]*?\n\}/),
  ];
  assert(parts.every(Boolean), 'failed to extract cloze preservation helpers from index.html');
  assert(html.includes('window.updateSlotTextPreservingClozes = updateSlotTextPreservingClozes;'),
    'updateSlotTextPreservingClozes must be exported on window');

  const sb = {
    window: null,
    PINYIN_PHRASES: {
      '你好': 'nǐ hǎo',
      '朋友': 'péng yǒu',
      '今天': 'jīn tiān',
      '天气': 'tiān qì',
      '很好': 'hěn hǎo',
      '着急': 'zháo jí',
      '好喝': 'hǎo hē',
      '北京': 'běi jīng',
      '明天': 'míng tiān',
      '下雨': 'xià yǔ'
    },
    PINYIN_CHARS: { '好': 'hǎo', '喝': 'hē', '我': 'wǒ', '你': 'nǐ', '哦': 'ó', '啊': 'a', '甲': 'jiǎ', '乙': 'yǐ' },
    Array, Map, Int32Array, Math, Object, String, RegExp
  };
  sb.window = sb;
  vm.runInNewContext(parts.map(m => m[0]).join('\n'), sb);
  const preserve = sb.updateSlotTextPreservingClozes;
  const seg = sb.segmentForSlot;
  const clozedTokens = slot => {
    const toks = seg(slot.text, !!slot.charMode);
    return Object.keys(slot.clozeGroups || {})
      .map(k => Number(k))
      .sort((a, b) => a - b)
      .map(i => [toks[i] ? toks[i].text : null, slot.clozeGroups[i]]);
  };
  const mkSlot = (text, opts) => Object.assign({
    text, clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false,
    pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false
  }, opts || {});

  // 1. Prefix insert shifts word-mode cloze index cleanly
  const sPre = mkSlot('今天天气很好', { clozeGroups: { 1: 1 } }); // '天气'
  assert.deepStrictEqual(clozedTokens(sPre), [['天气', 1]]);
  preserve(sPre, '哦，今天天气很好');
  assert.deepStrictEqual(clozedTokens(sPre), [['天气', 1]], 'prefix insert must preserve word cloze');

  // 2. Suffix append & multi-group preservation
  const sSuf = mkSlot('今天天气很好！', { clozeGroups: { 0: 1, 2: 2 } }); // '今天'(1), '很好'(2)
  preserve(sSuf, '今天天气很好啊！');
  assert.deepStrictEqual(clozedTokens(sSuf), [['今天', 1], ['很好', 2]], 'suffix edit must preserve multi-group clozes');

  // 3. Word mode (charMode: false) partial typo fix outside cloze
  const sWord = mkSlot('你我朋友', { charMode: false, clozeGroups: { 2: 1 } }); // '朋友'
  preserve(sWord, '你他朋友');
  assert.strictEqual(sWord.charMode, false);
  assert.deepStrictEqual(clozedTokens(sWord), [['朋友', 1]], 'word-mode edit must preserve unchanged word cloze');

  // 4. Legacy clozedIdx migration (no clozeGroups property)
  const sLegacy = { text: '今天天气很好', clozedIdx: [1], activeGroup: 1, charMode: false };
  preserve(sLegacy, '咦，今天天气很好');
  assert.deepStrictEqual(Array.from(sLegacy.clozedIdx), [], 'legacy clozedIdx must clear after migration');
  assert.deepStrictEqual(clozedTokens(sLegacy), [['天气', 1]], 'legacy clozedIdx must migrate and survive prefix shift');

  // 5. Surrogate-pair codepoint offsets ('𠀀' is 2 UTF-16 code units, 1 codepoint)
  const sSurr = mkSlot('𠀀你好朋友', { charMode: false, clozeGroups: { 1: 1 } }); // '你好'
  assert.deepStrictEqual(clozedTokens(sSurr), [['你好', 1]]);
  preserve(sSurr, '𠀀𠀀你好朋友');
  assert.deepStrictEqual(clozedTokens(sSurr), [['你好', 1]], 'surrogate-pair prefix insert must keep codepoint offsets aligned');
  preserve(sSurr, '𠀀我你好朋友');
  assert.deepStrictEqual(clozedTokens(sSurr), [['你好', 1]], 'surrogate-pair mid edit must keep cloze aligned');

  // 6. Rewrite guard (maxMid > 4 && lcs/maxMid < 0.25) clears clozes
  const sRewrite = mkSlot('今天天气很冷啊', { clozeGroups: { 1: 1 } }); // '天气'
  preserve(sRewrite, '北京明天会下雨');
  assert.deepStrictEqual(clozedTokens(sRewrite), [], 'full rewrite must clear clozes via rewrite guard');

  // 7. Whitespace / empty clear
  const sClear = mkSlot('你好朋友', { clozeGroups: { 0: 1 }, clozedIdx: [0] });
  preserve(sClear, '   ');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sClear.clozeGroups)), {});
  assert.deepStrictEqual(Array.from(sClear.clozedIdx), []);

  // 8. >40,000 LCS cap completes fast and preserves prefix & suffix while skipping unaligned middle
  const midOld = '甲'.repeat(205); // om = 205, nm = 205 => om * nm = 42,025 > 40,000
  const midNew = '乙'.repeat(205);
  const oldLong = '你好' + midOld + '朋友';
  const newLong = '你好' + midNew + '朋友';
  const oldLongToks = seg(oldLong, false);
  const sufIdx = oldLongToks.length - 1;
  const sCap = mkSlot(oldLong, { clozeGroups: { 0: 1, 10: 3, [sufIdx]: 2 } });
  const t0 = Date.now();
  preserve(sCap, newLong);
  const elapsed = Date.now() - t0;
  assert(elapsed < 500, `>40,000 LCS cap path must finish fast, took ${elapsed}ms`);
  assert.deepStrictEqual(clozedTokens(sCap), [['你好', 1], ['朋友', 2]], '>40,000 LCS cap must preserve prefix/suffix and drop middle');

  // 9. Tie-break picks lowest group number regardless of order ('好 喝' -> '好喝')
  const sTie1 = mkSlot('好 喝', { charMode: false, clozeGroups: { 0: 3, 2: 2 } });
  preserve(sTie1, '好喝');
  assert.deepStrictEqual(clozedTokens(sTie1), [['好喝', 2]], 'tie-break must choose lowest group (3 vs 2 -> 2)');
  const sTie2 = mkSlot('好 喝', { charMode: false, clozeGroups: { 0: 2, 2: 3 } });
  preserve(sTie2, '好喝');
  assert.deepStrictEqual(clozedTokens(sTie2), [['好喝', 2]], 'tie-break must choose lowest group (2 vs 3 -> 2)');

  // 10. All 3 callers wired to updateSlotTextPreservingClozes
  const onSent = html.match(/function onSentenceInput\(idx, val\) \{[\s\S]*?\n\}/);
  const onCardEdit = html.match(/function onCardEditInput\(val\) \{[\s\S]*?\n\}/);
  const onSdEdit = shellSrc.match(/function onSdEditInput\(val\) \{[\s\S]*?\n  \}/);
  assert(onSent && onSent[0].includes('updateSlotTextPreservingClozes(slot, val)'), 'onSentenceInput must wire to updateSlotTextPreservingClozes');
  assert(onCardEdit && onCardEdit[0].includes('updateSlotTextPreservingClozes(editLineSlot, val)'), 'onCardEditInput must wire to updateSlotTextPreservingClozes');
  assert(onSdEdit && onSdEdit[0].includes('global.updateSlotTextPreservingClozes(sdEditSlot, val)'), 'onSdEditInput must wire to updateSlotTextPreservingClozes');
});

test('M3 P1 #9: ocr-helper.js preprocessForOcr, shot-editor clean OCR, updateImagePreview CSP-safe onerror', async () => {
  const ocrSrc = fs.readFileSync(path.join(WWW, 'ocr-helper.js'), 'utf8');
  const shotSrc = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

  let lastRecognizeSrc = null;
  let lastDraw = null;
  let lastOutCanvas = null;
  let createCanvasCount = 0;
  let mockOcrText = '你 好  世 界\nHUD 123\n  茶 馆  ';
  let mockImgDims = { w: 1000, h: 600, fail: false };

  function MockImage() {
    const im = {
      onload: null, onerror: null, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
      set src(v) {
        this._src = v;
        if (mockImgDims.fail) {
          if (this.onerror) this.onerror();
        } else {
          this.naturalWidth = this.width = mockImgDims.w;
          this.naturalHeight = this.height = mockImgDims.h;
          if (this.onload) this.onload();
        }
      },
      get src() { return this._src || ''; }
    };
    return im;
  }

  const sandbox = {
    window: null,
    location: { href: 'https://appassets.local/www/index.html' },
    URL,
    console,
    Math,
    setTimeout,
    clearTimeout,
    Image: MockImage,
    document: {
      createElement(tag) {
        assert.strictEqual(tag, 'canvas');
        createCanvasCount++;
        const cv = {
          width: 0, height: 0,
          getContext() {
            return { drawImage(...args) { lastDraw = args; } };
          },
          toDataURL(mime) { return `data:${mime};base64,Q1JPUFBFRA==`; }
        };
        lastOutCanvas = cv;
        return cv;
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.Tesseract = {
    async createWorker() {
      return {
        async recognize(src) {
          lastRecognizeSrc = src;
          return { data: { text: mockOcrText } };
        }
      };
    }
  };
  vm.runInNewContext(ocrSrc, sandbox, { filename: 'ocr-helper.js' });
  const runOcr = sandbox.window.runDragonOcr;

  const mkCanvas = (w, h) => ({ width: w, height: h, getContext: () => ({}) });

  // Short-strip clamping: h=30
  createCanvasCount = 0; lastDraw = null; lastOutCanvas = null; lastRecognizeSrc = null;
  const res30 = await runOcr(mkCanvas(200, 30), null, { subtitleOnly: true, hanziOnly: true });
  assert.strictEqual(res30, '你好世界\n茶馆', 'hanziOnly must filter non-Hanzi HUD line and collapse CJK spaces');
  assert.strictEqual(createCanvasCount, 1);
  assert.deepStrictEqual(lastDraw.slice(1), [0, 0, 200, 30, 0, 0, 400, 60], 'h=30 must clamp yStart=0, cropH=30, scale=2');
  assert.strictEqual(lastOutCanvas.width, 400);
  assert.strictEqual(lastOutCanvas.height, 60);
  assert.strictEqual(lastRecognizeSrc, 'data:image/png;base64,Q1JPUFBFRA==');

  // Short-strip clamping: h=40
  createCanvasCount = 0; lastDraw = null;
  await runOcr(mkCanvas(200, 40), null, { subtitleOnly: true });
  assert.deepStrictEqual(lastDraw.slice(1), [0, 0, 200, 40, 0, 0, 400, 80], 'h=40 must clamp yStart=0, cropH=40, scale=2');

  // Normal bottom-35% crop: 1000x600 (w < 1200 -> scale 2)
  lastDraw = null;
  await runOcr(mkCanvas(1000, 600), null, { subtitleOnly: true });
  assert.deepStrictEqual(lastDraw.slice(1), [0, 390, 1000, 210, 0, 0, 2000, 420], '1000x600 bottom 35% crop must scale 2x');

  // Normal bottom-35% crop: 1280x720 (w >= 1200 -> scale 1.5)
  lastDraw = null;
  await runOcr(mkCanvas(1280, 720), null, { subtitleOnly: true });
  assert.deepStrictEqual(lastDraw.slice(1), [0, 468, 1280, 252, 0, 0, 1920, 378], '1280x720 bottom 35% crop must scale 1.5x');

  // subtitleOnly: false passthrough
  createCanvasCount = 0; lastRecognizeSrc = null;
  const fullCv = mkCanvas(1000, 600);
  await runOcr(fullCv, null, { subtitleOnly: false });
  assert.strictEqual(createCanvasCount, 0, 'subtitleOnly: false must not allocate crop canvas');
  assert.strictEqual(lastRecognizeSrc, fullCv, 'subtitleOnly: false must pass original canvas through');

  // 0x0 safe return
  createCanvasCount = 0; lastRecognizeSrc = null;
  const zeroCv = mkCanvas(0, 0);
  await runOcr(zeroCv, null, { subtitleOnly: true });
  assert.strictEqual(createCanvasCount, 0, '0x0 canvas must not allocate crop canvas');
  assert.strictEqual(lastRecognizeSrc, zeroCv, '0x0 canvas must return safely untouched');

  // data:image/png string path (success + onerror fallback)
  mockImgDims = { w: 1000, h: 600, fail: false };
  createCanvasCount = 0; lastDraw = null; lastRecognizeSrc = null;
  await runOcr('data:image/png;base64,AA==', null, { subtitleOnly: true });
  assert.strictEqual(createCanvasCount, 1);
  assert.deepStrictEqual(lastDraw.slice(1), [0, 390, 1000, 210, 0, 0, 2000, 420], 'data URL path must crop bottom 35%');
  assert.strictEqual(lastRecognizeSrc, 'data:image/png;base64,Q1JPUFBFRA==');

  mockImgDims = { w: 0, h: 0, fail: true };
  createCanvasCount = 0; lastRecognizeSrc = null;
  await runOcr('data:image/png;base64,BAD=', null, { subtitleOnly: true });
  assert.strictEqual(createCanvasCount, 0);
  assert.strictEqual(lastRecognizeSrc, 'data:image/png;base64,BAD=', 'broken data URL must fall back to original source');

  // Static checks: no "Gemini selector", shot-editor clean canvas OCR, CSP-safe updateImagePreview
  for (const f of fs.readdirSync(WWW)) {
    if (!/\.(html|js|css)$/.test(f)) continue;
    const content = fs.readFileSync(path.join(WWW, f), 'utf8');
    assert(!content.includes('Gemini selector'), `stale "Gemini selector" found in ${f}`);
    if (/\.(html|js)$/.test(f)) {
      assert(!/<img[^>]*\bonerror\s*=/i.test(content), `inline <img onerror=> violates CSP in ${f}`);
    }
  }
  assert(/window\.runDragonOcr\(\s*clean\s*,[\s\S]{0,120}\{\s*subtitleOnly\s*:\s*false\s*,\s*hanziOnly\s*:\s*true\s*\}/.test(shotSrc),
    'shot-editor.js must run OCR on clean canvas with { subtitleOnly: false, hanziOnly: true }');

  const uipMatch = html.match(/function updateImagePreview\(\) \{[\s\S]*?\n\}/);
  assert(uipMatch, 'could not extract updateImagePreview from index.html');
  assert(uipMatch[0].includes('resolved && !frontBroken && backResolved && currentBackImageData !== currentImageData'),
    'updateImagePreview must guard hasOrig with resolved && !frontBroken && backResolved && currentBackImageData !== currentImageData');
  assert(uipMatch[0].includes('prev.onerror ='), 'updateImagePreview must bind CSP-safe IDL prev.onerror');

  // VM check of updateImagePreview() badge state + onerror recovery
  const prevEl = {
    style: { display: '' }, complete: true, naturalWidth: 100, onerror: null,
    _src: null,
    getAttribute(k) { return k === 'src' ? this._src : null; },
    removeAttribute(k) { if (k === 'src') this._src = null; },
    set src(v) { this._src = v; },
    get src() { return this._src || ''; }
  };
  const badgeEl = { hidden: true };
  const infoEl = { textContent: '' };
  const emptyEl = { style: { display: '' } };
  const clrEl = { style: { display: '' } };
  const refBad = 'media:' + 'f'.repeat(64) + '.jpg';
  const uipSb = {
    window: { DM_MEDIA: { isMediaRef: s => /^media:[0-9a-f]{64}\.(?:jpg|png|webp|gif)$/.test(s), getSizeBytes: () => 2048 } },
    document: { getElementById: id => ({ imgPreview: prevEl, imgEmpty: emptyEl, imgClearRow: clrEl, imgInfo: infoEl, imgOrigBadge: badgeEl })[id] || null },
    mediaUrl: v => v === refBad ? '' : v,
    currentImageData: 'data:image/png;base64,FRONT==',
    currentBackImageData: 'data:image/png;base64,BACK==',
    updateQuickMineDismissLabel: () => {},
    Math, Number, RegExp
  };
  vm.runInNewContext(uipMatch[0], uipSb);
  uipSb.updateImagePreview();
  assert.strictEqual(badgeEl.hidden, false, 'valid distinct front+back must show #imgOrigBadge');
  assert(infoEl.textContent.includes('Masked + Original'));
  // Trigger IDL onerror
  prevEl.onerror();
  assert.strictEqual(badgeEl.hidden, true, 'prev.onerror must hide #imgOrigBadge');
  assert.strictEqual(infoEl.textContent, 'Saved image');
  // Unresolvable media: back hides badge
  prevEl.complete = true; prevEl.naturalWidth = 100;
  uipSb.currentBackImageData = refBad;
  uipSb.updateImagePreview();
  assert.strictEqual(badgeEl.hidden, true, 'unresolvable media: back must hide #imgOrigBadge');
  // Equal back hides badge
  uipSb.currentBackImageData = uipSb.currentImageData;
  uipSb.updateImagePreview();
  assert.strictEqual(badgeEl.hidden, true, 'identical front and back must hide #imgOrigBadge');
  // Broken front hides badge
  uipSb.currentBackImageData = 'data:image/png;base64,BACK==';
  prevEl.naturalWidth = 0; prevEl.complete = true;
  uipSb.updateImagePreview();
  assert.strictEqual(badgeEl.hidden, true, 'broken front image must hide #imgOrigBadge');
  assert.strictEqual(infoEl.textContent, 'Saved image');
});

test('M3 P1 #6/#7 & M2-i10 #11: minePrefs sanitization, hasMineDraft edge cases, whitespace _pendingSharedText discard', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');

  // 1. minePrefs sanitization
  const mpMatch = html.match(/const DEFAULT_MINE_PREFS = \{[\s\S]*?\n\};\nfunction sanitizeMinePrefs\(raw\) \{[\s\S]*?\n\}/);
  assert(mpMatch, 'could not extract DEFAULT_MINE_PREFS/sanitizeMinePrefs from index.html');
  const mpSb = { Object };
  vm.runInNewContext(mpMatch[0], mpSb);
  const defaults = { advOpen: false, ocrMode: 'subtitle', splitClozes: false, mergeAdjacent: true, sceneFrontHint: false, contextMode: 'default', localOnly: false };
  for (const bad of [undefined, null, 'str', 42, []]) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(mpSb.sanitizeMinePrefs(bad))), defaults);
  }
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(mpSb.sanitizeMinePrefs({ advOpen: 1, ocrMode: 'full', splitClozes: 1, mergeAdjacent: false, sceneFrontHint: true, contextMode: 'back', localOnly: 'false' }))),
    { advOpen: false, ocrMode: 'full', splitClozes: false, mergeAdjacent: false, sceneFrontHint: true, contextMode: 'back', localOnly: false }
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(mpSb.sanitizeMinePrefs({ advOpen: true, ocrMode: 'full', splitClozes: true, mergeAdjacent: false, sceneFrontHint: true, contextMode: 'back', localOnly: true }))),
    { advOpen: true, ocrMode: 'full', splitClozes: true, mergeAdjacent: false, sceneFrontHint: true, contextMode: 'back', localOnly: true }
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(mpSb.sanitizeMinePrefs({ ocrMode: 'crop', contextMode: 'bogus', mergeAdjacent: 0 }))),
    defaults
  );

  // 2. DM2.hasMineDraft() edge cases (hint-only, whitespace hint, orphan backImage)
  const mem = new Map();
  const ls = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const els = {
    meaningInput: { value: '' },
    hmmInput: { value: '' },
    sceneContextSelect: { value: 'default' },
    sceneFrontHintChk: { checked: false },
    mineLocalOnlyChk: { checked: false }
  };
  let draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [{ text: '', hint: '' }] };
  const storeSb = {
    window: null, localStorage: ls, document: { getElementById: id => els[id] || null },
    console, Date,
    loadCards: () => [], saveCards: () => true, autoPinyin: () => '', colorPinyinHtml: p => p,
    escHtml: s => String(s || ''), toast: () => {}, freshId: () => 'id1',
    _getMineDraftVars: () => draftState,
    _setMineDraftVars: d => {
      if (d.currentImageData !== undefined) draftState.currentImageData = d.currentImageData;
      if (d.currentBackImageData !== undefined) draftState.currentBackImageData = d.currentBackImageData;
      if (Array.isArray(d.sentenceSlots)) draftState.sentenceSlots = d.sentenceSlots;
    }
  };
  storeSb.window = storeSb;
  vm.runInNewContext(storeSrc, storeSb, { filename: 'v2-store.js' });
  const DM2 = storeSb.DM2;

  assert.strictEqual(DM2.hasMineDraft(), false, 'empty draft must be clean');
  draftState.sentenceSlots = [{ text: '  \n\t ', hint: '   \t ' }];
  els.meaningInput.value = '   ';
  els.hmmInput.value = '  ';
  assert.strictEqual(DM2.hasMineDraft(), false, 'whitespace-only text/hint/meaning/hmm must be clean');

  draftState.sentenceSlots = [{ text: '', hint: 'remember this nuance' }];
  assert.strictEqual(DM2.hasMineDraft(), true, 'non-empty slot.hint.trim() must be dirty');

  draftState.sentenceSlots = [{ text: '', hint: '' }];
  els.meaningInput.value = '';
  els.hmmInput.value = '';
  draftState.currentImageData = '';
  draftState.currentBackImageData = 'data:image/png;base64,AA==';
  assert.strictEqual(DM2.hasMineDraft(), false, 'orphan backImage without currentImageData must be clean (matches restoreMineDraft)');

  // Verify restoreMineDraft drops orphan backImage too
  ls.setItem('dragonmine_draft_v2', JSON.stringify({ image: '', backImage: 'data:image/png;base64,AA==', slots: [{ text: '' }] }));
  draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
  DM2.restoreMineDraft();
  assert.strictEqual(draftState.currentImageData, '');
  assert.strictEqual(draftState.currentBackImageData, '', 'restoreMineDraft must drop orphan backImage');

  // 3. auditor_m2_i10 #11: whitespace-only _pendingSharedText discarded cleanly in _flushPendingSharedText()
  const applyMatch = html.match(/function applySharedTextToDraft\(rawText\) \{[\s\S]*?\n\}/);
  const flushMatch = html.match(/window\._flushPendingSharedText = function \(\) \{[\s\S]*?\n\};/);
  assert(applyMatch && flushMatch, 'could not extract shared-text flush helpers from index.html');
  for (const full of [false, true]) {
    for (const ws of ['   ', '\n\t  \r\n']) {
      const toasts = [];
      const fullSlots = Array.from({ length: 12 }, (_, i) => ({ text: 'L' + (i + 1) }));
      const slots = full ? fullSlots.map(s => ({ text: s.text })) : [{ text: 'L1' }];
      const fsb = {
        window: null,
        _savingScene: false,
        _editingCardImgId: '',
        _pendingSharedText: ws,
        _isShotBusy: () => false,
        sentenceSlots: slots,
        document: { getElementById: () => null },
        toast: m => toasts.push(m),
        onSentenceInput: () => { throw new Error('must not mutate slot for whitespace'); },
        renderSentences: () => { throw new Error('must not render for whitespace'); },
        addSentenceSlot: () => { throw new Error('must not add slot for whitespace'); }
      };
      fsb.window = fsb;
      vm.runInNewContext(applyMatch[0] + '\n' + flushMatch[0], fsb);
      const ok = fsb.window._flushPendingSharedText();
      assert.strictEqual(ok, false);
      assert.strictEqual(fsb._pendingSharedText, '', `whitespace ${JSON.stringify(ws)} (full=${full}) must be discarded`);
      assert.deepStrictEqual(toasts, [], 'discarding whitespace _pendingSharedText must not emit toast');
      assert.deepStrictEqual(slots.map(s => s.text), full ? fullSlots.map(s => s.text) : ['L1']);
    }
  }
});

test('M3 P0 #4b: Collections popTrailingCollectionsList, getCollectionCounts/countCollectionItems, 120-codepoint parity, legacy strings absent', () => {
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');

  // 1. Static checks
  assert.strictEqual((shellSrc.match(/\.items\.length/g) || []).length, 0, 'v2-shell.js must not use raw .items.length');
  const colBackBlock = shellSrc.match(/if \(e\.target\.closest\('\[data-col-back\]'\)\) \{[\s\S]*?\n      \}/);
  const colDelBlock = shellSrc.match(/if \(e\.target\.closest\('\[data-col-delete\]'\)\) \{[\s\S]*?\n      \}/);
  assert(colBackBlock && colBackBlock[0].includes('popTrailingCollectionsList()'), '[data-col-back] must use popTrailingCollectionsList()');
  assert(colDelBlock && colDelBlock[0].includes('popTrailingCollectionsList()'), '[data-col-delete] must use popTrailingCollectionsList()');

  for (const f of fs.readdirSync(WWW)) {
    if (!/\.(html|js|css)$/.test(f)) continue;
    const content = fs.readFileSync(path.join(WWW, f), 'utf8');
    for (const banned of ['Today 3/5', '3/5 today', 'Full builder in Milestone 4', 'Gemini selector']) {
      assert(!content.includes(banned), `legacy string ${JSON.stringify(banned)} must be absent from ${f}`);
    }
  }

  // 2. popTrailingCollectionsList VM tests
  const popMatch = shellSrc.match(/function popTrailingCollectionsList\(\) \{[\s\S]*?\n  \}/);
  assert(popMatch, 'could not extract popTrailingCollectionsList from v2-shell.js');
  const popSb = { navStack: [], Math, Number };
  vm.runInNewContext(popMatch[0], popSb);

  popSb.navStack = [];
  assert.strictEqual(popSb.popTrailingCollectionsList(), null);

  popSb.navStack = [
    { type: 'tab', tab: 'home', scrollTop: 10 },
    { type: 'tab', tab: 'collections', collectionId: null, scrollTop: 240 },
    { type: 'tab', tab: 'collections', collectionId: null, scrollTop: 380 }
  ];
  assert.strictEqual(popSb.popTrailingCollectionsList(), 240);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(popSb.navStack)), [{ type: 'tab', tab: 'home', scrollTop: 10 }]);

  // Stops at ColX (collectionId non-null)
  popSb.navStack = [
    { type: 'tab', tab: 'collections', collectionId: null, scrollTop: 120 },
    { type: 'tab', tab: 'collections', collectionId: 'col_x', scrollTop: 0 },
    { type: 'tab', tab: 'collections', collectionId: null, scrollTop: 90 }
  ];
  assert.strictEqual(popSb.popTrailingCollectionsList(), 90);
  assert.strictEqual(popSb.navStack.length, 2);
  assert.strictEqual(popSb.navStack[1].collectionId, 'col_x');

  // Negative/non-finite scrollTop clamps to 0 or leaves null
  popSb.navStack = [{ type: 'tab', tab: 'collections', collectionId: null, scrollTop: -50 }];
  assert.strictEqual(popSb.popTrailingCollectionsList(), 0);
  popSb.navStack = [{ type: 'tab', tab: 'collections', collectionId: null, scrollTop: NaN }];
  assert.strictEqual(popSb.popTrailingCollectionsList(), null);

  // 3. getCollectionCounts / countCollectionItems / formatCollectionMeta
  const cntMatch = shellSrc.match(/function getCollectionCounts\(col\) \{[\s\S]*?\n  \}\n\n  function countCollectionItems\(col\) \{[\s\S]*?\n  \}\n\n  function formatCollectionMeta\(col\) \{[\s\S]*?\n  \}/);
  assert(cntMatch, 'could not extract collection count helpers from v2-shell.js');
  const aliasMap = { '着及': '着急' };
  const cntSb = { S: () => ({ resolveHeadword: hw => aliasMap[hw] || hw }), Set, Array };
  vm.runInNewContext(cntMatch[0], cntSb);
  const dedupCol = {
    items: [
      { type: 'word', id: '着急' },
      { type: 'word', id: '着及' },
      null,
      { type: 'word', id: '' }
    ]
  };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(cntSb.getCollectionCounts(dedupCol))), { wordCount: 1, otherCount: 0, total: 1 });
  assert.strictEqual(cntSb.countCollectionItems(dedupCol), 1);
  assert.strictEqual(cntSb.formatCollectionMeta(dedupCol), '1 word');

  const mixedCol = { items: [{ type: 'word', id: '着急' }, { type: 'word', id: '着及' }, { type: 'scene', id: 'sc_1' }, { type: 'sentence', id: 's_1' }] };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(cntSb.getCollectionCounts(mixedCol))), { wordCount: 1, otherCount: 2, total: 3 });
  assert.strictEqual(cntSb.countCollectionItems(mixedCol), 3);
  assert.strictEqual(cntSb.formatCollectionMeta(mixedCol), '1 word · 3 total');

  // 4. submitCreateCollection 120-codepoint truncation parity with v2-store.js createCollection
  const subMatch = shellSrc.match(/function submitCreateCollection\(\) \{[\s\S]*?\n  \}/);
  assert(subMatch, 'could not extract submitCreateCollection from v2-shell.js');

  const mem = new Map();
  const ls = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const storeSb = {
    window: null, localStorage: ls, console, Date,
    loadCards: () => [], saveCards: () => true, autoPinyin: () => '', colorPinyinHtml: p => p,
    escHtml: s => String(s || ''), toast: () => {}, freshId: () => Math.random().toString(36).slice(2, 10)
  };
  storeSb.window = storeSb;
  vm.runInNewContext(storeSrc, storeSb, { filename: 'v2-store.js' });
  const DM2 = storeSb.DM2;

  const uiToasts = [];
  const opened = [];
  const colCreateIn = { value: '' };
  const subSb = {
    document: { getElementById: id => id === 'colCreateIn' ? colCreateIn : null },
    S: () => DM2,
    tabState: { collections: { showCreate: true } },
    toastMsg: m => uiToasts.push(m),
    openCollection: id => opened.push(id),
    Array
  };
  vm.runInNewContext(subMatch[0], subSb);

  // Blank rejected
  colCreateIn.value = '   \t ';
  subSb.submitCreateCollection();
  assert.deepStrictEqual(uiToasts, ['Enter a collection name']);
  assert.strictEqual(opened.length, 0);

  // 121-codepoint surrogate string truncated identically to 120 codepoints (240 UTF-16 units)
  const rawSurr = '𠀀'.repeat(121);
  colCreateIn.value = rawSurr;
  uiToasts.length = 0;
  subSb.submitCreateCollection();
  const createdSurr = DM2.getCollectionById(opened[0]);
  assert.strictEqual(Array.from(createdSurr.name).length, 120);
  assert.strictEqual(createdSurr.name.length, 240, 'no lone surrogate allowed');
  assert.deepStrictEqual(uiToasts, ['Created collection']);
  // Direct DM2.createCollection returns exact same existing collection
  assert.strictEqual(DM2.createCollection(rawSurr).id, createdSurr.id);

  // Duplicate after >120-codepoint truncation + whitespace trim
  const rawTrim = '  ' + 'A'.repeat(119) + '  B  ';
  colCreateIn.value = rawTrim;
  uiToasts.length = 0; opened.length = 0;
  subSb.submitCreateCollection();
  const createdTrim = DM2.getCollectionById(opened[0]);
  assert.strictEqual(createdTrim.name, Array.from(rawTrim.trim()).slice(0, 120).join('').trim());
  assert.strictEqual(DM2.createCollection(rawTrim).id, createdTrim.id);

  // Case-insensitive dup opens existing with toast
  colCreateIn.value = 'a'.repeat(119) + '  b';
  uiToasts.length = 0; opened.length = 0;
  subSb.submitCreateCollection();
  assert.strictEqual(opened[0], createdTrim.id);
  assert.deepStrictEqual(uiToasts, ['Opened existing collection']);
});

test('P1-i1 Native/APKG/Widget/Provider regressions (NAT-1, NAT-2/STR-2, NAT-7..NAT-15, NAT-18..NAT-21, STR-1, STR-5)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm2_p1_java_'));
  try {
    const compiledDir = path.join(tmpDir, 'compiled');
    const genDir = path.join(tmpDir, 'gen');
    const classesDir = path.join(tmpDir, 'classes');
    for (const d of [compiledDir, genDir, classesDir]) fs.mkdirSync(d, { recursive: true });
    const flatZip = path.join(compiledDir, 'res.zip');
    execFileSync(AAPT2, ['compile', '--dir', path.join(ROOT, 'res'), '-o', flatZip], { stdio: 'pipe' });
    execFileSync(AAPT2, [
      'link', '-o', path.join(tmpDir, 'linked.apk'), '-I', ANDROID_JAR,
      '--manifest', path.join(ROOT, 'AndroidManifest.xml'), '--java', genDir, flatZip
    ], { stdio: 'pipe' });
    const rJava = path.join(genDir, 'com', 'nara', 'dragonmine', 'v2', 'R.java');
    const harnessPath = path.join(tmpDir, 'NativeRegTest.java');
    fs.writeFileSync(harnessPath, [
      'package com.nara.dragonmine.v2;',
      'import java.io.File;',
      'import java.nio.file.Files;',
      'import java.util.TreeSet;',
      'public class NativeRegTest {',
      '  static void eq(Object a, Object b, String msg) {',
      '    if (a == null ? b != null : !a.equals(b)) throw new AssertionError(msg + ": got [" + a + "] expected [" + b + "]");',
      '  }',
      '  public static void main(String[] args) throws Exception {',
      '    // NAT-2 / STR-2: safeMarkup normalization & open-span balancing',
      '    eq(ApkgBuilder.safeMarkup("<span class=\\"cloze-mark\\">咖啡</span>"),',
      '       "<span style=\\"color:#e2c685;text-decoration:underline\\">咖啡</span>", "cloze-mark norm");',
      '    eq(ApkgBuilder.safeMarkup("<span class=\\"cloze-reveal\\">茶</span>"),',
      '       "<span style=\\"color:#e2c685;text-decoration:underline\\">茶</span>", "cloze-reveal norm");',
      '    eq(ApkgBuilder.safeMarkup("<span class=\\"target-ul\\">水</span>"),',
      '       "<span style=\\"color:#e2c685;text-decoration:underline\\">水</span>", "target-ul norm");',
      '    eq(ApkgBuilder.safeMarkup("<span class=\\"t5\\">ma</span><span class=\\"t5 py-cloze\\">ba</span><span class=\\"py-cloze t5\\">de</span>"),',
      '       "<span class=\\"t0\\">ma</span><span class=\\"t0 py-cloze\\">ba</span><span class=\\"py-cloze t0\\">de</span>", "t5 norm");',
      '    eq(ApkgBuilder.safeMarkup("ok</span><span class=\\"t1\\">hi"),',
      '       "ok&lt;/span&gt;<span class=\\"t1\\">hi</span>", "stray close + unclosed span");',
      '    eq(ApkgBuilder.safeMarkup("<script>x</script>"),',
      '       "&lt;script&gt;x&lt;/script&gt;", "script escaped");',
      '    // NAT-10: clozeOrdinals rejects empty/whitespace answer & c0',
      '    eq(ApkgBuilder.clozeOrdinals("{{c1::::hint}}").size(), 0, "empty answer rejected");',
      '    eq(ApkgBuilder.clozeOrdinals("{{c1::   }}").size(), 0, "whitespace answer rejected");',
      '    eq(ApkgBuilder.clozeOrdinals("{{c1:: ::hint}}").size(), 0, "whitespace answer with hint rejected");',
      '    eq(ApkgBuilder.clozeOrdinals("{{c0::你好}}").size(), 0, "c0 rejected");',
      '    TreeSet<Integer> ords = ApkgBuilder.clozeOrdinals("我喝{{c1::咖啡::drink}}。{{c2::茶}}");',
      '    eq(ords.size(), 2, "two valid ordinals");',
      '    eq(ords.first(), 0, "ord 0");',
      '    eq(ords.last(), 1, "ord 1");',
      '    // NAT-8 / STR-1: maskContextLine fallback, case-insensitive, longest-first, edge punct',
      '    eq(ApkgBuilder.maskContextLine("他也喝咖啡。", "", "我喝{{c1::咖啡::drink}}。"),',
      '       "他也喝[...]。", "empty targetWord fallback");',
      '    eq(ApkgBuilder.maskContextLine("Did you save yet?", "Save", "{{c1::Save}}"),',
      '       "Did you [...] yet?", "case-insensitive mask");',
      '    eq(ApkgBuilder.maskContextLine("他买了热咖啡。", "咖啡 热咖啡", "{{c1::热咖啡}}"),',
      '       "他买了[...]。", "longest-first mask");',
      '    eq(ApkgBuilder.maskContextLine("他买了咖啡。", "咖啡。", "{{c1::咖啡}}"),',
      '       "他买了[...]。", "edge punct stripped");',
      '    // NAT-13: pruneExports removes stale apkg/json/partial/tmp, keeps fresh & unrelated',
      '    File dir = Files.createTempDirectory("dm2_exp_").toFile();',
      '    long oldTs = System.currentTimeMillis() - (15L * 86400L * 1000L);',
      '    File oldApkg = new File(dir, "DragonMine_old.apkg"); oldApkg.createNewFile(); oldApkg.setLastModified(oldTs);',
      '    File oldJson = new File(dir, "DragonMine_backup_20250101_000000_abcd1234.json"); oldJson.createNewFile(); oldJson.setLastModified(oldTs);',
      '    File oldPart = new File(dir, "dm_123.partial"); oldPart.createNewFile(); oldPart.setLastModified(oldTs);',
      '    File oldTmp = new File(dir, "dm_bak_123.tmp"); oldTmp.createNewFile(); oldTmp.setLastModified(oldTs);',
      '    File freshJson = new File(dir, "DragonMine_backup_fresh_12345678.json"); freshJson.createNewFile();',
      '    File keepOther = new File(dir, "notes.txt"); keepOther.createNewFile(); keepOther.setLastModified(oldTs);',
      '    ApkgBuilder.pruneExports(dir);',
      '    eq(oldApkg.exists(), false, "old apkg pruned");',
      '    eq(oldJson.exists(), false, "old backup json pruned");',
      '    eq(oldPart.exists(), false, "old partial pruned");',
      '    eq(oldTmp.exists(), false, "old bak tmp pruned");',
      '    eq(freshJson.exists(), true, "fresh backup json kept");',
      '    eq(keepOther.exists(), true, "unrelated file kept");',
      '    for (File f : dir.listFiles()) f.delete(); dir.delete();',
      '    // GUID v1 compatibility',
      '    eq(ApkgBuilder.guid("cloze", "sc_1", "legacy-0").length(), 36, "uuid len");',
      '    eq(ApkgBuilder.guid("cloze", "sc_1", "legacy-0"), ApkgBuilder.guid("cloze", "sc_1", "legacy-0"), "uuid deterministic");',
      '    System.out.println("JAVA_REG_OK");',
      '  }',
      '}'
    ].join('\n'), 'utf8');
    execFileSync('javac', [
      '-encoding', 'UTF-8', '--release', '11', '-cp', ANDROID_JAR,
      '-d', classesDir, rJava, harnessPath, ...JAVA_FILES.map(f => path.join(SRC, f))
    ], { stdio: 'pipe' });
    const out = execFileSync('java', ['-cp', classesDir + path.delimiter + ANDROID_JAR, 'com.nara.dragonmine.v2.NativeRegTest'], { encoding: 'utf8' });
    assert(out.includes('JAVA_REG_OK'), 'NativeRegTest failed: ' + out);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Static native invariants (NAT-1, NAT-7, NAT-9, NAT-11..NAT-15, NAT-18..NAT-21, STR-5)
  const apkgJava = fs.readFileSync(path.join(SRC, 'ApkgBuilder.java'), 'utf8');
  const mainJava = fs.readFileSync(path.join(SRC, 'MainActivity.java'), 'utf8');
  const fpJava = fs.readFileSync(path.join(SRC, 'ApkgFileProvider.java'), 'utf8');
  const wsJava = fs.readFileSync(path.join(SRC, 'WidgetState.java'), 'utf8');
  const remJava = fs.readFileSync(path.join(SRC, 'ReminderReceiver.java'), 'utf8');
  const w41Xml = fs.readFileSync(path.join(ROOT, 'res', 'layout', 'widget_4x1.xml'), 'utf8');

  // NAT-7: clozeOrdinals computed before appending ctxSb & { } escaped
  const ordIdx = apkgJava.indexOf('clozeOrdinals(clozeText)');
  const appCtxIdx = apkgJava.indexOf('ctxSb.append(');
  assert(ordIdx > 0 && appCtxIdx > 0 && ordIdx < appCtxIdx, 'NAT-7: clozeOrdinals(clozeText) must run before ctxSb append');
  assert(apkgJava.includes('&#123;') && apkgJava.includes('&#125;'), 'NAT-7: sibling { } must be escaped');
  // NAT-9: template "did" is JSONObject.NULL on BOTH cTmpl and dTmpl
  assert(!apkgJava.includes('.put("did", "")'), 'NAT-9: template did must not be empty string');
  assert(apkgJava.includes('cTmpl.put("did", JSONObject.NULL)'), 'NAT-9: cTmpl did must be JSONObject.NULL');
  assert(apkgJava.includes('dTmpl.put("did", JSONObject.NULL)'), 'NAT-9: dTmpl did must be JSONObject.NULL');
  assert((apkgJava.match(/\.put\("did",\s*JSONObject\.NULL\)/g) || []).length >= 2, 'NAT-9: expected >= 2 template did JSONObject.NULL puts');
  // NAT-13: dm_med_*.tmp cleanup
  assert(apkgJava.includes('MEDIA_TMP_PATTERN') && apkgJava.includes('dm_med_'), 'NAT-13: pruneUnusedMedia must prune stale dm_med_*.tmp');
  // NAT-1: finishFileMigration() must unconditionally clear migrationPage, toast errors, and load APP_URL
  assert(/MAX_MIGRATION_CHARS\s*=\s*\d+/.test(mainJava), 'NAT-1: MAX_MIGRATION_CHARS constant must be defined');
  const fmSigIdx = mainJava.indexOf('public void finishFileMigration(String json)');
  assert(fmSigIdx > 0, 'NAT-1: finishFileMigration(String json) not found');
  const fmOpenIdx = mainJava.indexOf('{', fmSigIdx);
  let fmDepth = 0, fmEndIdx = -1;
  for (let i = fmOpenIdx; i < mainJava.length; i++) {
    if (mainJava[i] === '{') fmDepth++;
    else if (mainJava[i] === '}') { fmDepth--; if (fmDepth === 0) { fmEndIdx = i; break; } }
  }
  assert(fmEndIdx > fmOpenIdx, 'NAT-1: could not parse finishFileMigration body');
  const fmBody = mainJava.slice(fmOpenIdx + 1, fmEndIdx);
  const fmNoComments = fmBody.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const fmReturns = fmNoComments.match(/\breturn\b[^;]*;/g) || [];
  assert.strictEqual(fmReturns.length, 1, 'NAT-1: finishFileMigration must only return on initial !migrationPage guard, got: ' + JSON.stringify(fmReturns));
  assert(/if\s*\(\s*!migrationPage\s*\)\s*return\s*;/.test(fmNoComments), 'NAT-1: initial !migrationPage guard missing');
  assert(/if\s*\(\s*json\s*==\s*null\s*\|\|\s*MIGRATION_ERROR_SENTINEL\.equals\(\s*json\s*\)\s*\)/.test(fmNoComments), 'NAT-1: must guard null and MIGRATION_ERROR_SENTINEL');
  assert(/else\s+if\s*\(\s*json\.length\(\)\s*>\s*MAX_MIGRATION_CHARS\s*\)/.test(fmNoComments), 'NAT-1: must guard > MAX_MIGRATION_CHARS');
  const sentinelBlockMatch = fmNoComments.match(/if\s*\(\s*json\s*==\s*null\s*\|\|\s*MIGRATION_ERROR_SENTINEL\.equals\(\s*json\s*\)\s*\)\s*\{([^}]*)\}/);
  assert(sentinelBlockMatch && sentinelBlockMatch[1].includes('errorToast') && !sentinelBlockMatch[1].includes('fileMigrated_v116'), 'NAT-1: null/sentinel branch must set errorToast and must not set fileMigrated_v116');
  const capBlockMatch = fmNoComments.match(/else\s+if\s*\(\s*json\.length\(\)\s*>\s*MAX_MIGRATION_CHARS\s*\)\s*\{([^}]*)\}/);
  assert(capBlockMatch && capBlockMatch[1].includes('errorToast') && !capBlockMatch[1].includes('fileMigrated_v116'), 'NAT-1: oversized branch must set errorToast and must not set fileMigrated_v116');
  assert(fmNoComments.includes('fos.getFD().sync()'), 'NAT-1: must fsync temp migration file before rename');
  assert(mainJava.includes('MIGRATION_ERROR_SENTINEL = "__DM_MIGRATION_ERROR__"'), 'NAT-1: MainActivity must define MIGRATION_ERROR_SENTINEL');
  const migHtml = fs.readFileSync(path.join(WWW, 'migrate.html'), 'utf8');
  assert(migHtml.includes("finishFileMigration('__DM_MIGRATION_ERROR__')") && !/catch\s*\([^)]*\)\s*\{[^}]*finishFileMigration\('\{\}'\)/.test(migHtml), 'NAT-1: migrate.html catch block must send __DM_MIGRATION_ERROR__ instead of {}');
  const catchMatch = fmNoComments.match(/catch\s*\(\s*Exception\s+\w+\s*\)\s*\{([^}]*)\}/);
  assert(catchMatch && catchMatch[1].includes('errorToast') && !catchMatch[1].includes('fileReady = true'), 'NAT-1: write-error catch must set errorToast without marking fileReady');
  assert(/boolean\s+\w+\s*=\s*WidgetState\.prefs\([\s\S]*?\.putBoolean\(\s*"fileMigrated_v116"\s*,\s*true\s*\)[\s\S]*?\.commit\(\s*\)\s*;/.test(fmNoComments), 'NAT-1: fileMigrated_v116 must be persisted via checked .commit()');
  assert(!/\.putBoolean\(\s*"fileMigrated_v116"[\s\S]*?\.apply\(\s*\)/.test(fmNoComments), 'NAT-1: finishFileMigration must not use unchecked .apply() for fileMigrated_v116');
  assert(/if\s*\(\s*!\s*ok\s*\)\s*\{[^}]*errorToast/.test(fmNoComments), 'NAT-1: failed commit() must set errorToast');
  const migResetIdx = fmNoComments.indexOf('migrationPage = false;');
  const fileReadyBlockIdx = fmNoComments.indexOf('if (fileReady)');
  const commitIdx = fmNoComments.indexOf('.commit()');
  const uiThreadIdx = fmNoComments.indexOf('runOnUiThread(');
  const loadAppIdx = fmNoComments.indexOf('webView.loadUrl(APP_URL)');
  const toastShowIdx = fmNoComments.indexOf('Toast.makeText(');
  assert(fileReadyBlockIdx > 0 && commitIdx > fileReadyBlockIdx && migResetIdx > commitIdx, 'NAT-1: migrationPage = false must run unconditionally after if/else migration block');
  assert(uiThreadIdx > migResetIdx && toastShowIdx > uiThreadIdx && loadAppIdx > uiThreadIdx, 'NAT-1: runOnUiThread must unconditionally toast errors and load APP_URL after clearing migrationPage');
  // Verify migrationPage = false is at synchronized-block top depth (depth 1 inside fmBody), not nested inside if (fileReady) or else
  {
    let d = 0;
    let migResetDepth = -1;
    for (let i = 0; i < fmNoComments.length; i++) {
      if (i === migResetIdx) { migResetDepth = d; break; }
      if (fmNoComments[i] === '{') d++;
      else if (fmNoComments[i] === '}') d--;
    }
    assert.strictEqual(migResetDepth, 1, 'NAT-1: migrationPage = false must execute at top level of synchronized (migrationLock), got depth ' + migResetDepth);
  }
  assert(fmNoComments.includes('setAllowFileAccessFromFileURLs(false)'), 'NAT-1: must disable file access from file URLs before loading APP_URL');
  assert(fmNoComments.includes('tmp.delete()'), 'NAT-1: finally block must delete temp file when !fileReady');
  // NAT-11, NAT-12, NAT-14/STR-5, NAT-18, NAT-21
  assert(mainJava.includes('pending_migration.json') && mainJava.includes('LEGACY_PENDING_MIGRATION_KEY'), 'NAT-12: dedicated pending_migration.json file with legacy drain');
  assert(mainJava.includes('volatile boolean ttsReady') && mainJava.includes('volatile boolean migrationPage'), 'NAT-11: volatile flags required');
  assert(mainJava.includes('launchLock') && mainJava.includes('ttsLock') && mainJava.includes('migrationLock'), 'NAT-11/NAT-12: synchronization locks required');
  assert(mainJava.includes('pendingCardId = ""'), 'NAT-11: open_tab without valid card_id must clear pendingCardId');
  assert(mainJava.includes('MEDIA_SCHEME_PREFIX') && mainJava.includes('LimitedOutputStream') && mainJava.includes('33554432') && mainJava.includes(':MISSING='), 'NAT-14/STR-5: streaming 32 MiB cap & :MISSING= contract');
  assert(mainJava.includes('pruneExports(exportsDir)') && mainJava.includes('UUID.randomUUID()'), 'NAT-13: unique backup name & pruneExports call');
  assert(mainJava.includes('shareExportUri(') && mainJava.includes('ActivityNotFoundException'), 'NAT-18: chooser launch guard');
  assert(mainJava.includes('isBinaryAsset(') && mainJava.includes('"Pick Backup JSON"') && mainJava.includes('!isFinishing() && !isDestroyed()'), 'NAT-21: binary MIME, picker title, back lifecycle guard');
  // NAT-15: WidgetState streak expiry & no hardcoded WIB
  assert(wsJava.includes('yesterdayStr()') && wsJava.includes('TimeZone.SHORT'), 'NAT-15: WidgetState must expire stale streak & use local TZ');
  assert(!wsJava.includes('"WIB"') && !w41Xml.includes('WIB'), 'NAT-15: hardcoded WIB must be removed');
  // NAT-19, NAT-20
  assert(remJava.includes('if (intent == null) return;') && /schedule\([\s\S]*?ensureChannel\(ctx\)/.test(remJava), 'NAT-19: ReminderReceiver null intent & eager ensureChannel');
  assert(fpJava.includes('getCanonicalPath()') && fpJava.includes('projection'), 'NAT-20: ApkgFileProvider canonical path & projection order');
});

test('P1-i1 ocr-helper.js regressions (NAT-3, NAT-4, NAT-5, NAT-6, NAT-22)', async () => {
  const ocrSrc = fs.readFileSync(path.join(WWW, 'ocr-helper.js'), 'utf8');
  let createCalls = 0;
  let termCalls = 0;
  let recognizeCalls = 0;
  let capturedW = 0;
  let failInitViaErrHandler = true;
  let failFirstRecognize = false;
  let recognizeText = '第一行。\n第二行。';
  let loggerRef = null;
  let pendingRecResolve = null;

  const mockImg = function() {
    this.naturalWidth = 4000;
    this.naturalHeight = 3000;
    Object.defineProperty(this, 'src', {
      set: () => { setImmediate(() => { if (this.onload) this.onload(); }); }
    });
  };
  const sb = {
    window: null,
    URL,
    Promise,
    Error,
    Math,
    JSON,
    String,
    Array,
    setTimeout,
    clearTimeout,
    Image: mockImg,
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: function() { return { drawImage: () => {} }; },
        toDataURL: function() { capturedW = this.width; return 'data:image/png;base64,AA=='; }
      })
    },
    location: { href: 'https://appassets.local/www/index.html' },
    Tesseract: {
      createWorker: (_lang, _oem, opts) => {
        const idx = ++createCalls;
        loggerRef = opts.logger;
        if (idx === 1 && failInitViaErrHandler) {
          setImmediate(() => opts.errorHandler(new Error('wasm load boom')));
          return new Promise(() => {});
        }
        return Promise.resolve({
          recognize: () => {
            const rc = ++recognizeCalls;
            if (failFirstRecognize && rc === 1) {
              return Promise.reject(new Error('recognize boom'));
            }
            if (loggerRef) loggerRef({ status: 'recognizing', progress: 0.5 });
            if (pendingRecResolve) {
              const fn = pendingRecResolve;
              pendingRecResolve = null;
              return new Promise(res => fn(res));
            }
            return Promise.resolve({ data: { text: recognizeText } });
          },
          terminate: () => { termCalls++; }
        });
      }
    }
  };
  sb.window = sb;
  vm.runInNewContext(ocrSrc, sb, { filename: 'ocr-helper.js' });

  // NAT-3: errorHandler rejects init cleanly and clears workerPromise so next call succeeds
  await assert.rejects(() => sb.window.runDragonOcr('data:image/png;base64,AA==', null, { subtitleOnly: true, hanziOnly: true }), /wasm load boom/);
  failInitViaErrHandler = false;

  // NAT-4 + NAT-22: multiline CJK preserved & cw capped at 2400px on 4000x3000 source
  const outMulti = await sb.window.runDragonOcr('data:image/png;base64,AA==', null, { subtitleOnly: true, hanziOnly: true });
  assert.strictEqual(outMulti, '第一行。\n第二行。', 'NAT-4: newlines between CJK dialogue lines must be preserved');
  assert(capturedW > 0 && capturedW <= 2400, 'NAT-22: preprocessForOcr cw must cap at 2400px, got ' + capturedW);

  // NAT-5: hanziOnly:true returns empty string when only non-Hanzi text is recognized
  recognizeText = '12:34 OK\n!!!';
  const outNoHz = await sb.window.runDragonOcr('data:image/png;base64,AA==', null, { subtitleOnly: false, hanziOnly: true });
  assert.strictEqual(outNoHz, '', 'NAT-5: hanziOnly:true must not fall back to non-Hanzi lines');

  // NAT-6: concurrent calls serialize and route status only to active caller
  const s1 = [], s2 = [];
  let releaseFirst;
  pendingRecResolve = res => { releaseFirst = () => res({ data: { text: '甲' } }); };
  const p1 = sb.window.runDragonOcr('img1', m => s1.push(m), { hanziOnly: true });
  const p2 = sb.window.runDragonOcr('img2', m => s2.push(m), { hanziOnly: true });
  await new Promise(r => setImmediate(r));
  recognizeText = '乙';
  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.strictEqual(r1, '甲');
  assert.strictEqual(r2, '乙');
  assert(s1.length > 0 && s2.length > 0, 'NAT-6: each serialized OCR call must receive its own status updates');

  // NAT-3b: recognize() failure terminates leaked worker and resets cleanly
  failFirstRecognize = true;
  recognizeCalls = 0;
  await assert.rejects(() => sb.window.runDragonOcr('img3', null, { hanziOnly: true }), /recognize boom/);
  assert(termCalls >= 1, 'NAT-3b: failed recognize() must terminate leaked worker');
  failFirstRecognize = false;
  recognizeText = '恢复成功';
  assert.strictEqual(await sb.window.runDragonOcr('img4', null, { hanziOnly: true }), '恢复成功');
});

test('P1-i1 v2-store.js & dm-media.js regressions (STR-4, STR-7..STR-10, STR-13, STR-17..STR-22, STR-24, STR-27)', async () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const dictSrc = fs.readFileSync(path.join(WWW, 'pinyin_dict.js'), 'utf8');
  const eq = (a, b, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, msg);

  function makeStore(opts = {}) {
    const mem = new Map();
    let failKey = null;
    const timers = new Map();
    let nextTid = 1;
    const ls = {
      getItem: k => mem.has(k) ? mem.get(k) : null,
      setItem: (k, v) => {
        if (failKey && k === failKey) throw new Error('QuotaExceededError');
        mem.set(k, String(v));
      },
      removeItem: k => mem.delete(k)
    };
    let cards = opts.cards ? JSON.parse(JSON.stringify(opts.cards)) : [];
    const els = {
      meaningInput: { value: '' }, hmmInput: { value: '' },
      sceneContextSelect: { value: 'default' }, sceneFrontHintChk: { checked: false }, mineLocalOnlyChk: { checked: false }
    };
    let draftState = { currentImageData: '', currentBackImageData: '', sentenceSlots: [] };
    let fid = 1;
    const sb = {
      window: null, localStorage: ls, document: { getElementById: id => els[id] || null },
      console, Date,
      setTimeout: fn => { const id = nextTid++; timers.set(id, fn); return id; },
      clearTimeout: id => timers.delete(id),
      loadCards: () => JSON.parse(JSON.stringify(cards)),
      saveCards: c => { cards = JSON.parse(JSON.stringify(c)); ls.setItem('dragonmine_cards_v1', JSON.stringify(cards)); return true; },
      autoPinyin: () => '', colorPinyinHtml: p => p, escHtml: s => String(s || ''), toast: () => {},
      freshId: () => 'id_' + (fid++),
      _getMineDraftVars: () => draftState,
      _setMineDraftVars: d => {
        if (d.currentImageData !== undefined) draftState.currentImageData = d.currentImageData;
        if (d.currentBackImageData !== undefined) draftState.currentBackImageData = d.currentBackImageData;
        if (Array.isArray(d.sentenceSlots)) draftState.sentenceSlots = d.sentenceSlots;
      },
      updateImagePreview: () => {}, renderSentences: () => {}
    };
    sb.window = sb;
    vm.runInNewContext(storeSrc, sb, { filename: 'v2-store.js' });
    return { DM2: sb.DM2, mem, ls, timers, getDraft: () => draftState, setDraft: d => { draftState = d; }, setFailKey: k => { failKey = k; } };
  }

  // STR-4: reserved keys blocked, toString/valueOf safe as own keys
  {
    const s = makeStore();
    const D = s.DM2;
    assert.strictEqual(D.setWordMeta('__proto__', { notes: 'x' }), false);
    assert.strictEqual(D.setWordMeta('constructor', { notes: 'x' }), false);
    assert.strictEqual(D.setWordMeta('prototype', { notes: 'x' }), false);
    assert.strictEqual(D.setSceneMeta('__proto__', { title: 'x' }), false);
    assert.strictEqual(D.initNewSceneMeta({ id: '__proto__' }), false);
    assert.strictEqual(D.resolveHeadword('__proto__'), '');
    assert.strictEqual(D.deleteWordMeta('__proto__'), false);
    assert.strictEqual(D.mergeWords('hello', '__proto__').ok, false);
    assert.strictEqual(D.unmergeWord('toString', 'foo').ok, false);
    D.importMeta({
      sceneMeta: { __proto__: { title: 'p' }, constructor: { title: 'c' }, sc_ok: { title: 'ok' } },
      wordMeta: { __proto__: { notes: 'p' }, constructor: { notes: 'c' }, toString: { notes: 'ts' }, valueOf: { notes: 'vo' } }
    });
    const m = D.loadMeta();
    const proto = Object.getPrototypeOf(m);
    assert.strictEqual(Object.getPrototypeOf(m.wordMeta), proto);
    assert.strictEqual(Object.getPrototypeOf(m.sceneMeta), proto);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(m.wordMeta, 'constructor'), false);
    assert.strictEqual(m.wordMeta.toString.notes, 'ts');
    assert.strictEqual(m.wordMeta.valueOf.notes, 'vo');
    assert.strictEqual(m.sceneMeta.sc_ok.title, 'ok');
    s.mem.set('dragonmine_meta_v2', '{"schemaVersion":3,"wordMeta":{"__proto__":{"p":1},"ok":{"mergedSnapshots":{"__proto__":{"meta":{"notes":"x"}}}}},"sceneMeta":{"__proto__":{"p":1}},"collections":[]}');
    const loaded = D.loadMeta();
    assert.strictEqual(Object.getPrototypeOf(loaded.wordMeta), proto);
    assert.strictEqual(Object.getPrototypeOf(loaded.wordMeta.ok.mergedSnapshots), proto);
    assert.strictEqual(Object.keys(loaded.wordMeta.ok.mergedSnapshots).length, 0);
  }

  // STR-7: single + chained merge/unmerge reversibility in both orders
  for (const order of [['A', 'B'], ['B', 'A']]) {
    const s = makeStore();
    const D = s.DM2;
    const col1 = D.createCollection('Col1');
    D.importMeta({
      wordMeta: {
        B: { notes: 'noteB', status: 'learning', createdAt: 50 },
        A: { notes: 'noteA', status: 'familiar', createdAt: 100 },
        C: { notes: 'noteC', status: 'new', createdAt: 150 }
      }
    });
    D.toggleCollectionItem(col1.id, 'word', 'B');
    assert(D.mergeWords('A', 'B').ok);
    assert(D.mergeWords('C', 'A').ok);
    assert.strictEqual(D.getWordMeta('C').notes, 'noteC\nnoteA\nnoteB');
    assert(D.unmergeWord('C', order[0]).ok);
    assert(D.unmergeWord('C', order[1]).ok);
    assert.strictEqual(D.getWordMeta('C').notes, 'noteC');
    assert.strictEqual(D.getWordMeta('C').status, 'new');
    assert.strictEqual(D.getWordMeta('C').createdAt, 150);
    assert.strictEqual(D.getWordMeta('A').notes, 'noteA');
    assert.strictEqual(D.getWordMeta('A').status, 'familiar');
    assert.strictEqual(D.getWordMeta('B').notes, 'noteB');
    assert.strictEqual(D.getWordMeta('B').status, 'learning');
    eq(D.getCollectionById(col1.id).items.map(i => i.id), ['B']);
  }

  // STR-8: deleteSceneMeta(id, removedSentenceIds) & pruneMissingSceneMeta(validSceneIds, validSentenceIds)
  {
    const s = makeStore();
    const D = s.DM2;
    const col = D.createCollection('Sents');
    D.setSceneMeta('s1', { title: 'S1' });
    D.setSceneMeta('s2', { title: 'S2' });
    D.toggleCollectionItem(col.id, 'scene', 's1');
    D.toggleCollectionItem(col.id, 'sentence', 'sent1');
    D.toggleCollectionItem(col.id, 'sentence', 'sent2');
    D.deleteSceneMeta('s1');
    eq(D.getCollectionById(col.id).items.map(i => i.id).sort(), ['sent1', 'sent2']);
    D.deleteSceneMeta('s1', ['sent1']);
    eq(D.getCollectionById(col.id).items.map(i => i.id), ['sent2']);
    D.pruneMissingSceneMeta(['s2'], ['other']);
    eq(D.getCollectionById(col.id).items, []);
    const m = D.loadMeta();
    m.collections[0].items.push({ type: 'sentence', id: 'legacy-0', sceneId: 's1', addedAt: 1 });
    m.collections[0].items.push({ type: 'sentence', id: 'legacy-0', sceneId: 's2', addedAt: 1 });
    D.saveMeta(m);
    D.deleteSceneMeta('s1', ['legacy-0']);
    eq(D.getCollectionById(col.id).items.map(i => i.sceneId), ['s2']);
  }

  // STR-9: legacy-0 across scenes does not collide in getWordsIndex
  {
    const s = makeStore({
      cards: [
        { id: 'sc_a', createdAt: 1, meaning: 'A', sentences: [{ id: 'legacy-0', plain: '我喝咖啡。', targetWord: '咖啡' }] },
        { id: 'sc_b', createdAt: 2, meaning: 'B', sentences: [{ id: 'legacy-0', plain: '他买咖啡。', targetWord: '咖啡' }] }
      ]
    });
    const kf = s.DM2.getWordsIndex().find(w => w.headword === '咖啡');
    assert.strictEqual(kf.encounterCount, 2);
    assert.strictEqual(kf.relatedScenes.length, 2);
    assert.strictEqual(kf.relatedSentences.length, 2);
  }

  // STR-10: Pinyin matrix + full pinyin_dict.js token self-match
  {
    const D = makeStore().DM2;
    const pos = [
      ['mā ma', 'ma1 ma5'], ['mā ma', 'ma1ma5'], ['mā ma', 'ma5'], ['hǎo ba', 'hao3ba0'],
      ['nǐ hǎo!', 'ni3 hao3'], ['nǚ, lǚ', 'nv3 lv3'],
      ["xī'ān", 'xian'], ["xī'ān", 'xi an'], ["xī'ān", 'xi1an1'], ['xī ān', "xi'an"],
      ['kāfēi', 'ka1fei1'], ['lǜsè', 'lv4'], ['lǜsè', 'lv4se4'], ['dòngwù', 'dong4'],
      ['ń', 'n2'], ['ń', 'n'], ['ḿ', 'm2'], ['ḿ', 'm'], ['ň', 'n3'], ['ǹ', 'n4'],
      ['lu:4', 'lv4'], ['lu:4', 'lu4'], ['lǜ', 'lu:4'],
      ['nǐ', 'ni\u030c'], ['nǐ hǎo', 'nǐhao'], ['zháo jí', 'zháoji'], ['ê', 'e'], ['ế', 'e2']
    ];
    for (const [src, q] of pos) assert(D.matchesPinyinQuery(src, q), `STR-10 pos failed: ${src} ~ ${q}`);
    for (const [src, q] of [['mā', 'ma5'], ['mā', 'ma0'], ['nǐ hǎo', 'nǐhāo'], ['nǐ', 'ni1'], ['ní', 'nǐ']]) {
      assert(!D.matchesPinyinQuery(src, q), `STR-10 neg failed: ${src} !~ ${q}`);
    }
    const dictSb = { window: null }; dictSb.window = dictSb;
    vm.runInNewContext(dictSrc, dictSb);
    const tokens = new Set();
    [dictSb.PINYIN_CHARS, dictSb.PINYIN_PHRASES].forEach(obj => {
      if (obj) Object.values(obj).forEach(v => { if (typeof v === 'string') v.split(/\s+/).forEach(t => { if (t) tokens.add(t); }); });
    });
    assert(tokens.size > 1000, 'expected >1000 pinyin_dict tokens');
    for (const tok of tokens) assert(D.matchesPinyinQuery(tok, tok), `dict self-match failed: ${tok}`);
  }

  // STR-17, STR-18, STR-19, STR-20, STR-21, STR-22, STR-27
  {
    const s = makeStore();
    const D = s.DM2;
    D.saveMineDraft();
    assert.strictEqual(s.timers.size, 1);
    s.setDraft({ currentImageData: 'data:image/png;base64,AA==', currentBackImageData: '', sentenceSlots: [] });
    s.ls.setItem('dragonmine_draft_v2', JSON.stringify({ meaning: 'OLD' }));
    s.setFailKey('dragonmine_draft_v2');
    assert.strictEqual(D.saveMineDraftNow(), false);
    assert.strictEqual(s.timers.size, 0, 'STR-17: timer must be cleared');
    assert.strictEqual(s.ls.getItem('dragonmine_draft_v2'), JSON.stringify({ meaning: 'OLD' }), 'STR-17: prior valid draft must be preserved on quota error');
    assert.strictEqual(D.lastDraftError, 'quota_preserved');
    s.setFailKey(null);

    s.mem.set('dragonmine_meta_v2', '{corrupt');
    assert.strictEqual(D.loadMeta().schemaVersion, 0);
    assert.strictEqual(s.mem.get('dragonmine_meta_v2_corrupt_backup'), '{corrupt');
    assert.strictEqual(D.consumeCorruptMetaWarning(), true);
    assert.strictEqual(D.consumeCorruptMetaWarning(), false);
    s.mem.set('dragonmine_meta_v2', '[]');
    D.loadMeta();
    assert.strictEqual(s.mem.get('dragonmine_meta_v2_corrupt_backup'), '{corrupt', 'STR-18: first corrupt backup must not be overwritten');

    const chain = {};
    for (let i = 0; i < 9; i++) chain['W' + i] = { aliases: ['W' + (i + 1)] };
    assert.strictEqual(D.resolveHeadword('W9', { wordMeta: chain }), 'W0', 'STR-19: >6 hop chain');
    const cyc = makeStore();
    cyc.DM2.importMeta({ wordMeta: { C: { aliases: ['A'] }, A: { aliases: ['B'] }, B: { aliases: ['C'] } } });
    assert.strictEqual(cyc.DM2.resolveHeadword('C'), 'A');
    assert(cyc.DM2.getWordsIndex().some(w => w.headword === 'A'), 'STR-19: cycle root must remain visible');

    const d20 = makeStore();
    const c3 = d20.DM2.createCollection('Col3');
    d20.DM2.setWordMeta('甲', { notes: 'keep甲', status: 'learning' });
    d20.DM2.toggleCollectionItem(c3.id, 'word', '甲');
    d20.DM2.setWordMeta('乙', { notes: 'note乙' });
    d20.DM2.mergeWords('乙', '甲');
    d20.DM2.deleteWordMeta('乙');
    assert.strictEqual(d20.DM2.getWordMeta('甲').notes, 'keep甲', 'STR-20: merged archived word preserved');
    eq(d20.DM2.getCollectionById(c3.id).items.map(i => i.id), ['甲']);

    const d21 = makeStore();
    const cf = d21.DM2.createCollection('Favs');
    eq(d21.DM2.toggleCollectionItemResult(cf.id, 'word', '咖啡'), { ok: true, added: true, exists: true });
    d21.setFailKey('dragonmine_meta_v2');
    eq(d21.DM2.toggleCollectionItemResult(cf.id, 'word', '咖啡'), { ok: false, added: false, exists: true });
    d21.setFailKey(null);
    eq(d21.DM2.toggleCollectionItemResult(cf.id, 'word', '咖啡'), { ok: true, added: false, exists: false });

    const d22 = makeStore();
    d22.mem.set('dragonmine_draft_v2', JSON.stringify({
      meaning: 'ok',
      slots: [
        { text: 123, clozeGroups: [], activeGroup: 99 },
        { text: '我喝咖啡', clozeGroups: { __proto__: 1, bad: 2, '0': 5, '1': 3, '2': 2.5, '3': 4 }, activeGroup: -2 },
        null
      ]
    }));
    assert.strictEqual(d22.DM2.restoreMineDraft(), true);
    assert.strictEqual(d22.getDraft().sentenceSlots[0].text, '');
    assert.strictEqual(d22.getDraft().sentenceSlots[0].activeGroup, 4);
    eq(d22.getDraft().sentenceSlots[1].clozeGroups, { '1': 3, '3': 4 });
    assert.strictEqual(d22.getDraft().sentenceSlots[1].activeGroup, 1);

    const d27 = makeStore();
    const cs = d27.DM2.createCollection('Shared');
    d27.DM2.setWordMeta('你好', { aliases: ['妳好'] });
    d27.DM2.toggleCollectionItem(cs.id, 'word', '你好');
    d27.DM2.importMeta({
      collections: [{ id: cs.id, name: 'Shared', items: [{ type: 'word', id: '妳好' }, { type: 'word', id: '咖啡' }], updatedAt: 999 }],
      activity: [{ text: 'good act', ts: Date.now() }, { text: 'bad act', ts: -5 }]
    });
    eq(d27.DM2.getCollectionById(cs.id).items.map(i => i.id).sort(), ['你好', '咖啡']);
    const acts = d27.DM2.loadMeta().activity.map(a => a.text);
    assert(acts.includes('good act') && !acts.includes('bad act'), 'STR-27: importMeta activity validation');
  }

  // STR-13, STR-24, STR-27: dm-media.js db.onclose, hydrateRef, .finally-free, empty data: guard
  {
    const shaA = 'a'.repeat(64);
    const refA = 'media:' + shaA + '.jpg';
    const recs = new Map([[shaA + '.jpg', { name: shaA + '.jpg', blob: { size: 4, type: 'image/jpeg' }, sizeBytes: 4 }]]);
    let openCount = 0;
    let lastDb = null;
    let blobIdx = 0;
    const sb = {
      console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
      indexedDB: {
        open: () => {
          openCount++;
          const req = {};
          setImmediate(() => {
            const db = {
              closed: false,
              objectStoreNames: { contains: () => true },
              transaction: () => {
                if (db.closed) throw new Error('InvalidStateError');
                return { objectStore: () => ({ get: k => { const gr = {}; setImmediate(() => { gr.result = recs.get(k) || null; gr.onsuccess && gr.onsuccess(); }); return gr; } }) };
              },
              close: () => { db.closed = true; }
            };
            lastDb = db;
            req.result = db;
            req.onsuccess && req.onsuccess();
          });
          return req;
        }
      },
      URL: { createObjectURL: () => 'blob:mock/' + (++blobIdx), revokeObjectURL: () => {} },
      FileReader: function() {
        this.readAsDataURL = b => { setImmediate(() => { this.result = b._d !== undefined ? b._d : 'data:image/jpeg;base64,AA=='; this.onload && this.onload(); }); };
      },
      window: null
    };
    sb.window = sb;
    vm.runInNewContext(mediaSrc, sb, { filename: 'dm-media.js' });
    const M = sb.DM_MEDIA;
    assert.strictEqual(M.resolveUrl(refA), '');
    assert.strictEqual(await M.hydrateRef(refA), 'blob:mock/1');
    assert.strictEqual(M.resolveUrl(refA), 'blob:mock/1');
    lastDb.closed = true; lastDb.onclose();
    assert.strictEqual(await M.resolveDataUrl(refA), 'data:image/jpeg;base64,AA==');
    assert.strictEqual(openCount, 2, 'STR-13: db.onclose must reset connection and reopen');
    recs.set(shaA + '.jpg', { name: shaA + '.jpg', blob: { size: 5, _d: 'data:' }, sizeBytes: 5 });
    assert.strictEqual(await M.resolveDataUrl(refA), '', 'STR-27: empty data: rejected');
    recs.set(shaA + '.jpg', { name: shaA + '.jpg', blob: { size: 0, _d: 'data:image/jpeg;base64,AA==' }, sizeBytes: 0 });
    assert.strictEqual(await M.resolveDataUrl(refA), '', 'STR-27: size-0 blob rejected');
    assert(!mediaSrc.includes('.finally('), 'STR-24: dm-media.js must not use .finally()');
  }
});

test('P1-i1 UI/Cloze/Backup/Carousel/Shot Editor regressions (STR-3..STR-6, STR-10..STR-12, STR-15..STR-18, STR-20, STR-21, STR-23..STR-27, UI-1..UI-11, UI-15)', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(WWW, 'dm-theme.css'), 'utf8');
  const shell = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const words = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const shot = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');

  // Zero forbidden pre-80 WebView syntax across ALL standalone JS & inline scripts
  const forbidRx = /\?\.(?!\d)|\?\?|replaceAll|Object\.hasOwn|\.at\(|structuredClone|crypto\.randomUUID|\bflatMap\b|\.finally\(/g;
  for (const f of ['dm-icons.js', 'dm-media.js', 'v2-store.js', 'v2-words.js', 'v2-shell.js', 'shot-editor.js', 'ocr-helper.js']) {
    const src = fs.readFileSync(path.join(WWW, f), 'utf8');
    assert.strictEqual(src.match(forbidRx), null, `forbidden ES syntax in ${f}`);
  }
  for (const hf of ['index.html', 'migrate.html']) {
    const hsrc = fs.readFileSync(path.join(WWW, hf), 'utf8');
    const sre = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = sre.exec(hsrc)) !== null) {
      assert.strictEqual(m[1].match(forbidRx), null, `forbidden ES syntax in ${hf} inline script`);
    }
  }

  // STR-3, STR-10 (toneOf), STR-23 (:{2,}, safeFrontHint, c1..c999, inferClozeGroups c0)
  const tokStart = html.indexOf('function isHanzi(');
  const tokEnd = html.indexOf('function addSentenceSlot(');
  const clozeStart = html.indexOf('function buildOneClozeRecord(');
  const clozeEnd = html.indexOf('function commitSavedSceneCard(');
  const inferStart = html.indexOf('function inferClozeGroups(');
  const inferEnd = html.indexOf('function setCardsFilter(');
  assert(tokStart > 0 && tokEnd > tokStart && clozeStart > 0 && clozeEnd > clozeStart && inferStart > 0 && inferEnd > inferStart, 'could not locate cloze functions in index.html');
  const cSb = {
    PINYIN_PHRASES: {}, PINYIN_CHARS: {},
    document: { getElementById: () => null },
    window: null, Map, Set, Array, Object, Number, String, Math, RegExp
  };
  cSb.window = cSb;
  vm.runInNewContext(fs.readFileSync(path.join(WWW, 'pinyin_dict.js'), 'utf8'), cSb, { filename: 'pinyin_dict.js' });
  vm.runInNewContext(
    html.slice(tokStart, tokEnd) + '\n' + html.slice(clozeStart, clozeEnd) + '\n' + html.slice(inferStart, inferEnd),
    cSb,
    { filename: 'index-cloze.js' }
  );
  // STR-10 toneOf
  assert.strictEqual(cSb.toneOf('ń'), 2);
  assert.strictEqual(cSb.toneOf('ḿ'), 2);
  assert.strictEqual(cSb.toneOf('ň'), 3);
  assert.strictEqual(cSb.toneOf('ǹ'), 4);
  assert.strictEqual(cSb.toneOf('ni\u030c'), 3);
  // STR-3 leading whitespace & stale punctuation index
  const leadText = ' 我喝咖啡。';
  const leadToks = cSb.segmentForSlot(leadText, false);
  const kfIdx = leadToks.findIndex(t => t.text === '咖啡' || t.text === '咖');
  assert(kfIdx >= 0, 'expected coffee token in untrimmed tokens');
  const recLead = cSb.buildSentenceRecords({ text: leadText, clozeGroups: { [kfIdx]: 1 }, pinyin: '', hint: '', frontHint: false, mergeAdjacent: true });
  assert(!recLead[0].targetWord.includes('。'), 'STR-3: leading space must not shift cloze onto period');
  assert(recLead[0].targetWord.includes('咖'), 'STR-3: leading space must preserve clozed word');
  // STR-23 hints & ordinal bounds
  const recHint = cSb.buildSentenceRecords({ text: '我喝咖啡。', clozeGroups: { 2: 1 }, pinyin: '', hint: 'a:::b{x}', frontHint: true, mergeAdjacent: true });
  assert(!recHint[0].ankiCloze.match(/\{\{c1::[^:]*::.*::/), 'STR-23: ::: must not leave :: in hint');
  assert(!recHint[0].maskedHtml.includes(':::') && !recHint[0].maskedHtml.includes('{x}'), 'STR-23: maskedHtml must render safeFrontHint');
  const recHuge = cSb.buildSentenceRecords({ text: '我喝咖啡。', clozeGroups: { 2: 9999 }, pinyin: '', hint: '', frontHint: false, mergeAdjacent: true }, { allowEmptyCloze: true });
  assert(!recHuge[0].ankiCloze.includes('c9999'), 'STR-23: out-of-range cloze ordinal >999 must be ignored');
  const infWord = cSb.inferClozeGroups('我喝咖啡。', '{{c0::我}}喝{{c1::咖啡}}。', false);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(infWord)), { '2': 1 }, 'STR-23: inferClozeGroups word mode must ignore c0 and map 咖啡 to index 2');
  const infChar = cSb.inferClozeGroups('我喝咖啡。', '{{c0::我}}喝{{c1::咖啡}}。', true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(infChar)), { '2': 1, '3': 1 }, 'STR-23: inferClozeGroups char mode must ignore c0 and map 咖/啡 to indices 2,3');

  // STR-4 + STR-16: parseBackupPayload rejects reserved IDs & non-local missing clozes
  const p1 = html.match(/function ensureSentenceIds[\s\S]*?function freshId/);
  const p2 = html.match(/function cleanCardMarkup[\s\S]*?function importBackupJson/);
  assert(p1 && p2, 'backup validator extractors missing');
  const pSb = { escHtml: s => String(s || '') };
  pSb.window = pSb;
  vm.runInNewContext(p1[0].replace(/function freshId$/, '') + '\n' + p2[0].replace(/function importBackupJson$/, ''), pSb);
  for (const badId of ['__proto__', 'constructor', 'prototype']) {
    assert.throws(() => pSb.parseBackupPayload({ version: 1, cards: [{ id: badId, createdAt: 1, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }] }), `STR-4: must reject ${badId}`);
  }
  assert.throws(() => pSb.parseBackupPayload({ version: 1, cards: [{ id: 'c1', createdAt: 1, sentences: [{ id: 's1', plain: '我喝咖啡。', ankiCloze: '我喝咖啡。' }] }] }), 'STR-16: must reject non-local card missing cloze');
  assert.throws(() => pSb.parseBackupPayload({ version: 1, cards: [{ id: 'c1', createdAt: 1, sentences: [{ id: 's1', plain: '我喝咖啡。', ankiCloze: '{{c1::::hint}}' }] }] }), 'STR-16: must reject empty-answer cloze');

  // STR-6: commitSavedSceneCard rolls back saveCards when v2InitNewSceneMeta returns false
  {
    const commitEnd = html.indexOf('function saveSceneCard(');
    assert(commitEnd > clozeEnd, 'could not locate saveSceneCard after commitSavedSceneCard');
    let savedCardsArr = [{ id: 'existing', sentences: [] }];
    const toasts = [];
    const cmSb = {
      loadCards: () => savedCardsArr.slice(),
      saveCards: arr => { savedCardsArr = arr.slice(); return true; },
      window: { v2InitNewSceneMeta: () => false },
      toast: m => toasts.push(m),
      loadStats: () => ({ todayCount: 0 }),
      recordMinedToday: () => {},
      loadSettings: () => ({ dailyGoal: 5 }),
      getMinePrefs: () => null,
      clearImage: () => {},
      renderSentences: () => {},
      refreshUI: () => {},
      document: { getElementById: () => ({ value: '', checked: false }) }
    };
    vm.runInNewContext(html.slice(clozeEnd, commitEnd), cmSb);
    const ok = cmSb.commitSavedSceneCard({ id: 'new_local', sentences: [{ id: 's1', plain: '测', ankiCloze: '测' }] }, true);
    assert.strictEqual(ok, false, 'STR-6: commitSavedSceneCard must return false when meta save fails');
    assert.deepStrictEqual(savedCardsArr.map(c => c.id), ['existing'], 'STR-6: saveCards must roll back on meta failure');
    assert(toasts.some(t => /unchanged/i.test(t)), 'STR-6: rollback must toast user');
  }

  // STR-11, STR-15, STR-18: sanitizeSettings, mergeStatsSafe, loadCards corrupt backup
  {
    const sMatch = html.match(/function sanitizeSettings\(raw\) \{[\s\S]*?\n\}/);
    const mpMatch = html.match(/const DEFAULT_MINE_PREFS = \{[\s\S]*?\n\};\nfunction sanitizeMinePrefs\(raw\) \{[\s\S]*?\n\}/);
    const msMatch = html.match(/function mergeStatsSafe\(incoming, current, fallbackDate\) \{[\s\S]*?\n\}/);
    const lcMatch = html.match(/let _corruptCardsWarned = false;(?:\nlet _cardsCorrupt = false;)?(?:\nlet _localCardsRev = 0;)?\nfunction loadCards\(\) \{[\s\S]*?\n\}/);
    assert(sMatch && mpMatch && msMatch && lcMatch, 'missing settings/stats/loadCards extractors');
    const mem = new Map();
    const toasts = [];
    const hSb = {
      STORAGE_KEY: 'dragonmine_cards_v1',
      localStorage: { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)) },
      ensureSentenceIds: a => a,
      toast: m => toasts.push(m),
      Object, Number, Math, String, Array, JSON, RegExp
    };
    vm.runInNewContext([mpMatch[0], sMatch[0], msMatch[0], lcMatch[0]].join('\n'), hSb);
    const cleanSet = hSb.sanitizeSettings({ storyContext: true, exportMode: 'dynamic', exportNewOnly: false, includeTts: false });
    assert.strictEqual(cleanSet.storyContext, true);
    assert.strictEqual(cleanSet.exportMode, 'dynamic');
    assert.strictEqual(cleanSet.exportNewOnly, false);
    assert.strictEqual(cleanSet.includeTts, false);
    const mDiff = hSb.mergeStatsSafe({ todayCount: 5, streak: 3, lastDate: '2026-12-28' }, { todayCount: 1, streak: 2, lastDate: '2026-12-29' }, '2026-12-29');
    assert.strictEqual(mDiff.todayCount, 1, 'STR-15: yesterday todayCount must not overwrite today');
    assert.strictEqual(mDiff.lastDate, '2026-12-29');
    const mSame = hSb.mergeStatsSafe({ todayCount: 4, streak: NaN, lastDate: '2026-12-29' }, { todayCount: 2, streak: 2, lastDate: '2026-12-29' }, '2026-12-29');
    assert.strictEqual(mSame.todayCount, 4, 'STR-15: matching date takes Math.max');
    assert.strictEqual(mSame.streak, 2, 'STR-15: NaN streak must not poison');
    mem.set('dragonmine_cards_v1', '{bad cards');
    assert.deepStrictEqual(Array.from(hSb.loadCards()), []);
    assert.strictEqual(mem.get('dragonmine_cards_v1_corrupt_backup'), '{bad cards', 'STR-18: corrupt cards backed up');
    assert(toasts.length === 1 && /damaged/i.test(toasts[0]), 'STR-18: corrupt cards warning toasted');
  }

  // STR-5 + STR-27: exportBackupJson parses :MISSING= and guards null native response
  {
    const exStart = html.indexOf('async function exportBackupJson() {');
    const exEnd = html.indexOf('function cleanCardMarkup(', exStart);
    assert(exStart > 0 && exEnd > exStart, 'could not locate exportBackupJson');
    const toasts = [];
    let bridgeRet = 'OK:DragonMine_backup_1.json:MISSING=3';
    const exSb = {
      _exportingBackup: false,
      loadCards: () => [{ id: 'c1', sentences: [] }],
      loadStats: () => ({}),
      loadSettings: () => ({}),
      toast: m => toasts.push(m),
      window: {
        v2ExportMeta: () => ({}),
        AndroidBridge: { exportBackupJson: () => bridgeRet }
      },
      JSON, Date, Object, Map, Set, String
    };
    vm.runInNewContext(html.slice(exStart, exEnd), exSb);
    await exSb.exportBackupJson();
    assert(toasts[0].includes('DragonMine_backup_1.json') && toasts[0].includes('3 image(s) missing'), 'STR-5: :MISSING= toast');
    bridgeRet = null;
    await exSb.exportBackupJson();
    assert(toasts[1].includes('Backup error: unknown'), 'STR-27: null native return guarded');
  }

  // Static UI/WebView/Theme/Carousel/Shot Editor contracts (STR-12, STR-17, STR-20, STR-21, UI-1..UI-11, UI-15)
  assert(shell.includes('Ctx: Front masked') && shell.includes('metaParts.join('), 'STR-12: Scene Detail reading view must render sdCtx');
  assert(shell.includes("sentMap.set(s.sceneId + ':' + s.sentenceId") && shell.includes('function goToSentence(sid, sceneId)'), 'STR-9: v2-shell composite sentMap & goToSentence(sid, sceneId)');
  assert(shell.includes('consumeCorruptMetaWarning'), 'STR-18: v2-shell must surface corrupt meta warning');
  const backStart = shell.indexOf('function back()');
  assert(backStart > 0, 'v2-shell must define back()');
  const backSlice = shell.slice(backStart, backStart + 600);
  assert(backSlice.indexOf('_closeModalIfOpen') >= 0 && backSlice.indexOf('_closeShotIfOpen') > backSlice.indexOf('_closeModalIfOpen'), 'UI-1: back() must check _closeModalIfOpen before _closeShotIfOpen');
  assert(words.includes('toggleCollectionItemResult'), 'STR-21: v2-words must use toggleCollectionItemResult');
  assert(words.includes('!(w.aliases && w.aliases.length) && !w.archivedEncounterCount'), 'STR-20: v2-words must hide delete btn for merged/archived words');
  assert(html.includes('isMineSavedStateOpen()'), 'STR-17: busyForShare must guard mineSavedState');
  assert(html.includes('role="dialog" aria-modal="true" aria-label="Carousel notepad"'), 'UI-8: carousel ARIA dialog attributes');
  assert(html.includes('carResetZoom()') && html.includes('_carSessionGen'), 'UI-5/UI-6: carousel zoom reset & stale OCR guard');
  assert(html.includes('<meta name="color-scheme" content="light">'), 'static light color-scheme meta preserved');
  assert(shot.includes('canvas.width !== work.width || canvas.height !== work.height'), 'UI-9: shot-editor must not reallocate canvas on move');
  assert(shot.includes('paddingLeft') && shot.includes('paddingRight'), 'UI-9: fitCanvas must subtract stage padding');
  assert(shot.includes('if (!b.width || !b.height) return {x:0,y:0}'), 'UI-10: point(e) zero-rect guard');
  assert(shot.includes('#101510'), 'UI-15: unified #101510 mask fill');
  assert(/subtitleOnly:\s*false,\s*hanziOnly:\s*true/.test(shot), 'shot-editor clean OCR invariant preserved');
  // UI-11: every :root:has(...dark) selector rule in dm-theme.css must NOT mix with [data-theme="dark"] and must have a separate standalone :root[data-theme="dark"] rule
  const cssBlocks = css.split('}');
  const standaloneDtCount = cssBlocks.filter(b => {
    const hdr = (b.split('{')[0] || '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
    return hdr.includes(':root[data-theme="dark"]') && !hdr.includes(':has(');
  }).length;
  assert(standaloneDtCount >= 8, `UI-11: expected >= 8 standalone :root[data-theme="dark"] rules, got ${standaloneDtCount}`);
  for (let i = 0; i < cssBlocks.length; i++) {
    const hdr = (cssBlocks[i].split('{')[0] || '').replace(/\/\*[\s\S]*?\*\//g, '');
    if (hdr.includes(':root:has(> head > meta[name="color-scheme"][content="dark"])')) {
      assert(!hdr.includes('[data-theme="dark"]'), `UI-11: :has() and [data-theme="dark"] must be separate rules (WebView <105): ${hdr.trim().slice(0, 80)}`);
    }
  }
  assert(!/inset\s*:\s*-/.test(css), 'UI: dm-theme.css must not use negative inset overlaps');
});

test('P1-i2 regressions: UI-4/NAT-16, UI-7, STR-14, UI-2/UI-3, STR-6/STR-8/STR-15, Dark Ink :has() split & inset fallbacks', async () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(WWW, 'dm-theme.css'), 'utf8');
  const shell = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const words = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const shot = fs.readFileSync(path.join(WWW, 'shot-editor.js'), 'utf8');
  const eq = (a, b, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, msg);

  // 1. UI-4 / NAT-16: handleCarouselPick (30-file cap, MIME & 20MB filter, sequential read, onerror/onabort/throw, downscale, _carPickGen, objectURL cleanup)
  {
    const zStart = html.indexOf('function carResetZoom(');
    const zEnd = html.indexOf('function openCarouselPicker(');
    const rStart = html.indexOf('function readCarouselFileAsDataUrl(');
    const rEnd = html.indexOf('function carMove(');
    assert(zStart > 0 && zEnd > zStart && rStart > 0 && rEnd > rStart, 'UI-4: could not locate carousel picker functions');
    const carCode = html.slice(zStart, zEnd) + '\n' + html.slice(rStart, rEnd);

    const toasts = [];
    const revoked = [];
    const removedAttrs = [];
    let syncCalls = 0;
    let openCalls = 0;
    let renderCalls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const readOrder = [];
    let canvasSizes = [];
    let imgMode = 'small';
    let readerHandler = null;
    const carImgEl = {
      src: '',
      style: { transform: 'scale(2)' },
      removeAttribute: a => { removedAttrs.push(a); if (a === 'src') carImgEl.src = ''; }
    };
    const carDialogEl = { style: { display: 'none' } };
    const carOcrEl = { disabled: true };

    const sb = {
      carSlides: [], carIdx: 0, carZoomBtm: false, carScale: 1, carPanX: 0, carPanY: 0,
      carMainIdx: -1, _carPickGen: 0, _carSessionGen: 0, _carObjectUrls: [],
      currentImageData: '',
      Array, Promise, Math, RegExp, String, Number, Error,
      URL: { revokeObjectURL: u => revoked.push(u) },
      toast: m => toasts.push(m),
      renderCarousel: () => { renderCalls++; },
      document: {
        getElementById: id => {
          if (id === 'carouselDialog') return carDialogEl;
          if (id === 'carImg') return carImgEl;
          if (id === 'carOcr') return carOcrEl;
          return null;
        },
        createElement: tag => {
          assert.strictEqual(tag, 'canvas');
          return {
            width: 0, height: 0,
            getContext: () => ({ drawImage: () => {} }),
            toDataURL: function(mime, q) {
              canvasSizes.push({ w: this.width, h: this.height, mime, q });
              return 'data:image/jpeg;base64,SCALED_' + this.width + 'x' + this.height;
            }
          };
        }
      },
      FileReader: function() {
        this.readAsDataURL = file => {
          readOrder.push(file.name);
          inFlight++;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          if (readerHandler) {
            const done = res => { inFlight--; res(); };
            readerHandler(this, file, done);
            return;
          }
          if (file._mode === 'throw') { inFlight--; throw new Error('read boom'); }
          setImmediate(() => {
            inFlight--;
            if (file._mode === 'error') { if (this.onerror) this.onerror(); return; }
            if (file._mode === 'abort') { if (this.onabort) this.onabort(); return; }
            if (this.onload) this.onload({ target: { result: 'data:image/jpeg;base64,' + file.name } });
          });
        };
      },
      Image: function() {
        this.naturalWidth = 0; this.naturalHeight = 0;
        Object.defineProperty(this, 'src', {
          set: () => {
            setImmediate(() => {
              if (imgMode === 'error') { if (this.onerror) this.onerror(); return; }
              if (imgMode === 'huge') { this.naturalWidth = 12000; this.naturalHeight = 10000; }
              else if (imgMode === 'large') { this.naturalWidth = 3200; this.naturalHeight = 1600; }
              else { this.naturalWidth = 800; this.naturalHeight = 600; }
              if (this.onload) this.onload();
            });
          }
        });
      },
      window: { DM2Nav: { syncBodyLock: () => { syncCalls++; } } }
    };
    vm.runInNewContext(carCode, sb, { filename: 'index-carousel-pick.js' });
    const origOpen = sb.openCarouselModal;
    sb.openCarouselModal = function(...args) { openCalls++; return origOpen.apply(this, args); };

    // 1a. All-invalid batch (bad MIME + >20MB)
    const evBad = { target: { value: 'dirty', files: [
      { name: 'note.txt', type: 'text/plain', size: 10 },
      { name: 'big.png', type: 'image/png', size: 20 * 1024 * 1024 + 1 }
    ] } };
    await sb.handleCarouselPick(evBad);
    assert.strictEqual(evBad.target.value, '', 'UI-4: file input must be cleared');
    assert.strictEqual(openCalls, 0, 'UI-4: invalid batch must not open carousel');
    assert.strictEqual(readOrder.length, 0, 'UI-4: invalid files must not be passed to FileReader');
    assert(toasts[toasts.length - 1].includes('Choose supported images under 20 MB'), 'UI-4: invalid batch toast');

    // 1b. 35 files: first 30 kept, bad MIME at [0] and >20MB at [1] skipped => 28 valid loaded sequentially
    toasts.length = 0; readOrder.length = 0; maxInFlight = 0; openCalls = 0;
    const files35 = [
      { name: 'bad.txt', type: 'text/plain', size: 5 },
      { name: 'big.jpg', type: 'image/jpeg', size: 20 * 1024 * 1024 + 1 }
    ];
    for (let i = 2; i < 35; i++) files35.push({ name: 'f' + i, type: 'image/jpeg', size: 100 });
    await sb.handleCarouselPick({ target: { value: 'x', files: files35 } });
    assert.strictEqual(readOrder.length, 28, 'UI-4: 30-file cap minus 2 skipped = 28 reads');
    assert.strictEqual(maxInFlight, 1, 'UI-4: carousel files must be read sequentially (maxInFlight=1)');
    assert.strictEqual(readOrder[0], 'f2');
    assert.strictEqual(readOrder[27], 'f29');
    assert.strictEqual(sb.carSlides.length, 28, 'UI-4: 28 slides loaded');
    assert.strictEqual(openCalls, 1, 'UI-4: carousel opened once');
    assert.strictEqual(carDialogEl.style.display, 'flex');
    assert.strictEqual(syncCalls, 1, 'UI-3: openCarouselModal must call syncBodyLock');
    assert(toasts[0].includes('first 30 used') && toasts[0].includes('2 unsupported/large skipped'), 'UI-4: cap/skip summary toast, got: ' + toasts[0]);

    // 1c. onerror, onabort, and sync throw settle without hanging
    toasts.length = 0; readOrder.length = 0; openCalls = 0;
    await sb.handleCarouselPick({ target: { value: '', files: [
      { name: 'err', type: 'image/png', size: 10, _mode: 'error' },
      { name: 'abt', type: 'image/png', size: 10, _mode: 'abort' },
      { name: 'thr', type: 'image/png', size: 10, _mode: 'throw' },
      { name: 'ok', type: 'image/png', size: 10 }
    ] } });
    assert.strictEqual(sb.carSlides.length, 1, 'UI-4: only valid file survives error/abort/throw');
    assert.strictEqual(sb.carSlides[0], 'data:image/jpeg;base64,ok');
    assert(toasts[0].includes('3 unreadable'), 'UI-4: unreadable count toast, got: ' + toasts[0]);

    // 1d. All unreadable => no open, explicit toast
    toasts.length = 0; openCalls = 0;
    await sb.handleCarouselPick({ target: { value: '', files: [
      { name: 'err1', type: 'image/png', size: 10, _mode: 'error' }
    ] } });
    assert.strictEqual(openCalls, 0);
    assert.strictEqual(toasts[0], 'Could not read selected image(s)');

    // 1e. Downscale (3200x1600 -> 1600x800 JPEG 0.86), pixel cap (>100M px), and Image.onerror
    canvasSizes = []; imgMode = 'large'; toasts.length = 0;
    await sb.handleCarouselPick({ target: { value: '', files: [{ name: 'wide', type: 'image/png', size: 10 }] } });
    eq(canvasSizes, [{ w: 1600, h: 800, mime: 'image/jpeg', q: 0.86 }], 'UI-4: downscale maxDim=1600 JPEG 0.86');
    assert.strictEqual(sb.carSlides[0], 'data:image/jpeg;base64,SCALED_1600x800');
    imgMode = 'huge'; toasts.length = 0; openCalls = 0;
    await sb.handleCarouselPick({ target: { value: '', files: [{ name: 'huge', type: 'image/png', size: 10 }] } });
    assert.strictEqual(openCalls, 0, 'UI-4: >100M px image rejected');
    assert.strictEqual(toasts[0], 'Could not read selected image(s)');
    imgMode = 'error'; toasts.length = 0; openCalls = 0;
    await sb.handleCarouselPick({ target: { value: '', files: [{ name: 'badimg', type: 'image/png', size: 10 }] } });
    assert.strictEqual(openCalls, 0, 'UI-4: Image.onerror rejected cleanly');
    assert.strictEqual(toasts[0], 'Could not read selected image(s)');

    // 1f. _carPickGen stale-batch discard
    imgMode = 'small'; toasts.length = 0; readOrder.length = 0; openCalls = 0;
    let releaseStale = null;
    readerHandler = (reader, file, done) => {
      if (file.name === 'stale0') {
        releaseStale = () => done(() => reader.onload && reader.onload({ target: { result: 'data:image/jpeg;base64,STALE' } }));
        return;
      }
      setImmediate(() => done(() => reader.onload && reader.onload({ target: { result: 'data:image/jpeg;base64,' + file.name } })));
    };
    const pStale = sb.handleCarouselPick({ target: { value: '', files: [
      { name: 'stale0', type: 'image/jpeg', size: 10 },
      { name: 'stale1', type: 'image/jpeg', size: 10 }
    ] } });
    const pFresh = sb.handleCarouselPick({ target: { value: '', files: [
      { name: 'fresh0', type: 'image/jpeg', size: 10 }
    ] } });
    await pFresh;
    assert.strictEqual(openCalls, 1);
    assert.strictEqual(sb.carSlides[0], 'data:image/jpeg;base64,fresh0');
    releaseStale();
    await pStale;
    assert(!readOrder.includes('stale1'), 'UI-4: stale batch must exit without reading remaining files');
    assert.strictEqual(openCalls, 1, 'UI-4: stale batch must not reopen carousel');
    assert.strictEqual(sb.carSlides[0], 'data:image/jpeg;base64,fresh0', 'UI-4: stale batch must not overwrite slides');
    assert.strictEqual(toasts.length, 0, 'UI-4: stale batch must not toast');

    // 1g. closeCarousel revokes objectURLs, clears carImg, calls syncBodyLock
    sb._carObjectUrls = ['blob:mock/car1', 'blob:mock/car2'];
    const syncBeforeClose = syncCalls;
    sb.closeCarousel();
    eq(revoked, ['blob:mock/car1', 'blob:mock/car2'], 'UI-4: closeCarousel must revoke all _carObjectUrls');
    assert.strictEqual(sb._carObjectUrls.length, 0);
    assert(removedAttrs.includes('src') && carImgEl.style.transform === '', 'UI-4: closeCarousel must clear carImg');
    assert.strictEqual(carDialogEl.style.display, 'none');
    assert.strictEqual(syncCalls, syncBeforeClose + 1, 'UI-3: closeCarousel must call syncBodyLock');
  }

  // 2. UI-7: carApplyLines (empty middle-slot fill, accurate toast counts, _img.onerror, 100M px cap, stale pickToken)
  {
    const caStart = html.indexOf('function carApplyLines(');
    const caEnd = html.indexOf('(function bindCarPanPinch(');
    assert(caStart > 0 && caEnd > caStart, 'UI-7: could not locate carApplyLines');
    const carApplyCode = html.slice(caStart, caEnd);

    function makeCarApply(opts = {}) {
      const toasts = [];
      let closeCalls = 0;
      let renderCalls = 0;
      let previewCalls = 0;
      let canvasCalls = 0;
      let lastImg = null;
      const noteEl = { value: opts.note || '' };
      const sb = {
        _savingScene: false,
        sentenceSlots: (opts.slots || []).map(t => ({ text: t })),
        carMainIdx: opts.mainIdx !== undefined ? opts.mainIdx : -1,
        carSlides: opts.slides || [],
        _imagePickGen: 0,
        currentImageData: opts.currentImg || '',
        currentBackImageData: 'old_back',
        window: { _editingCardImgId: '', _shotHistory: ['h'], _shotLastSrc: 's', v2SaveMineDraft: () => {}, scheduleMediaGc: () => {} },
        document: {
          getElementById: id => id === 'carNote' ? noteEl : null,
          createElement: () => ({
            width: 0, height: 0,
            getContext: () => ({ drawImage: () => {} }),
            toDataURL: function() { canvasCalls++; return 'data:image/jpeg;base64,MAIN_' + this.width + 'x' + this.height; }
          })
        },
        onSentenceInput: (i, v) => { sb.sentenceSlots[i].text = v; },
        addSentenceSlot: v => { sb.sentenceSlots.push({ text: v }); },
        renderSentences: () => { renderCalls++; },
        closeCarousel: () => { closeCalls++; },
        toast: m => toasts.push(m),
        persistMediaDataUrl: async d => 'media:saved:' + d.slice(-8),
        updateImagePreview: () => { previewCalls++; },
        Image: function() {
          lastImg = this;
          this.naturalWidth = 0; this.naturalHeight = 0;
          this.width = 0; this.height = 0;
        },
        Math, String, Promise, Array
      };
      vm.runInNewContext(carApplyCode, sb, { filename: 'index-car-apply.js' });
      return { sb, toasts, noteEl, getCloseCalls: () => closeCalls, getRenderCalls: () => renderCalls, getPreviewCalls: () => previewCalls, getCanvasCalls: () => canvasCalls, getLastImg: () => lastImg };
    }

    // 2a. Empty middle-slot fill + 12-line cap
    const mid = makeCarApply({
      slots: ['First', '   ', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10'],
      note: 'MidNew\nL11\nL12\nL13',
      mainIdx: -1
    });
    mid.sb.carApplyLines();
    eq(mid.sb.sentenceSlots.map(s => s.text), ['First', 'MidNew', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12'], 'UI-7: must fill empty middle slot before appending up to 12');
    assert.strictEqual(mid.toasts[0], 'Added 3 of 4 line(s) (max 12)');
    assert.strictEqual(mid.noteEl.value, '');
    assert.strictEqual(mid.getCloseCalls(), 1);
    assert.strictEqual(mid.getRenderCalls(), 1);

    // 2b. Clean add within cap
    const clean = makeCarApply({ slots: [''], note: 'L1\nL2', mainIdx: -1 });
    clean.sb.carApplyLines();
    eq(clean.sb.sentenceSlots.map(s => s.text), ['L1', 'L2']);
    assert.strictEqual(clean.toasts[0], 'Added 2 line(s)');

    // 2c. 0 lines & no Main Shot
    const empty = makeCarApply({ slots: [''], note: ' \n ', mainIdx: -1 });
    empty.sb.carApplyLines();
    assert.strictEqual(empty.toasts[0], 'Add at least 1 line or pick a Main Shot');
    assert.strictEqual(empty.getCloseCalls(), 0);

    // 2d. Main Shot set with 0 text lines (downscales 1920x1080 -> 960x540)
    const mainOnly = makeCarApply({ slots: ['Existing'], note: '', mainIdx: 0, slides: ['data:image/png;base64,AA=='] });
    mainOnly.sb.carApplyLines();
    assert.strictEqual(mainOnly.toasts[0], 'Main Shot set');
    mainOnly.getLastImg().naturalWidth = 1920; mainOnly.getLastImg().naturalHeight = 1080;
    await mainOnly.getLastImg().onload();
    assert.strictEqual(mainOnly.sb.currentImageData, 'media:saved:_960x540', 'UI-7: Main Shot downscaled to maxDim=960');
    assert.strictEqual(mainOnly.getPreviewCalls(), 1);

    // 2e. Main Shot set with 12-line limit already reached
    const capMain = makeCarApply({ slots: Array.from({ length: 12 }, (_, i) => String(i + 1)), note: 'Overflow', mainIdx: 0, slides: ['data:image/png;base64,BB=='] });
    capMain.sb.carApplyLines();
    assert.strictEqual(capMain.toasts[0], 'Main Shot set (12-line limit reached)');

    // 2f. _img.onerror handling
    const errImg = makeCarApply({ slots: ['1'], note: '', mainIdx: 0, slides: ['data:image/png;base64,BAD'], currentImg: 'keep_me' });
    errImg.sb.carApplyLines();
    errImg.getLastImg().onerror();
    assert.strictEqual(errImg.toasts[errImg.toasts.length - 1], 'Could not read image');
    assert.strictEqual(errImg.sb.currentImageData, 'keep_me');

    // 2g. Pixel cap (>100M px and 0px)
    const bigImg = makeCarApply({ slots: ['1'], note: '', mainIdx: 0, slides: ['data:image/png;base64,BIG'], currentImg: 'keep_big' });
    bigImg.sb.carApplyLines();
    bigImg.getLastImg().naturalWidth = 10001; bigImg.getLastImg().naturalHeight = 10000;
    await bigImg.getLastImg().onload();
    assert.strictEqual(bigImg.toasts[bigImg.toasts.length - 1], 'Image is too large');
    assert.strictEqual(bigImg.getCanvasCalls(), 0, 'UI-7: >100M px image must not allocate canvas');
    assert.strictEqual(bigImg.sb.currentImageData, 'keep_big');
    bigImg.getLastImg().naturalWidth = 0; bigImg.getLastImg().naturalHeight = 100;
    await bigImg.getLastImg().onload();
    assert.strictEqual(bigImg.getCanvasCalls(), 0, 'UI-7: 0px image must not allocate canvas');

    // 2h. Stale pickToken guard
    const stale = makeCarApply({ slots: ['1'], note: '', mainIdx: 0, slides: ['data:image/png;base64,OLD'], currentImg: 'orig' });
    stale.sb.carApplyLines();
    stale.sb._imagePickGen++;
    stale.getLastImg().naturalWidth = 640; stale.getLastImg().naturalHeight = 480;
    await stale.getLastImg().onload();
    assert.strictEqual(stale.sb.currentImageData, 'orig', 'UI-7: stale pickToken must not overwrite currentImageData');
  }

  // 3. STR-14: warnMediaFallback 8s dedup & bootstrapMedia failedCount > 0 toast
  {
    const wmStart = html.indexOf('let _mediaFallbackWarnedAt = 0;');
    const wmEnd = html.indexOf('function addLiveMediaRef(');
    const bmStart = html.indexOf('window.bootstrapMedia = function() {');
    const bmEnd = html.indexOf('const _migratedCount = 0;');
    assert(wmStart > 0 && wmEnd > wmStart && bmStart > 0 && bmEnd > bmStart, 'STR-14: could not locate warnMediaFallback/bootstrapMedia');
    let nowMs = 10000;
    const toasts = [];
    let putMode = 'reject';
    let migResult = { migratedCount: 0, failedCount: 2, draftReplacement: null };
    let migCalls = 0;
    const sb = {
      Date: { now: () => nowMs },
      toast: m => toasts.push(m),
      _imagePickGen: 0,
      currentImageData: '',
      currentBackImageData: '',
      loadCards: () => [],
      saveCards: () => true,
      updateImagePreview: () => {},
      refreshUI: () => {},
      runPendingMigration: async () => 0,
      Array, Promise, RegExp, String,
      window: null
    };
    sb.window = sb;
    sb.DM_MEDIA = {
      init: async () => {},
      putDataUrl: async () => {
        if (putMode === 'reject') throw new Error('idb down');
        if (putMode === 'empty') return { ref: '' };
        return { ref: 'media:' + 'a'.repeat(64) + '.jpg' };
      },
      migrateLocalStorage: async () => { migCalls++; return migResult; }
    };
    vm.runInNewContext(html.slice(wmStart, wmEnd) + '\n' + html.slice(bmStart, bmEnd), sb, { filename: 'index-str14.js' });
    const sample = 'data:image/png;base64,AA==';
    assert.strictEqual(await sb.persistMediaDataUrl(sample), sample);
    nowMs += 1000;
    assert.strictEqual(await sb.persistMediaDataUrl(sample), sample);
    assert.strictEqual(toasts.length, 1, 'STR-14: warnMediaFallback must deduplicate within 8000ms');
    assert(toasts[0].includes('Image storage unavailable'), 'STR-14: fallback toast text');
    nowMs += 8001;
    putMode = 'empty';
    assert.strictEqual(await sb.persistMediaDataUrl(sample), sample);
    assert.strictEqual(toasts.length, 2, 'STR-14: warnMediaFallback must toast again after 8000ms');
    putMode = 'ok';
    assert.strictEqual(await sb.persistMediaDataUrl(sample), 'media:' + 'a'.repeat(64) + '.jpg');
    assert.strictEqual(toasts.length, 2, 'STR-14: successful persist must not toast fallback');

    // bootstrapMedia failedCount > 0 warning + promise memoization
    toasts.length = 0;
    await sb.bootstrapMedia();
    await sb.bootstrapMedia();
    assert.strictEqual(migCalls, 1, 'STR-14: bootstrapMedia must memoize _mediaBootstrapPromise');
    assert.deepStrictEqual(toasts, ['Warning: 2 image(s) could not be moved to storage'], 'STR-14: failedCount > 0 toast');

    // failedCount === 0 stays silent
    toasts.length = 0;
    sb._mediaBootstrapPromise = null;
    migResult = { migratedCount: 1, failedCount: 0, draftReplacement: null };
    await sb.bootstrapMedia();
    assert.strictEqual(toasts.length, 0, 'STR-14: failedCount === 0 must not emit warning toast');
  }

  // 4. UI-2 / UI-3: Escape -> _closeModalIfOpen(), back() order, syncBodyLock carousel flex check, callers
  {
    const cmStart = html.indexOf('window._closeModalIfOpen = function() {');
    const cmEnd = html.indexOf('function carResetZoom(');
    const sblStart = shell.indexOf('function syncBodyLock() {');
    const sblEnd = shell.indexOf('function syncDraftDot(');
    const owStart = words.indexOf('function openWordDetail(');
    const owEnd = words.indexOf('function closeWordDetail(');
    assert(cmStart > 0 && cmEnd > cmStart && sblStart > 0 && sblEnd > sblStart && owStart > 0 && owEnd > owStart, 'UI-2/UI-3: missing modal/bodyLock extractors');

    const shotKeyMatch = shot.match(/document\.addEventListener\('keydown',e=>\{[\s\S]*?\}\);/);
    assert(shotKeyMatch, 'UI-2: shot-editor Escape keydown listener missing');
    assert(shotKeyMatch[0].includes("e.key==='Escape'") && shotKeyMatch[0].includes('_closeModalIfOpen'), 'UI-2: Escape must route to _closeModalIfOpen');

    const keyListeners = [];
    let modalCalls = 0, shotCalls = 0, closeCarCalls = 0;
    const cdEl = { style: { display: 'none' } };
    const ovEls = {
      quickMineOverlay: { hidden: true },
      exportSettingsOverlay: { hidden: true },
      sceneDetailOverlay: { hidden: true },
      wordDetailOverlay: { hidden: true },
      searchStubOverlay: { hidden: true },
      carouselDialog: cdEl
    };
    const bodyClasses = new Set();
    const uSb = {
      window: null,
      closeCarousel: () => { closeCarCalls++; cdEl.style.display = 'none'; },
      document: {
        getElementById: id => ovEls[id] || null,
        addEventListener: (ev, fn) => { if (ev === 'keydown') keyListeners.push(fn); },
        body: { classList: { toggle: (cls, force) => { if (force) bodyClasses.add(cls); else bodyClasses.delete(cls); } } }
      }
    };
    uSb.window = uSb;
    uSb._closeShotIfOpen = () => { shotCalls++; return true; };
    vm.runInNewContext(html.slice(cmStart, cmEnd) + '\n' + shell.slice(sblStart, sblEnd), uSb, { filename: 'ui2-ui3.js' });

    // _closeModalIfOpen closes carousel first before shot editor
    cdEl.style.display = 'flex';
    assert.strictEqual(uSb._closeModalIfOpen(), true);
    assert.strictEqual(closeCarCalls, 1, 'UI-2: _closeModalIfOpen must close open carousel');
    assert.strictEqual(shotCalls, 0, 'UI-2: _closeModalIfOpen must not close shot editor when carousel was open');
    assert.strictEqual(uSb._closeModalIfOpen(), true);
    assert.strictEqual(shotCalls, 1, 'UI-2: _closeModalIfOpen must delegate to _closeShotIfOpen when carousel is closed');

    // Shot editor Escape keydown invokes _closeModalIfOpen (not _closeShotIfOpen directly)
    const origCloseModal = uSb._closeModalIfOpen;
    uSb._closeModalIfOpen = () => { modalCalls++; return true; };
    shotCalls = 0;
    vm.runInNewContext(shotKeyMatch[0], uSb, { filename: 'shot-esc.js' });
    keyListeners[0]({ key: 'Enter' });
    assert.strictEqual(modalCalls, 0, 'UI-2: non-Escape must not invoke _closeModalIfOpen');
    keyListeners[0]({ key: 'Escape' });
    assert.strictEqual(modalCalls, 1, 'UI-2: Escape must invoke _closeModalIfOpen');
    assert.strictEqual(shotCalls, 0, 'UI-2: Escape must not bypass _closeModalIfOpen');
    uSb._closeModalIfOpen = origCloseModal;

    // syncBodyLock checks carouselDialog.style.display === 'flex'
    uSb.syncBodyLock();
    assert.strictEqual(bodyClasses.has('overlay-open'), false, 'UI-3: closed overlays must unlock body');
    cdEl.style.display = 'block';
    uSb.syncBodyLock();
    assert.strictEqual(bodyClasses.has('overlay-open'), false, 'UI-3: carouselDialog display!==flex must not lock body');
    cdEl.style.display = 'flex';
    uSb.syncBodyLock();
    assert.strictEqual(bodyClasses.has('overlay-open'), true, 'UI-3: carouselDialog display===flex must lock body');
    cdEl.style.display = 'none';
    ovEls.wordDetailOverlay.hidden = false;
    uSb.syncBodyLock();
    assert.strictEqual(bodyClasses.has('overlay-open'), true, 'UI-3: open wordDetailOverlay must lock body');

    // Call-site checks: openCarouselModal, closeCarousel, openWordDetail, back()
    const openCarSrc = html.slice(html.indexOf('function openCarouselModal('), html.indexOf('function closeCarousel('));
    const closeCarSrc = html.slice(html.indexOf('function closeCarousel('), html.indexOf('function carMove('));
    const openWdSrc = words.slice(owStart, owEnd);
    assert(openCarSrc.includes('DM2Nav.syncBodyLock()'), 'UI-3: openCarouselModal must call syncBodyLock');
    assert(closeCarSrc.includes('DM2Nav.syncBodyLock()'), 'UI-3: closeCarousel must call syncBodyLock');
    assert(openWdSrc.includes('DM2Nav.syncBodyLock()'), 'UI-3: openWordDetail must call syncBodyLock');
    const backSrc = shell.slice(shell.indexOf('function back()'), shell.indexOf('function back()') + 400);
    assert(backSrc.indexOf('_closeModalIfOpen') > 0 && backSrc.indexOf('_closeShotIfOpen') > backSrc.indexOf('_closeModalIfOpen'), 'UI-2: back() must check _closeModalIfOpen before _closeShotIfOpen');
  }

  // 5. STR-6 & STR-15: importBackupJson rollback on v2ImportMeta()===false & v1 migrateToV2 + applySettingsToForm
  {
    const p1 = html.match(/function ensureSentenceIds[\s\S]*?function freshId/);
    const p2 = html.match(/function cleanCardMarkup[\s\S]*?function importBackupJson/);
    const impStart = html.indexOf('function importBackupJson(');
    const impEnd = html.indexOf('function markAllNew(');
    const mpMatch = html.match(/const DEFAULT_MINE_PREFS = \{[\s\S]*?\n\};\nfunction sanitizeMinePrefs\(raw\) \{[\s\S]*?\n\}/);
    const sMatch = html.match(/function sanitizeSettings\(raw\) \{[\s\S]*?\n\}/);
    const msMatch = html.match(/function mergeStatsSafe\(incoming, current, fallbackDate\) \{[\s\S]*?\n\}/);
    const afMatch = html.match(/function applySettingsToForm\(s\) \{[\s\S]*?\n\}/);
    assert(p1 && p2 && impStart > 0 && impEnd > impStart && mpMatch && sMatch && msMatch && afMatch, 'STR-6/STR-15: missing backup import extractors');

    function runImportTest(payloadObj, opts = {}) {
      const mem = new Map();
      if (opts.existingSettings) mem.set('dragonmine_settings_v1', opts.existingSettings);
      let cards = opts.initialCards ? JSON.parse(JSON.stringify(opts.initialCards)) : [{ id: 'old_c1', createdAt: 1, sentences: [] }];
      const saveCalls = [];
      const toasts = [];
      let refreshCalls = 0;
      let migrateCalls = 0;
      let finishPromise;
      const formEls = {
        goalInput: { value: '' }, remTimeInput: { value: '' }, remToggle: { checked: false },
        deckNameInput: { value: '' }, exportModeSelect: { value: '' }, exportNewOnlyToggle: { checked: true },
        storyContextToggle: { checked: false }, ttsToggle: { checked: true }
      };
      const sb = {
        STATS_KEY: 'dragonmine_stats_v1',
        SETTINGS_KEY: 'dragonmine_settings_v1',
        localStorage: { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)) },
        document: { getElementById: id => formEls[id] || null },
        escHtml: s => String(s || ''),
        loadCards: () => JSON.parse(JSON.stringify(cards)),
        saveCards: arr => { saveCalls.push(arr.map(c => c.id)); cards = JSON.parse(JSON.stringify(arr)); return true; },
        todayStr: () => '2026-12-29',
        toast: m => toasts.push(m),
        refreshUI: () => { refreshCalls++; },
        FileReader: function() {
          this.readAsText = () => {
            finishPromise = this.onload({ target: { result: JSON.stringify(payloadObj) } });
          };
        },
        window: {
          v2ImportMeta: opts.importMetaFn || (() => true),
          v2RecordActivity: () => {},
          DM2: { migrateToV2: () => { migrateCalls++; } }
        },
        JSON, Set, Map, Array, Object, Number, Math, String, RegExp, Date
      };
      vm.runInNewContext([
        p1[0].replace(/function freshId$/, ''),
        p2[0].replace(/function importBackupJson$/, ''),
        mpMatch[0], sMatch[0], msMatch[0], afMatch[0],
        html.slice(impStart, impEnd)
      ].join('\n'), sb, { filename: 'index-import-backup.js' });
      const ev = { target: { value: 'picked.json', files: [{ size: 1024 }] } };
      sb.importBackupJson(ev);
      return Promise.resolve(finishPromise).then(() => ({ mem, cards, saveCalls, toasts, refreshCalls, migrateCalls, formEls, ev }));
    }

    // STR-6: v2ImportMeta returns false -> rollback saveCards to prevCards
    const rb = await runImportTest({
      version: 2,
      cards: [{ id: 'new_c1', createdAt: 100, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }],
      meta: { schemaVersion: 3, wordMeta: {}, sceneMeta: {}, collections: [] }
    }, { importMetaFn: () => false });
    eq(rb.saveCalls, [['old_c1', 'new_c1'], ['old_c1']], 'STR-6: importBackupJson must roll back saveCards when v2ImportMeta returns false');
    eq(rb.cards.map(c => c.id), ['old_c1']);
    assert.strictEqual(rb.refreshCalls, 0, 'STR-6: canceled import must not refreshUI');
    assert(rb.toasts.some(t => /Could not restore metadata\. Backup import canceled\./.test(t)), 'STR-6: rollback toast missing');
    assert.strictEqual(rb.ev.target.value, '', 'STR-6: file input reset in finally');

    // STR-15: v1 backup (no meta) triggers DM2.migrateToV2() and ignores v2-only settings
    const v1 = await runImportTest({
      version: 1,
      cards: [{ id: 'v1_c', createdAt: 1, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }],
      settings: { dailyGoal: 12 },
      stats: { todayCount: 3, streak: 2, lastDate: '2026-12-29' }
    });
    assert.strictEqual(v1.migrateCalls, 1, 'STR-15: v1 backup import must call DM2.migrateToV2()');
    assert.strictEqual(v1.mem.has('dragonmine_settings_v1'), false, 'STR-15: parseBackupPayload only reads settings on v2 payloads');

    // STR-15b: v2 backup without meta triggers DM2.migrateToV2() + applies sanitized settings to form + merges stats
    const v2NoMeta = await runImportTest({
      version: 2,
      cards: [{ id: 'v2_c', createdAt: 1, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }],
      settings: { dailyGoal: 12, remHour: 8, remMinute: 5, remEnabled: true, deckName: 'MyDeck', exportMode: 'dynamic', exportNewOnly: false, storyContext: true, includeTts: false },
      stats: { todayCount: 3, streak: 2, lastDate: '2026-12-29' }
    });
    assert.strictEqual(v2NoMeta.migrateCalls, 1, 'STR-15: v2 backup without meta must call DM2.migrateToV2()');
    assert.strictEqual(v2NoMeta.formEls.goalInput.value, 12);
    assert.strictEqual(v2NoMeta.formEls.remTimeInput.value, '08:05');
    assert.strictEqual(v2NoMeta.formEls.remToggle.checked, true);
    assert.strictEqual(v2NoMeta.formEls.deckNameInput.value, 'MyDeck');
    assert.strictEqual(v2NoMeta.formEls.exportModeSelect.value, 'dynamic');
    assert.strictEqual(v2NoMeta.formEls.exportNewOnlyToggle.checked, false);
    assert.strictEqual(v2NoMeta.formEls.storyContextToggle.checked, true);
    assert.strictEqual(v2NoMeta.formEls.ttsToggle.checked, false);
    assert(v2NoMeta.mem.has('dragonmine_settings_v1'), 'STR-15: sanitized settings persisted');
    assert(v2NoMeta.mem.has('dragonmine_stats_v1'), 'STR-15: merged stats persisted');

    // STR-15c: existing SETTINGS_KEY must not be overwritten on import
    const keepSet = '{"dailyGoal":7,"deckName":"KeepMe"}';
    const v2Keep = await runImportTest({
      version: 2,
      cards: [{ id: 'v2_c2', createdAt: 1, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }],
      settings: { dailyGoal: 99, deckName: 'Overwrite' }
    }, { existingSettings: keepSet });
    assert.strictEqual(v2Keep.mem.get('dragonmine_settings_v1'), keepSet, 'STR-15: existing settings must not be overwritten');
    assert.strictEqual(v2Keep.formEls.deckNameInput.value, '', 'STR-15: applySettingsToForm must not run when settings already exist');
  }

  // 6. STR-8: UI callers pass removedSentenceIds/validSentenceIds and guard optional it.sceneId on legacy-0 deletes
  {
    // 6a. deleteSceneSafe in v2-shell.js
    const dsStart = shell.indexOf('function deleteSceneSafe(');
    const dsEnd = shell.indexOf('function editSceneImage(');
    assert(dsStart > 0 && dsEnd > dsStart, 'STR-8: could not locate deleteSceneSafe');
    const deletedMetaCalls = [];
    const dsCards = [{ id: 'sc_1', sentences: [{ id: 's1_a' }, { id: 's1_b' }] }];
    const dsSb = {
      global: {
        loadCards: () => dsCards.slice(),
        saveCards: () => true,
        refreshUI: () => {},
        scheduleMediaGc: () => {}
      },
      confirm: () => true,
      S: () => ({ deleteSceneMeta: (id, sents) => deletedMetaCalls.push({ id, sents }), recordActivity: () => {} }),
      sdEditMode: true,
      back: () => {},
      toastMsg: () => {}
    };
    vm.runInNewContext(shell.slice(dsStart, dsEnd), dsSb, { filename: 'shell-del-scene.js' });
    dsSb.deleteSceneSafe('sc_1');
    eq(deletedMetaCalls, [{ id: 'sc_1', sents: ['s1_a', 's1_b'] }], 'STR-8: deleteSceneSafe must pass removedSentIds');

    // 6b. clearExportedCards in index.html
    const ceStart = html.indexOf('function clearExportedCards(');
    const ceEnd = html.indexOf('async function exportBackupJson(');
    assert(ceStart > 0 && ceEnd > ceStart, 'STR-8: could not locate clearExportedCards');
    const pruneCalls = [];
    const ceCards = [
      { id: 'exp_c', exported: true, sentences: [{ id: 'exp_s1' }] },
      { id: 'kept_c', exported: false, sentences: [{ id: 'kept_s1' }] }
    ];
    const ceSb = {
      loadCards: () => ceCards.slice(),
      saveCards: () => true,
      confirm: () => true,
      toast: () => {},
      refreshUI: () => {},
      window: { v2PruneMissingSceneMeta: (scIds, sIds) => pruneCalls.push({ scIds, sIds }), scheduleMediaGc: () => {} }
    };
    vm.runInNewContext(html.slice(ceStart, ceEnd), ceSb, { filename: 'index-clear-exp.js' });
    ceSb.clearExportedCards();
    eq(pruneCalls, [{ scIds: ['kept_c'], sIds: ['kept_c:kept_s1'] }], 'STR-8: clearExportedCards must pass validSceneIds and composite validSentenceIds');

    // 6c. deleteSdSentence / pruneDeletedSentenceFromCollections (v2-shell.js) & deleteCardLine (index.html) guard it.sceneId
    const pdsStart = shell.indexOf('function pruneDeletedSentenceFromCollections(');
    const pdsEnd = shell.indexOf('function renderSdInlineEditorHtml(');
    const dclStart = html.indexOf('function deleteCardLine(');
    const dclEnd = html.indexOf('function renderReview(');
    assert(pdsStart > 0 && pdsEnd > pdsStart && dclStart > 0 && dclEnd > dclStart, 'STR-8: could not locate sentence delete callers');
    const shellDelSrc = shell.slice(pdsStart, pdsEnd);
    const idxDelSrc = html.slice(dclStart, dclEnd);
    assert(shellDelSrc.includes('it.sceneId'), 'STR-8: v2-shell deleteSdSentence must guard optional it.sceneId');
    assert(idxDelSrc.includes('it.sceneId'), 'STR-8: index.html deleteCardLine must guard optional it.sceneId');

    function makeMockStore(cols) {
      let state = { collections: JSON.parse(JSON.stringify(cols)) };
      return {
        getState: () => state,
        api: {
          getCollections: () => JSON.parse(JSON.stringify(state.collections)),
          loadMeta: () => JSON.parse(JSON.stringify(state)),
          saveMeta: m => { state = JSON.parse(JSON.stringify(m)); return true; },
          removeCollectionItem: (colId, type, id) => {
            const col = state.collections.find(c => c.id === colId);
            if (col) col.items = col.items.filter(it => !(it.type === type && it.id === id));
            return { ok: true };
          },
          recordActivity: () => {}
        }
      };
    }

    const dualCols = [
      { id: 'c_dual', items: [
        { type: 'sentence', id: 'legacy-0', sceneId: 'sc_a' },
        { type: 'sentence', id: 'legacy-0', sceneId: 'sc_b' }
      ] },
      { id: 'c_only_b', items: [
        { type: 'sentence', id: 'legacy-0', sceneId: 'sc_b' }
      ] }
    ];
    // Run v2-shell deleteSdSentence on sc_a / legacy-0
    const msShell = makeMockStore(dualCols);
    const sdDelCards = [{ id: 'sc_a', sentences: [{ id: 'legacy-0' }, { id: 'keep-1' }] }];
    const zedMatch = shell.match(/function zeroedExportedDecks\(\) \{[\s\S]*?\n  \}/);
    assert(zedMatch, 'zeroedExportedDecks helper must exist in v2-shell.js');
    const sdDelSaved = [];
    const sdDelSb = {
      global: { loadCards: () => JSON.parse(JSON.stringify(sdDelCards)), saveCards: c => { sdDelSaved.push(c); return true; }, refreshUI: () => {} },
      confirm: () => true,
      S: () => msShell.api,
      sdEditTarget: null, sdEditSlot: null,
      renderSceneDetail: () => {},
      toastMsg: () => {},
      Array
    };
    vm.runInNewContext(zedMatch[0] + '\n' + shellDelSrc, sdDelSb, { filename: 'shell-del-sent.js' });
    sdDelSb.deleteSdSentence('sc_a', 'legacy-0');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(sdDelSaved[0][0].exportedDecks)), { reading: 0, listening: 0, speaking: 0 }, 'deleteSdSentence must zero exportedDecks');
    eq(msShell.getState().collections.find(c => c.id === 'c_only_b').items.map(i => i.sceneId), ['sc_b'], 'STR-8: deleteSdSentence must preserve sc_b collection item');
    eq(msShell.getState().collections.find(c => c.id === 'c_dual').items.map(i => i.sceneId), ['sc_b'], 'STR-8: deleteSdSentence must remove only sc_a legacy-0 in shared collection');

    // Run index.html deleteCardLine on sc_a / legacy-0
    const msIdx = makeMockStore(dualCols);
    const clCards = [{ id: 'sc_a', sentences: [{ id: 'legacy-0' }, { id: 'keep-1' }] }];
    const clSb = {
      loadCards: () => JSON.parse(JSON.stringify(clCards)),
      saveCards: () => true,
      editLineTarget: null, editLineSlot: null,
      refreshUI: () => {},
      toast: () => {},
      window: { DM2: msIdx.api },
      Array
    };
    vm.runInNewContext(idxDelSrc, clSb, { filename: 'index-del-line.js' });
    clSb.deleteCardLine(0, 0);
    eq(msIdx.getState().collections.find(c => c.id === 'c_only_b').items.map(i => i.sceneId), ['sc_b'], 'STR-8: deleteCardLine must preserve sc_b collection item');
    eq(msIdx.getState().collections.find(c => c.id === 'c_dual').items.map(i => i.sceneId), ['sc_b'], 'STR-8: deleteCardLine must remove only sc_a legacy-0 in shared collection');
  }

  // 7. Verifier E2E Mobile P1: dm-theme.css rule parser checks :has() split & inset: explicit fallbacks
  {
    function parseCssRules(src) {
      // Strip comments while preserving string literals
      let clean = '';
      for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (ch === '"' || ch === "'") {
          const q = ch;
          clean += ch;
          for (i++; i < src.length; i++) {
            clean += src[i];
            if (src[i] === '\\' && i + 1 < src.length) { clean += src[++i]; continue; }
            if (src[i] === q) break;
          }
        } else if (ch === '/' && src[i + 1] === '*') {
          const end = src.indexOf('*/', i + 2);
          i = end < 0 ? src.length : end + 1;
        } else {
          clean += ch;
        }
      }
      const rules = [];
      const stack = [];
      let buf = '';
      for (let i = 0; i < clean.length; i++) {
        const ch = clean[i];
        if (ch === '"' || ch === "'") {
          const q = ch;
          buf += ch;
          for (i++; i < clean.length; i++) {
            buf += clean[i];
            if (clean[i] === '\\' && i + 1 < clean.length) { buf += clean[++i]; continue; }
            if (clean[i] === q) break;
          }
        } else if (ch === '{') {
          stack.push({ header: buf.trim(), body: '' });
          buf = '';
        } else if (ch === '}') {
          const top = stack.pop();
          if (top) {
            top.body += buf;
            if (!top.header.startsWith('@')) {
              rules.push({ selector: top.header, body: top.body });
            }
          }
          buf = '';
        } else {
          buf += ch;
        }
      }
      return rules;
    }

    function splitSelectors(selList) {
      const out = [];
      let cur = '', pDepth = 0;
      for (let i = 0; i < selList.length; i++) {
        const ch = selList[i];
        if (ch === '"' || ch === "'") {
          const q = ch; cur += ch;
          for (i++; i < selList.length; i++) {
            cur += selList[i];
            if (selList[i] === '\\' && i + 1 < selList.length) { cur += selList[++i]; continue; }
            if (selList[i] === q) break;
          }
        } else if (ch === '(') { pDepth++; cur += ch; }
        else if (ch === ')') { pDepth = Math.max(0, pDepth - 1); cur += ch; }
        else if (ch === ',' && pDepth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      if (cur.trim()) out.push(cur.trim());
      return out;
    }

    function parseDeclarations(body) {
      const props = [];
      let cur = '', pDepth = 0;
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (ch === '"' || ch === "'") {
          const q = ch; cur += ch;
          for (i++; i < body.length; i++) {
            cur += body[i];
            if (body[i] === '\\' && i + 1 < body.length) { cur += body[++i]; continue; }
            if (body[i] === q) break;
          }
        } else if (ch === '(') { pDepth++; cur += ch; }
        else if (ch === ')') { pDepth = Math.max(0, pDepth - 1); cur += ch; }
        else if (ch === ';' && pDepth === 0) {
          const cIdx = cur.indexOf(':');
          if (cIdx > 0) props.push(cur.slice(0, cIdx).trim().toLowerCase());
          cur = '';
        } else cur += ch;
      }
      const cIdx = cur.indexOf(':');
      if (cIdx > 0) props.push(cur.slice(0, cIdx).trim().toLowerCase());
      return props;
    }

    const rules = parseCssRules(css);
    assert(rules.length > 50, 'CSS parser should extract dm-theme.css rules, got ' + rules.length);
    const hasSel = ':root:has(> head > meta[name="color-scheme"][content="dark"])';
    const dtSel = ':root[data-theme="dark"]';
    const standaloneDarkTargets = new Set();
    const hasDarkTargets = [];

    for (const r of rules) {
      const sels = splitSelectors(r.selector);
      const mixesHasAndDataTheme = r.selector.includes(':has(') && r.selector.includes('[data-theme="dark"]');
      assert(!mixesHasAndDataTheme, 'CSS P1: selector list must not mix :has() with [data-theme="dark"]: ' + r.selector.slice(0, 120));
      if (sels.every(s => s.startsWith(dtSel)) && sels.length > 0 && !r.selector.includes(':has(')) {
        const key = sels.map(s => s.slice(dtSel.length).trim()).sort().join(',');
        standaloneDarkTargets.add(key);
      }
      if (r.selector.includes(hasSel)) {
        const key = sels.filter(s => s.includes(hasSel)).map(s => s.slice(hasSel.length).trim()).sort().join(',');
        hasDarkTargets.push(key);
      }
      const props = parseDeclarations(r.body);
      for (let pi = 0; pi < props.length; pi++) {
        if (props[pi] === 'inset') {
          const prev = new Set(props.slice(0, pi));
          for (const side of ['top', 'right', 'bottom', 'left']) {
            assert(prev.has(side), `CSS P1: inset: in "${r.selector}" must be preceded by explicit ${side}: fallback`);
          }
        }
      }
    }
    assert(standaloneDarkTargets.size >= 8, 'CSS P1: expected >= 8 standalone :root[data-theme="dark"] rule blocks, got ' + standaloneDarkTargets.size);
    for (const tgt of hasDarkTargets) {
      assert(standaloneDarkTargets.has(tgt), `CSS P1: :root:has(...) rule for "${tgt}" must have a matching standalone :root[data-theme="dark"] rule block`);
    }
  }
});

test('Phase 1 Android manifest queries, PROCESS_TEXT, MainActivity bridges, and ApkgBuilder cTmpl Pleco escaping', () => {
  const manifest = fs.readFileSync(path.join(ROOT, 'AndroidManifest.xml'), 'utf8');
  assert(manifest.includes('<queries>'), 'AndroidManifest must declare <queries>');
  assert(manifest.includes('android.intent.action.TTS_SERVICE'), 'queries must include TTS_SERVICE');
  assert(manifest.includes('android:scheme="plecoapi"'), 'queries must include plecoapi scheme');
  assert(manifest.includes('android.intent.action.PROCESS_TEXT'), 'MainActivity must handle ACTION_PROCESS_TEXT');
  assert(manifest.includes('@string/process_text_label'), 'PROCESS_TEXT filter must use @string/process_text_label');

  const strings = fs.readFileSync(path.join(ROOT, 'res', 'values', 'strings.xml'), 'utf8');
  assert(strings.includes('name="process_text_label"'), 'strings.xml must define process_text_label');

  const mainJava = fs.readFileSync(path.join(SRC, 'MainActivity.java'), 'utf8');
  assert(mainJava.includes('Intent.ACTION_PROCESS_TEXT'), 'MainActivity must check ACTION_PROCESS_TEXT');
  assert(mainJava.includes('Intent.EXTRA_PROCESS_TEXT'), 'MainActivity must read EXTRA_PROCESS_TEXT');
  assert(!mainJava.includes('setResult('), 'MainActivity PROCESS_TEXT must not call setResult()');
  for (const fn of ['openPleco(', 'copyText(', 'readClipboardText(', 'speakWithRate(', 'stopSpeaking(']) {
    assert(mainJava.includes(fn), 'MainActivity AndroidBridge missing ' + fn);
  }
  assert(mainJava.includes('Math.max(0.5f, Math.min(1.75f, rate))'), 'speakWithRate must clamp rate to [0.5f, 1.75f]');

  const apkgJava = fs.readFileSync(path.join(SRC, 'ApkgBuilder.java'), 'utf8');
  assert(!apkgJava.includes("href='plecoapi://x-callback-url/s?q={{text:TargetWord}}'"),
    'cTmpl afmt must not interpolate raw TargetWord into single-quoted href');
  assert(apkgJava.includes("id='dm-pleco'") && apkgJava.includes('encodeURIComponent(tw.split(/\\\\s+/)[0])'),
    'cTmpl afmt must build Pleco URL via JS encodeURIComponent');
});

test('Phase 1 v2-store.js: v3->v4 migration, memo cache, charMeta drift, ambient, O(N) dedup, scene rewrite merge/unmerge, sync & preflight', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mem = new Map();
  const ls = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: k => { mem.delete(k); }
  };

  const nowBase = 1735000000000;
  const seedCards = [
    {
      id: 'sc_exp',
      createdAt: nowBase,
      exported: true,
      meaning: 'Worried',
      hmm: 'Original cue',
      sentences: [{
        id: 's_1',
        plain: '先别着急！',
        pinyin: 'xiān bié zháo jí',
        pinyinHtml: '<span class="t1">xiān</span> <span class="t2">bié</span> <span class="t2">zháo</span> <span class="t2">jí</span>',
        targetWord: '着急',
        ankiCloze: '先别{{c1::着急}}！',
        maskedHtml: '先别<span class="blank">[ ___ ]</span>！',
        revealHtml: '先别<span class="cloze-mark">着急</span>！',
        hint: ''
      }]
    },
    {
      id: 'sc_typo',
      createdAt: nowBase + 1000,
      exported: false,
      meaning: 'Typo scene',
      sentences: [{
        id: 's_2',
        plain: '他很着及。',
        pinyin: 'tā hěn zhe jí',
        targetWord: '着及',
        ankiCloze: '他很{{c1::着及}}。',
        maskedHtml: '他很<span class="blank">[ ___ ]</span>。',
        revealHtml: '他很<span class="cloze-mark">着及</span>。',
        hint: ''
      }]
    },
    {
      id: 'sc_amb',
      createdAt: nowBase + 2000,
      exported: false,
      meaning: 'Purpose scene',
      sentences: [{
        id: 's_3',
        plain: '此目的是学习，别着急。',
        pinyin: 'cǐ mù dì shì xué xí bié zháo jí',
        targetWord: '学习',
        ankiCloze: '此目的是{{c1::学习}}，别着急。',
        maskedHtml: '此目的是<span class="blank">[ ___ ]</span>，别着急。',
        revealHtml: '此目的是<span class="cloze-mark">学习</span>，别着急。',
        hint: ''
      }]
    },
    {
      id: 'sc_de',
      createdAt: nowBase + 3000,
      exported: false,
      meaning: 'Particle scene',
      sentences: [{
        id: 's_4',
        plain: '这是的。',
        pinyin: 'zhè shì de',
        targetWord: '的',
        ankiCloze: '这是{{c1::的}}。',
        hint: ''
      }]
    }
  ];
  ls.setItem('dragonmine_cards_v1', JSON.stringify(seedCards));
  // Legacy v3 metadata (no charMeta, hmmCast, dismissedDupPairs, lastExportedAt)
  ls.setItem('dragonmine_meta_v2', JSON.stringify({
    schemaVersion: 3,
    sceneMeta: { sc_exp: { title: 'Worried', notes: '', archived: false, localOnly: false, updatedAt: nowBase + 10 } },
    wordMeta: { 着急: { headword: '着急', pinyin: '', meaning: '', notes: 'keep note', status: 'learning', aliases: [], mergedSnapshots: {}, createdAt: nowBase, updatedAt: nowBase } },
    collections: [],
    activity: []
  }));

  const dict = { 着: 'zhe', 急: 'jí', 及: 'jí', 先: 'xiān', 别: 'bié', 他: 'tā', 很: 'hěn', 我: 'wǒ', 的: 'de', 目: 'mù', 是: 'shì', 学: 'xué', 习: 'xí', 这: 'zhè' };
  function mockSeg(text) {
    const out = [];
    const tokens = ['着急', '着及', '目的', '学习', '先别'];
    let i = 0;
    while (i < text.length) {
      let hit = '';
      for (const tk of tokens) {
        if (text.startsWith(tk, i)) { hit = tk; break; }
      }
      if (hit) { out.push({ text: hit, py: '', isHz: true }); i += hit.length; continue; }
      const ch = text[i];
      out.push({ text: ch, py: dict[ch] || '', isHz: /[\u4e00-\u9fff]/.test(ch) });
      i++;
    }
    return out;
  }

  const sandbox = {
    window: null,
    localStorage: ls,
    document: { getElementById: () => null },
    console,
    Date,
    PINYIN_CHARS: dict,
    segmentChinese: mockSeg,
    loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
    saveCards: c => { ls.setItem('dragonmine_cards_v1', JSON.stringify(c)); return true; },
    autoPinyin: txt => Array.from(txt || '').filter(c => dict[c]).map(c => dict[c]).join(' '),
    colorPinyinHtml: (py, set) => String(py || '').split(/\s+/).filter(Boolean).map((w, i) => '<span class="t1' + (set && set.has(i) ? ' py-cloze' : '') + '">' + w + '</span>').join(' '),
    escHtml: s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    toast: () => {},
    freshId: () => 'id_' + Math.random().toString(36).slice(2, 8)
  };
  sandbox.window = sandbox;
  vm.runInNewContext(storeSrc, sandbox, { filename: 'v2-store.js' });
  const DM2 = sandbox.DM2;

  // 1. v3 -> v5 migration seeds lastExportedAt on exported scene and initializes readerPrefs without losing prior fields
  const mig = DM2.migrateToV2();
  assert.strictEqual(mig.schemaVersion, 5);
  assert.strictEqual(mig.sceneMeta.sc_exp.lastExportedAt, nowBase + 10);
  assert.strictEqual(mig.wordMeta['着急'].notes, 'keep note');
  assert(mig.charMeta && typeof mig.charMeta === 'object');
  assert(mig.hmmCast && typeof mig.hmmCast === 'object');
  assert(Array.isArray(mig.dismissedDupPairs));

  // 2. Segmented ambient encounters: 着急 found in sc_amb (not clozed there); 的 does NOT match 目的 in sc_amb
  const words1 = DM2.getWordsIndex();
  const wZhaoji = words1.find(w => w.headword === '着急');
  const wDe = words1.find(w => w.headword === '的');
  assert(wZhaoji && wZhaoji.ambientCount === 1 && wZhaoji.ambientSentences[0].sceneId === 'sc_amb', 'Expected ambient sighting for 着急 in sc_amb');
  assert(wDe && wDe.ambientCount === 0, 'Token 的 must NOT match inside segmented word 目的');

  // 3. charMeta.lexiconUpdatedAt precision & drift detection
  DM2.setCharMeta('着', { status: 'familiar', notes: 'private note' });
  assert.strictEqual(DM2.getLexiconDriftForWord('着急').count, 0, 'Status/notes edit must not trigger Anki drift');
  DM2.setCharMeta('着', { keyword: 'catch/feel', hmm: { actor: 'Alex', set: 'Cafe' } });
  const driftAfterChar = DM2.getLexiconDriftForWord('着急');
  assert.strictEqual(driftAfterChar.count, 1, 'Keyword/HMM edit should trigger Anki drift for sc_exp');
  assert.strictEqual(driftAfterChar.dirtySceneIds[0], 'sc_exp');

  // 4. getCharIndex returns shared-char word graph & reading priority
  const chars = DM2.getCharIndex();
  const cZhao = chars.find(c => c.char === '着');
  assert(cZhao && cZhao.hasHmm === true && cZhao.wordCount >= 2, 'Character 着 should link 着急 and 着及 with hasHmm=true');

  // 5. Memoized cache invalidates cleanly on notifyCardsChanged
  const cachedLen = DM2.getWordsIndex().length;
  const rawC = JSON.parse(ls.getItem('dragonmine_cards_v1'));
  rawC.push({ id: 'sc_new', createdAt: nowBase + 9000, exported: false, meaning: 'Tea', sentences: [{ id: 's_new', plain: '喝茶', targetWord: '喝茶', ankiCloze: '{{c1::喝茶}}' }] });
  ls.setItem('dragonmine_cards_v1', JSON.stringify(rawC));
  DM2.notifyCardsChanged();
  assert.strictEqual(DM2.getWordsIndex().length, cachedLen + 1, 'notifyCardsChanged must invalidate memo cache');

  // 6. O(N) duplicate detection + dismiss + typo vs homophone + 500-word perf
  const dups = DM2.detectWordDuplicates(DM2.getWordsIndex());
  const zPair = (dups.byWord.get('着急') || []).find(d => d.word === '着及');
  assert(zPair && zPair.kind === 'typo', 'Expected 着急/着及 duplicate tagged typo');
  assert(DM2.dismissDuplicatePair('着及', '着急'));
  const dupsAfterDismiss = DM2.detectWordDuplicates(DM2.getWordsIndex());
  assert(!(dupsAfterDismiss.byWord.get('着急') || []).some(d => d.word === '着及'), 'Dismissed pair must be hidden');
  assert(DM2.undismissDuplicatePair('着急', '着及'));

  const synth = [];
  for (let i = 0; i < 500; i++) {
    synth.push({
      headword: '词' + i,
      pinyin: 'ci ' + i,
      pinyinPlain: 'ci' + i,
      pinyinSearch: DM2.normalizePinyinSearch('ci ' + i)
    });
  }
  const t0 = Date.now();
  DM2.detectWordDuplicates(synth);
  assert(Date.now() - t0 < 1500, 'O(N) detectWordDuplicates should handle 500 words swiftly');

  // 7. Homophone tagging
  const hDups = DM2.detectWordDuplicates([
    { headword: '公式', pinyin: 'gōng shì', pinyinPlain: 'gongshi', pinyinSearch: DM2.normalizePinyinSearch('gōng shì') },
    { headword: '攻势', pinyin: 'gōng shì', pinyinPlain: 'gongshi', pinyinSearch: DM2.normalizePinyinSearch('gōng shì') }
  ]);
  assert((hDups.byWord.get('公式') || []).some(d => d.word === '攻势' && d.kind === 'homophone'), 'Expected homophone kind tag');

  // 8. Reversible mergeWords(..., { rewriteScenes: true }) + lastExportedAt non-conflict + real conflict check
  const mRes = DM2.mergeWords('着急', '着及', { rewriteScenes: true });
  assert.strictEqual(mRes.ok, true);
  assert.strictEqual(mRes.rewrittenCount, 1);
  let afterMerge = JSON.parse(ls.getItem('dragonmine_cards_v1'));
  const rwCard = afterMerge.find(c => c.id === 'sc_typo');
  assert.strictEqual(rwCard.sentences[0].id, 's_2', 'Sentence ID must stay intact for v1 GUID');
  assert.strictEqual(rwCard.sentences[0].ankiCloze, '他很{{c1::着急}}。');
  // Patching only lastExportedAt must NOT bump updatedAt or trigger false unmerge conflict
  const beforeExportUpdated = DM2.getSceneMeta('sc_typo').updatedAt;
  DM2.setSceneMeta('sc_typo', { lastExportedAt: Date.now() + 5000 });
  assert.strictEqual(DM2.getSceneMeta('sc_typo').updatedAt, beforeExportUpdated, 'lastExportedAt-only patch must preserve updatedAt');
  const uResClean = DM2.unmergeWord('着急', '着及');
  assert.strictEqual(uResClean.ok, true);
  assert.strictEqual(uResClean.restoredCount, 1);
  assert.strictEqual(uResClean.conflictCount, 0);
  afterMerge = JSON.parse(ls.getItem('dragonmine_cards_v1'));
  assert.strictEqual(afterMerge.find(c => c.id === 'sc_typo').sentences[0].ankiCloze, '他很{{c1::着及}}。');

  // Conflict check: edit rewritten sentence after merge -> unmerge skips overwriting it
  assert.strictEqual(DM2.mergeWords('着急', '着及', { rewriteScenes: true }).rewrittenCount, 1);
  const edited = JSON.parse(ls.getItem('dragonmine_cards_v1'));
  edited.find(c => c.id === 'sc_typo').sentences[0].ankiCloze = '他真的{{c1::着急}}！';
  ls.setItem('dragonmine_cards_v1', JSON.stringify(edited));
  DM2.notifyCardsChanged();
  const uResConflict = DM2.unmergeWord('着急', '着及');
  assert.strictEqual(uResConflict.conflictCount, 1);
  assert.strictEqual(uResConflict.restoredCount, 0);
  assert.strictEqual(JSON.parse(ls.getItem('dragonmine_cards_v1')).find(c => c.id === 'sc_typo').sentences[0].ankiCloze, '他真的{{c1::着急}}！');

  // 9. Non-mutating enrichCardsForAnkiExport + queueLexiconReExport + getLexiconPhraseMap + v4 importMeta round-trip
  DM2.setWordMeta('着急', { pinyin: 'zháo jí', meaning: 'anxious; worried' });
  const lexPhrases = DM2.getLexiconPhraseMap();
  assert(lexPhrases.has('着急') && lexPhrases.get('着急') === 'zháo jí', 'getLexiconPhraseMap must map 着急 -> zháo jí');
  const rawScExp = JSON.parse(ls.getItem('dragonmine_cards_v1')).filter(c => c.id === 'sc_exp');
  const origHint = rawScExp[0].sentences[0].hint;
  const enriched = DM2.enrichCardsForAnkiExport(rawScExp, { syncLexicon: true });
  assert.strictEqual(rawScExp[0].sentences[0].hint, origHint, 'enrichCardsForAnkiExport must not mutate input cards');
  assert.strictEqual(enriched[0].sentences[0].hint, 'anxious; worried');
  assert(enriched[0].sentences[0].pinyinHtml.includes('py-cloze'), 'Spliced pinyinHtml must highlight clozed span');
  assert(!/<(?!\/?span\b|br\b)/i.test(enriched[0].sentences[0].pinyinHtml), 'pinyinHtml must stay SAFE_TAG clean');
  assert(enriched[0].hmm.includes('着: catch/feel'), 'charMeta HMM cue must be appended to cloned hmm');
  assert.strictEqual(DM2.queueLexiconReExport(['sc_exp']), 1);
  assert.strictEqual(JSON.parse(ls.getItem('dragonmine_cards_v1')).find(c => c.id === 'sc_exp').exported, false);

  const exportedMeta = DM2.exportMeta();
  assert.strictEqual(exportedMeta.schemaVersion, 5);
  assert.strictEqual(exportedMeta.charMeta['着'].keyword, 'catch/feel');
  ls.removeItem('dragonmine_meta_v2');
  DM2.notifyCardsChanged();
  assert.strictEqual(DM2.importMeta(exportedMeta), true);
  assert.strictEqual(DM2.getCharMeta('着').keyword, 'catch/feel');

  // 10. extractClozeOrdinals & validateExportCards
  const norm = v => JSON.parse(JSON.stringify(v));
  assert.deepStrictEqual(norm(DM2.extractClozeOrdinals('{{c1::   }} {{c2:: ::hint}} {{c3::茶}}')), [2]);
  const vRes = DM2.validateExportCards([
    { id: 'sc_ok', meaning: 'OK', sentences: [{ id: 's1', plain: '喝茶', ankiCloze: '喝{{c1::茶}}' }] },
    { id: 'sc_bad', meaning: 'Bad', sentences: [{ id: 's2', plain: '空', ankiCloze: '{{c1::   }}' }] }
  ], 'separate', 100);
  assert.strictEqual(vRes.ok, false);
  assert.strictEqual(vRes.validCards.length, 1);
  assert.deepStrictEqual(norm(vRes.invalidSceneIds), ['sc_bad']);
  assert.strictEqual(DM2.validateExportCards([], 'separate', 34000000).ok, false);
});

test('Phase 1 DM2Words.parseGlossText handles Pleco, TSV, multiline, dash, and plain gloss formats', () => {
  const wordsSrc = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');
  const sandbox = { window: null, DM2: { escAttr: s => String(s || '') }, document: { getElementById: () => null } };
  sandbox.window = sandbox;
  vm.runInNewContext(wordsSrc, sandbox, { filename: 'v2-words.js' });
  const parse = (t, h) => JSON.parse(JSON.stringify(sandbox.DM2Words.parseGlossText(t, h)));
  assert.deepStrictEqual(parse('着急 [zháo jí] anxious; worried', '着急'), { pinyin: 'zháo jí', meaning: 'anxious; worried' });
  assert.deepStrictEqual(parse('着急\tzháo jí\tfeel anxious', '着急'), { pinyin: 'zháo jí', meaning: 'feel anxious' });
  assert.deepStrictEqual(parse('着急\nzháo jí\nto rush\nto worry', '着急'), { pinyin: 'zháo jí', meaning: 'to rush; to worry' });
  assert.deepStrictEqual(parse('zháo jí — anxious', '着急'), { pinyin: 'zháo jí', meaning: 'anxious' });
  assert.deepStrictEqual(parse('worried and rushed', '着急'), { pinyin: '', meaning: 'worried and rushed' });
});

test('Milestone A: DMBatch LLM-resilient Reading Pack & Batch Paste parser', () => {
  const batchSrc = fs.readFileSync(path.join(WWW, 'dm-batch.js'), 'utf8');
  const sb = { window: null, globalThis: null, Set, RegExp, Object, Array, String, Number, Math };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(batchSrc, sb, { filename: 'dm-batch.js' });
  const DMBatch = sb.DMBatch;
  const norm = v => JSON.parse(JSON.stringify(v));

  assert.strictEqual(DMBatch.MAX_READING_LINES, 12);
  assert.strictEqual(DMBatch.MAX_BATCH_ROWS, 100);

  // Numbering, bullets, circled digits, checkboxes, nested prefixes, and safe preservation
  assert.strictEqual(DMBatch.cleanLinePrefix('1. 第一句'), '第一句');
  assert.strictEqual(DMBatch.cleanLinePrefix('1) 第二句'), '第二句');
  assert.strictEqual(DMBatch.cleanLinePrefix('1、第三句'), '第三句');
  assert.strictEqual(DMBatch.cleanLinePrefix('1．第四句'), '第四句');
  assert.strictEqual(DMBatch.cleanLinePrefix('1: 第五句'), '第五句');
  assert.strictEqual(DMBatch.cleanLinePrefix('① 圆圈一'), '圆圈一');
  assert.strictEqual(DMBatch.cleanLinePrefix('⑩ 圆圈十'), '圆圈十');
  assert.strictEqual(DMBatch.cleanLinePrefix('- 短横'), '短横');
  assert.strictEqual(DMBatch.cleanLinePrefix('* 星号'), '星号');
  assert.strictEqual(DMBatch.cleanLinePrefix('• 圆点'), '圆点');
  assert.strictEqual(DMBatch.cleanLinePrefix('· 中点'), '中点');
  assert.strictEqual(DMBatch.cleanLinePrefix('+ 加号'), '加号');
  assert.strictEqual(DMBatch.cleanLinePrefix('[ ] 未完成'), '未完成');
  assert.strictEqual(DMBatch.cleanLinePrefix('[x] 已完成'), '已完成');
  assert.strictEqual(DMBatch.cleanLinePrefix('[X] 大写'), '大写');
  assert.strictEqual(DMBatch.cleanLinePrefix('- 1. 嵌套'), '嵌套');
  assert.strictEqual(DMBatch.cleanLinePrefix('1.5 万'), '1.5 万', 'decimal number must not be stripped');
  assert.strictEqual(DMBatch.cleanLinePrefix('12:30 出发'), '12:30 出发', 'clock time must not be stripped');
  assert.strictEqual(DMBatch.cleanLinePrefix('一天'), '一天', 'Chinese numeral must not be stripped');
  assert.strictEqual(DMBatch.cleanLinePrefix('三个人'), '三个人', 'Chinese numeral must not be stripped');
  assert.strictEqual(DMBatch.cleanLinePrefix('- '), '-', 'bare prefix must not vanish');

  // Balanced markdown stripping preserving identifiers & unbalanced markers
  assert.strictEqual(DMBatch.stripMarkdownInline('**粗体**'), '粗体');
  assert.strictEqual(DMBatch.stripMarkdownInline('__下划线__'), '下划线');
  assert.strictEqual(DMBatch.stripMarkdownInline('他__着急__了'), '他着急了');
  assert.strictEqual(DMBatch.stripMarkdownInline('`代码`'), '代码');
  assert.strictEqual(DMBatch.stripMarkdownInline('**`你好`**'), '你好');
  assert.strictEqual(DMBatch.stripMarkdownInline('foo_bar_baz'), 'foo_bar_baz');
  assert.strictEqual(DMBatch.stripMarkdownInline('my__var__name'), 'my__var__name');
  assert.strictEqual(DMBatch.stripMarkdownInline('**unbalanced'), '**unbalanced');

  // buildSpeakingCloze: 0 / 1 / multi match + sanitization
  const cZero = DMBatch.buildSpeakingCloze('今天天气真好。', '着急', 'anxious');
  assert.strictEqual(cZero.ok, false);
  assert.strictEqual(cZero.matchedCount, 0);
  const cOne = DMBatch.buildSpeakingCloze('先别着急，慢慢来。', '着急', 'anxious {very}::now\u001f!');
  assert.strictEqual(cOne.ok, true);
  assert.strictEqual(cOne.matchedCount, 1);
  assert.strictEqual(cOne.ankiCloze, '先别{{c1::着急::anxious very:now !}}，慢慢来。');
  assert.strictEqual(cOne.warning, '');
  const cNoHint = DMBatch.buildSpeakingCloze('别着急。', '着急', '');
  assert.strictEqual(cNoHint.ok, true);
  assert.strictEqual(cNoHint.ankiCloze, '别{{c1::着急}}。');
  const cMulti = DMBatch.buildSpeakingCloze('着急也没用，别着急。', '着急', 'worry');
  assert.strictEqual(cMulti.ok, true);
  assert.strictEqual(cMulti.matchedCount, 2);
  assert.strictEqual(cMulti.ankiCloze, '{{c1::着急::worry}}也没用，别着急。');
  assert(cMulti.warning.includes('2 times'), 'multi-match must warn');

  // parseReadingPack: nested markdown/prefix, dedupe, cross-realm Set, nonHanzi, >12 truncation
  const rpLines = [
    '',
    '- **1. 今天去北京。**',
    '• 明天去上海。',
    '---',
    '-',
    '1) 今天去北京。', // duplicate in paste
    '① 12:30 一天就过去了。',
    'Hello only English',
    '4、第四句测试。',
    '5．第五句测试。',
    '6: 第六句测试。',
    '7. 第七句测试。',
    '8. 第八句测试。',
    '9. 第九句测试。',
    '10. 第十句测试。',
    '11. 第十一句测试。',
    '12. 第十二句测试。',
    '13. 第十三句超出。',
    '14. 第十四句超出。'
  ].join('\n');
  const rp = norm(DMBatch.parseReadingPack(rpLines, {
    targetWord: '测试',
    meaning: 'test',
    emitListening: true,
    studied: false,
    existingPlains: new Set(['明天去上海。']) // host-realm Set into VM
  }));
  assert.strictEqual(rp.lines.length, 12);
  assert.strictEqual(rp.lines[0], '今天去北京。');
  assert.strictEqual(rp.lines[2], '12:30 一天就过去了。');
  assert.strictEqual(rp.duplicatesInPaste, 1);
  assert.strictEqual(rp.alreadyInLibrary, 1, 'cross-realm Set must flag alreadyInLibrary');
  assert.deepStrictEqual(rp.nonHanziLines, [3]);
  assert.strictEqual(rp.overflowCount, 3);
  assert(rp.warnings.some(w => w.includes('Kept first 12 of 15 lines')), 'overflow warning required');
  assert.strictEqual(rp.cardPreview.readingCount, 1);
  assert.strictEqual(rp.cardPreview.listeningCount, 12);
  assert.strictEqual(rp.cardPreview.sourceType, 'ai', 'Reading Pack defaults to ai');
  assert.strictEqual(rp.cardPreview.studied, false);
  assert.deepStrictEqual(rp.cardPreview.targetDecks, ['reading', 'listening']);

  // parseBatchRows: full-width pipes, table outer pipes, separator row, pipes in hints, dupes, AI block
  const bpText = [
    '',
    '| 句子 | 目标词 | 提示 |',
    '| --- | :---: | --- |',
    '- **1. 他很着急。** ｜ 着急 ｜ **anxious | worried**',
    '  2) 明天去北京。 | 北京 | Beijing',
    '• 她也很着急。 | 着急 | anxious',
    '  1. 他很着急。 | 着急 | duplicate row',
    '| Pure English | word | hint |',
    'foo_bar_baz 的用法 | 用法 | usage | note'
  ].join('\n');
  // Note row 0 ('句子 | 目标词 | 提示') is a non-separator text row; verify separator row skipped & real rows parsed
  const bpNative = norm(DMBatch.parseBatchRows(bpText, {
    sourceType: 'native',
    targetListening: true,
    targetSpeaking: true,
    studied: false,
    existingPlains: new Set(['明天去北京。'])
  }));
  assert.strictEqual(bpNative.skippedBlanks, 1);
  assert.strictEqual(bpNative.skippedSeparators, 1);
  assert.strictEqual(bpNative.duplicatesInPaste, 1);
  const rMain = bpNative.rows.find(r => r.sentence === '他很着急。' && !r.duplicateInPaste);
  assert(rMain, 'expected cleaned full-width-pipe row');
  assert.strictEqual(rMain.targetWord, '着急');
  assert.strictEqual(rMain.hint, 'anxious | worried', 'pipes inside hints must be preserved');
  assert.strictEqual(rMain.canListen, true);
  assert.strictEqual(rMain.canSpeak, true);
  assert.strictEqual(rMain.ankiCloze, '他很{{c1::着急::anxious | worried}}。');
  const rLib = bpNative.rows.find(r => r.sentence === '明天去北京。');
  assert.strictEqual(rLib.alreadyInLibrary, true, 'cross-realm Set must flag alreadyInLibrary in batch rows');
  const rDup = bpNative.rows.find(r => r.duplicateInPaste);
  assert(rDup, 'duplicate row must remain in preview rows');
  assert.strictEqual(rDup.canListen, false);
  assert.strictEqual(rDup.canSpeak, false);
  const rNonHz = bpNative.rows.find(r => r.sentence === 'Pure English');
  assert.strictEqual(rNonHz.nonHanzi, true);
  const rSnake = bpNative.rows.find(r => r.sentence === 'foo_bar_baz 的用法');
  assert(rSnake, 'snake_case must stay intact');
  assert.strictEqual(rSnake.hint, 'usage | note');

  // sourceType: 'ai' blocks Speaking on EVERY row
  const bpAi = norm(DMBatch.parseBatchRows(bpText, {
    sourceType: 'ai',
    targetListening: true,
    targetSpeaking: true
  }));
  assert.strictEqual(bpAi.speakingCount, 0);
  assert.strictEqual(bpAi.aiBlockedCount, bpAi.rows.length);
  assert(bpAi.rows.every(r => r.canSpeak === false && r.aiBlockedSpeaking === true && r.ankiCloze === ''));
  assert(bpAi.warnings.some(w => w.includes('3. Chinese Speaking')));
  const bpAiSpeakOnly = norm(DMBatch.parseBatchRows('他很着急。 | 着急 | anxious', {
    sourceType: 'ai',
    targetListening: false,
    targetSpeaking: true
  }));
  assert(bpAiSpeakOnly.errors.some(e => e.includes('3. Chinese Speaking')), 'AI + Speaking-only must produce error');
});

test('Milestone A: DM2 provenance, per-deck export state, 12-slot draft, Reading Pack word index & re-export', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const mem = new Map();
  let setItemCalls = 0;
  let metaSetCalls = 0;
  const ls = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => { setItemCalls++; if (k === 'dragonmine_meta_v2') metaSetCalls++; mem.set(k, String(v)); },
    removeItem: k => { mem.delete(k); }
  };
  let draftState = { sentenceSlots: [], currentImageData: '', currentBackImageData: '' };
  const nowBase = 1736000000000;
  const seedCards = [
    {
      id: 'rp_1',
      createdAt: nowBase,
      exported: false,
      exportedDecks: { reading: 1000, listening: 0, speaking: 0 },
      sourceType: 'ai',
      targetWord: '忍不住',
      studied: true,
      targetDecks: ['reading', 'listening'],
      meaning: "can't help it",
      hmm: '',
      sentences: [1, 2, 3, 4, 5, 6].map(i => ({
        id: 'rp_s' + i,
        plain: '我忍不住笑了第' + i + '次。',
        targetWord: '',
        ankiCloze: '',
        pinyin: '',
        pinyinHtml: '',
        hint: ''
      }))
    },
    {
      id: 'sp_native',
      createdAt: nowBase + 1000,
      exported: false,
      exportedDecks: { reading: 0, listening: 0, speaking: 0 },
      sourceType: 'native',
      studied: false,
      targetDecks: ['speaking'],
      meaning: 'Native line',
      hmm: '',
      sentences: [{ id: 'sp_s1', plain: '他很着急。', targetWord: '着急', ankiCloze: '他很{{c1::着急}}。', hint: 'anxious' }]
    },
    {
      id: 'sp_ai_block',
      createdAt: nowBase + 2000,
      exported: false,
      exportedDecks: { reading: 0, listening: 0, speaking: 0 },
      sourceType: 'ai',
      studied: true,
      targetDecks: ['speaking'],
      meaning: 'Bad AI speaking',
      hmm: '',
      sentences: [{ id: 'sa_s1', plain: 'AI句子着急。', targetWord: '着急', ankiCloze: 'AI句子{{c1::着急}}。', hint: 'anxious' }]
    }
  ];
  mem.set('dragonmine_cards_v1', JSON.stringify(seedCards));

  const sandbox = {
    window: null,
    localStorage: ls,
    document: { getElementById: () => null },
    Date, Math, JSON, RegExp, Object, Array, String, Number, Set, Map,
    _setMineDraftVars: v => {
      if (v.sentenceSlots) draftState.sentenceSlots = v.sentenceSlots;
      if (v.currentImageData !== undefined) draftState.currentImageData = v.currentImageData;
      if (v.currentBackImageData !== undefined) draftState.currentBackImageData = v.currentBackImageData;
    },
    loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
    saveCards: next => { ls.setItem('dragonmine_cards_v1', JSON.stringify(next)); return true; }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(storeSrc, sandbox, { filename: 'v2-store.js' });
  const DM2 = sandbox.DM2;
  const norm = v => JSON.parse(JSON.stringify(v));

  assert.strictEqual(DM2.MAX_SCENE_LINES, 12);
  assert.deepStrictEqual(norm(DM2.VALID_DECKS), ['reading', 'listening', 'speaking', 'legacy']);
  assert.deepStrictEqual(norm(DM2.EVILDEA_DECKS), ['reading', 'listening', 'speaking']);

  // Fail-closed source provenance & studied
  assert.strictEqual(DM2.getEffectiveSourceType({ sourceType: 'ai' }, { sourceType: 'native' }), 'ai');
  assert.strictEqual(DM2.getEffectiveSourceType({ sourceType: 'native' }, { sourceType: ' AI ' }), 'ai');
  assert.strictEqual(DM2.getEffectiveSourceType({ sourceType: 'native' }, { sourceType: 'native' }), 'native');
  assert.strictEqual(DM2.getEffectiveSourceType({}, {}), 'native');
  assert.strictEqual(DM2.isCardStudied({}), true);
  assert.strictEqual(DM2.isCardStudied({ studied: true }), true);
  assert.strictEqual(DM2.isCardStudied({ studied: false }), false);

  // cardNeedsCloze, cardAllowsDeck, isCardExportedForDeck, isCardFullyExportedForTargets
  assert.strictEqual(DM2.cardNeedsCloze({ id: 'rp_1', targetDecks: ['reading', 'listening'] }), false);
  assert.strictEqual(DM2.cardNeedsCloze({ id: 'x', targetDecks: ['speaking'] }), true);
  assert.strictEqual(DM2.cardNeedsCloze({ id: 'x', targetDecks: ['legacy'] }), true);
  assert.strictEqual(DM2.cardNeedsCloze({ id: 'x' }), true);
  assert.strictEqual(DM2.cardNeedsCloze({ id: 'x', localOnly: true }), false);
  assert.strictEqual(DM2.cardAllowsDeck({ targetDecks: ['reading', 'listening'] }, 'speaking'), false);
  assert.strictEqual(DM2.cardAllowsDeck({ targetDecks: ['reading', 'listening'] }, 'reading'), true);
  assert.strictEqual(DM2.isCardExportedForDeck(seedCards[0], 'reading'), true);
  assert.strictEqual(DM2.isCardExportedForDeck(seedCards[0], 'listening'), false);
  assert.strictEqual(DM2.isCardFullyExportedForTargets(seedCards[0], ['reading']), false, 'partial Evildea export must stay false');
  assert.strictEqual(DM2.isCardFullyExportedForTargets({ exported: false, exportedDecks: { reading: 100, listening: 0, speaking: 0 } }, ['reading']), false, 'untagged partial Evildea export must stay false');
  assert.strictEqual(DM2.isCardFullyExportedForTargets({ exported: false, targetDecks: ['reading', 'listening'], exportedDecks: { reading: 100, listening: 200, speaking: 0 } }), true);
  assert.strictEqual(DM2.isCardFullyExportedForTargets({ exported: false, targetDecks: ['reading', 'legacy'], exportedDecks: { reading: 100, listening: 0, speaking: 0 } }), false);

  // restoreMineDraft preserves all 12 slots (and caps >12 at 12)
  const slots14 = Array.from({ length: 14 }, (_, i) => ({ text: 'Line ' + (i + 1) }));
  ls.setItem('dragonmine_draft_v2', JSON.stringify({ slots: slots14, meaning: 'm' }));
  assert.strictEqual(DM2.restoreMineDraft(), true);
  assert.strictEqual(draftState.sentenceSlots.length, 12);
  assert.strictEqual(draftState.sentenceSlots[11].text, 'Line 12');

  // getWordsIndex indexes Reading Pack card.targetWord ONCE (not 6x, zero ambient double-count)
  const words = DM2.getWordsIndex();
  const rpWord = words.find(w => w.headword === '忍不住');
  assert(rpWord, 'Reading Pack card.targetWord must be indexed without cloze');
  assert.strictEqual(rpWord.encounterCount, 1, 'Reading Pack targetWord must count once, not N times');
  assert.strictEqual(rpWord.relatedSentences.length, 6, 'all 6 Reading Pack lines must link to targetWord');
  assert.strictEqual(rpWord.ambientCount || 0, 0, 'Reading Pack lines must not double-count as ambient');

  // getLexiconDriftForWord detects exportedDecks drift when exported === false
  DM2.setWordMeta('忍不住', { pinyin: 'rěn bu zhù', meaning: "can't help doing sth" });
  const drift = DM2.getLexiconDriftForWord('忍不住');
  assert.deepStrictEqual(norm(drift.dirtySceneIds), ['rp_1']);

  // enrichCardsForAnkiExport preserves sourceType 'ai' and additive fields verbatim
  const enriched = DM2.enrichCardsForAnkiExport(seedCards, { syncLexicon: true });
  const enRp = enriched.find(c => c.id === 'rp_1');
  assert.strictEqual(enRp.sourceType, 'ai');
  assert.strictEqual(enRp.targetWord, '忍不住');
  assert.strictEqual(enRp.studied, true);
  assert.deepStrictEqual(norm(enRp.targetDecks), ['reading', 'listening']);
  assert.strictEqual(enRp.exportedDecks.reading, 1000);
  assert.strictEqual(seedCards[0].sentences[0].hint, '', 'must not mutate input card');

  // validateExportCards: legacy untouched + Evildea ai_speaking block vs mixed skip
  const legVal = DM2.validateExportCards([{ id: 'rp_1', sentences: [{ id: 's1', plain: '无空', ankiCloze: '' }] }], 'separate', 100);
  assert.strictEqual(legVal.ok, false, 'legacy validation must remain strict');
  assert.strictEqual(legVal.eligibleByDeck, undefined, 'legacy return shape must stay untouched');
  const evBlock = DM2.validateExportCards([seedCards[2]], 'separate', 100, ['speaking']);
  assert.strictEqual(evBlock.ok, false);
  assert(evBlock.issues.some(i => i.severity === 'block' && i.code === 'ai_speaking'));
  const mixedAiNoTarget = {
    id: 'mix_ai',
    sourceType: 'ai',
    meaning: 'Mixed AI',
    sentences: [{ id: 'm1', plain: '混合AI。', ankiCloze: '混合{{c1::AI}}。' }]
  };
  const evMixed = DM2.validateExportCards([seedCards[0], mixedAiNoTarget], 'separate', 100, ['reading', 'listening', 'speaking']);
  assert.strictEqual(evMixed.ok, true, 'mixed export without explicit Speaking target must warn & skip AI from Speaking');
  assert(evMixed.eligibleByDeck.reading.includes('rp_1'));
  assert(evMixed.eligibleByDeck.listening.includes('rp_1'));
  assert(!evMixed.eligibleByDeck.speaking.includes('mix_ai'));
  assert(evMixed.warnings.some(w => w.code === 'ai_speaking'));

  // getStagedDeckCounts separates ready, aiBlocked, unstudied
  const stCounts = DM2.getStagedDeckCounts(null, true);
  assert.strictEqual(stCounts.listening.ready, 1);
  assert.strictEqual(stCounts.reading.ready, 0); // rp_1 already exported for reading
  assert.strictEqual(stCounts.speaking.unstudied, 1); // sp_native
  assert.strictEqual(stCounts.speaking.aiBlocked, 1); // sp_ai_block

  // setScenesLastExportedAt batches multiple scenes into ONE saveMeta transaction
  metaSetCalls = 0;
  assert.strictEqual(DM2.setScenesLastExportedAt({ rp_1: 5000, sp_native: 6000 }), true);
  assert.strictEqual(metaSetCalls, 1, 'setScenesLastExportedAt must perform a single meta write');
  assert.strictEqual(DM2.getSceneMeta('rp_1').lastExportedAt, 5000);
  assert.strictEqual(DM2.getSceneMeta('sp_native').lastExportedAt, 6000);

  // queueLexiconReExport clears exportedDecks
  assert.strictEqual(DM2.queueLexiconReExport(['rp_1']), 1);
  const afterQueue = JSON.parse(ls.getItem('dragonmine_cards_v1')).find(c => c.id === 'rp_1');
  assert.strictEqual(afterQueue.exported, false);
  assert.deepStrictEqual(afterQueue.exportedDecks, { reading: 0, listening: 0, speaking: 0 });
  assert.strictEqual(DM2.getSceneMeta('rp_1').lastExportedAt, 0);
});

test('Milestone A: index.html parseBackupPayload round-trip & strict additive validation', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const m1 = html.match(/function cleanCardMarkup\(v\) \{[\s\S]*?\n\}/);
  const m2 = html.match(/function parseBackupPayload\(data\) \{[\s\S]*?\n\}/);
  const m3 = html.match(/function ensureSentenceIds\(cards\) \{[\s\S]*?\n\}/);
  assert(m1 && m2, 'parseBackupPayload extraction boundaries must stay intact');
  const sb = {
    escHtml: s => String(s || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])),
    ensureSentenceIds: m3 ? null : (c => c)
  };
  const code = (m3 ? m3[0] + '\n' : '') + m1[0] + '\n' + m2[0];
  vm.runInNewContext(code, sb, { filename: 'index-parse-backup.js' });
  const norm = v => JSON.parse(JSON.stringify(v));

  const validReadingCard = {
    id: 'rp_b1',
    createdAt: 1736000000000,
    exported: false,
    exportedDecks: { reading: 100, listening: 0, speaking: 200 },
    sourceType: 'ai',
    targetWord: '忍不住',
    studied: false,
    targetDecks: ['reading', 'listening'],
    meaning: "can't help it",
    sentences: [{ id: 's1', plain: '我忍不住笑了。', ankiCloze: '', sourceType: 'native' }]
  };
  const okV2 = sb.parseBackupPayload({ version: 2, cards: [validReadingCard] });
  assert.strictEqual(okV2.cards.length, 1);
  assert.deepStrictEqual(norm(okV2.cards[0].exportedDecks), { reading: 100, listening: 0, speaking: 200 });
  assert.strictEqual(okV2.cards[0].sourceType, 'ai');
  assert.strictEqual(okV2.cards[0].targetWord, '忍不住');
  assert.strictEqual(okV2.cards[0].studied, false);
  assert.deepStrictEqual(norm(okV2.cards[0].targetDecks), ['reading', 'listening']);
  assert.strictEqual(okV2.cards[0].sentences[0].sourceType, 'native');
  assert.strictEqual(okV2.cards[0].sentences[0].ankiCloze, '我忍不住笑了。');

  // Strict cloze enforcement kept for v1, untagged v2, speaking v2, and legacy v2
  assert.throws(() => sb.parseBackupPayload({ version: 1, cards: [validReadingCard] }), 'v1 must reject empty cloze');
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [{ id: 'u1', sentences: [{ id: 's1', plain: '你好', ankiCloze: '' }] }] }), 'v2 untagged must reject empty cloze');
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [{ id: 'sp1', targetDecks: ['speaking'], sentences: [{ id: 's1', plain: '你好', ankiCloze: '' }] }] }), 'v2 speaking must reject empty cloze');
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [{ id: 'lg1', targetDecks: ['legacy'], sentences: [{ id: 's1', plain: '你好', ankiCloze: '' }] }] }), 'v2 legacy must reject empty cloze');

  // exportedDecks strict rejection cases
  class CustomObj {}
  const protoEd = Object.defineProperty({}, '__proto__', { value: 1, enumerable: true });
  const badExportedDecks = [
    [1, 2],
    new Date(),
    new CustomObj(),
    protoEd,
    { reading: -1 },
    { reading: NaN },
    { reading: Infinity },
    { reading: '100' },
    { writing: 100 },
    Object.defineProperty({}, 'constructor', { value: 1, enumerable: true })
  ];
  for (const bad of badExportedDecks) {
    assert.throws(
      () => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { exportedDecks: bad })] }),
      'must reject invalid exportedDecks'
    );
  }

  // Additive field strict rejection cases
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { sourceType: 'llm' })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { targetWord: '字'.repeat(201) })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { targetWord: 'a\u001fb' })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { studied: 'false' })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { targetDecks: ['reading', 'reading'] })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { targetDecks: ['writing'] })] }));
  assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [Object.assign({}, validReadingCard, { sentences: [{ id: 's1', plain: '好', ankiCloze: '', sourceType: 'gpt' }] })] }));
});

test('Milestone A: sanitizeSettings & applySettingsToForm exportDecks persistence and null-DOM safety', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const mpMatch = html.match(/const DEFAULT_MINE_PREFS = \{[\s\S]*?\n\};\nfunction sanitizeMinePrefs\(raw\) \{[\s\S]*?\n\}/);
  const sMatch = html.match(/function sanitizeSettings\(raw\) \{[\s\S]*?\n\}/);
  const afMatch = html.match(/function applySettingsToForm\(s\) \{[\s\S]*?\n\}/);
  assert(mpMatch && sMatch && afMatch, 'settings extraction boundaries must stay intact');

  // Null-DOM safety
  const nullSb = { document: { getElementById: () => null } };
  vm.runInNewContext(mpMatch[0] + '\n' + sMatch[0] + '\n' + afMatch[0] + '\nthis._mp = DEFAULT_MINE_PREFS;', nullSb);
  assert(!Object.prototype.hasOwnProperty.call(nullSb._mp, 'exportDecks'), 'DEFAULT_MINE_PREFS must not contain exportDecks');
  const def = JSON.parse(JSON.stringify(nullSb.sanitizeSettings({})));
  assert.deepStrictEqual(def.exportDecks, { reading: false, listening: false, speaking: false, legacy: true });
  const custom = JSON.parse(JSON.stringify(nullSb.sanitizeSettings({
    exportDecks: { reading: true, listening: 'yes', speaking: true, legacy: false }
  })));
  assert.deepStrictEqual(custom.exportDecks, { reading: true, listening: false, speaking: true, legacy: false });
  assert.doesNotThrow(() => nullSb.applySettingsToForm(custom), 'applySettingsToForm must be null-DOM safe');

  // Populated DOM check
  const els = {
    exportDeckReadingChk: { checked: false },
    exportDeckListeningChk: { checked: false },
    exportDeckSpeakingChk: { checked: false },
    exportDeckLegacyChk: { checked: true }
  };
  const domSb = { document: { getElementById: id => els[id] || null } };
  vm.runInNewContext(mpMatch[0] + '\n' + sMatch[0] + '\n' + afMatch[0], domSb);
  domSb.applySettingsToForm(custom);
  assert.strictEqual(els.exportDeckReadingChk.checked, true);
  assert.strictEqual(els.exportDeckListeningChk.checked, false);
  assert.strictEqual(els.exportDeckSpeakingChk.checked, true);
  assert.strictEqual(els.exportDeckLegacyChk.checked, false);
});

test('Milestone A: ApkgBuilder.java Evildea 3-deck static invariants', () => {
  const apkgJava = fs.readFileSync(path.join(SRC, 'ApkgBuilder.java'), 'utf8');
  for (const tok of [
    '1734620001001L', '1734620002001L', '1734620003001L',
    '1734620001002L', '1734620001003L', '1734620001004L',
    '1734620002002L', '1734620002003L', '1734620002004L',
    '1734620004002L', '1734620004003L', '1734620004004L',
    'guid("reading",', 'guid("listening",', 'guid("speaking",',
    'DEFAULT_DCONF_JSON',
    'com.nara.dragonmine/'
  ]) {
    assert(apkgJava.includes(tok), `ApkgBuilder.java missing ${tok}`);
  }
  const multiIdx = apkgJava.indexOf('private static void insertMultiDeckCol(');
  assert(multiIdx > 0, 'insertMultiDeckCol must exist');
  const multiRegion = apkgJava.slice(multiIdx);
  assert(!/<script\b/i.test(multiRegion), 'Evildea models in insertMultiDeckCol must contain zero <script> tags');
  const spIdx = apkgJava.indexOf('private static void emitSpeakingCard(');
  const spEnd = apkgJava.indexOf('private static void ', spIdx + 10);
  const spRegion = apkgJava.slice(spIdx, spEnd > spIdx ? spEnd : undefined);
  assert(spRegion.includes('isAllowedSpeakingSource(rawCardSource)') && spRegion.includes('isAllowedSpeakingSource(rawSentSource)'), 'emitSpeakingCard must enforce fail-closed isAllowedSpeakingSource allowlist');
  assert(apkgJava.includes('static boolean isAllowedSpeakingSource(Object raw)') && apkgJava.includes('"native".equals(norm)'), 'isAllowedSpeakingSource must only allow empty or native string');
});

test('Milestone A fix wave 2: P1-A..P1-F & P2 hardening regressions', () => {
  const batchSrc = fs.readFileSync(path.join(WWW, 'dm-batch.js'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const apkgJava = fs.readFileSync(path.join(SRC, 'ApkgBuilder.java'), 'utf8');

  // Helper: load real DM2 into isolated VM
  function loadDM2(seedCards) {
    const mem = new Map();
    if (seedCards) mem.set('dragonmine_cards_v1', JSON.stringify(seedCards));
    const ls = {
      getItem: k => mem.has(k) ? mem.get(k) : null,
      setItem: (k, v) => { mem.set(k, String(v)); },
      removeItem: k => { mem.delete(k); }
    };
    const sb = {
      window: null,
      localStorage: ls,
      document: { getElementById: () => null },
      Date, Math, JSON, RegExp, Object, Array, String, Number, Set, Map,
      loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
      saveCards: next => { ls.setItem('dragonmine_cards_v1', JSON.stringify(next)); return true; }
    };
    sb.window = sb;
    vm.runInNewContext(storeSrc, sb, { filename: 'v2-store-fix2.js' });
    return { DM2: sb.DM2, ls, mem };
  }

  // P1-A: saveSdEditSentence & saveEditCardLine preserve sentence-level sourceType: 'ai' (including split-cloze edits)
  {
    const sdStart = shellSrc.indexOf('function saveSdEditSentence()');
    const sdEnd = shellSrc.indexOf('function pruneDeletedSentenceFromCollections(');
    assert(sdStart > 0 && sdEnd > sdStart, 'could not locate saveSdEditSentence');
    let sdCards = [{
      id: 'sc_a1',
      sourceType: 'native',
      exported: true,
      exportedDecks: { reading: 100, listening: 100, speaking: 0 },
      meaning: 'Test',
      sentences: [{ id: 's_ai_1', plain: '原句。', ankiCloze: '{{c1::原句}}。', sourceType: ' AI ' }]
    }];
    let idSeq = 1;
    const sdSb = {
      sdEditTarget: { sceneId: 'sc_a1', sentenceId: 's_ai_1', isNew: false },
      sdEditSlot: { text: '新句一新句二。', clozeGroups: { 0: 1, 1: 2 } },
      toastMsg: () => {},
      S: () => ({ getSceneMeta: () => ({ localOnly: false }), recordActivity: () => {} }),
      cardNeedsCloze: () => true,
      zeroedExportedDecks: () => ({ reading: 0, listening: 0, speaking: 0 }),
      renderSceneDetail: () => {},
      global: {
        loadCards: () => JSON.parse(JSON.stringify(sdCards)),
        saveCards: next => { sdCards = JSON.parse(JSON.stringify(next)); return true; },
        freshId: () => 'new_' + (idSeq++),
        buildSentenceRecords: () => [
          { plain: '新句一', ankiCloze: '{{c1::新句一}}' },
          { plain: '新句二', ankiCloze: '{{c1::新句二}}' }
        ],
        refreshUI: () => {}
      },
      Object, Array, String
    };
    vm.runInNewContext(shellSrc.slice(sdStart, sdEnd), sdSb, { filename: 'sd-edit-fix2.js' });
    sdSb.saveSdEditSentence();
    assert.strictEqual(sdCards[0].sentences.length, 2, 'P1-A: split-cloze must produce 2 records');
    assert.strictEqual(sdCards[0].sentences[0].id, 's_ai_1');
    assert.strictEqual(sdCards[0].sentences[0].sourceType, 'ai', 'P1-A: saveSdEditSentence must preserve sourceType=ai on rec 0');
    assert.strictEqual(sdCards[0].sentences[1].sourceType, 'ai', 'P1-A: saveSdEditSentence must preserve sourceType=ai on split rec 1');

    const elStart = html.indexOf('function saveEditCardLine()');
    const elEnd = html.indexOf('function startEditCardInfo(');
    assert(elStart > 0 && elEnd > elStart, 'could not locate saveEditCardLine');
    let elCards = [{
      id: 'sc_a2',
      sourceType: 'native',
      exported: true,
      exportedDecks: { reading: 100, listening: 0, speaking: 0 },
      meaning: 'Test2',
      sentences: [{ id: 's_ai_2', plain: '原句。', ankiCloze: '{{c1::原句}}。', sourceType: 'ai' }]
    }];
    let elSeq = 1;
    const elSb = {
      editLineTarget: { cIdx: 0, sIdx: 0, isNew: false },
      editLineSlot: { text: '新句。', clozeGroups: { 0: 1 } },
      loadCards: () => JSON.parse(JSON.stringify(elCards)),
      saveCards: next => { elCards = JSON.parse(JSON.stringify(next)); return true; },
      buildSentenceRecords: () => [
        { plain: '新句A', ankiCloze: '{{c1::新句A}}' },
        { plain: '新句B', ankiCloze: '{{c1::新句B}}' }
      ],
      freshId: () => 'el_' + (elSeq++),
      refreshUI: () => {},
      toast: () => {},
      window: {},
      Object, Array, String
    };
    vm.runInNewContext(html.slice(elStart, elEnd), elSb, { filename: 'el-edit-fix2.js' });
    elSb.saveEditCardLine();
    assert.strictEqual(elCards[0].sentences.length, 2);
    assert.strictEqual(elCards[0].sentences[0].id, 's_ai_2');
    assert.strictEqual(elCards[0].sentences[0].sourceType, 'ai', 'P1-A: saveEditCardLine must preserve sourceType=ai on rec 0');
    assert.strictEqual(elCards[0].sentences[1].sourceType, 'ai', 'P1-A: saveEditCardLine must preserve sourceType=ai on split rec 1');
  }

  // P1-C & P2-Batch: dm-batch.js case-insensitive AI block, \u200B, 1：, ⑪, pre-clozed/brace-wrapped, :::hint prevention
  {
    const bSb = { window: null, globalThis: null, Set, RegExp, Object, Array, String, Number, Math };
    bSb.window = bSb;
    bSb.globalThis = bSb;
    vm.runInNewContext(batchSrc, bSb, { filename: 'dm-batch-fix2.js' });
    const DMBatch = bSb.DMBatch;

    for (const tag of ['AI', ' ai ', 'Ai']) {
      const res = DMBatch.parseBatchRows('明天去北京 | 北京 | Beijing', {
        sourceType: tag,
        targetListening: true,
        targetSpeaking: true
      });
      assert.strictEqual(res.speakingCount, 0, 'P1-C: must block ' + JSON.stringify(tag) + ' from Speaking');
      assert.strictEqual(res.aiBlockedCount, 1);
      assert.strictEqual(res.rows[0].canSpeak, false);
      assert.strictEqual(res.rows[0].aiBlockedSpeaking, true);
      assert.strictEqual(res.rows[0].ankiCloze, '');
    }

    assert.strictEqual(DMBatch.cleanLinePrefix('\u200B2. 我很好'), '我很好', 'P2-Batch: must strip ZWSP before prefix');
    assert.strictEqual(DMBatch.cleanLinePrefix('1：你好吗？'), '你好吗？', 'P2-Batch: must strip full-width 1： prefix');
    assert.strictEqual(DMBatch.cleanLinePrefix('⑪ 第十一句'), '第十一句', 'P2-Batch: must strip ⑪ prefix');
    assert.strictEqual(DMBatch.cleanLinePrefix('⑳ 第二十句'), '第二十句', 'P2-Batch: must strip ⑳ prefix');
    assert.strictEqual(DMBatch.cleanLinePrefix('12:30 出发'), '12:30 出发', 'P2-Batch: must keep time intact');
    const zwDup = DMBatch.parseReadingPack('你好\n\u200B你好', { existingPlains: new Set(['\u200B你好']) });
    assert.strictEqual(zwDup.lines.length, 1);
    assert.strictEqual(zwDup.duplicatesInPaste, 1, 'P2-Batch: ZWSP must not defeat in-paste dedup');
    assert.strictEqual(zwDup.alreadyInLibrary, 1, 'P2-Batch: ZWSP must not defeat library dedup');

    const preCloze = DMBatch.buildSpeakingCloze('他很{{c1::着急}}。', '着急', 'anxious');
    assert.strictEqual(preCloze.ok, false, 'P2-Batch: must skip already-clozed sentence');
    assert.strictEqual(preCloze.ankiCloze, '');
    assert(preCloze.warning.includes('already contains cloze'), 'P2-Batch: expected skip warning');

    const braceWrap = DMBatch.buildSpeakingCloze('他说{{出发}}了', '出发', 'leave');
    assert.strictEqual(braceWrap.ok, false, 'P2-Batch: must skip target wrapped in {{...}}');
    assert.strictEqual(braceWrap.ankiCloze, '');

    const colonHint = DMBatch.buildSpeakingCloze('他说a:吧', 'a:', ':hint');
    assert.strictEqual(colonHint.ok, true);
    assert(!colonHint.ankiCloze.includes(':::'), 'P2-Batch: must not emit :::hint');
    assert.strictEqual(colonHint.ankiCloze, '他说{{c1::a::hint}}:吧');
  }

  // P1-B, P1-D, P1-E, P1-F, P2-Preflight, P2-UX on extracted real index.html + DM2 functions
  {
    const rpCard = {
      id: 'dm_rp_only',
      sourceType: 'ai',
      targetWord: '着急',
      studied: true,
      exported: false,
      exportedDecks: { reading: 0, listening: 0, speaking: 0 },
      targetDecks: ['reading', 'listening'],
      meaning: 'anxious',
      sentences: [{ id: 'rp_s1', plain: '他很着急。', ankiCloze: '他很着急。' }]
    };
    const partialLegCard = {
      id: 'dm_rl_leg',
      sourceType: 'native',
      studied: true,
      exported: true, // exported to legacy only
      exportedDecks: { reading: 0, listening: 0, speaking: 0 },
      targetDecks: ['reading', 'legacy'],
      meaning: 'multi target',
      sentences: [{ id: 'rl_s1', plain: '他很好。', ankiCloze: '他很{{c1::好}}。' }]
    };
    const untaggedDoneCard = {
      id: 'dm_done',
      sourceType: 'native',
      studied: true,
      exported: true,
      exportedDecks: { reading: 0, listening: 0, speaking: 0 },
      meaning: 'done',
      sentences: [{ id: 'd_s1', plain: '完成了。', ankiCloze: '{{c1::完成}}了。' }]
    };
    const { DM2 } = loadDM2([rpCard, partialLegCard, untaggedDoneCard]);

    // Extract real export helpers from index.html
    const fnStart = html.indexOf('function normExpDecks(raw)');
    const fnEnd = html.indexOf('function readExportOptionsInto(s)');
    assert(fnStart > 0 && fnEnd > fnStart, 'could not locate export helpers block in index.html');
    const ceStart = html.indexOf('function clearExportedCards()');
    const ceEnd = html.indexOf('async function exportBackupJson()');
    assert(ceStart > 0 && ceEnd > ceStart, 'could not locate clearExportedCards in index.html');
    const dmLblStart = html.indexOf('function isMineSavedStateOpen()');
    const dmLblEnd = html.indexOf('function updateMineAdvSummary()');
    assert(dmLblStart > 0 && dmLblEnd > dmLblStart, 'could not locate updateQuickMineDismissLabel in index.html');

    let storedCards = [JSON.parse(JSON.stringify(rpCard))];
    let exportMode = 'separate';
    let bridgeCalls = 0;
    let toasts = [];
    let pfBox = { hidden: true, innerHTML: '' };
    let dismissLbl = { textContent: '' };
    let dismissBtn = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
    let hasSceneDraft = false;
    let metaWriteOk = true;
    const els = {
      exportPreflightBox: pfBox,
      exportNewOnlyToggle: { checked: true },
      syncLexiconAnkiToggle: { checked: false },
      exportModeSelect: { get value() { return exportMode; } },
      deckNameInput: { value: 'DragonMine Chinese' },
      ttsToggle: { checked: true },
      storyContextToggle: { checked: false },
      exportDeckReadingChk: { checked: false },
      exportDeckListeningChk: { checked: false },
      exportDeckSpeakingChk: { checked: false },
      exportDeckLegacyChk: { checked: true },
      quickMineDismissLbl: dismissLbl,
      quickMineDismissBtn: dismissBtn,
      mineSavedState: { hidden: true }
    };
    const idxSb = {
      window: null,
      document: { getElementById: id => els[id] || null },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      LAST_EXPORT_KEY: 'dragonmine_last_export_v1',
      escHtml: s => String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])),
      loadCards: () => JSON.parse(JSON.stringify(storedCards)),
      saveCards: next => { storedCards = JSON.parse(JSON.stringify(next)); return true; },
      loadSettings: () => ({ exportDecks: { reading: false, listening: false, speaking: false, legacy: true } }),
      saveExportOptions: () => {},
      refreshUI: () => {},
      confirm: () => true,
      toast: m => { toasts.push(m); },
      hasReadingOrBatchDirty: () => true,
      Date, Math, JSON, RegExp, Object, Array, String, Number, Set, Map
    };
    idxSb.window = idxSb;
    idxSb.window.DM2 = Object.assign({}, DM2, {
      hasMineDraft: () => hasSceneDraft,
      setScenesLastExportedAt: () => metaWriteOk
    });
    idxSb.window.AndroidBridge = {
      exportApkg: () => { bridgeCalls++; return 'OK:/test.apkg'; }
    };
    vm.runInNewContext(
      html.slice(fnStart, fnEnd) + '\n' + html.slice(ceStart, ceEnd) + '\n' + html.slice(dmLblStart, dmLblEnd),
      idxSb,
      { filename: 'index-fix2.js' }
    );

    // P1-B: Default Legacy-only exportToAnki skips Reading/Listening-only card in BOTH separate and dynamic modes
    exportMode = 'separate';
    idxSb.exportToAnki();
    assert.strictEqual(bridgeCalls, 0, 'P1-B: Legacy-only separate must skip Reading/Listening-only card');
    assert.strictEqual(pfBox.hidden, true, 'P1-B: Legacy-only separate must not show missing-cloze preflight error for Reading Pack');
    exportMode = 'dynamic';
    idxSb.exportToAnki();
    assert.strictEqual(bridgeCalls, 0, 'P1-B: Legacy-only dynamic must not leak Reading Pack into Legacy deck');

    // P1-D: clearExportedCards keeps partial-deck ['reading', 'legacy'] card exported to Legacy only
    storedCards = [JSON.parse(JSON.stringify(partialLegCard)), JSON.parse(JSON.stringify(untaggedDoneCard))];
    idxSb.clearExportedCards();
    assert.deepStrictEqual(storedCards.map(c => c.id), ['dm_rl_leg'], 'P1-D: clearExportedCards must keep partial-deck card awaiting Reading');

    // P1-E: computeEmittedDecksForCard & computeDeckCountsFallback handle 'AI' and ' ai ' on card & sentence
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(idxSb.computeEmittedDecksForCard(
        { id: 'c_ai_u', sourceType: 'AI', sentences: [{ id: 's1', plain: '他好', ankiCloze: '{{c1::他}}好' }] },
        ['reading', 'speaking'],
        'separate'
      ))),
      ['reading'],
      'P1-E: uppercase card AI must not be emitted to Speaking'
    );
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(idxSb.computeEmittedDecksForCard(
        { id: 'c_ai_s', sourceType: 'native', sentences: [{ id: 's1', plain: '他好', ankiCloze: '{{c1::他}}好', sourceType: ' ai ' }] },
        ['reading', 'speaking'],
        'separate'
      ))),
      ['reading'],
      'P1-E: padded sentence ai must not be emitted to Speaking'
    );
    const fbCounts = JSON.parse(JSON.stringify(idxSb.computeDeckCountsFallback([
      { id: 'fb1', sourceType: 'AI', sentences: [{ id: 's1', plain: '他好', ankiCloze: '{{c1::他}}好' }] },
      { id: 'fb2', sourceType: 'native', sentences: [{ id: 's1', plain: '他好', ankiCloze: '{{c1::他}}好', sourceType: ' ai ' }] }
    ], true)));
    assert.strictEqual(fbCounts.speaking.ready, 0, 'P1-E: computeDeckCountsFallback must not count AI/ai as Speaking ready');
    assert.strictEqual(fbCounts.speaking.aiBlocked, 2);

    // P1-F: Mixed ['reading', 'legacy'] separate partial-cloze parity + dynamic empty s0.plain parity
    const partialClozeCard = {
      id: 'dm_mix_pc',
      sourceType: 'native',
      meaning: 'partial cloze',
      sentences: [
        { id: 's1', plain: '他好。', ankiCloze: '{{c1::他}}好。' },
        { id: 's2', plain: '我好。', ankiCloze: '我好。' }
      ]
    };
    const mixValSep = DM2.validateExportCards([partialClozeCard], 'separate', 100, ['reading', 'legacy']);
    assert(mixValSep.eligibleByDeck.legacy.includes('dm_mix_pc'), 'P1-F: mixed validateExportCards separate must include partial-cloze card in legacy');
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(idxSb.computeEmittedDecksForCard(partialClozeCard, ['reading', 'legacy'], 'separate'))),
      ['reading', 'legacy'],
      'P1-F: mixed computeEmittedDecksForCard separate must match ApkgBuilder partial-cloze emit'
    );
    const legOnlyValSep = DM2.validateExportCards([partialClozeCard], 'separate', 100, ['legacy']);
    assert.strictEqual(legOnlyValSep.ok, false, 'P1-F: Legacy-only separate must stay strict');
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(idxSb.computeEmittedDecksForCard(partialClozeCard, ['legacy'], 'separate'))),
      [],
      'P1-F: Legacy-only computeEmittedDecksForCard separate must stay strict'
    );
    const emptyS0Dyn = {
      id: 'dm_dyn_s1',
      sourceType: 'native',
      meaning: 'dyn s1',
      sentences: [
        { id: 's1', plain: '', ankiCloze: '' },
        { id: 's2', plain: '你好。', ankiCloze: '你好。' }
      ]
    };
    const mixValDyn = DM2.validateExportCards([emptyS0Dyn], 'dynamic', 100, ['reading', 'legacy']);
    assert(mixValDyn.eligibleByDeck.legacy.includes('dm_dyn_s1'), 'P1-F: dynamic validateExportCards must accept card with non-empty s1.plain');
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(idxSb.computeEmittedDecksForCard(emptyS0Dyn, ['reading', 'legacy'], 'dynamic'))),
      ['reading', 'legacy'],
      'P1-F: dynamic computeEmittedDecksForCard must match ApkgBuilder first non-empty plain'
    );

    // P2-Preflight: blocking ai_speaking appears at index 0 ahead of 10 empty_meaning warnings
    const warnCards = Array.from({ length: 10 }, (_, i) => ({
      id: 'warn_' + i,
      sourceType: 'ai',
      targetDecks: ['reading'],
      meaning: '',
      sentences: [{ id: 'w_s' + i, plain: '测试' + i, ankiCloze: '' }]
    }));
    const badSpeakCard = {
      id: 'bad_sp',
      sourceType: 'ai',
      targetDecks: ['speaking'],
      meaning: 'bad',
      sentences: [{ id: 'bs_1', plain: '不好。', ankiCloze: '{{c1::不好}}。' }]
    };
    const pfVal = DM2.validateExportCards(warnCards.concat([badSpeakCard]), 'separate', 100, ['reading', 'speaking']);
    assert.strictEqual(pfVal.ok, false);
    assert.strictEqual(pfVal.issues[0].severity, 'block', 'P2-Preflight: blocking issue must be ordered first');
    assert.strictEqual(pfVal.issues[0].code, 'ai_speaking');
    assert.strictEqual(pfVal.issues[0].sceneId, 'bad_sp');
    idxSb.renderExportPreflightBox(pfVal);
    assert(pfBox.innerHTML.indexOf('[BLOCK]') !== -1 && pfBox.innerHTML.indexOf('[BLOCK]') < pfBox.innerHTML.indexOf('[WARN]'), 'P2-Preflight: [BLOCK] must render before [WARN]');
    assert(pfBox.innerHTML.includes('data-preflight-fix="bad_sp"'), 'P2-Preflight: Fix button must stay intact');

    // P2-UX: updateQuickMineDismissLabel shows Save Draft when Scene OR Reading/Batch draft is dirty (bug-3 #2)
    hasSceneDraft = false;
    idxSb.updateQuickMineDismissLabel();
    assert.strictEqual(dismissLbl.textContent, 'Save Draft', 'P2-UX: dirty Reading/Batch draft must read Save Draft now that it persists');
    hasSceneDraft = true;
    idxSb.updateQuickMineDismissLabel();
    assert.strictEqual(dismissLbl.textContent, 'Save Draft', 'P2-UX: persisted Scene draft must read Save Draft');

    // P2-UX: exportToAnki warns if setScenesLastExportedAt returns false
    storedCards = [{
      id: 'dm_meta_fail',
      sourceType: 'native',
      studied: true,
      exported: false,
      targetDecks: ['legacy'],
      meaning: 'ok',
      sentences: [{ id: 'mf_1', plain: '你好。', ankiCloze: '{{c1::你好}}。' }]
    }];
    exportMode = 'separate';
    metaWriteOk = false;
    toasts = [];
    idxSb.exportToAnki();
    assert(toasts.some(t => /could not save export timestamp/i.test(t)), 'P2-UX: must toast warning when setScenesLastExportedAt returns false');
  }

  // P2-ReExport: queueLexiconReExport rejects unrecognized non-empty deckOpt without resetting decks
  {
    const seed = [{
      id: 'rq_1',
      exported: true,
      exportedDecks: { reading: 100, listening: 200, speaking: 300 },
      sentences: [{ id: 's1', plain: '测试。', ankiCloze: '{{c1::测试}}。' }]
    }];
    const { DM2, ls } = loadDM2(seed);
    for (const badDeck of ['bogus_deck', '   ', 123]) {
      assert.strictEqual(DM2.queueLexiconReExport(['rq_1'], badDeck), 0, 'P2-ReExport: must return 0 for ' + JSON.stringify(badDeck));
    }
    const afterBad = JSON.parse(ls.getItem('dragonmine_cards_v1'))[0];
    assert.strictEqual(afterBad.exported, true);
    assert.deepStrictEqual(afterBad.exportedDecks, { reading: 100, listening: 200, speaking: 300 });
  }

  // P2-Shell: saveSceneMetaDetail checks sentence-level AI overrides & flips case-insensitive AI -> Native; v2Refresh calls syncExportDeckCounts
  {
    const smStart = shellSrc.indexOf('function saveSceneMetaDetail(');
    const smEnd = shellSrc.indexOf('function toggleArchiveScene(');
    const effMatch = shellSrc.match(/function effectiveSourceType\(sc, s\) \{[\s\S]*?\n  \}/);
    assert(smStart > 0 && smEnd > smStart && effMatch, 'could not locate saveSceneMetaDetail');
    let smCards = [{
      id: 'sc_sent_ai',
      sourceType: 'native',
      meaning: 'Mixed',
      targetDecks: ['reading'],
      sentences: [{ id: 's1', plain: '好。', ankiCloze: '{{c1::好}}。', sourceType: ' AI ' }]
    }];
    const smEls = {
      sdTitleIn: { value: 'Mixed' },
      sdHmmIn: { value: '' },
      sdNotesIn: { value: '' },
      sdFrontHintChk: { checked: false },
      sdContextSel: { value: 'default' },
      sdLocalChk: { checked: false },
      sdSourceSel: { value: 'native' },
      sdStudiedChk: { checked: true },
      sdDeckReadingChk: { checked: true },
      sdDeckListeningChk: { checked: false },
      sdDeckSpeakingChk: { checked: true },
      sdDeckLegacyChk: { checked: false }
    };
    const smToasts = [];
    const smSb = {
      document: { getElementById: id => smEls[id] || null },
      S: () => ({
        getScenes: () => JSON.parse(JSON.stringify(smCards)),
        sceneHasAllClozes: () => true,
        setSceneMeta: () => {},
        recordActivity: () => {}
      }),
      cardIsStudied: () => true,
      cardNeedsCloze: () => true,
      syncSdAiSpeakWarn: () => {},
      zeroedExportedDecks: () => ({ reading: 0, listening: 0, speaking: 0 }),
      renderSceneDetail: () => {},
      toastMsg: m => { smToasts.push(m); },
      escH: s => String(s || ''),
      sdEditMode: false, sdEditTarget: null, sdEditSlot: null,
      global: {
        loadCards: () => JSON.parse(JSON.stringify(smCards)),
        saveCards: next => { smCards = JSON.parse(JSON.stringify(next)); return true; },
        refreshUI: () => {}
      },
      Object, Array, String, RegExp
    };
    vm.runInNewContext(effMatch[0] + '\n' + shellSrc.slice(smStart, smEnd), smSb, { filename: 'sm-fix2.js' });
    smSb.saveSceneMetaDetail('sc_sent_ai');
    assert(smToasts.some(t => /Speaking/i.test(t)), 'P2-Shell: must block Speaking when sentence has AI override');
    assert.deepStrictEqual(smCards[0].targetDecks, ['reading'], 'P2-Shell: card targetDecks must stay unchanged');

    // Flipping AI -> Native with Speaking checked stays blocked when a sentence has AI tag
    smCards[0].sourceType = 'ai';
    smToasts.length = 0;
    smSb.saveSceneMetaDetail('sc_sent_ai');
    assert(smToasts.some(t => /AI-tagged line/i.test(t)), 'P2-Shell: must block Speaking even when flipping card AI->Native if sentence is AI');
    assert.strictEqual(smCards[0].sourceType, 'ai', 'P2-Shell: blocked flip must leave card sourceType unchanged');
    assert.strictEqual(smCards[0].sentences[0].sourceType, ' AI ', 'P2-Shell: must preserve sentence-level AI tag');

    // Flipping AI -> Native with Speaking unchecked flips card ONLY and preserves sentence AI tag
    smEls.sdDeckSpeakingChk.checked = false;
    smToasts.length = 0;
    smSb.saveSceneMetaDetail('sc_sent_ai');
    assert.strictEqual(smCards[0].sourceType, 'native');
    assert.strictEqual(smCards[0].sentences[0].sourceType, ' AI ', 'P2-Shell: flipping AI->Native must keep sentence-level AI tag intact');

    // P2-UX: v2Refresh() calls syncExportDeckCounts()
    const vrMatch = shellSrc.match(/global\.v2Refresh = function\(\) \{[\s\S]*?\n  \};/);
    assert(vrMatch, 'could not locate v2Refresh');
    let syncCalled = 0;
    const vrSb = {
      global: { syncExportDeckCounts: () => { syncCalled++; } },
      syncDraftDot: () => {},
      renderActiveTab: () => {},
      activeSceneId: '',
      document: { getElementById: () => null },
      W: () => null
    };
    vm.runInNewContext(vrMatch[0], vrSb, { filename: 'vr-fix2.js' });
    vrSb.global.v2Refresh();
    assert.strictEqual(syncCalled, 1, 'P2-UX: v2Refresh() must call syncExportDeckCounts()');
  }

  // P2-Java: static contract check for ApkgBuilder.java hardening helpers
  assert(apkgJava.includes('stripUnicodeWs(') && apkgJava.includes('\\u3000'), 'P2-Java: stripUnicodeWs must handle Unicode whitespace');
  assert(apkgJava.includes('if (!(raw instanceof String)) return false;') && apkgJava.includes('isAllowedSpeakingSource(rawCardSource)') && apkgJava.includes('isAllowedSpeakingSource(rawSentSource)'), 'P2-Java: emitSpeakingCard must fail closed on non-string/non-native sourceType via isAllowedSpeakingSource');
  assert(apkgJava.includes('return new LinkedHashSet<>();'), 'P2-Java: parseCardTargetDecks must fail closed on non-array targetDecks');
  assert(apkgJava.includes('.replace("\\r\\n", "\\n")') && apkgJava.includes('.replace("\\r", "\\n")'), 'P2-Java: escHtml must normalize CRLF/CR');
});

test('Milestone B / Pre-MVP: Real SQLite .apkg runtime test (ApkgBuilder.java with /tmp shims)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm2_apkg_rt_'));
  try {
    const shimsDir = path.join(tmpDir, 'shims');
    const outDir = path.join(tmpDir, 'classes');
    const workCtx = path.join(tmpDir, 'ctx');
    const writeFile = (rel, body) => {
      const full = path.join(shimsDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, body, 'utf8');
    };
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(path.join(workCtx, 'files', 'exports'), { recursive: true });
    fs.mkdirSync(path.join(workCtx, 'files', 'media'), { recursive: true });
    fs.mkdirSync(path.join(workCtx, 'cache'), { recursive: true });

    // Minimal python sqlite3 executor called once per SQLiteDatabase.close()
    const pyExec = path.join(tmpDir, 'exec_sql.py');
    fs.writeFileSync(pyExec, [
      'import json, sqlite3, sys',
      'db_path, log_path = sys.argv[1], sys.argv[2]',
      'conn = sqlite3.connect(db_path)',
      'cur = conn.cursor()',
      'with open(log_path, "r", encoding="utf-8") as f:',
      '    for line in f:',
      '        item = json.loads(line)',
      '        if item["args"] is None:',
      '            cur.execute(item["sql"])',
      '        else:',
      '            cur.execute(item["sql"], item["args"])',
      'conn.commit()',
      'conn.close()',
    ].join('\n'), 'utf8');

    // Write minimal android.* and org.json.* shims
    writeFile('android/content/Context.java', `
package android.content;
import java.io.File;
public class Context {
    private final File filesDir;
    private final File cacheDir;
    public Context(File filesDir, File cacheDir) {
        this.filesDir = filesDir;
        this.cacheDir = cacheDir;
    }
    public File getFilesDir() { return filesDir; }
    public File getCacheDir() { return cacheDir; }
}
`);
    writeFile('android/database/sqlite/SQLiteDatabase.java', `
package android.database.sqlite;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
public class SQLiteDatabase {
    public static final String PY_EXEC = ${JSON.stringify(pyExec)};
    private final File dbFile;
    private final List<String> stmts = new ArrayList<>();
    private boolean open = true;
    private SQLiteDatabase(File f) { this.dbFile = f; }
    public static SQLiteDatabase openOrCreateDatabase(File f, Object factory) {
        if (f.exists()) f.delete();
        return new SQLiteDatabase(f);
    }
    public boolean isOpen() { return open; }
    public void execSQL(String sql) {
        if (!open) throw new IllegalStateException("closed");
        stmts.add("{\\"sql\\":" + q(sql) + ",\\"args\\":null}");
    }
    public void execSQL(String sql, Object[] args) {
        if (!open) throw new IllegalStateException("closed");
        StringBuilder ab = new StringBuilder("[");
        for (int i = 0; i < args.length; i++) {
            if (i > 0) ab.append(',');
            Object a = args[i];
            if (a == null) ab.append("null");
            else if (a instanceof Number || a instanceof Boolean) ab.append(a.toString());
            else ab.append(q(String.valueOf(a)));
        }
        ab.append(']');
        stmts.add("{\\"sql\\":" + q(sql) + ",\\"args\\":" + ab + "}");
    }
    public void close() {
        if (!open) return;
        open = false;
        File logFile = new File(dbFile.getParentFile(), dbFile.getName() + ".sql.jsonl");
        try {
            try (BufferedWriter bw = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(logFile), StandardCharsets.UTF_8))) {
                for (String s : stmts) { bw.write(s); bw.newLine(); }
            }
            ProcessBuilder pb = new ProcessBuilder("python3", PY_EXEC, dbFile.getAbsolutePath(), logFile.getAbsolutePath());
            pb.redirectErrorStream(true);
            Process p = pb.start();
            ByteArrayOutputStream err = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = p.getInputStream().read(buf)) > 0) err.write(buf, 0, n);
            int code = p.waitFor();
            logFile.delete();
            if (code != 0) {
                throw new RuntimeException("SQLite error (" + code + "): " + new String(err.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch (RuntimeException re) {
            throw re;
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
    private static String q(String s) {
        StringBuilder sb = new StringBuilder("\\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\\\') sb.append("\\\\\\\\");
            else if (c == '\\"') sb.append("\\\\\\"");
            else if (c == '\\b') sb.append("\\\\b");
            else if (c == '\\f') sb.append("\\\\f");
            else if (c == '\\n') sb.append("\\\\n");
            else if (c == '\\r') sb.append("\\\\r");
            else if (c == '\\t') sb.append("\\\\t");
            else if (c < 0x20) sb.append(String.format("\\\\u%04x", (int) c));
            else sb.append(c);
        }
        return sb.append('"').toString();
    }
}
`);
    writeFile('android/graphics/BitmapFactory.java', `
package android.graphics;
public class BitmapFactory {
    public static class Options {
        public boolean inJustDecodeBounds;
        public int outWidth;
        public int outHeight;
        public String outMimeType;
    }
    public static Object decodeByteArray(byte[] data, int offset, int length, Options opts) {
        if (opts != null && data != null && length >= 8) {
            if ((data[0] & 0xFF) == 0x89 && data[1] == 'P' && data[2] == 'N' && data[3] == 'G') {
                opts.outWidth = 4; opts.outHeight = 4; opts.outMimeType = "image/png";
            } else if ((data[0] & 0xFF) == 0xFF && (data[1] & 0xFF) == 0xD8) {
                opts.outWidth = 4; opts.outHeight = 4; opts.outMimeType = "image/jpeg";
            }
        }
        return null;
    }
}
`);
    writeFile('android/util/Base64.java', `
package android.util;
public class Base64 {
    public static final int DEFAULT = 0;
    public static byte[] decode(String s, int flags) {
        String cleaned = s.replaceAll("\\\\s+", "");
        return java.util.Base64.getDecoder().decode(cleaned);
    }
}
`);
    writeFile('org/json/JSONException.java', `
package org.json;
public class JSONException extends RuntimeException {
    public JSONException(String msg) { super(msg); }
}
`);
    writeFile('org/json/JsonParser.java', `
package org.json;
import java.util.*;
class JsonParser {
    private final String s;
    private int i = 0;
    JsonParser(String s) { this.s = s == null ? "" : s; }
    private void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
    Object parseValue() {
        ws();
        if (i >= s.length()) throw new JSONException("Unexpected end of JSON");
        char c = s.charAt(i);
        if (c == '{') return parseObj();
        if (c == '[') return parseArr();
        if (c == '"') return parseStr();
        if (c == 't' && s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
        if (c == 'f' && s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
        if (c == 'n' && s.startsWith("null", i)) { i += 4; return JSONObject.NULL; }
        return parseNum();
    }
    JSONObject parseObj() {
        JSONObject o = new JSONObject();
        i++; ws();
        if (i < s.length() && s.charAt(i) == '}') { i++; return o; }
        while (true) {
            ws();
            if (i >= s.length() || s.charAt(i) != '"') throw new JSONException("Expected key string at " + i);
            String k = parseStr();
            ws();
            if (i >= s.length() || s.charAt(i) != ':') throw new JSONException("Expected : at " + i);
            i++;
            o.put(k, parseValue());
            ws();
            if (i >= s.length()) throw new JSONException("Unterminated object");
            char c = s.charAt(i++);
            if (c == '}') return o;
            if (c != ',') throw new JSONException("Expected , or } at " + (i - 1));
        }
    }
    JSONArray parseArr() {
        JSONArray a = new JSONArray();
        i++; ws();
        if (i < s.length() && s.charAt(i) == ']') { i++; return a; }
        while (true) {
            a.put(parseValue());
            ws();
            if (i >= s.length()) throw new JSONException("Unterminated array");
            char c = s.charAt(i++);
            if (c == ']') return a;
            if (c != ',') throw new JSONException("Expected , or ] at " + (i - 1));
        }
    }
    String parseStr() {
        i++;
        StringBuilder sb = new StringBuilder();
        while (i < s.length()) {
            char c = s.charAt(i++);
            if (c == '"') return sb.toString();
            if (c == '\\\\') {
                if (i >= s.length()) throw new JSONException("Bad escape");
                char e = s.charAt(i++);
                if (e == '"' || e == '\\\\' || e == '/') sb.append(e);
                else if (e == 'b') sb.append('\\b');
                else if (e == 'f') sb.append('\\f');
                else if (e == 'n') sb.append('\\n');
                else if (e == 'r') sb.append('\\r');
                else if (e == 't') sb.append('\\t');
                else if (e == 'u') {
                    String hex = s.substring(i, i + 4);
                    sb.append((char) Integer.parseInt(hex, 16));
                    i += 4;
                } else throw new JSONException("Unknown escape: " + e);
            } else {
                sb.append(c);
            }
        }
        throw new JSONException("Unterminated string");
    }
    Number parseNum() {
        int start = i;
        if (s.charAt(i) == '-') i++;
        while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
        boolean isFloat = false;
        if (i < s.length() && s.charAt(i) == '.') { isFloat = true; i++; while (i < s.length() && Character.isDigit(s.charAt(i))) i++; }
        if (i < s.length() && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
            isFloat = true; i++;
            if (i < s.length() && (s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
            while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
        }
        String num = s.substring(start, i);
        if (isFloat) return Double.valueOf(num);
        long lv = Long.parseLong(num);
        if (lv >= Integer.MIN_VALUE && lv <= Integer.MAX_VALUE) return Integer.valueOf((int) lv);
        return Long.valueOf(lv);
    }
    static String quote(String s) {
        StringBuilder sb = new StringBuilder("\\"");
        for (int k = 0; k < s.length(); k++) {
            char c = s.charAt(k);
            if (c == '\\\\') sb.append("\\\\\\\\");
            else if (c == '\\"') sb.append("\\\\\\"");
            else if (c == '\\b') sb.append("\\\\b");
            else if (c == '\\f') sb.append("\\\\f");
            else if (c == '\\n') sb.append("\\\\n");
            else if (c == '\\r') sb.append("\\\\r");
            else if (c == '\\t') sb.append("\\\\t");
            else if (c < 0x20) sb.append(String.format("\\\\u%04x", (int) c));
            else sb.append(c);
        }
        return sb.append('"').toString();
    }
    static String stringify(Object v) {
        if (v == null || v == JSONObject.NULL) return "null";
        if (v instanceof Boolean || v instanceof Number) return v.toString();
        if (v instanceof String) return quote((String) v);
        if (v instanceof JSONObject) return v.toString();
        if (v instanceof JSONArray) return v.toString();
        return quote(String.valueOf(v));
    }
}
`);
    writeFile('org/json/JSONObject.java', `
package org.json;
import java.util.*;
public class JSONObject {
    public static final Object NULL = new Object() { public String toString() { return "null"; } };
    private final LinkedHashMap<String, Object> map = new LinkedHashMap<>();
    public JSONObject() {}
    public JSONObject(String json) {
        Object v = new JsonParser(json).parseValue();
        if (!(v instanceof JSONObject)) throw new JSONException("Expected object");
        this.map.putAll(((JSONObject) v).map);
    }
    public JSONObject put(String k, Object v) { map.put(k, v == null ? NULL : v); return this; }
    public JSONObject put(String k, boolean v) { map.put(k, v); return this; }
    public JSONObject put(String k, int v) { map.put(k, v); return this; }
    public JSONObject put(String k, long v) { map.put(k, v); return this; }
    public JSONObject put(String k, double v) { map.put(k, v); return this; }
    public boolean has(String k) { return map.containsKey(k); }
    public boolean isNull(String k) { return !map.containsKey(k) || map.get(k) == NULL; }
    public Object opt(String k) { Object v = map.get(k); return v == null ? null : v; }
    public Object get(String k) { if (!map.containsKey(k)) throw new JSONException("Missing key: " + k); return map.get(k); }
    public String getString(String k) { Object v = get(k); if (!(v instanceof String)) throw new JSONException("Not string: " + k); return (String) v; }
    public String optString(String k) { return optString(k, ""); }
    public String optString(String k, String def) { Object v = map.get(k); if (v == null || v == NULL) return def; return String.valueOf(v); }
    public boolean optBoolean(String k) { return optBoolean(k, false); }
    public boolean optBoolean(String k, boolean def) { Object v = map.get(k); return (v instanceof Boolean) ? (Boolean) v : def; }
    public JSONArray optJSONArray(String k) { Object v = map.get(k); return (v instanceof JSONArray) ? (JSONArray) v : null; }
    public JSONArray getJSONArray(String k) { Object v = get(k); if (!(v instanceof JSONArray)) throw new JSONException("Not array: " + k); return (JSONArray) v; }
    public JSONObject optJSONObject(String k) { Object v = map.get(k); return (v instanceof JSONObject) ? (JSONObject) v : null; }
    public JSONObject getJSONObject(String k) { Object v = get(k); if (!(v instanceof JSONObject)) throw new JSONException("Not object: " + k); return (JSONObject) v; }
    public int length() { return map.size(); }
    public String toString() {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        for (Map.Entry<String, Object> e : map.entrySet()) {
            if (!first) sb.append(',');
            first = false;
            sb.append(JsonParser.quote(e.getKey())).append(':').append(JsonParser.stringify(e.getValue()));
        }
        return sb.append('}').toString();
    }
}
`);
    writeFile('org/json/JSONArray.java', `
package org.json;
import java.util.*;
public class JSONArray {
    private final List<Object> list = new ArrayList<>();
    public JSONArray() {}
    public JSONArray(String json) {
        Object v = new JsonParser(json).parseValue();
        if (!(v instanceof JSONArray)) throw new JSONException("Expected array");
        this.list.addAll(((JSONArray) v).list);
    }
    public JSONArray put(Object v) { list.add(v == null ? JSONObject.NULL : v); return this; }
    public JSONArray put(int v) { list.add(v); return this; }
    public JSONArray put(long v) { list.add(v); return this; }
    public int length() { return list.size(); }
    public Object get(int idx) { return list.get(idx); }
    public Object opt(int idx) { return (idx >= 0 && idx < list.size()) ? list.get(idx) : null; }
    public boolean isNull(int idx) { return idx < 0 || idx >= list.size() || list.get(idx) == JSONObject.NULL; }
    public String getString(int idx) { Object v = get(idx); if (!(v instanceof String)) throw new JSONException("Not string at " + idx); return (String) v; }
    public String optString(int idx, String def) { Object v = opt(idx); return (v == null || v == JSONObject.NULL) ? def : String.valueOf(v); }
    public JSONObject getJSONObject(int idx) { Object v = get(idx); if (!(v instanceof JSONObject)) throw new JSONException("Not object at " + idx); return (JSONObject) v; }
    public JSONObject optJSONObject(int idx) { Object v = opt(idx); return (v instanceof JSONObject) ? (JSONObject) v : null; }
    public String toString() {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(JsonParser.stringify(list.get(i)));
        }
        return sb.append(']').toString();
    }
}
`);
    // Driver in package com.nara.dragonmine.v2 so we can test package-private helpers too
    writeFile('com/nara/dragonmine/v2/ApkgRuntimeTest.java', `
package com.nara.dragonmine.v2;
import android.content.Context;
import java.io.File;
import org.json.JSONObject;
public class ApkgRuntimeTest {
    private static void check(boolean ok, String msg) { if (!ok) throw new AssertionError(msg); }
    public static void main(String[] args) throws Exception {
        File filesDir = new File(args[0]);
        File cacheDir = new File(args[1]);
        File outDir = new File(args[2]);
        Context ctx = new Context(filesDir, cacheDir);

        // 1. Fail-closed Speaking AI allowlist (bug-1 #1)
        check(ApkgBuilder.isAllowedSpeakingSource(""), "empty should be allowed");
        check(ApkgBuilder.isAllowedSpeakingSource("native"), "native should be allowed");
        check(ApkgBuilder.isAllowedSpeakingSource(" Native "), "padded Native should be allowed");
        check(!ApkgBuilder.isAllowedSpeakingSource("ai"), "ai rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource("synthetic"), "synthetic rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource("llm"), "llm rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource("a\\u200Bi"), "ZWSP ai rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource("\\uFF41\\uFF49"), "fullwidth ai rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource(Integer.valueOf(1)), "int rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource(Boolean.FALSE), "bool rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource(JSONObject.NULL), "JSONObject.NULL rejected");
        check(!ApkgBuilder.isAllowedSpeakingSource(null), "null rejected");

        // 2. Balanced stripClozeMarkup (bug-1 #3)
        check("他说你好。".equals(ApkgBuilder.stripClozeMarkup("他说{{c1::你好::hi {1}}}。")), "hint braces");
        check("外内。".equals(ApkgBuilder.stripClozeMarkup("{{c1::外{{c2::内}}}}。")), "nested cloze");
        check("{{c0::a}} {{c01::b}} {{c1000::c}}".equals(ApkgBuilder.stripClozeMarkup("{{c0::a}} {{c01::b}} {{c1000::c}}")), "invalid ordinals untouched");
        check("好".equals(ApkgBuilder.stripClozeMarkup("{{c999::好}}")), "c999 stripped");

        // 3. Legacy cloze + null fields (bug-1 #2) + lazy media skipping empty cards (bug-1 #6)
        File fLeg = ApkgBuilder.build(ctx, args[3]);
        copy(fLeg, new File(outDir, "legacy.apkg"));

        // 4. Legacy duplicate GUID must throw cleanly (bug-1 #5)
        boolean dupThrew = false;
        try { ApkgBuilder.build(ctx, args[4]); } catch (IllegalArgumentException e) { dupThrew = true; }
        check(dupThrew, "duplicate GUID must throw IllegalArgumentException");

        // 5. Evildea 3-deck combined with AI allowlist + includeTts:true
        File fMulti = ApkgBuilder.build(ctx, args[5]);
        copy(fMulti, new File(outDir, "multi_tts_on.apkg"));

        // 6. Evildea Speaking includeTts:false (bug-1 #4)
        File fNoTts = ApkgBuilder.build(ctx, args[6]);
        copy(fNoTts, new File(outDir, "multi_tts_off.apkg"));

        // 7. Legacy dynamic mode
        File fDyn = ApkgBuilder.build(ctx, args[7]);
        copy(fDyn, new File(outDir, "dynamic.apkg"));

        System.out.println("APKG_RT_OK");
    }
    private static void copy(File src, File dst) throws Exception {
        try (java.io.InputStream in = new java.io.FileInputStream(src);
             java.io.OutputStream out = new java.io.FileOutputStream(dst)) {
            byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
    }
}
`);

    const shimSources = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.java')) shimSources.push(p);
      }
    })(shimsDir);
    execFileSync('javac', ['-encoding', 'UTF-8', '--release', '11', '-d', outDir, path.join(SRC, 'ApkgBuilder.java'), ...shimSources], { stdio: 'pipe' });

    const outApkDir = path.join(tmpDir, 'apkgs');
    fs.mkdirSync(outApkDir, { recursive: true });

    const legPayload = JSON.stringify({
      mode: 'separate',
      contextMode: 'front',
      includeTts: true,
      cards: [
        {
          id: 'c_null',
          image: 'media:nonexistent_should_be_skipped_because_no_sentences.png',
          meaning: null,
          hmm: null,
          sentences: []
        },
        {
          id: 'c_leg',
          image: '',
          meaning: 'Greeting',
          hmm: null,
          sentences: [{ id: 's1', plain: '你好世界', ankiCloze: '{{c1::你好}}世界', pinyin: null, pinyinHtml: null, hint: null }]
        }
      ]
    });
    const dupPayload = JSON.stringify({
      mode: 'separate',
      cards: [
        { id: 'c_dup', meaning: 'D', sentences: [
          { id: 's_same', plain: '甲', ankiCloze: '{{c1::甲}}' },
          { id: 's_same', plain: '乙', ankiCloze: '{{c1::乙}}' }
        ]}
      ]
    });
    const multiCards = [
      {
        id: 'c_rp',
        sourceType: 'ai',
        meaning: 'anxious pack',
        targetDecks: ['reading', 'listening', 'speaking'],
        sentences: [{ id: 'rs1', plain: '我非常着急。', ankiCloze: '我非常{{c1::着急}}。', hint: 'anxious' }]
      },
      {
        id: 'c_nat',
        sourceType: 'native',
        meaning: 'native card',
        targetDecks: ['reading', 'listening', 'speaking'],
        sentences: [
          { id: 'ns1', plain: '他去银行了。', ankiCloze: '他去{{c1::银行}}了。', hint: 'bank', sourceType: 'native' },
          { id: 'ns2', plain: '合成句子。', ankiCloze: '{{c1::合成}}句子。', sourceType: 'synthetic' },
          { id: 'ns3', plain: '模型句子。', ankiCloze: '{{c1::模型}}句子。', sourceType: 'llm' },
          { id: 'ns4', plain: '零宽句子。', ankiCloze: '{{c1::零宽}}句子。', sourceType: 'a\u200Bi' },
          { id: 'ns5', plain: '全角句子。', ankiCloze: '{{c1::全角}}句子。', sourceType: '\uFF41\uFF49' }
        ]
      }
    ];
    const multiPayloadOn = JSON.stringify({
      decks: ['reading', 'listening', 'speaking'],
      includeTts: true,
      cards: multiCards
    });
    const multiPayloadOff = JSON.stringify({
      decks: ['reading', 'listening', 'speaking'],
      includeTts: false,
      cards: multiCards
    });
    const dynPayload = JSON.stringify({
      mode: 'dynamic',
      cards: [
        { id: 'c_dyn', meaning: 'Dyn', sentences: [{ id: 'ds1', plain: '测试动态卡。', ankiCloze: '测试动态卡。' }] }
      ]
    });

    const javaOut = execFileSync('java', [
      '-cp', outDir,
      'com.nara.dragonmine.v2.ApkgRuntimeTest',
      path.join(workCtx, 'files'),
      path.join(workCtx, 'cache'),
      outApkDir,
      legPayload, dupPayload, multiPayloadOn, multiPayloadOff, dynPayload
    ], { encoding: 'utf8' });
    assert(javaOut.includes('APKG_RT_OK'), 'Java ApkgRuntimeTest did not print APKG_RT_OK: ' + javaOut);

    // Inspect emitted SQLite databases inside each real .apkg zip via Python zipfile + sqlite3
    const inspectPy = [
      'import json, sqlite3, sys, tempfile, zipfile, os',
      'def dump(p):',
      '    with tempfile.TemporaryDirectory() as td:',
      '        with zipfile.ZipFile(p, "r") as z:',
      '            names = sorted(z.namelist())',
      '            z.extract("collection.anki2", td)',
      '            media = json.loads(z.read("media").decode("utf-8"))',
      '        conn = sqlite3.connect(os.path.join(td, "collection.anki2"))',
      '        col = conn.execute("SELECT models, decks, dconf FROM col").fetchone()',
      '        notes = conn.execute("SELECT guid, mid, tags, flds FROM notes ORDER BY id").fetchall()',
      '        cards = conn.execute("SELECT did, ord FROM cards ORDER BY id").fetchall()',
      '        conn.close()',
      '        return {"names": names, "media": media, "models": json.loads(col[0]), "decks": json.loads(col[1]), "dconf": json.loads(col[2]), "notes": notes, "cards": cards}',
      'out = {k: dump(os.path.join(sys.argv[1], k + ".apkg")) for k in ("legacy", "dynamic", "multi_tts_on", "multi_tts_off")}',
      'print(json.dumps(out, ensure_ascii=False))'
    ].join('\n');
    const inspected = JSON.parse(execFileSync('python3', ['-c', inspectPy, outApkDir], { encoding: 'utf8' }));

    // Legacy assertions
    assert(inspected.legacy.decks['1734620001001'], 'legacy DECK_ID missing');
    assert(inspected.legacy.models['1734620002001'], 'legacy MODEL_CLOZE_ID missing');
    assert(inspected.legacy.models['1734620003001'], 'legacy MODEL_DYN_ID missing');
    assert.strictEqual(inspected.legacy.notes.length, 1, 'cloze-less card skipped (and bad media not loaded)');
    assert(!inspected.legacy.notes[0][3].includes('null'), 'null fields must not stringify to literal "null"');
    assert(inspected.legacy.cards.every(c => c[0] === 1734620001001));
    assert(inspected.dynamic.notes.length === 1 && inspected.dynamic.notes[0][1] === 1734620003001, 'dynamic card must use MODEL_DYN_ID');

    // Evildea 3-deck assertions
    const mOn = inspected.multi_tts_on;
    assert(mOn.decks['1734620001002'] && mOn.decks['1734620001003'] && mOn.decks['1734620001004'], '3 Evildea deck IDs must exist');
    assert(mOn.dconf['1'] && mOn.dconf['1734620004002'] && mOn.dconf['1734620004003'] && mOn.dconf['1734620004004'], 'dedicated dconf IDs must leave shared "1" intact');
    assert.strictEqual(mOn.dconf['1'].autoplay, true);
    assert.strictEqual(mOn.dconf['1'].replayq, true);
    assert.strictEqual(mOn.dconf['1'].new.perDay, 20);
    for (const mid of ['1734620002002', '1734620002003', '1734620002004']) {
      assert(mOn.models[mid], 'missing Evildea model ' + mid);
      assert(!/<script\b/i.test(JSON.stringify(mOn.models[mid])), 'Evildea model ' + mid + ' must have zero <script>');
    }
    const guids = mOn.notes.map(n => n[0]);
    assert.strictEqual(new Set(guids).size, guids.length, 'all emitted GUIDs must be unique across Reading/Listening/Speaking');
    const speakingNotesOn = mOn.notes.filter(n => n[1] === 1734620002004);
    assert.strictEqual(speakingNotesOn.length, 1, 'Speaking must admit ONLY ns1 (rejecting ai/synthetic/llm/zwsp/fullwidth)');
    assert(speakingNotesOn[0][3].includes('银行') && speakingNotesOn[0][3].split('\u001f')[1] === '他去银行了。', 'includeTts:true must populate Speaking TTS field');

    const speakingNotesOff = inspected.multi_tts_off.notes.filter(n => n[1] === 1734620002004);
    assert.strictEqual(speakingNotesOff.length, 1);
    assert.strictEqual(speakingNotesOff[0][3].split('\u001f')[1], '', 'includeTts:false must leave Speaking TTS field empty (bug-1 #4)');
    const listeningNotesOff = inspected.multi_tts_off.notes.filter(n => n[1] === 1734620002003);
    assert(listeningNotesOff.length === 6 && listeningNotesOff[0][3].length > 0, 'Listening Sentence field must stay populated');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Milestone B / Pre-MVP: NativeRegTest pure Java checks (resolveFileChooserIntentSpec & MIGRATION_ERROR_SENTINEL)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm2_natreg_'));
  try {
    const genDir = path.join(tmpDir, 'gen');
    const compiledDir = path.join(tmpDir, 'compiled');
    const classesDir = path.join(tmpDir, 'classes');
    for (const d of [genDir, compiledDir, classesDir]) fs.mkdirSync(d, { recursive: true });
    const flatZip = path.join(compiledDir, 'res.zip');
    execFileSync(AAPT2, ['compile', '--dir', path.join(ROOT, 'res'), '-o', flatZip], { stdio: 'pipe' });
    execFileSync(AAPT2, ['link', '-o', path.join(tmpDir, 'linked.apk'), '-I', ANDROID_JAR, '--manifest', path.join(ROOT, 'AndroidManifest.xml'), '--java', genDir, flatZip], { stdio: 'pipe' });
    const rJava = path.join(genDir, 'com', 'nara', 'dragonmine', 'v2', 'R.java');
    const testJava = path.join(tmpDir, 'NativeRegTest.java');
    fs.writeFileSync(testJava, `
package com.nara.dragonmine.v2;
import java.util.Arrays;
public class NativeRegTest {
    private static void eq(Object a, Object b, String msg) {
        if (a == null ? b != null : !a.equals(b)) throw new AssertionError(msg + ": got=" + a + " exp=" + b);
    }
    public static void main(String[] args) {
        eq(MainActivity.MIGRATION_ERROR_SENTINEL, "__DM_MIGRATION_ERROR__", "sentinel");
        MainActivity.FileChooserIntentSpec s;
        for (String[] inp : new String[][] { {".srt"}, {".vtt"}, {".txt"}, {"text/plain"}, {".SRT,.VTT"} }) {
            s = MainActivity.resolveFileChooserIntentSpec(inp);
            eq(s.mimeType, "*/*", "transcript mime " + Arrays.toString(inp));
            eq(s.title, "Pick Transcript / Subtitle", "transcript title " + Arrays.toString(inp));
        }
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { ".json" });
        eq(s.mimeType, "*/*", "json mime"); eq(s.title, "Pick Backup JSON", "json title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { "image/*" });
        eq(s.mimeType, "image/*", "image mime"); eq(s.title, "Pick Screenshot", "image title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { "audio/*" });
        eq(s.mimeType, "audio/*", "audio mime"); eq(s.title, "Pick Audio Clip", "audio title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { ".mp3" });
        eq(s.mimeType, "*/*", "mp3 mime"); eq(s.title, "Pick Audio Clip", "mp3 title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { "image/*", ".srt" });
        eq(s.mimeType, "*/*", "mixed mime"); eq(s.title, "Pick File", "mixed title");
        s = MainActivity.resolveFileChooserIntentSpec(null);
        eq(s.mimeType, "image/*", "null mime"); eq(s.title, "Pick Screenshot", "null title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] {});
        eq(s.mimeType, "image/*", "empty mime"); eq(s.title, "Pick Screenshot", "empty title");
        s = MainActivity.resolveFileChooserIntentSpec(new String[] { "  .TXT , text/plain  " });
        eq(s.mimeType, "*/*", "comma/upper mime"); eq(s.title, "Pick Transcript / Subtitle", "comma/upper title");
        System.out.println("NATREG_OK");
    }
}
`, 'utf8');
    execFileSync('javac', ['-encoding', 'UTF-8', '--release', '11', '-cp', ANDROID_JAR, '-d', classesDir, rJava, ...JAVA_FILES.map(f => path.join(SRC, f)), testJava], { stdio: 'pipe' });
    const out = execFileSync('java', ['-cp', `${classesDir}${path.delimiter}${ANDROID_JAR}`, 'com.nara.dragonmine.v2.NativeRegTest'], { encoding: 'utf8' });
    assert(out.includes('NATREG_OK'), 'NativeRegTest failed: ' + out);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Milestone B: dm-freq.js BMP purity, cumulative subsets & post-夜 segSet', () => {
  const freqSrc = fs.readFileSync(path.join(WWW, 'dm-freq.js'), 'utf8');
  const sb = { Set, Array, Object, String };
  sb.window = sb;
  vm.runInNewContext(freqSrc, sb, { filename: 'dm-freq.js' });
  const F = sb.DMFreq;
  assert.deepStrictEqual(Array.from(F.getTiers()), ['off', 'hsk1', 'hsk2', 'hsk3']);
  assert.strictEqual(F.getTierSet('off').size, 0);
  const h1 = F.getTierSet('hsk1');
  const h2 = F.getTierSet('hsk2');
  const h3 = F.getTierSet('hsk3');
  assert(h1.size > 200 && h2.size > h1.size && h3.size > h2.size, 'tier counts must grow strictly');
  for (const w of h1) assert(h2.has(w), 'hsk1 must be subset of hsk2: ' + w);
  for (const w of h2) assert(h3.has(w), 'hsk2 must be subset of hsk3: ' + w);
  const bmpOnly = /^[\u4E00-\u9FFF]+$/;
  for (const w of h3) assert(bmpOnly.test(w), 'non-BMP char in DMFreq tier: ' + w);
  const seg = F.getSegSet();
  for (const w of seg) assert(w.length >= 2 && bmpOnly.test(w), 'segSet entry must be 2+ BMP chars: ' + w);
  for (const postYe of ['不知道', '什么时候', '开始', '学习', '虽然', '但是', '还是', '银行', '朋友', '时间', '着急']) {
    assert(F.hasSegWord(postYe), 'segSet must cover post-夜 everyday word: ' + postYe);
  }
});

test('Milestone B: dm-reader.js parsing, post-夜 seg, CP4 filter, CP3 mined, 600-cue perf & AI guard', () => {
  const batchSrc = fs.readFileSync(path.join(WWW, 'dm-batch.js'), 'utf8');
  const freqSrc = fs.readFileSync(path.join(WWW, 'dm-freq.js'), 'utf8');
  const dictSrc = fs.readFileSync(path.join(WWW, 'pinyin_dict.js'), 'utf8');
  const readerSrc = fs.readFileSync(path.join(WWW, 'dm-reader.js'), 'utf8');
  let lsReads = 0;
  const sb = {
    Set, Map, Int32Array, Array, Object, String, Number, Math, RegExp, Date, Error,
    localStorage: { getItem: () => { lsReads++; return null; } }
  };
  sb.window = sb;
  vm.runInNewContext(dictSrc, sb, { filename: 'pinyin_dict.js' });
  vm.runInNewContext(batchSrc, sb, { filename: 'dm-batch.js' });
  vm.runInNewContext(freqSrc, sb, { filename: 'dm-freq.js' });
  vm.runInNewContext(readerSrc, sb, { filename: 'dm-reader.js' });
  const R = sb.DMReader;
  const F = sb.DMFreq;
  const B = sb.DMBatch;

  // .srt with HTML XSS payload stays inert plain text
  const srt = [
    '1',
    '00:00:01,200 --> 00:00:03,500',
    '<i>{\\an8}我不知道我们什么时候开始学习中文。</i>',
    '',
    '2',
    '00:00:04,000 --> 00:00:06,100',
    '虽然外面下雨，<img src=x onerror="window._xss=1">但是他还是去了银行。'
  ].join('\n');
  const pSrt = R.parseTranscript(srt, { format: 'auto' });
  assert.strictEqual(pSrt.format, 'srt');
  assert.strictEqual(pSrt.cues.length, 2);
  assert.strictEqual(pSrt.cues[0].startMs, 1200);
  assert.strictEqual(pSrt.cues[0].endMs, 3500);
  assert(!pSrt.cues[0].text.includes('<i>') && !pSrt.cues[0].text.includes('{\\an8}'));
  assert(!/<script/i.test(pSrt.cues[1].text), 'parseTranscript must never emit <script> HTML');

  // .vtt WEBVTT / NOTE / STYLE / tags
  const vtt = [
    'WEBVTT',
    '',
    'NOTE comment block',
    '',
    'STYLE',
    '::cue { color: white; }',
    '',
    '00:01.000 --> 00:02.500 align:start',
    '<v Speaker><b>你好</b><c.yellow>朋友</c>'
  ].join('\n');
  const pVtt = R.parseTranscript(vtt, { format: 'auto' });
  assert.strictEqual(pVtt.format, 'vtt');
  assert.strictEqual(pVtt.cues.length, 1);
  assert.strictEqual(pVtt.cues[0].text, '你好朋友');

  // YouTube timestamps endMs = nextStartMs
  const yt = '0:05 你好朋友\n0:12 我们开始吧\n1:00:00 结束了';
  const pYt = R.parseTranscript(yt, { format: 'auto' });
  assert.strictEqual(pYt.format, 'yt');
  assert.strictEqual(pYt.cues.length, 3);
  assert.strictEqual(pYt.cues[0].startMs, 5000);
  assert.strictEqual(pYt.cues[0].endMs, 12000);
  assert.strictEqual(pYt.cues[1].endMs, 3600000);

  // Article preserves 1：30开会, decimals, quotes
  const art = '1. 1：30开会，价格3.5元，“你好”！';
  const pArt = R.parseTranscript(art, { format: 'article' });
  assert.strictEqual(pArt.cues.length, 1);
  assert(pArt.cues[0].text.includes('1：30开会') && pArt.cues[0].text.includes('3.5元') && pArt.cues[0].text.includes('“你好”'));

  // Surrogate-safe cap
  const over = '中'.repeat(R.MAX_INPUT_CHARS) + '\uD83D\uDE00';
  const pCap = R.parseTranscript(over, { format: 'article' });
  assert.strictEqual(pCap.truncated, true);
  assert(!/[\uD800-\uDBFF]$/.test(pCap.cues[0] ? pCap.cues[0].text : ''), 'must not split trailing high surrogate');

  // Post-夜 segmentation + len=6 + Ext-A isHanziChar
  assert.strictEqual(R.isHanziChar('\u3400'), true);
  const seg1 = Array.from(R.tokenizeForReader('我不知道我们什么时候开始学习中文。', null, F, sb.PINYIN_PHRASES).filter(t => t.isHz), t => t.text);
  assert.deepStrictEqual(seg1, ['我', '不知道', '我们', '什么时候', '开始', '学习', '中文']);
  const seg2 = Array.from(R.tokenizeForReader('虽然外面下雨，但是他还是去了银行。', null, F, sb.PINYIN_PHRASES).filter(t => t.isHz), t => t.text);
  assert.deepStrictEqual(seg2, ['虽然', '外面', '下雨', '但是', '他', '还是', '去', '了', '银行']);
  const lex6 = new Map([['一二三四五六', 'yī èr sān sì wǔ liù']]);
  const seg6 = Array.from(R.tokenizeForReader('一二三四五六好', lex6, F, sb.PINYIN_PHRASES).filter(t => t.isHz), t => t.text);
  assert.strictEqual(seg6[0], '一二三四五六');

  // CP4 non-vocab filter
  for (const nv of ['2026年', '12月', '29日', '50块', '三点半', '第2集', '哈利·波特', '百分之十']) {
    assert.strictEqual(R.isNonVocabToken(nv), true, 'CP4 expected non-vocab: ' + nv);
  }
  for (const rv of ['一定', '一起', '东西', '一点', '十分', '万一', '千万', '一般', '一直', '一样', '一下']) {
    assert.strictEqual(R.isNonVocabToken(rv), false, 'CP4 must keep real word: ' + rv);
  }
  const translitToks = R.tokenizeForReader('哈利·波特在笑', null, F, sb.PINYIN_PHRASES);
  assert(translitToks.some(t => t.text === '哈利·波特' && t.isNonVocab), 'transliteration must stay merged & non-vocab');

  // CP3 already-mined + fail-closed AI guard in buildMinePayload
  const existingKeys = B.buildExistingSet(['你好世界！']);
  const ses = R.createSession([
    { id: 'c1', text: '你好世界！', startMs: 0, endMs: 1000, sourceType: 'native' },
    { id: 'c2', text: '人工智能测试。', startMs: 1000, endMs: 2000, sourceType: 'synthetic' }
  ], new Set(['你好']), { existingKeys, freqApi: F, pinyinPhrases: sb.PINYIN_PHRASES });
  assert.strictEqual(ses.isAlreadyMined(0), true);
  assert.strictEqual(ses.getCounts().alreadyMined, 1);
  const aiPay = ses.buildMinePayload(1, '测试', { hint: 'test', sourceType: 'native' });
  assert.strictEqual(aiPay.sourceType, 'ai', 'non-native cue must force ai');
  assert.strictEqual(aiPay.canSpeak, false);
  assert.strictEqual(aiPay.aiBlockedSpeaking, true);

  // 600-cue perf + zero localStorage reads
  const cues600 = Array.from({ length: 600 }, (_, i) => ({
    id: 'q' + i,
    text: (i % 6 === 0) ? '虽然外面下雨，但是他还是去了银行。' : '我不知道我们什么时候开始学习中文。',
    startMs: i * 1000,
    endMs: (i + 1) * 1000,
    sourceType: 'native'
  }));
  lsReads = 0;
  const s600 = R.createSession(cues600, new Set(['我', '我们', '他', '了', '去']), { freqApi: F, pinyinPhrases: sb.PINYIN_PHRASES });
  const t0 = Date.now();
  const rMk = s600.markTokenKnown('虽然');
  const elapsed = Date.now() - t0;
  assert.strictEqual(lsReads, 0, 'dm-reader must perform ZERO localStorage.getItem calls');
  assert.strictEqual(rMk.deltaCues.length, 100);
  assert(elapsed < 10, `markTokenKnown(100 cues) must be <10ms, took ${elapsed}ms`);
});

test('Milestone B / Pre-MVP: v2-store v5, reader isolation, perf <=10 reads, unmerge, importMeta, drafts & corrupt backups', () => {
  const storeSrc = fs.readFileSync(path.join(WWW, 'v2-store.js'), 'utf8');
  const freqSrc = fs.readFileSync(path.join(WWW, 'dm-freq.js'), 'utf8');
  const mediaSrc = fs.readFileSync(path.join(WWW, 'dm-media.js'), 'utf8');
  const dictSrc = fs.readFileSync(path.join(WWW, 'pinyin_dict.js'), 'utf8');

  function mkEnv(seedCards, seedMeta) {
    const mem = new Map();
    if (seedCards) mem.set('dragonmine_cards_v1', JSON.stringify(seedCards));
    if (seedMeta) mem.set('dragonmine_meta_v2', JSON.stringify(seedMeta));
    let getCount = 0;
    let failKey = null;
    const ls = {
      getItem: k => { getCount++; return mem.has(k) ? mem.get(k) : null; },
      setItem: (k, v) => { if (failKey === k) { const e = new Error('Quota'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, String(v)); },
      removeItem: k => mem.delete(k)
    };
    const sb = {
      localStorage: ls,
      console, Date, Math, Set, Map, Array, Object, String, Number, JSON, RegExp, Error, Promise,
      setTimeout: fn => { fn(); return 1; },
      clearTimeout: () => {},
      loadCards: () => JSON.parse(ls.getItem('dragonmine_cards_v1') || '[]'),
      saveCards: c => { ls.setItem('dragonmine_cards_v1', JSON.stringify(c)); return true; },
      autoPinyin: t => t,
      colorPinyinHtml: p => String(p || ''),
      escHtml: s => String(s || ''),
      toast: () => {},
      freshId: () => 'id_' + Math.random().toString(36).slice(2, 8)
    };
    sb.window = sb;
    vm.runInNewContext(dictSrc, sb, { filename: 'pinyin_dict.js' });
    vm.runInNewContext(freqSrc, sb, { filename: 'dm-freq.js' });
    vm.runInNewContext(storeSrc, sb, { filename: 'v2-store.js' });
    return { sb, DM2: sb.DM2, DMFreq: sb.DMFreq, mem, ls, resetReads: () => { getCount = 0; }, getReads: () => getCount, setFailKey: k => { failKey = k; } };
  }

  // 1. v4 -> v5 migration & readerPrefs export/import merge
  const e1 = mkEnv([{ id: 'c1', meaning: 'Hi', exported: false, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1::你好}}' }] }], {
    schemaVersion: 4,
    sceneMeta: {},
    wordMeta: { '你好': { status: 'familiar', meaning: 'hello' } },
    charMeta: {}, hmmCast: {}, dismissedDupPairs: [], collections: []
  });
  const m5 = e1.DM2.migrateToV2();
  assert.strictEqual(m5.schemaVersion, 5);
  assert.strictEqual(m5.wordMeta['你好'].meaning, 'hello');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(e1.DM2.getReaderPrefs())), { baselineTier: 'off', knownWords: [], ignoredTokens: [] });
  e1.DM2.setReaderPrefs({ baselineTier: 'hsk2', knownWords: ['银行'], ignoredTokens: ['哈哈'] });
  const exp = e1.DM2.exportMeta();
  assert.strictEqual(exp.schemaVersion, 5);
  const e1b = mkEnv();
  e1b.DM2.setReaderPrefs({ baselineTier: 'off', knownWords: ['朋友'] });
  assert.strictEqual(e1b.DM2.importMeta(exp), true);
  assert(e1b.DM2.getReaderPrefs().knownWords.includes('朋友') && e1b.DM2.getReaderPrefs().knownWords.includes('银行'));
  assert(e1b.DM2.getReaderPrefs().ignoredTokens.includes('哈哈'));

  // 2. Two-tier isolation & wordMeta demotion override
  const wordsBefore = e1.DM2.getWordsIndex().length;
  const dupsBefore = e1.DM2.detectWordDuplicates().length;
  const snapK = e1.DM2.markReaderTokenKnown('学习');
  assert.strictEqual(snapK.mode, 'readerPrefs');
  assert.strictEqual(e1.DM2.getWordsIndex().length, wordsBefore, 'readerPrefs known word must NOT pollute #tab-words');
  assert.strictEqual(e1.DM2.detectWordDuplicates().length, dupsBefore);
  assert(e1.DM2.getReaderKnownSet(e1.DMFreq).has('学习'));
  // Demoting in wordMeta overrides readerPrefs.knownWords
  e1.DM2.setWordMeta('学习', { status: 'learning' });
  assert(!e1.DM2.getReaderKnownSet(e1.DMFreq).has('学习'), 'wordMeta learning must override readerPrefs knownWords');
  assert(!e1.DM2.getReaderPrefs().knownWords.includes('学习'));

  // 3. 300 scenes x 6 lines getWordsIndex() localStorage.getItem() <= 10 (bug-2 #7) + len=6 (bug-2 #8)
  const bigCards = Array.from({ length: 300 }, (_, i) => ({
    id: 'sc_' + i,
    meaning: 'Scene ' + i,
    exported: false,
    sentences: Array.from({ length: 6 }, (_, j) => ({
      id: 's_' + j,
      plain: '不好意思啦我今天去了银行。',
      ankiCloze: '{{c1::不好意思啦}}我今天去了银行。'
    }))
  }));
  const eBig = mkEnv(bigCards);
  eBig.DM2.setWordMeta('不好意思啦', { meaning: 'excuse me' });
  eBig.resetReads();
  const wiBig = eBig.DM2.getWordsIndex();
  assert(eBig.getReads() <= 10, `getWordsIndex() must do <=10 getItem calls on 300x6 scenes, did ${eBig.getReads()}`);
  assert(wiBig.some(w => w.headword === '不好意思啦'), '5-char phrase must match via len=6 segmentation');

  // 4. unmergeWord multi-line round-trip (bug-2 #5)
  const eUm = mkEnv([{
    id: 'sc_um', meaning: 'Um', exported: false,
    sentences: [
      { id: 'u1', plain: '我着及。', ankiCloze: '我{{c1::着及}}。' },
      { id: 'u2', plain: '你着及吗？', ankiCloze: '你{{c1::着及}}吗？' }
    ]
  }]);
  eUm.DM2.mergeWords('着急', '着及', { rewriteScenes: true });
  const uRes = eUm.DM2.unmergeWord('着急', '着及');
  assert.strictEqual(uRes.restoredCount, 2, 'both lines must restore cleanly without self-conflict');
  assert.strictEqual(uRes.conflictCount, 0);

  // 5. importMeta alias-vs-standalone collision guard (bug-2 #10)
  const eCol = mkEnv();
  eCol.DM2.setWordMeta('着及', { meaning: 'LOCAL_MEANING' });
  eCol.DM2.importMeta({
    schemaVersion: 5,
    wordMeta: { '着急': { meaning: 'INC_MEANING', aliases: ['着及'] } }
  });
  assert.strictEqual(eCol.DM2.resolveHeadword('着及'), '着及', 'incoming alias must not shadow local standalone key');
  assert.strictEqual(eCol.DM2.getWordMeta('着及').meaning, 'LOCAL_MEANING');

  // 6. isCardFullyExportedForTargets legacy & untargeted-AI (bug-2 #2, bug-3 #6)
  assert.strictEqual(e1.DM2.isCardFullyExportedForTargets({
    exported: false, exportedDecks: { reading: 100, listening: 100, speaking: 100 }
  }), false, 'untargeted card queued for legacy must return false');
  assert.strictEqual(e1.DM2.isCardFullyExportedForTargets({
    sourceType: 'ai', exported: false, exportedDecks: { reading: 100, listening: 100, speaking: 0 },
    sentences: [{ id: 's1', plain: '测试', ankiCloze: '{{c1::测试}}' }]
  }, ['reading', 'listening', 'speaking']), true, 'untargeted AI card exported to R+L must return true (skipping speaking)');

  // 7. collectMineDraft/restoreMineDraft provenance + Reading/Batch + corrupt draft backup (bug-3 #1, #2, #5)
  const fakeEls = {
    mineSourceSelect: { value: 'ai' },
    mineStudiedChk: { checked: false },
    mineDeckReadingChk: { checked: true },
    mineDeckListeningChk: { checked: false },
    mineDeckSpeakingChk: { checked: false },
    mineDeckLegacyChk: { checked: false },
    rpTargetIn: { value: '银行' },
    rpMeaningIn: { value: 'bank' },
    rpLinesIn: { value: '我去银行。' },
    rpEmitListeningChk: { checked: true },
    rpStudiedChk: { checked: false },
    bpRowsIn: { value: '他吃饭 | 吃饭 | eat' },
    bpDeckListeningChk: { checked: true },
    bpDeckSpeakingChk: { checked: true },
    bpStudiedChk: { checked: true },
    meaningInput: { value: '' },
    hmmInput: { value: '' },
    sceneContextSelect: { value: 'default' },
    mineLocalOnlyChk: { checked: false },
    sceneFrontHintChk: { checked: false }
  };
  const eDr = mkEnv();
  eDr.sb.document = { getElementById: id => fakeEls[id] || null };
  eDr.sb._getMineMode = () => 'batch';
  eDr.sb._getRpSource = () => 'ai';
  eDr.sb._getBpSource = () => 'ai';
  eDr.sb.getMineDraft = () => ({ currentImageData: '', currentBackImageData: '', sentenceSlots: [] });
  assert.strictEqual(eDr.DM2.saveMineDraftNow(), true);
  const dr = JSON.parse(eDr.mem.get('dragonmine_draft_v2'));
  assert.strictEqual(dr.sourceType, 'ai');
  assert.strictEqual(dr.studied, false);
  assert.strictEqual(dr.mineMode, 'batch');
  assert.strictEqual(dr.bpSource, 'ai');
  assert.strictEqual(eDr.DM2.hasMineDraft(), true);
  assert.strictEqual(eDr.DM2.restoreMineDraft(), true);
  assert.strictEqual(fakeEls.bpDeckSpeakingChk.checked, false, 'restoreMineDraft must force bpDeckSpeakingChk=false when bpSource=ai');
  eDr.mem.set('dragonmine_draft_v2', '{bad-draft');
  assert.strictEqual(eDr.DM2.restoreMineDraft(), false);
  assert.strictEqual(eDr.mem.get(eDr.DM2.DRAFT_CORRUPT_BACKUP_KEY), '{bad-draft');
  assert.strictEqual(eDr.DM2.consumeCorruptDraftWarning(), true);
  assert.strictEqual(eDr.DM2.consumeCorruptDraftWarning(), false);

  // 8. dm-media.js corrupt-backup ref retention (bug-2 #1)
  const hCards = 'a'.repeat(64) + '.png';
  const hDraft = 'b'.repeat(64) + '.jpg';
  const mMem = new Map([
    ['dragonmine_cards_v1_corrupt_backup', '{"image":"media:' + hCards + '"}'],
    ['dragonmine_draft_v2_corrupt_backup', '{"image":"media:' + hDraft + '"}']
  ]);
  const deleted = [];
  const mSb = {
    console, Map, Set, Promise, Date, Number, String, Array, JSON, Math, RegExp, Error,
    localStorage: { getItem: k => mMem.has(k) ? mMem.get(k) : null },
    AndroidBridge: {
      saveMedia: () => '{}',
      pruneUnusedMedia: json => { deleted.push(JSON.parse(json)); return 0; }
    }
  };
  mSb.window = mSb;
  vm.runInNewContext(mediaSrc, mSb, { filename: 'dm-media.js' });
  return mSb.DM_MEDIA.gc(new Set()).then(() => {
    const keepList = deleted[0] || [];
    assert(keepList.includes('media:' + hCards) && keepList.includes('media:' + hDraft), 'DM_MEDIA.gc must keep corrupt-backup refs, got: ' + JSON.stringify(keepList));
  });
});

test('Milestone B / Pre-MVP: ocr-helper mid-recognize error, dm-batch bug-1 #8..#13, index/shell/words fixes', async () => {
  const ocrSrc = fs.readFileSync(path.join(WWW, 'ocr-helper.js'), 'utf8');
  const batchSrc = fs.readFileSync(path.join(WWW, 'dm-batch.js'), 'utf8');
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(WWW, 'v2-shell.js'), 'utf8');
  const wordsSrc = fs.readFileSync(path.join(WWW, 'v2-words.js'), 'utf8');

  // 1. ocr-helper.js mid-recognize worker error settles jobQueue (bug-3 #4)
  {
    let wIdx = 0;
    const sb = {
      URL, Promise, Error, Math, JSON, String, Array, setTimeout, clearTimeout,
      location: { href: 'https://appassets.local/www/index.html' },
      Image: function() {
        this.naturalWidth = 400; this.naturalHeight = 200;
        Object.defineProperty(this, 'src', { set: () => setImmediate(() => this.onload && this.onload()) });
      },
      document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => 'data:image/png;base64,AA==' }) },
      Tesseract: {
        createWorker: (_l, _o, opts) => {
          const cur = ++wIdx;
          return Promise.resolve({
            recognize: () => {
              if (cur === 1) {
                setImmediate(() => opts.errorHandler(new Error('mid-recognize crash')));
                return new Promise(() => {}); // hangs forever unless activeJobReject runs
              }
              return Promise.resolve({ data: { text: '恢复成功。' } });
            },
            terminate: () => {}
          });
        }
      }
    };
    sb.window = sb;
    vm.runInNewContext(ocrSrc, sb, { filename: 'ocr-helper.js' });
    await assert.rejects(() => sb.window.runDragonOcr('data:image/png;base64,AA==', null, { subtitleOnly: true, hanziOnly: true }), /mid-recognize crash/);
    const recovered = await sb.window.runDragonOcr('data:image/png;base64,AA==', null, { subtitleOnly: true, hanziOnly: true });
    assert(recovered.includes('恢复成功'), 'jobQueue must recover after mid-recognize crash');
  }

  // 2. dm-batch.js bug-1 #8..#13 + CP3 exports
  {
    const sb = { Set, Map, Array, Object, String, RegExp, Math };
    sb.window = sb;
    vm.runInNewContext(batchSrc, sb, { filename: 'dm-batch.js' });
    const B = sb.DMBatch;
    assert.strictEqual(typeof B.stripZwsp, 'function');
    assert.strictEqual(typeof B.hasHanzi, 'function');
    assert.strictEqual(typeof B.normalizeSentenceKey, 'function');
    assert.strictEqual(typeof B.buildExistingSet, 'function');
    // #8 fail-closed sourceType normalization in parseBatchRows
    for (const s of ['synthetic', 'llm', 'a\u200Bi', '\uFF41\uFF49']) {
      const r = B.parseBatchRows('你好 | 你好 | hi', { sourceType: s });
      assert.strictEqual(r.rows[0].aiBlockedSpeaking, true, 'must flag ' + JSON.stringify(s) + ' as aiBlockedSpeaking');
      assert.strictEqual(r.aiBlockedCount, 1, 'must increment aiBlockedCount for ' + JSON.stringify(s));
      assert.strictEqual(r.rows[0].canSpeak, false);
    }
    // #9 adjacent colon preserved
    assert.strictEqual(B.buildSpeakingCloze('他说:你好', ':你好', 'hi').ankiCloze, '他说:{{c1::你好::hi}}');
    // #10 case-sensitive existing cloze + match 2 outside braces
    const m2 = B.buildSpeakingCloze('{{出发}}然后出发', '出发', 'go');
    assert.strictEqual(m2.ok, true);
    assert(m2.ankiCloze.includes('{{出发}}然后{{c1::出发::go}}'), 'must skip braced match and cloze outside');
    // #11 preserves 1：30开会
    assert.strictEqual(B.cleanLinePrefix('1：30开会'), '1：30开会');
    assert.strictEqual(B.cleanLinePrefix('(1) 你好'), '你好');
    assert.strictEqual(B.cleanLinePrefix('（1）你好'), '你好');
    // #12 bare prefix blank
    assert.strictEqual(B.parseReadingPack('1.\n-\n—\n你好').lines.length, 1);
    // #13 ***bold italic*** and __proto__ preservation
    assert.strictEqual(B.stripMarkdownInline('***你好*** __proto__'), '你好 __proto__');
  }

  // 3. index.html cleanCardMarkup balanced spans (bug-4 #10), parseBackupPayload array/whitespace-cloze (bug-2 #9), dkLblMap prototype safety (bug-4 #13), runMineOcr concurrent OCR #2 guard (bug-3 #9)
  {
    const m = html.match(/function ensureSentenceIds[\s\S]*?function freshId/);
    const m2 = html.match(/function cleanCardMarkup[\s\S]*?function importBackupJson/);
    const sb = { escHtml: s => String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
    sb.window = sb;
    vm.runInNewContext(m[0].replace(/function freshId$/, '') + '\n' + m2[0].replace(/function importBackupJson$/, ''), sb);
    assert.strictEqual(sb.cleanCardMarkup('<span class="t1">a'), '<span class="t1">a</span>', 'unclosed span must be closed');
    assert.strictEqual(sb.cleanCardMarkup('a</span><script>x</script>'), 'a&lt;/span&gt;&lt;script&gt;x&lt;/script&gt;', 'stray close & script must be escaped');
    assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [], meta: [] }), /Invalid meta/);
    assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [], stats: [] }), /Invalid stats/);
    assert.throws(() => sb.parseBackupPayload({ version: 2, cards: [], settings: [] }), /Invalid settings/);
    assert.throws(() => sb.parseBackupPayload({ version: 1, cards: [{ id: 'c1', createdAt: 1, sentences: [{ id: 's1', plain: '你好', ankiCloze: '{{c1:: ::hi}}' }] }] }), 'whitespace-only cloze must throw');

    assert(html.includes('Object.create(null)') && shellSrc.includes('const dkLblMap = Object.create(null);'), 'deck label maps must be null-prototype');
    // Positive bug-3 #9 check: OCR #1 finishing while OCR #2 is active on Image B must NOT unlock button
    const ocrFn = html.match(/async function runMineOcr\(\)[\s\S]*?\n\}/)[0];
    let res1, res2;
    const btn = { disabled: false, innerHTML: '<span>OCR</span>', textContent: '' };
    const oSb = {
      _savingScene: false, _imagePickGen: 1, _unlockOcrBtnAfterSave: null,
      currentBackImageData: '', currentImageData: 'imgA', sentenceSlots: [{ text: '' }],
      mediaUrl: x => x, document: { getElementById: id => id === 'ocrShotBtn' ? btn : null },
      window: { runDragonOcr: src => new Promise(r => { if (src === 'imgA') res1 = r; else res2 = r; }) },
      onSentenceInput: () => {}, addSentenceSlot: () => {}, renderSentences: () => {}, toast: () => {}, String, Math
    };
    vm.runInNewContext(ocrFn, oSb);
    const p1 = oSb.runMineOcr();
    oSb._imagePickGen = 2; oSb.currentImageData = 'imgB'; btn.disabled = false;
    const p2 = oSb.runMineOcr();
    res1('旧'); await p1;
    assert.strictEqual(btn.disabled, true, 'bug-3 #9: stale OCR #1 must NOT unlock button during active OCR #2');
    res2('新'); await p2;
    assert.strictEqual(btn.disabled, false, 'active OCR #2 must unlock button');
  }

  // 4. v2-shell.js empty-meaning #sdTitleIn preservation (bug-4 #2) & v2-words.js async readText() race guard (bug-4 #6)
  {
    assert(shellSrc.includes('value="\' + escA(sc.meaning || \'\') + \'" placeholder="\' + escA(sc._title'), '#sdTitleIn must use sc.meaning as value and sc._title as placeholder');
    assert(shellSrc.includes('decksChanged') && shellSrc.includes('contentChanged'), 'saveSceneMetaDetail must separate decksChanged from contentChanged');
    assert(wordsSrc.includes('var pasteReqSeq = 0;') && wordsSrc.includes('snap.seq !== pasteReqSeq || activeWord !== snap.word || !wordEditing'), 'v2-words must guard async clipboard paste against word switch/close/edit exit');
  }
});

Promise.all(asyncPending).then(() => {
  console.log(`\nSummary: ${passed} passed, ${process.exitCode ? 'with failures' : '0 failed'}`);
});
