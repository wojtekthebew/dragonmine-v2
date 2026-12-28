#!/usr/bin/env python3
"""Headless Chromium E2E test suite for DragonMine v2 (M1 bug fixes + M2 Words & Word Detail)."""
import functools
import http.server
import json
import os
import sys
import threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, 'assets', 'www')
SCREENSHOT_DIR = os.environ.get('DM2_SCREENSHOT_DIR', '').strip()
CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: content:; "
    "worker-src 'self' blob:; "
    "object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
)


class CspHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', CSP)
        super().end_headers()

    def log_message(self, format, *args):
        pass


def make_seed_js():
    return """() => {
      const mkImg = (label, bg) => {
        const cv = document.createElement('canvas');
        cv.width = 320; cv.height = 180;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = '#e2c685'; ctx.font = 'bold 28px sans-serif';
        ctx.fillText(label, 24, 96);
        return cv.toDataURL('image/png');
      };
      const img1 = mkImg('Scene 1', '#14241b');
      const img1Orig = mkImg('Scene 1 ORIG', '#1c3326');
      const img2 = mkImg('Scene 2', '#261818');
      const now = Date.now();
      const cards = [
        {
          id: 'dm_sc1',
          createdAt: now - 86400000 * 2,
          exported: false,
          image: img1,
          backImage: img1Orig,
          meaning: "Don't worry yet",
          hmm: 'Actor in tavern',
          contextMode: 'off',
          sceneFrontHint: false,
          sentences: [{
            id: 'sent_1',
            plain: "先别'着急'！",
            pinyin: 'xiān bié zháo jí',
            pinyinHtml: '<span class="t1">xiān</span> <span class="t2">bié</span> <span class="t2">zháo</span> <span class="t2">jí</span>',
            targetWord: '着急',
            ankiCloze: '先别{{c1::着急}}！',
            maskedHtml: '先别<span class="blank">[ ___ ]</span>！',
            revealHtml: '先别<span style="color:#e2c685;text-decoration:underline">着急</span>！',
            widgetTeaser: '先别 [ ___ ] ！',
            hint: 'rush / worry'
          }]
        },
        {
          id: 'dm_sc2',
          createdAt: now - 86400000,
          exported: true,
          image: img2,
          backImage: '',
          meaning: 'OCR typo variant',
          hmm: '',
          contextMode: 'off',
          sceneFrontHint: false,
          sentences: [{
            id: 'sent_2',
            plain: '他很着及。',
            pinyin: 'tā hěn zhe jí',
            pinyinHtml: '<span class="t1">tā</span> <span class="t3">hěn</span> <span class="t0">zhe</span> <span class="t2">jí</span>',
            targetWord: '着及',
            ankiCloze: '他很{{c1::着及}}。',
            maskedHtml: '他很<span class="blank">[ ___ ]</span>。',
            revealHtml: '他很<span style="color:#e2c685;text-decoration:underline">着及</span>。',
            widgetTeaser: '他很 [ ___ ] 。',
            hint: 'anxious'
          }]
        }
      ];
      localStorage.setItem('dragonmine_cards_v1', JSON.stringify(cards));
      localStorage.setItem('dragonmine_meta_v2', JSON.stringify({
        schemaVersion: 2,
        sceneMeta: { dm_sc1: { title: "Don't worry yet", notes: 'ch1 boss', archived: false, localOnly: false } },
        activity: []
      }));
      DM2.migrateToV2();
      refreshUI();
    }"""


def run_suite(port, viewport):
    label = f"{viewport['width']}x{viewport['height']}"
    print(f"\n--- Testing viewport {label} ---")
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport=viewport)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(f'PAGEERROR: {e}'))
        page.on('console', lambda m: errors.append(f'CONSOLE.{m.type}: {m.text}') if m.type == 'error' else None)
        page.on('dialog', lambda d: d.accept())

        # 1. Cold-launch share intent routing
        page.add_init_script("""
          if (!sessionStorage.getItem('_init_share_done')) {
            sessionStorage.setItem('_init_share_done', '1');
            window._launchPayload = JSON.stringify({ tab: 'mine', cardId: '', sharedText: '你好朋友！', sharedImage: '' });
          } else {
            window._launchPayload = '{}';
          }
          window.AndroidBridge = {
            consumeMigrationJson: () => '',
            acknowledgeMigration: () => {},
            consumeLaunchPayload: () => { const r = window._launchPayload || '{}'; window._launchPayload = '{}'; return r; },
            syncWidgetState: (j) => { window._lastWidgetSync = JSON.parse(j); },
            scheduleReminder: () => {},
            speak: (t) => { window._lastSpoken = t; }
          };
        """)

        page.goto(f'http://127.0.0.1:{port}/index.html')
        page.wait_for_load_state('networkidle')
        assert page.eval_on_selector('#quickMineOverlay', 'el => !el.hidden'), 'Cold-launch sharedText must open Quick Mine'
        shared_val = page.eval_on_selector('#ta-0', 'el => el.value')
        assert shared_val == '你好朋友！', f'Expected shared text in #ta-0, got {shared_val!r}'

        # 2. Draft persistence across reload
        page.fill('#meaningInput', 'Greeting draft')
        page.check('#mineLocalOnlyChk')
        page.wait_for_timeout(350)
        page.reload()
        page.wait_for_load_state('networkidle')
        assert page.eval_on_selector('#meaningInput', 'el => el.value') == 'Greeting draft', 'Quick Mine draft meaning not restored after reload'
        assert page.eval_on_selector('#ta-0', 'el => el.value') == '你好朋友！', 'Quick Mine draft sentence not restored after reload'
        assert 'Resume Draft' in page.inner_text('#tab-home'), 'Home should show Resume Draft button'

        # 3. Save Local-only scene without clozes
        page.click('#fabQuickMine')
        page.click('button:has-text("Save Scene Card")')
        page.wait_for_timeout(150)
        assert page.evaluate('DM2.hasMineDraft()') is False, 'Draft must clear after saving scene'
        page.click('#quickMineOverlay .overlay-head button')  # Close Quick Mine

        # Verify local-only card is excluded from Anki queue/widget count
        w_sync = page.evaluate('window._lastWidgetSync')
        assert w_sync['queuedCount'] == 0, f'Local-only scene must not count in queuedCount, got {w_sync}'

        # Reset & seed rich v2 fixture for M1/M2 checks
        page.evaluate("() => { localStorage.clear(); }")
        page.reload()
        page.wait_for_load_state('networkidle')
        page.evaluate(make_seed_js())

        # 4. Layout & responsive header check
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        assert not overflow, f'Horizontal overflow detected on Home at {label}'
        pill_right = page.evaluate('document.getElementById("statPill").getBoundingClientRect().right')
        assert pill_right <= viewport['width'], f'#statPill clipped ({pill_right} > {viewport["width"]}) at {label}'
        assert page.eval_on_selector('#nav-home', 'el => el.getAttribute("aria-current")') == 'page'

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'home_v2_m2.png'))

        # 5. Scenes filter pill widths & persistent search focus
        page.click('#nav-scenes')
        active_w = page.evaluate('document.querySelector(\'[data-scene-filter="all"]\').getBoundingClientRect().width')
        assert active_w < 120, f'Active filter pill stretched unexpectedly: {active_w}px'
        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'scenes_v2_m2.png'))
        page.focus('#scenesSearchIn')
        page.keyboard.type('ch1')
        assert page.eval_on_selector('#scenesSearchIn', 'el => el.value') == 'ch1'
        assert page.evaluate('document.activeElement.id') == 'scenesSearchIn', 'Scenes search lost focus while typing'
        page.fill('#scenesSearchIn', '')

        # 6. Scene Detail v1.18 parity + TTS with apostrophe + Shot Editor Btm strip (Cover & Blur)
        page.click('#tab-scenes [data-open-scene="dm_sc1"]')
        page.wait_for_timeout(240)
        assert page.eval_on_selector('#fabQuickMine', 'el => getComputedStyle(el).display') == 'none', 'FAB should hide behind overlay'
        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'scene_detail_v2_m2.png'))
        page.click('#sceneDetailOverlay [data-speak]')
        spoken = page.evaluate('window._lastSpoken')
        assert spoken == "先别'着急'！", f'TTS failed with apostrophe: {spoken!r}'

        # Shot editor Btm strip in Blur & Cover modes + ensure no Resume Draft leak
        page.click('button:has-text("Edit Image")')
        page.wait_for_timeout(200)
        page.click('#shotDialog [data-tool="blur"]')
        page.click('#shotBtmStrip')
        page.click('#shotDialog [data-tool="cover"]')
        page.click('#shotBtmStrip')
        page.click('#shotUse')
        page.wait_for_timeout(150)
        assert page.evaluate('DM2.hasMineDraft()') is False, 'Editing scene image leaked into Quick Mine draft!'

        # Edit HMM + contextMode + save metadata
        page.fill('#sdHmmIn', 'Updated HMM cue')
        page.select_option('#sdContextSel', 'back')
        page.click('button:has-text("Save Changes")')
        page.wait_for_timeout(100)
        assert page.evaluate("loadCards().find(c => c.id === 'dm_sc1').hmm") == 'Updated HMM cue'

        # Add a new sentence inline inside Scene Detail
        page.click('[data-sd-add]')
        page.fill('#sdEditTa', '今天天气很好')
        page.click('#sdEditChips .chip:first-child')
        page.click('button[onclick="saveSdEditSentence()"]')
        page.wait_for_timeout(100)
        assert page.evaluate("loadCards().find(c => c.id === 'dm_sc1').sentences.length") == 2

        # 7. Words Tab & Word Detail (Milestone 2)
        page.click('#sceneDetailOverlay .overlay-head button')  # Back to Scenes
        page.click('#nav-words')
        page.wait_for_timeout(100)
        page.focus('#wordsSearchIn')
        page.keyboard.type('zheji')
        assert page.eval_on_selector('#wordsSearchIn', 'el => el.value') == 'zheji'
        assert page.evaluate('document.activeElement.id') == 'wordsSearchIn', 'Words search lost focus (IME bug!)'
        assert page.locator('#wordsResultsBox .word-row').count() == 2, 'Tone-stripped Pinyin search should match both 着急 and 着及'
        assert 'Duplicates (2)' in page.inner_text('#wordsFilterBar'), 'Duplicate badge missing'

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'words_tab_v2_m2.png'))

        page.click('#wordsSearchClear')
        page.click('#wordsResultsBox [data-open-word="着急"]')
        page.wait_for_timeout(100)

        # Duplicate merge first (while both share autoPinyin zhe jí) -> verify combined encounters
        page.click('#wordDetailOverlay [data-merge-source="着及"]')
        page.wait_for_timeout(100)
        assert 'Unmerge' in page.inner_text('#wordDetailOverlay'), 'Merged variant should show Unmerge control'
        assert '2' in page.inner_text('#wordDetailOverlay .stat-grid'), 'Merged encounters should total 2'

        # Familiarity status, custom Pinyin, meaning, notes, collections
        page.click('#wordDetailOverlay [data-wd-status="learning"]')
        page.fill('#wdPinyinIn', 'zháo jí')
        page.fill('#wdMeaningIn', 'to worry; rush')
        page.fill('#wdNotesIn', 'Often follows 先别')
        page.click('#wdSaveBtn')
        page.fill('#wdNewColIn', 'Tavern Lines')
        page.click('#wdAddColBtn')
        page.wait_for_timeout(240)

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.evaluate("document.getElementById('wordDetailOverlay').scrollTop = 0")
            page.wait_for_timeout(120)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'word_detail_v2_m2.png'))

        # Verify v2 backup payload includes wordMeta & collections
        bkp = page.evaluate("""() => ({
          version: 2,
          cards: loadCards(),
          meta: DM2.exportMeta(),
          stats: loadStats(),
          settings: loadSettings()
        })""")
        assert bkp['meta']['wordMeta']['着急']['status'] == 'learning'
        assert 'Tavern Lines' in [c['name'] for c in bkp['meta']['collections']]

        # Deep cross-nav & Back stack unwinding:
        # Currently at Word Detail (stack: [tab:home, tab:scenes, tab:words])
        # Jump to related scene dm_sc2 -> Back -> Word Detail -> unmerge -> unwind to Home
        page.click('#wordDetailOverlay .home-scene-tile[data-open-scene="dm_sc2"]')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden')
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.eval_on_selector('#wordDetailOverlay', 'el => !el.hidden'), 'Back from related scene must return to Word Detail!'
        # Now test unmerge round-trip
        page.click('#wordDetailOverlay [data-unmerge-alias="着及"]')
        page.wait_for_timeout(80)
        assert 'Unmerge' not in page.inner_text('#wordDetailOverlay'), 'Alias should disappear after unmerge'

        # Unwind rest of stack to Home and confirm root returns false
        steps = 0
        while page.evaluate('window._handleAndroidBack()') and steps < 10:
            steps += 1
        assert steps < 10, 'Back stack did not terminate cleanly'
        assert page.evaluate('v2GetActiveTab()') == 'home', 'Back stack must unwind to home'
        assert page.evaluate('window._handleAndroidBack()') is False, 'Root Back must return false to exit app'

        # Verify custom Pinyin search (zhao2ji2) in Words
        page.click('#nav-words')
        page.focus('#wordsSearchIn')
        page.keyboard.type('zhao2ji2')
        assert page.locator('#wordsResultsBox .word-row').count() == 1, 'Tone-numbered custom Pinyin search should match 着急'
        page.click('#wordsSearchClear')

        # 8. Sentences & Global Search persistent inputs
        page.click('#nav-sentences')
        page.focus('#sentsSearchIn')
        page.keyboard.type('zhao')
        assert page.eval_on_selector('#sentsSearchIn', 'el => el.value') == 'zhao'
        assert page.evaluate('document.activeElement.id') == 'sentsSearchIn', 'Sentences search lost focus!'

        page.click('button[aria-label="Search"]')
        page.wait_for_timeout(80)
        page.keyboard.type('Tavern')
        assert page.eval_on_selector('#globalSearchIn', 'el => el.value') == 'Tavern'
        assert page.evaluate('document.activeElement.id') == 'globalSearchIn', 'Global Search lost focus!'
        assert 'Tavern Lines' in page.inner_text('#globalSearchResultsBox'), 'Global Search should match Collections!'
        page.evaluate('window._handleAndroidBack()')  # Close search

        # 9. Widget teaser deep-link via onNativeLaunch
        page.evaluate("""() => {
          window._launchPayload = JSON.stringify({ tab: 'review', cardId: 'dm_sc1', sharedText: '', sharedImage: '' });
          window.onNativeLaunch();
        }""")
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden'), 'Widget card_id deep-link must open Scene Detail'

        browser.close()

    assert not errors, f'Console/page errors on {label}: {errors}'
    print(f"  PASS: {label} E2E suite (0 errors, 0 overflow)")


def main():
    if SCREENSHOT_DIR:
        os.makedirs(SCREENSHOT_DIR, exist_ok=True)
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(CspHandler, directory=WWW))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        for vp in ({'width': 360, 'height': 800}, {'width': 390, 'height': 844}):
            run_suite(port, vp)
        print("\nAll headless Chromium E2E checks passed!")
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    sys.exit(main())
