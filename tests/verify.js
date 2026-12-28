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

const JS_FILES = ['v2-m1.js', 'shot-editor.js', 'ocr-helper.js', 'pinyin_dict.js'];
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

console.log('=== DragonMine v2 Verification Suite ===');

test('All standalone JS files pass node --check', () => {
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

test('Hygiene: no keystores, APKs, or zips inside repo', () => {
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
  assert(manifest.includes('android:versionCode="20"'), 'manifest versionCode mismatch');
  assert(manifest.includes('android:versionName="2.0-m1"'), 'manifest versionName mismatch');
  assert(manifest.includes('android:allowBackup="false"'), 'allowBackup must be false');
  assert(manifest.includes('android:authorities="com.nara.dragonmine.v2.files"'), 'provider authority mismatch');
  assert(/android:name="\.ReminderReceiver"\s+android:exported="false"/.test(manifest), 'ReminderReceiver must be exported=false');

  const mainJava = fs.readFileSync(path.join(SRC, 'MainActivity.java'), 'utf8');
  assert(!/@Override\s+public\s+boolean\s+shouldOverrideUrlLoading\s*\(\s*WebView\s+\w+\s*,\s*WebResourceRequest/.test(mainJava),
    'must omit @Override above shouldOverrideUrlLoading(WebView, WebResourceRequest) for android-23');
  for (const tok of [
    'https://appassets.local/www/index.html',
    'file:///android_asset/www/migrate.html',
    'fileMigrated_v116',
    'pendingMigrationJson',
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'exportBackupJson',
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

test('index.html asset refs exist and HTML IDs are unique', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const scriptSrcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/gi)].map(m => m[1]);
  assert(scriptSrcs.length > 0, 'expected external script tags in index.html');
  for (const src of scriptSrcs) {
    if (/^https?:|^data:/i.test(src)) continue;
    assert(fs.existsSync(path.join(WWW, src)), `missing asset referenced by index.html: ${src}`);
  }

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

test('ocr-helper.js registers window.runDragonOcr in Node VM', () => {
  const src = fs.readFileSync(path.join(WWW, 'ocr-helper.js'), 'utf8');
  const sandbox = { window: { location: { href: 'https://appassets.local/www/index.html' } }, URL, console };
  sandbox.self = sandbox.window;
  vm.runInNewContext(src, sandbox, { filename: 'ocr-helper.js' });
  assert.strictEqual(typeof sandbox.window.runDragonOcr, 'function', 'window.runDragonOcr should be a function');
});

console.log(`\nSummary: ${passed} passed, ${process.exitCode ? 'with failures' : '0 failed'}`);
