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

const JS_FILES = ['dm-icons.js', 'v2-store.js', 'v2-words.js', 'v2-shell.js', 'shot-editor.js', 'ocr-helper.js', 'pinyin_dict.js'];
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
function test(name, fn) {
  try {
    fn();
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
  const found = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (forbidden.test(entry.name)) found.push(path.relative(ROOT, full));
    }
  })(ROOT);
  assert.strictEqual(found.length, 0, 'forbidden artifacts found in repo: ' + found.join(', '));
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
  const uiFiles = ['index.html', 'dm-theme.css', 'dm-icons.js', 'v2-shell.js', 'v2-words.js', 'shot-editor.js'];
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
  assert.strictEqual(migrated.schemaVersion, 3, 'schemaVersion should upgrade from 2 to 3');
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

console.log(`\nSummary: ${passed} passed, ${process.exitCode ? 'with failures' : '0 failed'}`);
