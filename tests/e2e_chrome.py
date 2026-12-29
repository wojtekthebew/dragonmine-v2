#!/usr/bin/env python3
"""Headless Chromium E2E test suite for DragonMine v2 (unified Xuan-Alabaster / Forest-Celadon UI)."""
import functools
import http.server
import os
import sys
import threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, 'assets', 'www')
SCREENSHOT_DIR = os.environ.get('DM2_SCREENSHOT_DIR', '').strip()
FIXTURE_DIR = os.environ.get('DM2_FIXTURE_DIR', '').strip()
CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: content:; "
    "worker-src 'self' blob:; "
    "object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
)


class CspHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if FIXTURE_DIR and self.path.startswith('/__fixture__/'):
            name = os.path.basename(self.path.split('?', 1)[0])
            fpath = os.path.join(FIXTURE_DIR, name)
            if os.path.isfile(fpath) and name.lower().endswith(('.png', '.jpg', '.jpeg')):
                ctype = 'image/png' if name.lower().endswith('.png') else 'image/jpeg'
                with open(fpath, 'rb') as f:
                    data = f.read()
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self.send_error(404)
            return
        return super().do_GET()

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', CSP)
        super().end_headers()

    def log_message(self, format, *args):
        pass


def has_real_fixtures():
    return bool(
        FIXTURE_DIR
        and os.path.isfile(os.path.join(FIXTURE_DIR, 'scene_tavern.png'))
        and os.path.isfile(os.path.join(FIXTURE_DIR, 'scene_courtyard.png'))
    )


def make_seed_js(use_fixtures=False):
    img_setup = """
      const img1 = '/__fixture__/scene_tavern.png';
      const img1Orig = '/__fixture__/scene_tavern.png?orig=1';
      const img2 = '/__fixture__/scene_courtyard.png';
    """ if use_fixtures else """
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
    """
    return """() => {""" + img_setup + """
      const now = Date.now();
      const cards = [
        {
          id: 'dm_sc1',
          createdAt: now - 86400000 * 2,
          exported: false,
          image: img1,
          backImage: img1Orig,
          meaning: "Don't worry yet",
          hmm: 'Blue robe traveler · Celadon teapot · Sunlit lattice',
          contextMode: 'off',
          sceneFrontHint: false,
          sentences: [{
            id: 'sent_1',
            plain: "先别'着急'！",
            pinyin: 'xiān bié zháo jí',
            pinyinHtml: '<span class="t1">xiān</span> <span class="t2">bié</span> <span class="t2">zháo</span> <span class="t2">jí</span>',
            targetWord: '着急',
            ankiCloze: "先别'{{c1::着急}}'！",
            maskedHtml: '先别\\'<span class="blank">[ ___ ]</span>\\'！',
            revealHtml: '先别\\'<span style="color:#e2c685;text-decoration:underline">着急</span>\\'！',
            widgetTeaser: "先别' [ ___ ] '！",
            hint: "Don't rush yet — have tea first."
          }]
        },
        {
          id: 'dm_sc2',
          createdAt: now - 86400000,
          exported: true,
          image: img2,
          backImage: '',
          meaning: 'Bamboo Pavilion · Rain',
          hmm: 'Wet stone tiles · Amber lanterns',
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
            hint: 'Anxious (OCR typo variant)'
          }]
        }
      ];
      localStorage.setItem('dragonmine_cards_v1', JSON.stringify(cards));
      localStorage.setItem('dragonmine_meta_v2', JSON.stringify({
        schemaVersion: 2,
        sceneMeta: { dm_sc1: { title: "Teahouse · First Greeting", notes: 'ch1 boss', archived: false, localOnly: false } },
        activity: []
      }));
      DM2.migrateToV2();
      refreshUI();
    }"""


def clear_toast(page):
    page.evaluate("() => { const t = document.getElementById('toast'); if (t) t.style.display = 'none'; clearTimeout(window._toastTimer); }")


def assert_no_overflow(page, label, overlay_id=None):
    info = page.evaluate("""(oid) => {
        const docO = document.documentElement.scrollWidth - window.innerWidth;
        const ov = oid ? document.getElementById(oid) : null;
        const ovO = ov ? (ov.scrollWidth - ov.clientWidth) : 0;
        return { docO, ovO };
    }""", overlay_id)
    assert info['docO'] <= 0 and info['ovO'] <= 0, f'Horizontal overflow on {label}: {info}'


def run_suite(port, viewport):
    label = f"{viewport['width']}x{viewport['height']}"
    print(f"\n--- Testing viewport {label} ---")
    use_fixtures = has_real_fixtures()
    errors = []
    local_origin = f'http://127.0.0.1:{port}/'
    external_requests = []
    def check_request(req):
        url = req.url
        if not (url.startswith(local_origin) or url.startswith('data:') or url.startswith('blob:')):
            external_requests.append(url)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport=viewport, device_scale_factor=2 if SCREENSHOT_DIR and viewport['width'] == 360 else 1)
        page = ctx.new_page()
        dialog_state = {'accept': True, 'messages': []}
        def on_dialog(d):
            dialog_state['messages'].append(d.message)
            if dialog_state['accept']:
                d.accept()
            else:
                d.dismiss()

        page.on('pageerror', lambda e: errors.append(f'PAGEERROR: {e}'))
        page.on('console', lambda m: errors.append(f'CONSOLE.{m.type}: {m.text}') if m.type == 'error' else None)
        page.on('request', check_request)
        page.on('requestfailed', lambda req: errors.append(f'REQUESTFAILED: {req.url} ({req.failure})') if req.url.startswith(local_origin) else None)
        page.on('dialog', on_dialog)

        def collect_sec_errors():
            try:
                found = page.evaluate("""() => {
                    const out = Array.isArray(window._dmSecErrors) ? window._dmSecErrors.slice() : [];
                    window._dmSecErrors = [];
                    return out;
                }""")
                errors.extend(found)
            except Exception:
                pass

        # 1. Cold-launch share intent routing
        page.add_init_script("""
          window._dmSecErrors = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window._dmSecErrors.push('CSP: ' + (e.violatedDirective || '') + ' blocked ' + (e.blockedURI || ''));
          });
          window.addEventListener('unhandledrejection', (e) => {
            window._dmSecErrors.push('UNHANDLED_REJECTION: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
          });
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

        # 2. Draft persistence across reload + draft indicator on Quick Mine shutter
        page.fill('#meaningInput', 'Greeting draft')
        if not page.eval_on_selector('#mineAdvDetails', 'el => el.open'):
            page.click('#mineAdvDetails summary')
        page.check('#mineLocalOnlyChk')
        page.wait_for_timeout(350)
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')
        assert page.eval_on_selector('#meaningInput', 'el => el.value') == 'Greeting draft', 'Quick Mine draft meaning not restored after reload'
        assert page.eval_on_selector('#ta-0', 'el => el.value') == '你好朋友！', 'Quick Mine draft sentence not restored after reload'
        assert 'Resume Draft' in page.inner_text('#tab-home'), 'Home should show Resume Draft link'
        assert page.eval_on_selector('#fabQuickMine', 'el => el.classList.contains("has-draft")'), 'Quick Mine shutter should show has-draft indicator'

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
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')
        page.evaluate("() => document.fonts.ready")
        page.evaluate(make_seed_js(use_fixtures))
        page.wait_for_load_state('networkidle')

        # 4. Layout, fonts, responsive header & 5-tab nav check
        loaded_fonts = page.evaluate("() => [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family))]")
        assert 'Plus Jakarta Sans' in loaded_fonts and 'Cormorant' in loaded_fonts, f'Offline fonts missing: {loaded_fonts}'
        assert_no_overflow(page, f'home@{label}')
        acts_right = page.evaluate('document.querySelector(".top-acts").getBoundingClientRect().right')
        assert acts_right <= viewport['width'] + 1, f'.top-acts clipped ({acts_right} > {viewport["width"]}) at {label}'
        assert page.eval_on_selector('#readyDot', 'el => !el.hidden'), '#readyDot should show when 1 scene is ready'
        assert page.eval_on_selector('#nav-home', 'el => el.getAttribute("aria-current")') == 'page'
        nav_clipped = page.evaluate("""() => [...document.querySelectorAll('.nav button')].filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.innerText)""")
        assert not nav_clipped, f'Bottom nav labels clipped at {label}: {nav_clipped}'

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'home_v2_m2.png'))

        # Verify Light / Dark Ink theme toggle flips color-scheme, data-theme & computed background (UI-11)
        assert page.eval_on_selector('meta[name="color-scheme"]', 'el => el.content') == 'light'
        assert page.evaluate('document.documentElement.dataset.theme') in ('light', None, '')
        bg_light = page.evaluate('getComputedStyle(document.body).backgroundColor')
        page.click('#themeToggleBtn')
        page.wait_for_timeout(120)
        assert page.eval_on_selector('meta[name="color-scheme"]', 'el => el.content') == 'dark'
        assert page.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert page.evaluate('localStorage.getItem("dragonmine_theme_v1")') == 'dark'
        bg_dark = page.evaluate('getComputedStyle(document.body).backgroundColor')
        assert bg_dark != bg_light, f'Dark Ink did not change backgroundColor: {bg_light} vs {bg_dark}'
        assert_no_overflow(page, f'home_dark@{label}')
        if SCREENSHOT_DIR and viewport['width'] == 360:
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'dark_ink_v2_m2.png'))
        page.click('#themeToggleBtn')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('meta[name="color-scheme"]', 'el => el.content') == 'light'
        assert page.evaluate('document.documentElement.dataset.theme') == 'light'
        assert page.evaluate('getComputedStyle(document.body).backgroundColor') == bg_light

        # Tablet adaptive grid check on Home (UI-12)
        if viewport['width'] >= 768:
            wrap_w = page.evaluate('document.querySelector("main.wrap").getBoundingClientRect().width')
            assert wrap_w > 640, f'Expected main.wrap > 640px at {label}, got {wrap_w}'
            home_cols = page.evaluate('getComputedStyle(document.querySelector(".home-grid")).gridTemplateColumns.split(" ").filter(Boolean).length')
            assert home_cols == 2, f'Expected 2-col .home-grid at {label}, got {home_cols}'

        # 5. Scenes filter tab widths & persistent search focus
        page.click('#nav-scenes')
        active_w = page.evaluate('document.querySelector(\'[data-scene-filter="all"]\').getBoundingClientRect().width')
        assert active_w < 120, f'Active filter tab stretched unexpectedly: {active_w}px'
        assert_no_overflow(page, f'scenes@{label}')
        if viewport['width'] >= 768:
            page.click('#scenesLayoutBtn')
            page.wait_for_timeout(60)
            sc_cols = page.evaluate('getComputedStyle(document.querySelector(".scene-grid")).gridTemplateColumns.split(" ").filter(Boolean).length')
            assert sc_cols == 3, f'Expected 3-col .scene-grid at {label}, got {sc_cols}'
            page.click('#scenesLayoutBtn')
            page.wait_for_timeout(60)
        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'scenes_v2_m2.png'))
        page.focus('#scenesSearchIn')
        page.keyboard.type('ch1')
        assert page.eval_on_selector('#scenesSearchIn', 'el => el.value') == 'ch1'
        assert page.evaluate('document.activeElement.id') == 'scenesSearchIn', 'Scenes search lost focus while typing'
        page.click('#scenesSearchClear')
        assert page.eval_on_selector('#scenesSearchIn', 'el => el.value') == ''

        # 6. Reading-first Scene Detail + Edit toggle + TTS + Shot Editor
        page.click('#tab-scenes [data-open-scene="dm_sc1"]')
        page.wait_for_timeout(240)
        assert page.eval_on_selector('#fabQuickMine', 'el => getComputedStyle(el).display') == 'none', 'Quick Mine shutter should hide behind overlay'
        assert page.locator('#sdHmmIn').count() == 0, 'Scene Detail must open in Reading View (no raw #sdHmmIn form)'
        assert 'Ctx:' in page.inner_text('#sceneDetailOverlay .sd-meta-line'), 'Scene Detail reading view must show contextMode label (STR-12)'
        assert page.locator('#sceneDetailOverlay .seg-inline button').count() == 2, 'Original | Masked toggle must appear when backImage differs'
        assert_no_overflow(page, f'scene_detail@{label}', 'sceneDetailOverlay')
        if SCREENSHOT_DIR and viewport['width'] == 360:
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'scene_detail_v2_m2.png'))
        page.click('#sceneDetailOverlay .dialogue-row [data-speak]')
        spoken = page.evaluate('window._lastSpoken')
        assert spoken == "先别'着急'！", f'TTS failed with apostrophe: {spoken!r}'

        # Enter Edit mode -> test Back exits Edit mode first -> re-enter Edit mode
        page.click('#sdEditToggleBtn')
        page.wait_for_timeout(100)
        assert page.eval_on_selector('#sdEditToggleBtn', 'el => el.getAttribute("aria-pressed")') == 'true'
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden'), 'Back must exit Scene Edit mode before closing overlay'
        assert page.locator('#sdHmmIn').count() == 0
        page.click('#sdEditToggleBtn')
        page.wait_for_timeout(100)
        assert page.locator('#sceneDetailOverlay .danger-zone [data-sd-action="delete-scene"]').count() == 1, 'Delete button must live inside .danger-zone'

        # Shot editor Btm strip in Blur & Cover modes + ensure no Resume Draft leak
        page.click('#sceneDetailOverlay button:has-text("Edit Image")')
        page.wait_for_timeout(200)
        page.click('#shotDialog [data-tool="blur"]')
        page.click('#shotBtmStrip')
        page.click('#shotDialog [data-tool="cover"]')
        page.click('#shotBtmStrip')
        page.click('#shotUse')
        page.wait_for_timeout(150)
        assert page.evaluate('DM2.hasMineDraft()') is False, 'Editing scene image leaked into Quick Mine draft!'

        # Edit HMM + contextMode + save metadata (returns to Reading View)
        page.fill('#sdHmmIn', 'Updated HMM cue')
        page.select_option('#sdContextSel', 'back')
        page.click('#sceneDetailOverlay button:has-text("Save Changes")')
        page.wait_for_timeout(100)
        assert page.evaluate("loadCards().find(c => c.id === 'dm_sc1').hmm") == 'Updated HMM cue'
        assert page.locator('#sdHmmIn').count() == 0, 'Save Changes should return to Reading View'
        assert 'Ctx: Back only' in page.inner_text('#sceneDetailOverlay .sd-meta-line'), 'Updated contextMode must show in reading view'

        # Re-enter Edit mode to add a new sentence inline
        page.click('#sdEditToggleBtn')
        page.wait_for_timeout(80)
        page.click('[data-sd-add]')
        page.fill('#sdEditTa', '今天天气很好')
        page.click('#sdEditChips .chip:first-child')
        page.click('button[onclick="saveSdEditSentence()"]')
        page.wait_for_timeout(100)
        assert page.evaluate("loadCards().find(c => c.id === 'dm_sc1').sentences.length") == 2

        # 7. Words Tab & Reading-first Word Detail (Milestone 2)
        page.click('#sceneDetailOverlay #sdEditToggleBtn')  # exit Edit mode
        page.click('#sceneDetailOverlay .overlay-head button')  # Back to Scenes
        page.click('#nav-words')
        page.wait_for_timeout(120)
        assert_no_overflow(page, f'words@{label}')
        mask_info = page.evaluate("""() => {
            const cs = getComputedStyle(document.getElementById('wordsFilterBar'));
            return { mask: cs.maskImage || 'none', wk: cs.webkitMaskImage || 'none' };
        }""")
        assert mask_info['mask'] == 'none' and mask_info['wk'] == 'none', f'#wordsFilterBar must not apply dim fade mask (UI-19): {mask_info}'
        if viewport['width'] >= 768:
            w_cols = page.evaluate('getComputedStyle(document.getElementById("wordsResultsBox")).gridTemplateColumns.split(" ").filter(Boolean).length')
            assert w_cols == 2, f'Expected 2-col #wordsResultsBox at {label}, got {w_cols}'
        page.focus('#wordsSearchIn')
        page.keyboard.type('zheji')
        assert page.eval_on_selector('#wordsSearchIn', 'el => el.value') == 'zheji'
        assert page.evaluate('document.activeElement.id') == 'wordsSearchIn', 'Words search lost focus (IME bug!)'
        assert page.locator('#wordsResultsBox .word-row').count() == 2, 'Tone-stripped Pinyin search should match both 着急 and 着及'
        dup_tab_txt = page.inner_text('#wordsFilterBar [data-words-filter="duplicates"]')
        assert 'Duplicates' in dup_tab_txt and '2' in dup_tab_txt, f'Duplicate filter missing/wrong: {dup_tab_txt!r}'

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.wait_for_timeout(240)
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'words_tab_v2_m2.png'))

        page.click('#wordsSearchClear')
        page.click('#wordsResultsBox [data-open-word="着急"]')
        page.wait_for_timeout(120)
        assert page.locator('#wdPinyinIn').count() == 0, 'Word Detail must open in Reading View (no raw #wdPinyinIn form)'
        assert_no_overflow(page, f'word_detail@{label}', 'wordDetailOverlay')

        # Enter Edit mode -> verify Back exits Edit first -> re-enter Edit mode
        page.click('#wdEditToggleBtn')
        page.wait_for_timeout(100)
        assert page.locator('#wdPinyinIn').count() == 1
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.eval_on_selector('#wordDetailOverlay', 'el => !el.hidden'), 'Back must exit Word Edit mode before closing overlay'
        assert page.locator('#wdPinyinIn').count() == 0
        page.click('#wdEditToggleBtn')
        page.wait_for_timeout(100)

        # Duplicate merge first (while both share autoPinyin zhe jí) -> verify combined encounters
        page.click('#wordDetailOverlay [data-merge-source="着及"]')
        page.wait_for_timeout(100)
        assert 'Unmerge' in page.inner_text('#wordDetailOverlay'), 'Merged variant should show Unmerge control'

        # Collection + custom Pinyin, meaning, notes -> Save returns to Reading View
        page.fill('#wdNewColIn', 'Tavern Lines')
        page.click('#wdAddColBtn')
        page.wait_for_timeout(100)
        page.fill('#wdPinyinIn', 'zháo jí')
        page.fill('#wdMeaningIn', 'to worry; rush')
        page.fill('#wdNotesIn', 'Often follows 先别')
        page.click('#wdSaveBtn')
        page.wait_for_timeout(120)
        assert '2' in page.inner_text('#wordDetailOverlay .wd-meta-line'), 'Merged encounters should total 2 in .wd-meta-line'

        # Distinct .wd-chop--* computed styles across all 4 statuses in Light and Dark Ink (UI-21)
        for theme_name in ('light', 'dark'):
            page.evaluate(f"setTheme('{theme_name}')")
            chop_styles = set()
            for st in ('new', 'learning', 'familiar', 'known'):
                page.click(f'#wordDetailOverlay [data-wd-status="{st}"]')
                page.wait_for_timeout(40)
                sig = page.evaluate("""() => {
                    const cs = getComputedStyle(document.querySelector('#wordDetailOverlay .wd-chop'));
                    return cs.backgroundColor + '|' + cs.borderTopColor + '|' + cs.color;
                }""")
                chop_styles.add(sig)
            assert len(chop_styles) == 4, f'Expected 4 distinct .wd-chop styles in {theme_name}, got {chop_styles}'
        page.evaluate("setTheme('light')")
        # Familiarity status sits directly in Reading View for one-tap grading
        page.click('#wordDetailOverlay [data-wd-status="learning"]')
        page.wait_for_timeout(180)

        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.evaluate("document.getElementById('wordDetailOverlay').scrollTop = 0")
            page.wait_for_timeout(120)
            clear_toast(page)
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

        # Deep cross-nav & Back stack unwinding
        page.click('#wordDetailOverlay .home-scene-tile[data-open-scene="dm_sc2"]')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden')
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.eval_on_selector('#wordDetailOverlay', 'el => !el.hidden'), 'Back from related scene must return to Word Detail!'
        page.click('#wdEditToggleBtn')
        page.wait_for_timeout(80)
        page.click('#wordDetailOverlay [data-unmerge-alias="着及"]')
        page.wait_for_timeout(80)
        assert 'Unmerge' not in page.inner_text('#wordDetailOverlay'), 'Alias should disappear after unmerge'

        # Unwind rest of stack to Home and confirm root returns false
        steps = 0
        while page.evaluate('window._handleAndroidBack()') and steps < 12:
            steps += 1
        assert steps < 12, 'Back stack did not terminate cleanly'
        assert page.evaluate('v2GetActiveTab()') == 'home', 'Back stack must unwind to home'
        assert page.evaluate('window._handleAndroidBack()') is False, 'Root Back must return false to exit app'

        # Capture Quick Mine screenshot cleanly with sample sentence
        if SCREENSHOT_DIR and viewport['width'] == 360:
            page.click('#fabQuickMine')
            page.wait_for_timeout(160)
            page.fill('#ta-0', '茶凉了，我给你重新泡一壶。')
            page.dispatch_event('#ta-0', 'input')
            page.fill('#meaningInput', "Tea's gone cold — I'll brew a fresh pot.")
            page.evaluate("document.getElementById('quickMineOverlay').scrollTop = 0")
            page.wait_for_timeout(120)
            clear_toast(page)
            page.screenshot(path=os.path.join(SCREENSHOT_DIR, 'quick_mine_v2_m2.png'))
            assert_no_overflow(page, f'quick_mine@{label}', 'quickMineOverlay')
            page.click('#quickMineOverlay .overlay-head button')

        # Verify custom Pinyin search (zhao2ji2) in Words
        page.click('#nav-words')
        page.focus('#wordsSearchIn')
        page.keyboard.type('zhao2ji2')
        assert page.locator('#wordsResultsBox .word-row').count() == 1, 'Tone-numbered custom Pinyin search should match 着急'
        page.click('#wordsSearchClear')

        # 8. Sentences & Global Search persistent inputs
        page.click('#nav-sentences')
        assert_no_overflow(page, f'sentences@{label}')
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

        # ===== M4 ADDITIVE E2E CHECKS (P0 #4b, P0 #5, P1 #6, P1 #7, P1 #8, P1 #9, Dark Ink) =====
        # Unwind cleanly to Home before M4 suites
        while page.evaluate('window._handleAndroidBack()'):
            pass
        assert page.evaluate('v2GetActiveTab()') == 'home'

        # 10. P0 #4b — Collections UI (CRUD, XSS, >120 dup, dedup parity, focus, rename, delete, scrollTop & single-Back unwind, ColX->Search->ColY->Back)
        tavern_id = page.evaluate("DM2.getCollections().find(c => c.name === 'Tavern Lines').id")
        page.click('#nav-collections')
        page.wait_for_timeout(80)
        assert 'Full builder in Milestone 4' not in page.inner_text('body')
        assert_no_overflow(page, f'collections_list@{label}')

        # Blank rejected
        page.click('#colCreateToggleBtn')
        page.fill('#colCreateIn', '   ')
        page.click('[data-col-create-submit]')
        page.wait_for_timeout(60)
        assert 'Enter a collection name' in page.inner_text('#toast'), 'Blank collection name must be rejected'
        assert page.locator('[data-col-back]').count() == 0

        # XSS payload escaped
        xss_name = '<img src=x onerror="window.__xss=1">Boss'
        page.fill('#colCreateIn', xss_name)
        page.click('[data-col-create-submit]')
        page.wait_for_timeout(80)
        assert page.evaluate('window.__xss') is None, 'XSS payload must not execute in collection name'
        assert page.locator('#tab-collections img').count() == 0, 'XSS payload must not inject <img>'
        assert '<img src=x' in page.inner_text('.col-detail-title'), 'XSS payload must render as escaped text'
        assert_no_overflow(page, f'collections_detail_xss@{label}')
        collect_sec_errors()
        # Delete XSS collection cleanly
        dialog_state['accept'] = True
        page.click('[data-col-delete]')
        page.wait_for_timeout(80)

        # Case-insensitive & >120-char duplicate open existing
        page.click('#colCreateToggleBtn')
        page.fill('#colCreateIn', 'tavern lines')
        page.click('[data-col-create-submit]')
        page.wait_for_timeout(80)
        assert 'Opened existing collection' in page.inner_text('#toast'), 'Case-insensitive dup must open existing'
        assert page.inner_text('.col-detail-title') == 'Tavern Lines'

        page.click('[data-col-back]')
        page.wait_for_timeout(60)
        long_125 = 'C' * 125
        page.click('#colCreateToggleBtn')
        page.fill('#colCreateIn', long_125)
        page.click('[data-col-create-submit]')
        page.wait_for_timeout(80)
        assert len(page.inner_text('.col-detail-title')) == 120, 'Collection name must cap at 120 chars'
        long_id = page.evaluate("DM2.getCollections().find(c => c.name === 'C'.repeat(120)).id")
        page.click('[data-col-back]')
        page.wait_for_timeout(60)
        page.click('#colCreateToggleBtn')
        page.fill('#colCreateIn', ('C' * 120) + 'EXTRA')
        page.click('[data-col-create-submit]')
        page.wait_for_timeout(80)
        assert 'Opened existing collection' in page.inner_text('#toast'), '>120-char dup must open existing'
        assert page.evaluate("DM2.getCollectionById(v2GetTabState().collections.activeCollectionId).id") == long_id
        page.click('[data-col-delete]')
        page.wait_for_timeout(60)

        # Deduped count parity ('着急' + '着及' alias -> 1 across Home, Search, List, Detail, Delete confirm)
        parity_id = page.evaluate("""() => {
            DM2.mergeWords('着急', '着及');
            const c = DM2.createCollection('Parity Set');
            const m = DM2.loadMeta();
            const entry = m.collections.find(x => x.id === c.id);
            entry.favorite = true;
            entry.updatedAt = Date.now() + 10000;
            entry.items = [
                { type: 'word', id: '着急', addedAt: 1 },
                { type: 'word', id: '着及', addedAt: 2 }
            ];
            DM2.saveMeta(m);
            refreshUI();
            return c.id;
        }""")
        page.click('#nav-home')
        page.wait_for_timeout(80)
        home_col_meta = page.inner_text(f'#tab-home [data-open-col="{parity_id}"] .col-row-meta').strip()
        assert home_col_meta == '1', f'Home collection chip must show deduped count 1, got {home_col_meta!r}'

        page.click('button[aria-label="Search"]')
        page.wait_for_timeout(80)
        page.fill('#globalSearchIn', '')
        page.focus('#globalSearchIn')
        page.keyboard.type('Parity Set')
        gs_col_txt = page.inner_text(f'#globalSearchResultsBox [data-open-col="{parity_id}"]')
        assert '(1)' in gs_col_txt, f'Global Search must show deduped count (1), got {gs_col_txt!r}'
        page.evaluate('window._handleAndroidBack()')

        page.click('#nav-collections')
        page.wait_for_timeout(80)
        list_col_meta = page.inner_text(f'#tab-collections [data-open-col="{parity_id}"] .col-row-meta')
        assert '1 word' in list_col_meta, f'Collections list must show deduped 1 word, got {list_col_meta!r}'

        page.click(f'#tab-collections [data-open-col="{parity_id}"]')
        page.wait_for_timeout(80)
        assert page.inner_text('#colMetaLbl').strip() == '1 word', 'Detail #colMetaLbl must show deduped 1 word'

        # Delete confirm shows deduped count 1; Cancel preserves collection & navStack
        dialog_state['messages'].clear()
        dialog_state['accept'] = False
        page.click('[data-col-delete]')
        page.wait_for_timeout(80)
        assert any('The 1 item(s) inside' in m for m in dialog_state['messages']), f'Delete confirm count wrong: {dialog_state["messages"]}'
        assert page.evaluate(f"!!DM2.getCollectionById('{parity_id}')") is True, 'Cancel must keep collection'
        assert page.evaluate("v2GetTabState().collections.activeCollectionId") == parity_id
        # Verify navStack preserved on Cancel (Back returns to Collections list)
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.evaluate("v2GetTabState().collections.activeCollectionId") is None

        # Delete Parity Set & unmerge alias cleanly
        dialog_state['accept'] = True
        page.click(f'#tab-collections [data-open-col="{parity_id}"]')
        page.wait_for_timeout(60)
        page.click('[data-col-delete]')
        page.wait_for_timeout(80)
        page.evaluate("() => { DM2.unmergeWord('着急', '着及'); refreshUI(); }")

        # Open via Home chip & Global Search
        page.click('#nav-home')
        page.wait_for_timeout(60)
        page.click(f'#tab-home [data-open-col="{tavern_id}"]')
        page.wait_for_timeout(60)
        assert page.inner_text('.col-detail-title') == 'Tavern Lines'
        page.click('button[aria-label="Search"]')
        page.wait_for_timeout(80)
        page.fill('#globalSearchIn', '')
        page.focus('#globalSearchIn')
        page.keyboard.type('Tavern')
        page.click(f'#globalSearchResultsBox [data-open-col="{tavern_id}"]')
        page.wait_for_timeout(60)
        assert page.inner_text('.col-detail-title') == 'Tavern Lines'

        # Inline rename: Escape cancel + Save
        page.click('[data-col-rename]')
        page.fill('#colRenameIn', 'Should Cancel')
        page.press('#colRenameIn', 'Escape')
        page.wait_for_timeout(60)
        assert page.locator('#colRenameIn').count() == 0
        assert page.inner_text('.col-detail-title') == 'Tavern Lines'
        page.click('[data-col-rename]')
        page.fill('#colRenameIn', 'Tavern Renamed')
        page.click('[data-col-rename-save]')
        page.wait_for_timeout(60)
        assert page.inner_text('.col-detail-title') == 'Tavern Renamed'

        # Persistent #colAddWordIn focus while typing + add & remove keeps library intact
        page.focus('#colAddWordIn')
        page.keyboard.type('zhe')
        assert page.eval_on_selector('#colAddWordIn', 'el => el.value') == 'zhe'
        assert page.evaluate('document.activeElement.id') == 'colAddWordIn', '#colAddWordIn lost focus while typing'
        page.click('#colAddWordList [data-col-add-word="着及"]')
        page.wait_for_timeout(60)
        assert page.locator('#colItemsBox [data-open-word="着及"]').count() == 1
        assert page.locator('#colAddWordList [data-col-add-word="着及"]').count() == 0
        page.click('#colItemsBox [data-col-remove-type="word"][data-col-remove-id="着及"]')
        page.wait_for_timeout(60)
        assert page.locator('#colItemsBox [data-open-word="着及"]').count() == 0
        assert page.evaluate("DM2.getWordsIndex().some(w => w.headword === '着及')") is True, 'Removing item must keep word in library'
        # Restore Tavern Lines name
        page.click('[data-col-rename]')
        page.fill('#colRenameIn', 'Tavern Lines')
        page.click('[data-col-rename-save]')
        page.wait_for_timeout(60)

        # Enough collections to scroll across phone, landscape, and tablet: test [data-col-back] scrollTop restore + single-Back unwind & [data-col-delete] single-Back unwind
        col_ids = page.evaluate("""() => {
            const x = DM2.createCollection('ColX Alpha');
            const y = DM2.createCollection('ColY Beta');
            const d = DM2.createCollection('Disposable Delete');
            DM2.toggleCollectionItem(d.id, 'word', '着急');
            DM2.toggleCollectionItem(d.id, 'scene', 'dm_sc1');
            const fillers = [];
            for (let i = 1; i <= 54; i++) {
                fillers.push(DM2.createCollection('Archive Chapter ' + String(i).padStart(2, '0')).id);
            }
            return { x: x.id, y: y.id, d: d.id, last: fillers[fillers.length - 1] };
        }""")
        while page.evaluate('window._handleAndroidBack()'):
            pass
        assert page.evaluate('v2GetActiveTab()') == 'home'
        page.click('#nav-collections')
        page.wait_for_timeout(120)
        page.evaluate("""(id) => {
            const el = document.querySelector('#tab-collections [data-open-col="' + id + '"]');
            if (el) el.scrollIntoView({ block: 'center' });
        }""", col_ids['d'])
        page.wait_for_timeout(80)
        saved_scroll = page.evaluate('window.scrollY')
        assert saved_scroll > 100, f'Expected scrolled Collections list (>100), got {saved_scroll}'
        page.click(f'#tab-collections [data-open-col="{col_ids["d"]}"]')
        page.wait_for_timeout(100)
        assert page.evaluate('window.scrollY') == 0
        # [data-col-back] restores scrollTop & single Back leaves Collections cleanly to Home
        page.click('[data-col-back]')
        page.wait_for_timeout(120)
        restored_scroll = page.evaluate('window.scrollY')
        assert abs(restored_scroll - saved_scroll) <= 12, f'Expected scrollTop ~{saved_scroll}, got {restored_scroll}'
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.evaluate('v2GetActiveTab()') == 'home', 'Single Back after [data-col-back] must return to home'

        # [data-col-delete] Cancel keeps stack, OK unwinds single-Back & preserves scenes/words
        scenes_before = page.evaluate('loadCards().length')
        words_before = page.evaluate('DM2.getWordsIndex().length')
        page.click('#nav-collections')
        page.wait_for_timeout(120)
        page.evaluate("""(id) => {
            const el = document.querySelector('#tab-collections [data-open-col="' + id + '"]');
            if (el) el.scrollIntoView({ block: 'center' });
        }""", col_ids['d'])
        page.wait_for_timeout(80)
        saved_scroll2 = page.evaluate('window.scrollY')
        assert saved_scroll2 > 100, f'Expected scrolled Collections list (>100), got {saved_scroll2}'
        page.click(f'#tab-collections [data-open-col="{col_ids["d"]}"]')
        page.wait_for_timeout(100)
        dialog_state['accept'] = False
        page.click('[data-col-delete]')
        page.wait_for_timeout(60)
        assert page.evaluate(f"!!DM2.getCollectionById('{col_ids['d']}')") is True
        dialog_state['accept'] = True
        page.click('[data-col-delete]')
        page.wait_for_timeout(120)
        assert page.evaluate(f"DM2.getCollectionById('{col_ids['d']}')") is None
        assert page.evaluate('loadCards().length') == scenes_before, 'Delete collection must preserve scenes'
        assert page.evaluate('DM2.getWordsIndex().length') == words_before, 'Delete collection must preserve words'
        max_scroll_after = page.evaluate('Math.max(0, document.documentElement.scrollHeight - window.innerHeight)')
        expected_scroll2 = min(saved_scroll2, max_scroll_after)
        restored_scroll2 = page.evaluate('window.scrollY')
        assert restored_scroll2 > 100 and abs(restored_scroll2 - expected_scroll2) <= 12, f'Expected delete scrollTop ~{expected_scroll2} (saved={saved_scroll2}, max={max_scroll_after}), got {restored_scroll2}'
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.evaluate('v2GetActiveTab()') == 'home', 'Single Back after [data-col-delete] must return to home'

        # ColX -> Search -> ColY -> <- -> Back returns to ColX
        page.click('#nav-collections')
        page.wait_for_timeout(80)
        page.click(f'#tab-collections [data-open-col="{col_ids["x"]}"]')
        page.wait_for_timeout(60)
        assert page.inner_text('.col-detail-title') == 'ColX Alpha'
        page.click('button[aria-label="Search"]')
        page.wait_for_timeout(80)
        page.fill('#globalSearchIn', '')
        page.focus('#globalSearchIn')
        page.keyboard.type('ColY Beta')
        page.click(f'#globalSearchResultsBox [data-open-col="{col_ids["y"]}"]')
        page.wait_for_timeout(60)
        assert page.inner_text('.col-detail-title') == 'ColY Beta'
        page.click('[data-col-back]')
        page.wait_for_timeout(60)
        assert page.evaluate("v2GetTabState().collections.activeCollectionId") is None
        assert page.evaluate('window._handleAndroidBack()') is True
        assert page.evaluate("v2GetTabState().collections.activeCollectionId") == col_ids['x'], 'Back after ColX -> Search -> ColY -> <- must return to ColX'
        assert page.inner_text('.col-detail-title') == 'ColX Alpha'

        # 11. P0 #5 — goToSentence (clears active query, single .is-focused scrolled into view, flush padding UI-20, special-char ID, archived & not found toasts)
        while page.evaluate('window._handleAndroidBack()'):
            pass
        page.click('#nav-sentences')
        page.wait_for_timeout(80)
        page.fill('#sentsSearchIn', 'zzzznonexistent')
        page.dispatch_event('#sentsSearchIn', 'input')
        assert page.locator('#sentsResultsBox .dialogue-row').count() == 0
        page.evaluate("goToSentence('sent_1')")
        page.wait_for_timeout(160)
        assert page.eval_on_selector('#sentsSearchIn', 'el => el.value') == '', 'goToSentence must clear #sentsSearchIn'
        assert page.locator('#sentsResultsBox .is-focused').count() == 1, 'goToSentence must apply single .is-focused'
        focused_info = page.evaluate("""() => {
            const el = document.querySelector('#sentsResultsBox .is-focused');
            const other = document.querySelector('#sentsResultsBox .dialogue-row:not(.is-focused)');
            const r = el.getBoundingClientRect();
            const padF = getComputedStyle(el).paddingLeft;
            const padO = other ? getComputedStyle(other).paddingLeft : padF;
            return { sid: el.getAttribute('data-sentence-id'), inView: r.bottom > 0 && r.top < window.innerHeight, padF, padO };
        }""")
        assert focused_info['sid'] == 'sent_1' and focused_info['inView'], f'Expected sent_1 focused in view, got {focused_info}'
        assert focused_info['padF'] == focused_info['padO'], f'Focused .dialogue-row padding shifted (UI-20): {focused_info}'

        # Special-character sentence ID
        special_sid = "s'\"><[x=1]\\"
        page.evaluate("""(sid) => {
            const cards = loadCards();
            cards[0].sentences.push({ id: sid, plain: '特殊测试句', pinyin: 'tè shū', targetWord: '特殊', ankiCloze: '{{c1::特殊}}测试句' });
            saveCards(cards);
            refreshUI();
            goToSentence(sid);
        }""", special_sid)
        page.wait_for_timeout(160)
        assert page.locator('#sentsResultsBox .is-focused').count() == 1
        assert page.evaluate("document.querySelector('#sentsResultsBox .is-focused').getAttribute('data-sentence-id')") == special_sid

        # Archived scene toast
        page.evaluate("() => { DM2.setSceneMeta('dm_sc2', { archived: true }); goToSentence('sent_2'); }")
        page.wait_for_timeout(160)
        assert 'Sentence is in an archived scene' in page.inner_text('#toast'), f'Expected archived toast, got {page.inner_text("#toast")!r}'
        page.evaluate("() => { DM2.setSceneMeta('dm_sc2', { archived: false }); }")

        # Missing sentence toast
        page.evaluate("goToSentence('does_not_exist_999')")
        page.wait_for_timeout(160)
        assert 'Sentence not found' in page.inner_text('#toast'), f'Expected not-found toast, got {page.inner_text("#toast")!r}'

        # 12. P1 #6 — Progressive disclosure & minePrefs (collapsed default, summary hint, local pill, live preview, reload without overwriting dirty draft)
        page.evaluate("""() => {
            DM2.clearMineDraft();
            const s = loadSettings();
            delete s.minePrefs;
            localStorage.setItem('dragonmine_settings_v1', JSON.stringify(s));
        }""")
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')
        page.click('#fabQuickMine')
        page.wait_for_timeout(100)
        assert page.eval_on_selector('#mineAdvDetails', 'el => el.open') is False, '#mineAdvDetails must start collapsed'
        assert page.eval_on_selector('#mineLocalPill', 'el => el.hidden') is True, '#mineLocalPill must start hidden'
        assert page.inner_text('#mineAdvSummaryHint').strip() == ''
        assert_no_overflow(page, f'quick_mine_collapsed@{label}', 'quickMineOverlay')

        page.click('#mineAdvDetails summary')
        page.wait_for_timeout(60)
        assert page.eval_on_selector('#mineAdvDetails', 'el => el.open') is True
        page.check('#sceneFrontHintChk')
        page.select_option('#sceneContextSelect', 'back')
        page.check('#mineLocalOnlyChk')
        page.fill('#hmmInput', 'Celadon prop')
        page.dispatch_event('#hmmInput', 'input')
        assert page.eval_on_selector('#mineLocalPill', 'el => el.hidden') is False, '#mineLocalPill must track #mineLocalOnlyChk'
        sum_hint = page.inner_text('#mineAdvSummaryHint')
        for tok in ('Local only', 'Ctx: back', 'Front hint', 'HMM'):
            assert tok in sum_hint, f'Expected {tok!r} in #mineAdvSummaryHint, got {sum_hint!r}'

        # #sceneFrontHintChk updates #preview-0 live
        page.fill('#ta-0', '你好朋友')
        page.dispatch_event('#ta-0', 'input')
        page.click('#chips-0 .chip:first-child')
        page.fill('#meaningInput', 'Hello friend')
        page.dispatch_event('#meaningInput', 'input')
        assert 'Hello friend' in page.inner_text('#preview-0'), '#sceneFrontHintChk checked must show meaning in #preview-0'
        page.uncheck('#sceneFrontHintChk')
        assert 'Hello friend' not in page.inner_text('#preview-0'), '#sceneFrontHintChk unchecked must hide meaning from #preview-0'
        page.check('#sceneFrontHintChk')

        # minePrefs persist across reload WITHOUT overwriting dirty draft values
        page.evaluate("""() => {
            localStorage.setItem('dragonmine_draft_v2', JSON.stringify({
                image: '', backImage: '', meaning: 'Keep draft', hmm: '',
                contextMode: 'front', sceneFrontHint: false, localOnly: false,
                slots: [{ text: '你好' }]
            }));
        }""")
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')
        page.click('#fabQuickMine')
        page.wait_for_timeout(100)
        assert page.eval_on_selector('#mineAdvDetails', 'el => el.open') is True, 'advOpen pref must persist across reload'
        assert page.eval_on_selector('#meaningInput', 'el => el.value') == 'Keep draft'
        assert page.eval_on_selector('#sceneContextSelect', 'el => el.value') == 'front', 'minePrefs must not overwrite dirty draft contextMode'
        assert page.eval_on_selector('#sceneFrontHintChk', 'el => el.checked') is False, 'minePrefs must not overwrite dirty draft sceneFrontHint'
        assert page.eval_on_selector('#mineLocalOnlyChk', 'el => el.checked') is False, 'minePrefs must not overwrite dirty draft localOnly'

        # Reset draft & prefs cleanly for P1 #7
        page.evaluate("""() => {
            DM2.clearMineDraft();
            const s = loadSettings();
            s.dailyGoal = 2;
            s.minePrefs = { advOpen: false, ocrMode: 'subtitle', splitClozes: false, mergeAdjacent: true, sceneFrontHint: false, contextMode: 'default', localOnly: false };
            localStorage.setItem('dragonmine_settings_v1', JSON.stringify(s));
            const d = new Date();
            const t = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            localStorage.setItem('dragonmine_stats_v1', JSON.stringify({ streak: 1, todayCount: 1, lastDate: t }));
        }""")
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')

        # 13. P1 #7 — Save & dismiss clarity (Close vs Save Draft, #mineSavedState, chop-seal 成 once, queued shared text L5)
        page.click('#fabQuickMine')
        page.wait_for_timeout(80)
        assert page.inner_text('#quickMineDismissLbl') == 'Close', 'Clean form must show Close'

        # Whitespace only stays Close
        page.fill('#ta-0', '   ')
        page.dispatch_event('#ta-0', 'input')
        page.fill('#meaningInput', '   ')
        page.dispatch_event('#meaningInput', 'input')
        assert page.evaluate('DM2.hasMineDraft()') is False
        assert page.inner_text('#quickMineDismissLbl') == 'Close'

        # Hint-only becomes Save Draft
        page.click('#mineAdvDetails summary')
        page.fill('#hint-0', 'nuance hint')
        page.dispatch_event('#hint-0', 'input')
        assert page.evaluate('DM2.hasMineDraft()') is True
        assert page.inner_text('#quickMineDismissLbl') == 'Save Draft', 'Hint-only draft must show Save Draft'
        page.fill('#hint-0', '')
        page.dispatch_event('#hint-0', 'input')
        assert page.inner_text('#quickMineDismissLbl') == 'Close'
        page.click('#mineAdvDetails summary')

        # Orphan backImage-only stays Close
        page.evaluate("""() => {
            window._setMineDraftVars({ currentImageData: '', currentBackImageData: 'data:image/png;base64,AA==' });
            updateQuickMineDismissLabel();
        }""")
        assert page.evaluate('DM2.hasMineDraft()') is False
        assert page.inner_text('#quickMineDismissLbl') == 'Close'
        page.evaluate("""() => { window._setMineDraftVars({ currentImageData: '', currentBackImageData: '' }); }""")

        # Daily-goal chop-seal 成 fires once when reaching goal (1->2/2), NOT above goal (2->3/2)
        page.fill('#ta-0', '茶很好喝')
        page.dispatch_event('#ta-0', 'input')
        page.click('#chips-0 .chip:first-child')
        page.fill('#meaningInput', 'Good tea')
        page.click('#saveSceneBtn')
        page.wait_for_timeout(120)
        assert page.eval_on_selector('#mineSavedState', 'el => !el.hidden') is True
        assert page.eval_on_selector('#mineFormWrap', 'el => el.hidden') is True
        assert 'Today 2/2' in page.inner_text('#mineSavedState')
        assert page.locator('#mineSavedState .mine-goal-seal').count() == 1
        assert page.inner_text('#mineSavedState .mine-goal-seal').strip() == '成'
        assert page.locator('#mineSavedState button:has-text("Mine Another")').count() == 1
        assert page.locator('#mineSavedState button:has-text("View Scene")').count() == 1
        assert page.locator('#mineSavedState button:has-text("Done")').count() == 1
        assert_no_overflow(page, f'mine_saved_goal@{label}', 'quickMineOverlay')

        # Save above goal (2->3/2) must NOT repeat chop-seal 成
        page.click('#mineSavedState button:has-text("Mine Another")')
        page.wait_for_timeout(80)
        page.fill('#ta-0', '今天很冷')
        page.dispatch_event('#ta-0', 'input')
        page.click('#chips-0 .chip:first-child')
        page.click('#saveSceneBtn')
        page.wait_for_timeout(120)
        assert 'Today 3/2' in page.inner_text('#mineSavedState')
        assert page.locator('#mineSavedState .mine-goal-seal').count() == 0, 'Chop-seal 成 must not repeat above daily goal'

        # View Scene opens Scene Detail
        page.click('#mineSavedState button:has-text("View Scene")')
        page.wait_for_timeout(100)
        assert page.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden')
        assert page.evaluate('window._handleAndroidBack()') is True

        # Queued shared text 'L5' + #mineSavedQueuedNote preserved into Mine Another AND Done (closeQuickMine)
        for queued_txt, action_btn in (('L5', 'Mine Another'), ('L6', 'Done')):
            page.click('#fabQuickMine')
            page.wait_for_timeout(80)
            page.fill('#ta-0', '你好朋友')
            page.dispatch_event('#ta-0', 'input')
            page.click('#chips-0 .chip:first-child')
            page.evaluate("""(qtxt) => {
                const cv = document.createElement('canvas');
                cv.width = 160; cv.height = 100;
                const c = cv.getContext('2d');
                c.fillStyle = '#224433'; c.fillRect(0, 0, 160, 100);
                window._setMineDraftVars({ currentImageData: cv.toDataURL('image/png'), currentBackImageData: '' });
                const origPut = DM_MEDIA.putDataUrl;
                let resPut;
                DM_MEDIA.putDataUrl = () => new Promise(r => { resPut = r; });
                window._testResolvePut = () => {
                    DM_MEDIA.putDataUrl = origPut;
                    resPut({ ref: '', url: '', sizeBytes: 0 });
                };
                saveSceneCard();
                window._launchPayload = JSON.stringify({ sharedText: qtxt });
                window.onNativeLaunch();
            }""", queued_txt)
            page.wait_for_timeout(40)
            page.evaluate('window._testResolvePut()')
            page.wait_for_timeout(140)
            assert page.eval_on_selector('#mineSavedQueuedNote', 'el => !el.hidden') is True, f'#mineSavedQueuedNote must show for {queued_txt}'
            assert 'Mine Another' in page.inner_text('#mineSavedQueuedNote')
            if action_btn == 'Mine Another':
                page.click('#mineSavedState button:has-text("Mine Another")')
                page.wait_for_timeout(80)
                assert page.eval_on_selector('#ta-0', 'el => el.value') == queued_txt, f'Mine Another must preserve queued {queued_txt}'
                page.evaluate("() => { window._setMineDraftVars({ sentenceSlots: [{ text: '', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }] }); renderSentences(); DM2.clearMineDraft(); }")
                page.click('#quickMineDismissBtn')
                page.wait_for_timeout(60)
            else:
                page.click('#mineSavedState button:has-text("Done")')
                page.wait_for_timeout(80)
                assert page.eval_on_selector('#quickMineOverlay', 'el => el.hidden') is True
                assert page.evaluate('DM2.hasMineDraft()') is True, 'Done/closeQuickMine must preserve queued draft'
                assert page.eval_on_selector('#fabQuickMine', 'el => el.classList.contains("has-draft")') is True
                assert page.evaluate('window._getMineDraftVars().sentenceSlots[0].text') == queued_txt
                page.evaluate("() => { window._setMineDraftVars({ sentenceSlots: [{ text: '', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }] }); renderSentences(); DM2.clearMineDraft(); refreshUI(); }")

        # 14. P1 #8 — Cloze preservation on edit in Quick Mine (onSentenceInput) & Scene Detail (onSdEditInput)
        page.click('#fabQuickMine')
        page.wait_for_timeout(80)
        page.fill('#ta-0', '今天天气很好')
        page.dispatch_event('#ta-0', 'input')
        page.click('#chips-0 .chip:has-text("今天")')
        assert page.locator('#chips-0 .chip.clozed:has-text("今天")').count() == 1
        page.fill('#ta-0', '哦，今天天气很好')
        page.dispatch_event('#ta-0', 'input')
        assert page.locator('#chips-0 .chip.clozed:has-text("今天")').count() == 1, 'onSentenceInput prefix edit must preserve cloze'
        page.fill('#ta-0', '北京明天会下雨')
        page.dispatch_event('#ta-0', 'input')
        assert page.locator('#chips-0 .chip.clozed').count() == 0, 'onSentenceInput full rewrite must clear clozes'
        page.fill('#ta-0', '')
        page.dispatch_event('#ta-0', 'input')
        page.click('#quickMineDismissBtn')
        page.wait_for_timeout(60)

        page.evaluate("openSceneDetail('dm_sc1')")
        page.wait_for_timeout(100)
        page.click('#sdEditToggleBtn')
        page.wait_for_timeout(60)
        page.click('[data-sd-edit="sent_1"]')
        page.wait_for_timeout(60)
        sd_orig_text = page.eval_on_selector('#sdEditTa', 'el => el.value')
        sd_clozed_before = page.locator('#sdEditChips .chip.clozed').all_inner_texts()
        assert sd_clozed_before, 'Expected existing clozed chip on sent_1'
        page.fill('#sdEditTa', '哎呀，' + sd_orig_text)
        page.dispatch_event('#sdEditTa', 'input')
        sd_clozed_after = page.locator('#sdEditChips .chip.clozed').all_inner_texts()
        assert sd_clozed_after == sd_clozed_before, f'onSdEditInput prefix edit must preserve clozes: {sd_clozed_before} vs {sd_clozed_after}'
        page.fill('#sdEditTa', '完全不同的新句子')
        page.dispatch_event('#sdEditTa', 'input')
        assert page.locator('#sdEditChips .chip.clozed').count() == 0, 'onSdEditInput full rewrite must clear clozes'
        page.click('button[onclick="cancelSdEditSentence()"]')
        while page.evaluate('window._handleAndroidBack()'):
            pass

        # 15. P1 #9 — Shot Editor & OCR ergonomics
        assert 'Gemini selector' not in page.content(), '"Gemini selector" must be absent'
        page.click('#fabQuickMine')
        page.wait_for_timeout(80)
        red_img_pair = page.evaluate("""() => {
            const mk = (fillTop, fillBtm) => {
                const cv = document.createElement('canvas');
                cv.width = 400; cv.height = 240;
                const c = cv.getContext('2d');
                c.fillStyle = fillTop; c.fillRect(0, 0, 400, 240);
                c.fillStyle = fillBtm; c.fillRect(0, 180, 400, 60);
                return cv.toDataURL('image/png');
            };
            const front = mk('#1e3326', '#ff0000');
            const other = mk('#332020', '#00ff00');
            window._setMineDraftVars({ currentImageData: front, currentBackImageData: '' });
            updateImagePreview();
            return { front, other };
        }""")
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is True, '#imgOrigBadge must stay hidden before masking'

        # Subtitle | Full toggle persists across reload & passes opts
        page.evaluate("""() => {
            window._ocrCalls = [];
            window.runDragonOcr = async (src, onStatus, opts) => {
                let sample = null;
                if (src && typeof src.getContext === 'function' && src.width > 0 && src.height > 0) {
                    const px = src.getContext('2d').getImageData(Math.floor(src.width / 2), src.height - 15, 1, 1).data;
                    sample = [px[0], px[1], px[2]];
                }
                window._ocrCalls.push({ isCanvas: (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement), opts, sample });
                return '测试字幕';
            };
        }""")
        assert page.eval_on_selector('#ocrModeSubBtn', 'el => el.classList.contains("active")') is True
        page.click('#ocrShotBtn')
        page.wait_for_timeout(80)
        assert page.evaluate('window._ocrCalls[window._ocrCalls.length - 1].opts') == {'subtitleOnly': True, 'hanziOnly': True}
        page.click('#ocrModeFullBtn')
        page.wait_for_timeout(60)
        # Ensure draft is persisted before reload
        page.evaluate('DM2.saveMineDraftNow()')
        collect_sec_errors()
        page.reload()
        page.wait_for_load_state('networkidle')
        page.click('#fabQuickMine')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#ocrModeFullBtn', 'el => el.classList.contains("active")') is True, 'Full OCR mode must persist across reload'
        page.evaluate("""() => {
            window._ocrCalls = [];
            window.runDragonOcr = async (src, onStatus, opts) => {
                let sample = null;
                if (src && typeof src.getContext === 'function' && src.width > 0 && src.height > 0) {
                    const px = src.getContext('2d').getImageData(Math.floor(src.width / 2), src.height - 15, 1, 1).data;
                    sample = [px[0], px[1], px[2]];
                }
                window._ocrCalls.push({ isCanvas: (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement), opts, sample });
                return '测试全屏';
            };
        }""")
        page.click('#ocrShotBtn')
        page.wait_for_timeout(80)
        assert page.evaluate('window._ocrCalls[window._ocrCalls.length - 1].opts') == {'subtitleOnly': False, 'hanziOnly': True}
        page.click('#ocrModeSubBtn')

        # Re-attach fresh unmasked red-bottom image & open Shot Editor
        page.evaluate("""(front) => {
            window._setMineDraftVars({ currentImageData: front, currentBackImageData: '' });
            updateImagePreview();
        }""", red_img_pair['front'])
        page.click('#editShot')
        page.wait_for_timeout(160)
        assert page.eval_on_selector('#shotDialog', 'el => !el.hidden')
        assert page.eval_on_selector('#shotBrushWrap', 'el => el.hidden') is True, '#shotBrushWrap hidden in cover'
        assert page.eval_on_selector('#shotBtmStrip', 'el => el.disabled') is False, '#shotBtmStrip enabled in cover'
        assert_no_overflow(page, f'shot_editor@{label}', 'shotDialog')

        page.click('#shotDialog [data-tool="crop"]')
        assert page.eval_on_selector('#shotBrushWrap', 'el => el.hidden') is True
        assert page.eval_on_selector('#shotBtmStrip', 'el => el.disabled') is True, '#shotBtmStrip disabled in crop'

        page.click('#shotDialog [data-tool="draw"]')
        assert page.eval_on_selector('#shotBrushWrap', 'el => el.hidden') is False, '#shotBrushWrap visible in draw'
        assert page.eval_on_selector('#shotBtmStrip', 'el => el.disabled') is True, '#shotBtmStrip disabled in draw'

        page.click('#shotDialog [data-tool="blur"]')
        assert page.eval_on_selector('#shotBrushWrap', 'el => el.hidden') is True
        assert page.eval_on_selector('#shotBtmStrip', 'el => el.disabled') is False

        # Mask bottom strip in cover mode, then run Shot Editor OCR and verify clean unmasked red pixel
        page.click('#shotDialog [data-tool="cover"]')
        page.click('#shotBtmStrip')
        page.wait_for_timeout(60)
        page.click('#shotNoteOcr')
        page.wait_for_timeout(100)
        last_ocr = page.evaluate('window._ocrCalls[window._ocrCalls.length - 1]')
        assert last_ocr['isCanvas'] is True, 'Shot Editor OCR must pass clean canvas'
        assert last_ocr['opts'] == {'subtitleOnly': False, 'hanziOnly': True}, f'Shot Editor OCR opts wrong: {last_ocr["opts"]}'
        r, g, b = last_ocr['sample']
        assert r > 200 and g < 50 and b < 50, f'Shot Editor OCR must read unmasked clean canvas (red bottom pixel), got RGB={last_ocr["sample"]}'

        page.click('#shotUse')
        page.wait_for_timeout(180)
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is False, '#imgOrigBadge must show after masking'
        assert page.inner_text('#imgOrigBadge').strip() == 'Original saved for Back'
        assert 'Masked + Original' in page.inner_text('#imgInfo')

        # Unresolvable media: back hides badge
        page.evaluate("""(front) => {
            window._setMineDraftVars({ currentImageData: front, currentBackImageData: 'media:' + 'f'.repeat(64) + '.jpg' });
            updateImagePreview();
        }""", red_img_pair['front'])
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is True, 'Unresolvable media: back must hide badge'

        # Corrupt front hides badge via IDL onerror, valid pair recovers
        page.evaluate("""(other) => {
            window._setMineDraftVars({ currentImageData: 'data:image/jpeg;base64,AAAA', currentBackImageData: other });
            updateImagePreview();
        }""", red_img_pair['other'])
        page.wait_for_timeout(150)
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is True, 'Corrupt front must hide badge'
        assert page.inner_text('#imgInfo').strip() == 'Saved image'

        page.evaluate("""(pair) => {
            window._setMineDraftVars({ currentImageData: pair.front, currentBackImageData: pair.other });
            updateImagePreview();
        }""", red_img_pair)
        page.wait_for_timeout(150)
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is False, 'Valid pair must recover badge visibility'
        assert 'Masked + Original' in page.inner_text('#imgInfo')

        # Remove hides badge
        page.click('#imgClearRow button:has-text("Remove")')
        page.wait_for_timeout(60)
        assert page.eval_on_selector('#imgOrigBadge', 'el => el.hidden') is True, 'Remove must hide badge'

        # Dark Ink smoke check on Quick Mine & Collections overlays
        page.evaluate("setTheme('dark')")
        page.wait_for_timeout(80)
        assert page.eval_on_selector('meta[name="color-scheme"]', 'el => el.content') == 'dark'
        assert page.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert_no_overflow(page, f'quick_mine_dark@{label}', 'quickMineOverlay')
        page.click('#quickMineDismissBtn')
        page.click('#nav-collections')
        page.wait_for_timeout(80)
        assert_no_overflow(page, f'collections_dark@{label}')
        page.evaluate("setTheme('light')")

        # 16. Phase 1 i1 Wave B — Carousel, Shot Editor, Quick Mine chips/STR-3/sticky dock, Export labels/danger-zone, Toast wrap
        # 16a. Export & Settings <label class="toggle-row"> & .danger-zone (UI-13)
        page.click('button[aria-label="Export and Settings"]')
        page.wait_for_timeout(80)
        assert page.locator('#exportSettingsOverlay .danger-zone button:has-text("Clear exported")').count() == 1
        sc_before = page.eval_on_selector('#storyContextToggle', 'el => el.checked')
        page.click('label.toggle-row:has(#storyContextToggle) span')
        assert page.eval_on_selector('#storyContextToggle', 'el => el.checked') is (not sc_before), 'Clicking label text must toggle checkbox'
        page.click('label.toggle-row:has(#storyContextToggle) span')
        page.click('#exportSettingsOverlay .overlay-head button')

        # 16b. Toast wrapping on narrow 360px phone (UI-16)
        page.evaluate("toast('Saved metadata was damaged and backed up to dragonmine_meta_v2_corrupt_backup')")
        page.wait_for_timeout(80)
        t_info = page.evaluate("""() => {
            const t = document.getElementById('toast');
            const r = t.getBoundingClientRect();
            const cs = getComputedStyle(t);
            return { ws: cs.whiteSpace, sw: t.scrollWidth, cw: t.clientWidth, right: r.right, vw: window.innerWidth };
        }""")
        assert t_info['ws'] == 'normal' and t_info['sw'] <= t_info['cw'] + 2 and t_info['right'] <= t_info['vw'] + 1, f'Toast clipped/did not wrap (UI-16): {t_info}'
        clear_toast(page)

        # 16c. Quick Mine button.chip[aria-pressed], >=44px hit boxes, STR-3 leading-whitespace cloze, tablet 2-col & sticky #saveSceneBtn
        page.evaluate("""() => {
            window._setMineDraftVars({
                currentImageData: '', currentBackImageData: '',
                sentenceSlots: [{ text: '', clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false }]
            });
            renderSentences();
            DM2.clearMineDraft();
        }""")
        page.click('#fabQuickMine')
        page.wait_for_timeout(80)
        if viewport['width'] >= 768:
            qm_cols = page.evaluate('getComputedStyle(document.getElementById("mineFormWrap")).gridTemplateColumns.split(" ").filter(Boolean).length')
            assert qm_cols == 2, f'Expected 2-col #mineFormWrap at {label}, got {qm_cols}'
        page.fill('#ta-0', '  我喝咖啡。')
        page.dispatch_event('#ta-0', 'input')
        chip_info = page.evaluate("""() => {
            const btn = [...document.querySelectorAll('#chips-0 button.chip')].find(el => el.textContent.trim() === '咖啡');
            const punct = document.querySelector('#chips-0 span.chip.punct');
            const r = btn ? btn.getBoundingClientRect() : null;
            return { found: !!btn, tag: btn ? btn.tagName : '', ap: btn ? btn.getAttribute('aria-pressed') : '', w: r ? r.width : 0, h: r ? r.height : 0, hasPunctSpan: !!punct };
        }""")
        assert chip_info['found'] and chip_info['tag'] == 'BUTTON' and chip_info['ap'] == 'false' and chip_info['hasPunctSpan'], f'Chips must be button[aria-pressed] with punct span: {chip_info}'
        assert chip_info['w'] >= 43.5 and chip_info['h'] >= 43.5, f'Chip target <44px: {chip_info}'
        page.click('#chips-0 button.chip:has-text("咖啡")')
        assert page.eval_on_selector('#chips-0 button.chip:has-text("咖啡")', 'el => el.getAttribute("aria-pressed")') == 'true'
        cards_before_ws = page.evaluate('loadCards().length')
        page.click('#saveSceneBtn')
        page.wait_for_timeout(120)
        assert page.evaluate('loadCards().length') == cards_before_ws + 1
        saved_ws_target = page.evaluate('loadCards()[0].sentences[0].targetWord')
        assert saved_ws_target == '咖啡', f'Leading-whitespace cloze picked wrong token (STR-3): {saved_ws_target!r}'
        page.click('#mineSavedState button:has-text("Mine Another")')
        page.wait_for_timeout(80)
        # Verify sticky #saveSceneBtn remains visible/reachable with image attached
        page.evaluate("""(front) => {
            window._setMineDraftVars({ currentImageData: front, currentBackImageData: '' });
            updateImagePreview();
        }""", red_img_pair['front'])
        page.locator('#saveSceneBtn').scroll_into_view_if_needed()
        sb_rect = page.evaluate("""() => { const r = document.getElementById('saveSceneBtn').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: window.innerHeight }; }""")
        assert sb_rect['top'] >= -1 and sb_rect['bottom'] <= sb_rect['vh'] + 1, f'#saveSceneBtn not reachable: {sb_rect}'
        page.click('#quickMineDismissBtn')
        page.wait_for_timeout(60)

        # 16d. Standalone Carousel (UI-1, UI-2, UI-4, UI-5, UI-6, UI-7, UI-8)
        assert page.eval_on_selector('#carouselDialog', 'el => el.getAttribute("role")') == 'dialog'
        assert page.eval_on_selector('#carouselDialog', 'el => el.getAttribute("aria-modal")') == 'true'
        page.evaluate("""(pair) => { openCarouselModal([pair.front, pair.other]); }""", red_img_pair)
        page.wait_for_timeout(80)
        assert page.evaluate('document.body.classList.contains("overlay-open")') is True, 'Standalone Carousel must lock body (UI-2)'
        assert page.eval_on_selector('#fabQuickMine', 'el => getComputedStyle(el).display') == 'none', 'FAB must hide behind standalone Carousel'
        assert_no_overflow(page, f'carousel@{label}', 'carouselDialog')
        zoom_btns = page.evaluate("""() => [...document.querySelectorAll('#carouselDialog .car-zoom-step')].map(b => {
            const r = b.getBoundingClientRect();
            return { al: b.getAttribute('aria-label') || '', w: r.width, h: r.height };
        })""")
        assert len(zoom_btns) == 2 and all(b['al'] and b['w'] >= 43.5 and b['h'] >= 43.5 for b in zoom_btns), f'Carousel zoom buttons need aria-label & >=44px: {zoom_btns}'
        page.click('#carZoomBtn')
        assert page.evaluate('carScale > 1'), 'carToggleZoom must zoom in'
        page.click('#carNext')
        assert page.evaluate('carScale === 1'), 'carMove must reset zoom (UI-6)'
        page.keyboard.press('Escape')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#carouselDialog', 'el => el.style.display') == 'none', 'Escape must close Carousel (UI-1)'
        assert page.evaluate('document.body.classList.contains("overlay-open")') is False, 'Closing Carousel must clear overlay-open'

        # Stale carRunOcr() guard (UI-5)
        page.evaluate("""(pair) => {
            window._origCarOcr = window.runDragonOcr;
            let res1;
            window.runDragonOcr = () => new Promise(r => { res1 = r; });
            window._resolveStaleCarOcr = () => res1('STALE_TEXT');
            openCarouselModal([pair.front, pair.other]);
            carRunOcr();
            closeCarousel();
            window.runDragonOcr = window._origCarOcr;
            openCarouselModal([pair.front, pair.other]);
        }""", red_img_pair)
        page.wait_for_timeout(40)
        page.evaluate('window._resolveStaleCarOcr()')
        page.wait_for_timeout(80)
        assert page.eval_on_selector('#carNote', 'el => el.value') == '', 'Stale Carousel OCR must not pollute new session'
        assert page.eval_on_selector('#carOcr', 'el => el.disabled') is False, 'New Carousel OCR button must not be stuck disabled'
        page.keyboard.press('Escape')
        page.wait_for_timeout(60)

        # carApplyLines empty middle slot + accurate 12-line cap toast (UI-4)
        page.evaluate("""(pair) => {
            const mk = t => ({ text: t, clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: '', pinyinEdited: false, splitClozes: false, mergeAdjacent: true, hint: '', frontHint: false });
            window._setMineDraftVars({
                sentenceSlots: ['甲', '', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10'].map(mk)
            });
            renderSentences();
            openCarouselModal([pair.front]);
            document.getElementById('carNote').value = '中\\nL11\\nL12\\nL13';
            carApplyLines();
        }""", red_img_pair)
        page.wait_for_timeout(80)
        applied_slots = page.evaluate('window._getMineDraftVars().sentenceSlots.map(s => s.text)')
        assert applied_slots == ['甲', '中', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12'], f'carApplyLines empty middle fill failed (UI-4): {applied_slots}'
        assert 'Added 3 of 4 line(s) (max 12)' in page.inner_text('#toast'), f'Unexpected carApplyLines toast: {page.inner_text("#toast")!r}'

        # 16e. Shot Editor fitCanvas aspect ratio, no backing-store realloc on pointermove, .shot-note-acts >=44px & portrait 600x1200 reachability (UI-9, UI-10, UI-15)
        page.click('#fabQuickMine')
        page.wait_for_timeout(60)
        page.evaluate("""(front) => {
            window._setMineDraftVars({ currentImageData: front, currentBackImageData: '' });
            updateImagePreview();
        }""", red_img_pair['front'])
        page.click('#editShot')
        page.wait_for_timeout(160)
        shot_check = page.evaluate("""() => {
            const cv = document.getElementById('shotCanvas');
            const r = cv.getBoundingClientRect();
            const ratioDiff = Math.abs((r.width / r.height) - (cv.width / cv.height));
            const noteBtns = [...document.querySelectorAll('#shotDialog .shot-note-acts button')].map(b => b.getBoundingClientRect().height);
            return { w: cv.width, h: cv.height, ratioDiff, noteBtns };
        }""")
        assert shot_check['ratioDiff'] < 0.05, f'Shot Editor canvas aspect ratio skewed (UI-10): {shot_check}'
        assert all(h >= 43.5 for h in shot_check['noteBtns']), f'.shot-note-acts buttons <44px: {shot_check}'

        # Monitor canvas.width setter during pointermove drag (UI-9)
        width_writes = page.evaluate("""() => {
            const cv = document.getElementById('shotCanvas');
            const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
            let writes = 0;
            Object.defineProperty(cv, 'width', {
                configurable: true,
                get: () => desc.get.call(cv),
                set: (v) => { writes++; desc.set.call(cv, v); }
            });
            const r = cv.getBoundingClientRect();
            const x1 = r.left + 20, y1 = r.top + 20, x2 = r.left + 80, y2 = r.top + 50;
            cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: x1, clientY: y1, bubbles: true }));
            for (let i = 1; i <= 4; i++) {
                cv.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: x1 + i * 15, clientY: y1 + i * 8, bubbles: true }));
            }
            cv.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: x2, clientY: y2, bubbles: true }));
            delete cv.width;
            return writes;
        }""")
        assert width_writes == 0, f'Shot Editor reallocated canvas.width {width_writes}x during drag (UI-9)!'

        # Portrait 600x1200 reachability check (UI-10)
        page.set_viewport_size({'width': 600, 'height': 1200})
        page.wait_for_timeout(120)
        page.locator('#shotUse').scroll_into_view_if_needed()
        page.locator('#shotNote').scroll_into_view_if_needed()
        note_r = page.evaluate('(() => { const r = document.getElementById("shotNote").getBoundingClientRect(); return { bottom: r.bottom, vh: window.innerHeight }; })()')
        assert note_r['bottom'] <= note_r['vh'] + 1, f'#shotNote clipped off-screen at 600x1200: {note_r}'
        page.set_viewport_size(viewport)
        page.wait_for_timeout(80)
        page.click('#shotCancel')
        page.wait_for_timeout(60)
        page.click('#quickMineDismissBtn')

        # 17. Verify zero CSS rules mix data-theme="dark" and :has( in the same selector list (recursing @media/@supports)
        mixed_rules = page.evaluate("""() => {
            const bad = [];
            function walk(rules) {
                if (!rules) return;
                for (const r of rules) {
                    const sel = r.selectorText || '';
                    if (sel && sel.includes('data-theme="dark"') && sel.includes(':has(')) {
                        bad.push(sel);
                    }
                    if (r.cssRules && r.cssRules.length) {
                        walk(r.cssRules);
                    }
                }
            }
            for (const sheet of document.styleSheets) {
                let rules;
                try { rules = sheet.cssRules; } catch (_) { continue; }
                walk(rules);
            }
            return bad;
        }""")
        assert not mixed_rules, f'CSS rules must not mix data-theme="dark" and :has(: {mixed_rules}'

        collect_sec_errors()
        ctx.close()

        # 18. WebView < 105 unknown-:has() invalidation test (dm-theme.css intercepted with :has( -> :-dm-unsupported-has()
        ctx2 = browser.new_context(viewport=viewport, device_scale_factor=1)
        page2 = ctx2.new_page()
        page2.on('pageerror', lambda e: errors.append(f'PAGEERROR(no-has): {e}'))
        page2.on('console', lambda m: errors.append(f'CONSOLE.{m.type}(no-has): {m.text}') if m.type == 'error' else None)
        page2.on('request', check_request)
        page2.on('requestfailed', lambda req: errors.append(f'REQUESTFAILED(no-has): {req.url} ({req.failure})') if req.url.startswith(local_origin) else None)
        page2.add_init_script("""
          window._dmSecErrors = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window._dmSecErrors.push('CSP(no-has): ' + (e.violatedDirective || '') + ' blocked ' + (e.blockedURI || ''));
          });
          window.addEventListener('unhandledrejection', (e) => {
            window._dmSecErrors.push('UNHANDLED_REJECTION(no-has): ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
          });
        """)
        css_patched = {'count': 0}
        def patch_dm_theme(route):
            resp = route.fetch()
            css_text = resp.text()
            assert ':has(' in css_text, 'Expected :has( rules in dm-theme.css to simulate WebView < 105'
            patched = css_text.replace(':has(', ':-dm-unsupported-has(')
            assert patched != css_text
            css_patched['count'] += 1
            route.fulfill(response=resp, body=patched)

        page2.route('**/dm-theme.css', patch_dm_theme)
        page2.goto(f'http://127.0.0.1:{port}/index.html')
        page2.wait_for_load_state('networkidle')
        assert css_patched['count'] >= 1, 'dm-theme.css interception did not execute'
        page2.evaluate(make_seed_js(use_fixtures))
        page2.wait_for_load_state('networkidle')

        no_has_light = page2.evaluate("""() => ({
            bg: getComputedStyle(document.body).backgroundColor,
            seal: getComputedStyle(document.querySelector('.seal')).backgroundColor,
            icoDark: getComputedStyle(document.querySelector('.theme-ico-to-dark')).display,
            icoLight: getComputedStyle(document.querySelector('.theme-ico-to-light')).display
        })""")
        assert no_has_light['bg'] == 'rgb(245, 241, 232)', f'Unexpected light bg under no-:has: {no_has_light}'
        assert no_has_light['icoDark'] != 'none' and no_has_light['icoLight'] == 'none', f'Unexpected light theme icons under no-:has: {no_has_light}'

        page2.click('#themeToggleBtn')
        page2.wait_for_timeout(120)
        assert page2.eval_on_selector('meta[name="color-scheme"]', 'el => el.content') == 'dark'
        assert page2.evaluate('document.documentElement.dataset.theme') == 'dark'
        no_has_dark = page2.evaluate("""() => ({
            bg: getComputedStyle(document.body).backgroundColor,
            seal: getComputedStyle(document.querySelector('.seal')).backgroundColor,
            icoDark: getComputedStyle(document.querySelector('.theme-ico-to-dark')).display,
            icoLight: getComputedStyle(document.querySelector('.theme-ico-to-light')).display
        })""")
        assert no_has_dark['bg'] == 'rgb(19, 24, 21)', f'Dark Ink bg failed under WebView < 105 (:has invalidated): {no_has_dark}'
        assert no_has_dark['seal'] == 'rgb(180, 51, 38)', f'Dark Ink .seal color failed under no-:has: {no_has_dark}'
        assert no_has_dark['icoDark'] == 'none' and no_has_dark['icoLight'] in ('flex', 'inline-flex'), f'Dark Ink icon swap failed under no-:has: {no_has_dark}'

        page2.evaluate("openWordDetail('着急')")
        page2.wait_for_timeout(120)
        wd_chop_dark = page2.evaluate("""() => {
            const el = document.querySelector('#wordDetailOverlay .wd-chop--new');
            if (!el) return null;
            const cs = getComputedStyle(el);
            return { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor };
        }""")
        assert wd_chop_dark == {
            'bg': 'rgb(180, 51, 38)',
            'color': 'rgb(250, 247, 241)',
            'border': 'rgb(180, 51, 38)',
        }, f'Dark Ink .wd-chop--new failed under no-:has: {wd_chop_dark}'
        page2.evaluate("window._handleAndroidBack()")
        page2.wait_for_timeout(80)

        # Expanded no-:has() coverage: 4-way .mine-mode-seg, Reading, Batch (#bpAiSpeakWarn), Reader pane, #exportRevertBar
        page2.click('#fabQuickMine')
        page2.wait_for_timeout(100)
        seg_no_has = page2.evaluate("""() => {
            const btns = Array.from(document.querySelectorAll('.mine-mode-seg button'));
            const tops = new Set(btns.map(b => Math.round(b.getBoundingClientRect().top)));
            return { count: btns.length, rows: tops.size, activeBg: getComputedStyle(btns[0]).backgroundColor };
        }""")
        assert seg_no_has['count'] == 4 and seg_no_has['rows'] == 1, f'no-:has 4-way .mine-mode-seg must stay 1 row: {seg_no_has}'
        assert_no_overflow(page2, f'no_has_qm_scene@{label}', 'quickMineOverlay')
        page2.click('#mineModeReadingBtn')
        page2.wait_for_timeout(80)
        assert_no_overflow(page2, f'no_has_reading@{label}', 'quickMineOverlay')
        page2.click('#mineModeBatchBtn')
        page2.wait_for_timeout(80)
        page2.click('#bpSourceAiBtn')
        page2.wait_for_timeout(80)
        assert page2.eval_on_selector('#bpAiSpeakWarn', 'el => !el.hidden'), 'no-:has #bpAiSpeakWarn must show on AI'
        assert_no_overflow(page2, f'no_has_batch_ai@{label}', 'quickMineOverlay')
        page2.click('#mineModeReaderBtn')
        page2.wait_for_timeout(80)
        assert page2.eval_on_selector('#mineReaderPane', 'el => !el.hidden'), 'no-:has #mineReaderPane must show'
        rdr_dark_ta = page2.evaluate("getComputedStyle(document.getElementById('rdrRawIn')).backgroundColor")
        assert rdr_dark_ta != 'rgb(252, 249, 242)', f'no-:has Dark Ink textarea stayed light: {rdr_dark_ta}'
        assert_no_overflow(page2, f'no_has_reader_dark@{label}', 'quickMineOverlay')
        page2.evaluate("window._handleAndroidBack()")
        page2.wait_for_timeout(80)
        page2.evaluate("localStorage.setItem('dragonmine_last_export_v1', JSON.stringify({ ts: Date.now(), decks: ['reading'], items: [{ id: 'dm_sc1', prevExported: false, prevExportedDecks: { reading: 0, listening: 0, speaking: 0 } }] })); openExportSettings();")
        page2.wait_for_timeout(80)
        assert_no_overflow(page2, f'no_has_export_revert@{label}', 'exportSettingsOverlay')

        errors.extend(page2.evaluate("() => Array.isArray(window._dmSecErrors) ? window._dmSecErrors.slice() : []"))
        ctx2.close()

        # Phase 1 Lexicon, Character Studio, Paste Gloss, Drift, 0.75x TTS, Chip Badges & Export Preflight
        ctx3 = browser.new_context(viewport=viewport, device_scale_factor=2)
        page3 = ctx3.new_page()
        page3.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
        page3.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page3.on('requestfailed', lambda req: errors.append(f'REQUESTFAILED(p3): {req.url} ({req.failure})') if req.url.startswith(local_origin) else None)
        page3.on('dialog', lambda d: d.accept())
        page3.add_init_script("""(() => {
            window._dmSecErrors = [];
            document.addEventListener('securitypolicyviolation', e => {
                window._dmSecErrors.push('CSP:' + e.violatedDirective + ':' + e.blockedURI);
            });
            window._mockTtsCalls = [];
            window._mockApkgPayloads = [];
            window.AndroidBridge = {
                speakWithRate: (txt, rate) => { window._mockTtsCalls.push({ txt, rate }); },
                speak: (txt) => { window._mockTtsCalls.push({ txt, rate: 1.0 }); },
                stopSpeaking: () => {},
                copyText: () => true,
                readClipboardText: () => '',
                openPleco: () => {},
                exportApkg: (p) => { window._mockApkgPayloads.push(JSON.parse(p)); return 'OK:DragonMine_test.apkg'; }
            };
        })();""")
        page3.route('**/*', lambda r: (external_requests.append(r.request.url), r.abort()) if not r.request.url.startswith(f'http://127.0.0.1:{port}') and not r.request.url.startswith(('data:', 'blob:')) else r.continue_())
        page3.goto(f'http://127.0.0.1:{port}/index.html')
        page3.wait_for_load_state('networkidle')
        page3.evaluate(make_seed_js(use_fixtures))
        page3.evaluate("""() => {
            const now = Date.now();
            const cards = loadCards();
            // Mark dm_sc1 exported so we can test drift banner cleanly
            cards.forEach(c => { if (c.id === 'dm_sc1') c.exported = true; });
            // Add an unclozed ambient scene mentioning 着急 (clozing 学习 instead)
            cards.push({
                id: 'dm_amb',
                createdAt: now - 3600000,
                exported: false,
                image: '',
                backImage: '',
                meaning: 'Ambient study',
                hmm: '',
                contextMode: 'off',
                sceneFrontHint: false,
                sentences: [{
                    id: 'sent_amb',
                    plain: '学习的时候别着急。',
                    pinyin: 'xué xí de shí hou bié zháo jí',
                    pinyinHtml: '<span class="t2">xué</span> <span class="t2">xí</span> <span class="t0">de</span> <span class="t2">shí</span> <span class="t0">hou</span> <span class="t2">bié</span> <span class="t2">zháo</span> <span class="t2">jí</span>',
                    targetWord: '学习',
                    ankiCloze: '{{c1::学习}}的时候别着急。',
                    maskedHtml: '<span class="blank">[ ___ ]</span>的时候别着急。',
                    revealHtml: '<span class="cloze-mark">学习</span>的时候别着急。',
                    hint: 'When studying'
                }]
            });
            // Add an invalid un-clozed non-local scene to trigger Export Preflight
            cards.push({
                id: 'dm_bad',
                createdAt: now - 1800000,
                exported: false,
                image: '',
                backImage: '',
                meaning: 'Broken draft',
                hmm: '',
                contextMode: 'off',
                sceneFrontHint: false,
                sentences: [{
                    id: 'sent_bad',
                    plain: '还没有挖空。',
                    pinyin: 'hái méi yǒu wā kōng',
                    targetWord: '',
                    ankiCloze: '{{c1::   }}',
                    maskedHtml: '还没有挖空。',
                    revealHtml: '还没有挖空。',
                    hint: ''
                }]
            });
            saveCards(cards);
            DM2.setSceneMeta('dm_sc1', { lastExportedAt: now - 60000 });
            DM2.setSceneMeta('dm_amb', { localOnly: false, archived: false });
            DM2.setSceneMeta('dm_bad', { localOnly: false, archived: false });
            DM2.createCollection('Focus Col');
            v2Refresh();
        }""")
        page3.wait_for_timeout(120)

        # 1. Word Detail -> ambient sightings, Character Breakdown Strip (>=44px) -> Character Studio -> Back
        page3.evaluate("openWordDetail('着急')")
        page3.wait_for_timeout(100)
        assert_no_overflow(page3, f'p1_word_detail@{label}', 'wordDetailOverlay')
        wd_txt = page3.inner_text('#wordDetailOverlay')
        assert 'Ambient sightings' in wd_txt and '学习的时候别着急。' in wd_txt, f'Missing ambient sighting in Word Detail: {wd_txt[:300]}'
        tile_box = page3.locator('#wordDetailOverlay .wd-char-tile[data-open-char="着"]').bounding_box()
        assert tile_box and tile_box['width'] >= 44 and tile_box['height'] >= 44, f'Char tile hit box too small: {tile_box}'
        page3.click('#wordDetailOverlay .wd-char-tile[data-open-char="着"]')
        page3.wait_for_timeout(100)
        assert_no_overflow(page3, f'p1_char_studio@{label}', 'wordDetailOverlay')
        assert 'Words with 着' in page3.inner_text('#wordDetailOverlay'), 'Character Studio missing shared-char word graph'
        assert page3.evaluate('window._handleAndroidBack()') is True
        page3.wait_for_timeout(80)
        assert 'Ambient sightings' in page3.inner_text('#wordDetailOverlay'), 'Back from Character Studio must restore Word Detail'

        # 2. #wdPinyinIn placeholder vs value (no auto-pinyin freeze) + dirty draft preserved across collection toggle
        page3.click('#wdEditToggleBtn')
        page3.wait_for_timeout(80)
        assert page3.input_value('#wdPinyinIn') == '', '#wdPinyinIn value must be empty when customPinyin unset'
        assert page3.get_attribute('#wdPinyinIn', 'placeholder'), '#wdPinyinIn must show auto-pinyin as placeholder'
        page3.fill('#wdNotesIn', 'Keep unsaved note')
        page3.click('#wordDetailOverlay [data-toggle-col]')
        page3.wait_for_timeout(80)
        assert page3.input_value('#wdNotesIn') == 'Keep unsaved note', 'Dirty edit must survive collection toggle'

        # 3. Paste Gloss inline fallback parses Pleco format
        page3.click('#wdPasteGlossBtn')
        page3.wait_for_timeout(100)
        page3.fill('#wdPasteGlossArea', '着急 [zháo jí] anxious; worried')
        page3.click('#wdApplyGlossBtn')
        page3.wait_for_timeout(80)
        assert page3.input_value('#wdPinyinIn') == 'zháo jí'
        assert page3.input_value('#wdMeaningIn') == 'anxious; worried'

        # 4. Not a dup dismisses duplicate suggestion (着及)
        assert page3.locator('#wordDetailOverlay [data-dismiss-dup="着及"]').count() == 1
        page3.click('#wordDetailOverlay [data-dismiss-dup="着及"]')
        page3.wait_for_timeout(80)
        assert page3.locator('#wordDetailOverlay [data-dismiss-dup="着及"]').count() == 0

        # 5. Save -> Lexicon drift banner appears for exported dm_sc1 -> Queue Re-Export
        page3.click('#wdSaveBtn')
        page3.wait_for_timeout(100)
        assert page3.locator('#wdQueueReexportBtn').count() == 1, 'Expected Lexicon->Anki drift banner after editing gloss'
        page3.click('#wdQueueReexportBtn')
        page3.wait_for_timeout(80)
        assert page3.evaluate("loadCards().find(c => c.id === 'dm_sc1').exported") is False, 'Queue Re-Export must mark dm_sc1 unexported'

        # 6. 0.75x/1x TTS speed toggle in Word Detail, Character Studio, and Scene Detail + persists across reload
        page3.click('#wordDetailOverlay [data-toggle-tts-rate]')
        page3.wait_for_timeout(60)
        assert page3.inner_text('#wordDetailOverlay [data-toggle-tts-rate]').strip() == '0.75×'
        page3.click('#wordDetailOverlay [data-speak="着急"]')
        page3.wait_for_timeout(60)
        assert page3.evaluate("window._mockTtsCalls.slice(-1)[0].rate") == 0.75
        page3.click('#wordDetailOverlay .wd-char-tile[data-open-char="着"]')
        page3.wait_for_timeout(80)
        assert page3.inner_text('#wordDetailOverlay [data-toggle-tts-rate]').strip() == '0.75×'
        page3.evaluate("openSceneDetail('dm_sc1')")
        page3.wait_for_timeout(100)
        assert_no_overflow(page3, f'p1_scene_detail@{label}', 'sceneDetailOverlay')
        assert page3.inner_text('#sceneDetailOverlay [data-toggle-tts-rate]').strip() == '0.75×'
        page3.reload()
        page3.wait_for_load_state('networkidle')
        assert page3.evaluate("loadSettings().ttsRate") == 0.75, 'ttsRate must persist across reload'

        # 7. Quick Mine chip familiarity classes + 1-tap autofill (never overwrites non-empty input)
        page3.click('#fabQuickMine')
        page3.wait_for_timeout(120)
        page3.fill('#ta-0', '别着急，学习吧。')
        page3.dispatch_event('#ta-0', 'input')
        page3.wait_for_timeout(80)
        assert page3.locator('#chips-0 .chip[data-lex-status]').count() >= 1, 'Quick Mine chips must carry data-lex-status'
        # Tap 着急 chip to cloze it so autofill suggestion appears
        z_chip = page3.locator('#chips-0 .chip', has_text='着急')
        assert z_chip.count() == 1, 'Expected single 着急 chip in Quick Mine'
        z_chip.first.click()
        page3.wait_for_timeout(80)
        fill_btn = page3.locator('#lex-sug-0 [data-lex-fill-slot="0"]')
        assert fill_btn.count() == 1, 'Expected 1-tap gloss autofill button for clozed lexicon word'
        fill_btn.click()
        page3.wait_for_timeout(80)
        assert page3.input_value('#meaningInput') == 'anxious; worried'
        page3.fill('#meaningInput', 'Custom user meaning')
        page3.dispatch_event('#meaningInput', 'input')
        assert page3.input_value('#meaningInput') == 'Custom user meaning', 'Autofill must never overwrite non-empty meaning'
        page3.click('#quickMineOverlay .overlay-head button')
        page3.wait_for_timeout(80)

        # 8. Export Preflight detects invalid dm_bad -> Fix opens Scene Detail -> Export N Valid Only -> Revert to New
        page3.evaluate("openExportSettings()")
        page3.wait_for_timeout(100)
        assert_no_overflow(page3, f'p1_export@{label}', 'exportSettingsOverlay')
        page3.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page3.wait_for_timeout(100)
        assert page3.eval_on_selector('#exportPreflightBox', 'el => !el.hidden'), 'Export Preflight must appear for invalid scene'
        assert page3.locator('#exportPreflightBox [data-preflight-fix="dm_bad"]').count() == 1
        assert page3.evaluate("window._mockApkgPayloads.length") == 0, 'Export must be blocked while preflight fails'
        page3.click('#exportPreflightBox [data-preflight-fix="dm_bad"]')
        page3.wait_for_timeout(100)
        assert page3.eval_on_selector('#sceneDetailOverlay', 'el => !el.hidden'), 'Preflight Fix must open offending Scene Detail'
        page3.evaluate("window._handleAndroidBack()")
        page3.wait_for_timeout(80)

        page3.evaluate("openExportSettings()")
        page3.wait_for_timeout(80)
        page3.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page3.wait_for_timeout(80)
        page3.click('#exportValidOnlyBtn')
        page3.wait_for_timeout(100)
        assert page3.evaluate("window._mockApkgPayloads.length") == 1, 'Export Valid Only must export valid cards'
        p3_pay = page3.evaluate("window._mockApkgPayloads[0]")
        assert not p3_pay.get('decks'), f'Legacy page3 payload must omit/empty decks: {p3_pay.get("decks")}'
        p3_ids = [c['id'] for c in p3_pay['cards']]
        assert 'dm_bad' not in p3_ids and 'dm_sc1' in p3_ids, f'Unexpected legacy payload card IDs: {p3_ids}'
        assert page3.eval_on_selector('#exportRevertBar', 'el => !el.hidden'), 'Revert bar must appear after export'
        # dm_sc2 was already exported=true (not in newlyMarkedIds); dm_sc1 and dm_amb were newly marked
        assert page3.evaluate("loadCards().find(c => c.id === 'dm_sc1').exported") is True
        page3.click('#exportRevertBtn')
        page3.wait_for_timeout(80)
        assert page3.evaluate("loadCards().find(c => c.id === 'dm_sc1').exported") is False
        assert page3.evaluate("loadCards().find(c => c.id === 'dm_sc2').exported") is True, 'Revert must only revert newly marked scenes'

        errors.extend(page3.evaluate("() => Array.isArray(window._dmSecErrors) ? window._dmSecErrors.slice() : []"))
        ctx3.close()

        # Milestone A E2E: 3-way Quick Mine switcher, 12-line Scene draft, Reading Pack, Batch Paste, Export 3-deck UI & durable undo
        ctx4 = browser.new_context(viewport=viewport, device_scale_factor=2)
        page4 = ctx4.new_page()
        page4.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
        page4.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page4.on('requestfailed', lambda req: errors.append(f'REQUESTFAILED(p4): {req.url} ({req.failure})') if req.url.startswith(local_origin) else None)
        page4.on('dialog', lambda d: d.accept())
        page4.add_init_script("""(() => {
            window._dmSecErrors = [];
            document.addEventListener('securitypolicyviolation', e => {
                window._dmSecErrors.push('CSP:' + e.violatedDirective + ':' + e.blockedURI);
            });
            window._mockApkgPayloads = [];
            window._mockApkgReturn = 'OK:DragonMine_test.apkg';
            window._mockClipRead = '';
            window.AndroidBridge = {
                speakWithRate: () => {},
                speak: () => {},
                stopSpeaking: () => {},
                copyText: () => true,
                readClipboardText: () => window._mockClipRead || '',
                openPleco: () => {},
                exportApkg: (p) => {
                    window._mockApkgPayloads.push(JSON.parse(p));
                    return window._mockApkgReturn;
                }
            };
        })();""")
        page4.route('**/*', lambda r: (external_requests.append(r.request.url), r.abort()) if not r.request.url.startswith(f'http://127.0.0.1:{port}') and not r.request.url.startswith(('data:', 'blob:')) else r.continue_())
        page4.goto(f'http://127.0.0.1:{port}/index.html')
        page4.wait_for_load_state('networkidle')
        page4.evaluate("() => { localStorage.clear(); }")
        page4.reload()
        page4.wait_for_load_state('networkidle')

        # Still exactly 5 bottom nav buttons (no 6th tab)
        assert page4.locator('.nav button').count() == 5, f'Expected exactly 5 bottom nav tabs at {label}'

        # Quick Mine 4-way mode switcher (Scene | Pack | Batch | Read) on 1 row + 1.25x font scale + 12-line Scene draft persistence across reload
        page4.click('#fabQuickMine')
        page4.wait_for_timeout(100)
        for btn_id in ('#mineModeSceneBtn', '#mineModeReadingBtn', '#mineModeBatchBtn', '#mineModeReaderBtn'):
            assert page4.locator(btn_id).is_visible(), f'Missing mode switcher button {btn_id} at {label}'
        seg_layout = page4.evaluate("""() => {
            const btns = Array.from(document.querySelectorAll('.mine-mode-seg button'));
            return { labels: btns.map(b => b.textContent.trim()), rows: new Set(btns.map(b => Math.round(b.getBoundingClientRect().top))).size };
        }""")
        assert seg_layout['labels'] == ['Scene', 'Pack', 'Batch', 'Read'] and seg_layout['rows'] == 1, f'4-way .mine-mode-seg must stay 1 row at {label}: {seg_layout}'
        if viewport['width'] == 360:
            page4.evaluate("document.documentElement.style.fontSize = '125%'")
            page4.wait_for_timeout(60)
            seg_125 = page4.evaluate("new Set(Array.from(document.querySelectorAll('.mine-mode-seg button')).map(b => Math.round(b.getBoundingClientRect().top))).size")
            assert seg_125 == 1, f'4-way .mine-mode-seg wrapped at 360px 1.25x font scale: rows={seg_125}'
            assert_no_overflow(page4, f'ma_qm_125pct@{label}', 'quickMineOverlay')
            page4.evaluate("document.documentElement.style.fontSize = ''")
            page4.wait_for_timeout(40)
        assert page4.eval_on_selector('#mineFormWrap', 'el => !el.hidden'), 'Default Quick Mine mode must be Scene'
        assert page4.eval_on_selector('#mineReadingPane', 'el => el.hidden'), 'Reading pane must start hidden'
        assert page4.eval_on_selector('#mineBatchPane', 'el => el.hidden'), 'Batch pane must start hidden'
        assert page4.eval_on_selector('#mineReaderPane', 'el => el.hidden'), 'Reader pane must start hidden'
        assert_no_overflow(page4, f'ma_qm_scene@{label}', 'quickMineOverlay')

        # Enter 12 lines in Scene mode and verify draft survives reload
        page4.fill('#ta-0', '第一句测试。')
        page4.dispatch_event('#ta-0', 'input')
        for idx in range(1, 12):
            page4.click('#mineFormWrap button:has-text("Add line")')
            page4.fill(f'#ta-{idx}', f'第{idx + 1}句测试。')
            page4.dispatch_event(f'#ta-{idx}', 'input')
        page4.wait_for_timeout(80)
        assert page4.locator('#mineFormWrap textarea[id^="ta-"]').count() == 12, 'Scene mode must accept 12 lines'
        page4.click('#quickMineOverlay .overlay-head button')
        page4.wait_for_timeout(80)
        page4.reload()
        page4.wait_for_load_state('networkidle')
        page4.click('#fabQuickMine')
        page4.wait_for_timeout(100)
        reloaded_scene_lines = page4.evaluate("window._getMineDraftVars().sentenceSlots.map(s => s.text)")
        assert len(reloaded_scene_lines) == 12 and reloaded_scene_lines[0] == '第一句测试。' and reloaded_scene_lines[11] == '第12句测试。', f'12-line Scene draft did not survive reload: {reloaded_scene_lines}'
        page4.evaluate("v2ClearMineDraft()")

        # Reading Pack mode: 13 lines -> truncated to 12 / 12, AI variation default, Listening ON, Ready ON, Light & Dark Ink
        page4.click('#mineModeReadingBtn')
        page4.wait_for_timeout(80)
        assert page4.eval_on_selector('#mineReadingPane', 'el => !el.hidden'), 'Reading pane must be visible'
        assert page4.eval_on_selector('#rpSourceAiBtn', 'el => el.getAttribute("aria-pressed")') == 'true', 'Reading Pack must default to AI variation'
        assert page4.is_checked('#rpEmitListeningChk') is True
        assert page4.is_checked('#rpStudiedChk') is True
        assert_no_overflow(page4, f'ma_reading_light@{label}', 'quickMineOverlay')

        page4.fill('#rpTargetIn', '忍不住')
        page4.dispatch_event('#rpTargetIn', 'input')
        page4.fill('#rpMeaningIn', "can't help laughing")
        page4.dispatch_event('#rpMeaningIn', 'input')
        rp_13 = '\n'.join([f'{i}. 我忍不住笑了第{i}次。' for i in range(1, 14)])
        page4.fill('#rpLinesIn', rp_13)
        page4.dispatch_event('#rpLinesIn', 'input')
        page4.wait_for_timeout(80)
        assert page4.inner_text('#rpLineCountLbl').strip() == '12 / 12 lines', f'Unexpected rpLineCountLbl: {page4.inner_text("#rpLineCountLbl")!r}'
        assert 'Kept first 12 of 13 lines' in page4.inner_text('#rpPreviewBox'), 'Reading Pack must show >12 truncation warning'

        # Dark Ink check on Reading Pack
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(80)
        assert page4.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert_no_overflow(page4, f'ma_reading_dark@{label}', 'quickMineOverlay')
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(60)

        page4.click('#saveReadingPackBtn')
        page4.wait_for_timeout(120)
        assert page4.eval_on_selector('#mineSavedState', 'el => !el.hidden'), 'Post-save confirmation must appear for Reading Pack'
        rp_card = page4.evaluate("loadCards().find(c => c.targetWord === '忍不住')")
        assert rp_card is not None, 'Reading Pack card was not saved'
        assert rp_card['sourceType'] == 'ai' and rp_card['studied'] is True
        assert rp_card['targetDecks'] == ['reading', 'listening']
        assert len(rp_card['sentences']) == 12 and rp_card['image'] == ''
        assert all(s.get('targetWord', '') == '' for s in rp_card['sentences'])
        rp_id = rp_card['id']

        # Close Quick Mine -> verify Words tab counts Reading Pack ONCE (Seen 1×) & Scene Detail shows AI micro-mark
        page4.click('#quickMineOverlay .overlay-head button')
        page4.wait_for_timeout(80)
        page4.click('#nav-words')
        page4.wait_for_timeout(120)
        assert_no_overflow(page4, f'ma_words_rp@{label}')
        rp_word_btn = page4.locator('#tab-words [data-open-word="忍不住"]')
        assert rp_word_btn.count() >= 1, 'Reading Pack targetWord must appear in Words tab'
        rp_word_btn.first.click()
        page4.wait_for_timeout(120)
        wd_text = page4.inner_text('#wordDetailOverlay')
        assert 'Seen 1×' in wd_text, f'Reading Pack word must be counted ONCE (Seen 1×), got: {wd_text[:240]!r}'
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)

        page4.evaluate("(id) => openSceneDetail(id)", rp_id)
        page4.wait_for_timeout(100)
        assert_no_overflow(page4, f'ma_sd_ai@{label}', 'sceneDetailOverlay')
        assert page4.locator('#sceneDetailOverlay .sc-micro--ai').count() >= 1, 'Scene Detail must display AI micro-mark for Reading Pack'
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)

        # Batch Paste mode: messy LLM rows, duplicate row, AI guard, Light & Dark Ink, To Study -> Mark Ready
        page4.click('#fabQuickMine')
        page4.wait_for_timeout(80)
        page4.click('#mineModeBatchBtn')
        page4.wait_for_timeout(80)
        assert page4.eval_on_selector('#mineBatchPane', 'el => !el.hidden'), 'Batch pane must be visible'
        assert_no_overflow(page4, f'ma_batch_light@{label}', 'quickMineOverlay')

        bp_messy = '\n'.join([
            '- **1. 他很着急。** ｜ 着急 ｜ **anxious | worried**',
            '2) 明天去北京。 | 北京 | Beijing',
            '',
            '| --- | --- | --- |',
            '1. 他很着急。 | 着急 | duplicate row'
        ])
        page4.fill('#bpRowsIn', bp_messy)
        page4.dispatch_event('#bpRowsIn', 'input')
        page4.wait_for_timeout(80)
        bp_prev = page4.inner_text('#bpPreviewBox')
        assert 'Parsed 3' in bp_prev and 'Listening: 2' in bp_prev and 'Speaking: 2' in bp_prev, f'Unexpected batch preview counts: {bp_prev!r}'
        assert 'Duplicate sentence in paste' in bp_prev, f'Duplicate warning missing from batch preview: {bp_prev!r}'
        assert page4.locator('#bpPreviewBox .batch-preview-row').nth(2).locator('.sc-dk').count() == 0, 'Duplicate row must not have L/S deck badges'
        assert page4.inner_text('#saveBatchBtn').strip() == 'Save 2 Cards', f'Unexpected save button label: {page4.inner_text("#saveBatchBtn")!r}'

        # Switch to AI variation -> Speaking forced unchecked & #bpAiSpeakWarn shown
        page4.click('#bpSourceAiBtn')
        page4.wait_for_timeout(80)
        assert page4.is_checked('#bpDeckSpeakingChk') is False, 'AI variation must force #bpDeckSpeakingChk unchecked'
        assert page4.eval_on_selector('#bpAiSpeakWarn', 'el => !el.hidden'), '#bpAiSpeakWarn must show when switching to AI variation'

        # Dark Ink check on Batch Paste (with AI warning visible)
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(80)
        assert page4.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert_no_overflow(page4, f'ma_batch_dark@{label}', 'quickMineOverlay')
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(60)

        # Switch back to Native -> Speaking restored, toggle Already studied OFF -> save
        page4.click('#bpSourceNativeBtn')
        page4.wait_for_timeout(80)
        assert page4.is_checked('#bpDeckSpeakingChk') is True, 'Switching back to Native must restore #bpDeckSpeakingChk'
        assert page4.eval_on_selector('#bpAiSpeakWarn', 'el => el.hidden'), '#bpAiSpeakWarn must hide on Native'
        page4.uncheck('#bpStudiedChk')
        page4.wait_for_timeout(60)
        page4.click('#saveBatchBtn')
        page4.wait_for_timeout(120)

        saved_batch = page4.evaluate("loadCards().filter(c => c.sentences.some(s => s.plain === '他很着急。' || s.plain === '明天去北京。'))")
        assert len(saved_batch) == 2, f'Duplicate row must NOT be saved (expected 2 cards, got {len(saved_batch)})'
        assert all(c['studied'] is False and c['sourceType'] == 'native' for c in saved_batch), f'Batch cards must be saved as To Study/native: {saved_batch}'
        zhaoji_card = [c for c in saved_batch if c['sentences'][0]['plain'] == '他很着急。'][0]
        assert zhaoji_card['sentences'][0]['ankiCloze'] == '他很{{c1::着急::anxious | worried}}。', f'Unexpected batch cloze: {zhaoji_card}'

        # Close Quick Mine -> open Scene Detail -> 1-tap Mark Ready
        page4.click('#quickMineOverlay .overlay-head button')
        page4.wait_for_timeout(80)
        page4.evaluate("(id) => openSceneDetail(id)", zhaoji_card['id'])
        page4.wait_for_timeout(100)
        mark_ready_btn = page4.locator('#sceneDetailOverlay [data-sd-mark-ready]')
        assert mark_ready_btn.count() == 1, 'Expected 1-tap Mark Ready button on To Study scene'
        mark_ready_btn.click()
        page4.wait_for_timeout(80)
        assert page4.evaluate("(id) => loadCards().find(c => c.id === id).studied", zhaoji_card['id']) is True, 'Mark Ready must set studied=true'
        assert page4.locator('#sceneDetailOverlay [data-sd-mark-ready]').count() == 0, 'Mark Ready row must hide once Ready'
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)

        # Seed 1 AI Speaking-targeted card to test AI-blocked count in Export 3-deck UI
        page4.evaluate("""() => {
            const cards = loadCards();
            cards.push({
                id: 'dm_ma_ai_sp',
                createdAt: Date.now() - 5000,
                exported: false,
                exportedDecks: { reading: 0, listening: 0, speaking: 0 },
                sourceType: 'ai',
                targetWord: '着急',
                studied: true,
                targetDecks: ['speaking'],
                meaning: 'AI blocked speaking test',
                hmm: '',
                sceneFrontHint: false,
                sentences: [{ id: 'ma_s_ai', plain: '人工智能句子。', targetWord: '句子', ankiCloze: '人工智能{{c1::句子}}。', hint: 'sentence' }]
            });
            saveCards(cards);
        }""")

        # Export 3-deck UI: Light & Dark Ink, counts, toggle persistence across reload, ERR handling, partial export & durable Revert
        page4.evaluate("openExportSettings()")
        page4.wait_for_timeout(100)
        assert_no_overflow(page4, f'ma_export_light@{label}', 'exportSettingsOverlay')
        for chk_id in ('#exportDeckReadingChk', '#exportDeckListeningChk', '#exportDeckSpeakingChk', '#exportDeckLegacyChk'):
            assert page4.locator(chk_id).count() == 1, f'Missing export deck toggle {chk_id}'
        assert '1 ready' in page4.inner_text('#exportDeckReadingCnt'), f'Expected 1 ready Reading card: {page4.inner_text("#exportDeckReadingCnt")!r}'
        assert 'AI blocked' in page4.inner_text('#exportDeckSpeakingCnt'), f'Expected AI blocked count: {page4.inner_text("#exportDeckSpeakingCnt")!r}'
        assert page4.eval_on_selector('#exportStagedNote', 'el => !el.hidden') and '1 card held in To Study' in page4.inner_text('#exportStagedNote'), f'Expected held To Study note: {page4.inner_text("#exportStagedNote")!r}'

        # Dark Ink check on Export 3-deck UI
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(80)
        assert page4.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert_no_overflow(page4, f'ma_export_dark@{label}', 'exportSettingsOverlay')
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(60)

        # Configure Reading-only export and verify persistence across reload
        page4.check('#exportDeckReadingChk')
        page4.uncheck('#exportDeckListeningChk')
        page4.uncheck('#exportDeckSpeakingChk')
        page4.uncheck('#exportDeckLegacyChk')
        page4.wait_for_timeout(80)
        page4.reload()
        page4.wait_for_load_state('networkidle')
        page4.evaluate("openExportSettings()")
        page4.wait_for_timeout(100)
        assert page4.is_checked('#exportDeckReadingChk') is True, 'exportDeckReadingChk must persist across reload'
        assert page4.is_checked('#exportDeckListeningChk') is False, 'exportDeckListeningChk must persist across reload'
        assert page4.is_checked('#exportDeckSpeakingChk') is False, 'exportDeckSpeakingChk must persist across reload'
        assert page4.is_checked('#exportDeckLegacyChk') is False, 'exportDeckLegacyChk must persist across reload'

        # Bridge returns ERR:boom -> ZERO cards marked exported, revert bar stays hidden
        page4.evaluate("window._mockApkgReturn = 'ERR:boom'")
        page4.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page4.wait_for_timeout(100)
        rp_after_err = page4.evaluate("(id) => loadCards().find(c => c.id === id)", rp_id)
        assert rp_after_err['exportedDecks']['reading'] == 0 and rp_after_err['exported'] is False, 'ERR:boom must mark ZERO cards exported'
        assert page4.eval_on_selector('#exportRevertBar', 'el => el.hidden'), 'Revert bar must stay hidden after ERR:boom'

        # Reading-only export succeeds -> exportedDecks.reading > 0 while exported === false -> survives reload -> Revert restores exact 0
        page4.evaluate("window._mockApkgReturn = 'OK:DragonMine_test.apkg'")
        page4.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page4.wait_for_timeout(120)
        rp_after_ok = page4.evaluate("(id) => loadCards().find(c => c.id === id)", rp_id)
        assert rp_after_ok['exportedDecks']['reading'] > 0, 'Reading-only export must set exportedDecks.reading > 0'
        assert rp_after_ok['exported'] is False, 'Partial Reading-only export must keep exported === false so Clear exported will not delete it'
        assert page4.eval_on_selector('#exportRevertBar', 'el => !el.hidden'), 'Revert bar must appear after OK export'

        # Exact JSON assertions on _mockApkgPayloads: Reading-only (capture before reload resets window._mockApkgPayloads)
        r_pay = page4.evaluate("window._mockApkgPayloads[window._mockApkgPayloads.length - 1]")
        assert r_pay, 'Reading-only export payload missing'
        assert r_pay['decks'] == ['reading'], f'Reading-only payload decks mismatch: {r_pay["decks"]}'
        assert rp_id in [c['id'] for c in r_pay['cards']] and 'dm_ma_ai_sp' not in [c['id'] for c in r_pay['cards']], f'Reading-only payload cards mismatch: {[c["id"] for c in r_pay["cards"]]}'

        page4.reload()
        page4.wait_for_load_state('networkidle')
        page4.evaluate("openExportSettings()")
        page4.wait_for_timeout(100)
        assert page4.eval_on_selector('#exportRevertBar', 'el => !el.hidden'), '#exportRevertBar must remain visible after page.reload()'
        page4.click('#exportRevertBtn')
        page4.wait_for_timeout(100)
        rp_after_rev = page4.evaluate("(id) => loadCards().find(c => c.id === id)", rp_id)
        assert rp_after_rev['exportedDecks']['reading'] == 0 and rp_after_rev['exported'] is False, 'Revert must restore exact prior exportedDecks.reading === 0'
        assert page4.eval_on_selector('#exportRevertBar', 'el => el.hidden'), 'Revert bar must hide after clicking Revert'

        # Exact JSON assertions on _mockApkgPayloads: Batch L+S, Mixed, AI-blocked

        # Batch L+S payload (dm_ma_ai_sp explicitly targets speaking -> triggers intentional ai_speaking preflight block)
        page4.evaluate("window._mockApkgPayloads = []")
        page4.uncheck('#exportDeckReadingChk')
        page4.check('#exportDeckListeningChk')
        page4.check('#exportDeckSpeakingChk')
        page4.uncheck('#exportDeckLegacyChk')
        page4.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page4.wait_for_timeout(120)
        assert page4.eval_on_selector('#exportPreflightBox', 'el => !el.hidden'), 'Preflight must block L+S export while AI-only speaking card is present'
        assert page4.locator('#exportPreflightBox [data-preflight-fix="dm_ma_ai_sp"]').count() == 1, 'Preflight must flag dm_ma_ai_sp in L+S export'
        assert page4.evaluate("window._mockApkgPayloads.length") == 0, 'L+S export must not invoke bridge before Export Valid Only'
        page4.click('#exportValidOnlyBtn')
        page4.wait_for_timeout(120)
        ls_pay = page4.evaluate("window._mockApkgPayloads[0]")
        assert ls_pay and sorted(ls_pay['decks']) == ['listening', 'speaking'], f'Batch L+S payload decks mismatch: {ls_pay}'
        assert 'dm_ma_ai_sp' not in [c['id'] for c in ls_pay['cards']], 'AI-blocked speaking-only card must be excluded from L+S payload'
        assert zhaoji_card['id'] in [c['id'] for c in ls_pay['cards']], 'Native batch card must be included in L+S payload'

        # Mixed (Reading + Listening + Speaking + Legacy) payload blocks AI-only speaking target until Export Valid Only
        page4.evaluate("window._mockApkgPayloads = []")
        page4.click('#exportRevertBtn')
        page4.wait_for_timeout(80)
        page4.check('#exportDeckReadingChk')
        page4.check('#exportDeckListeningChk')
        page4.check('#exportDeckSpeakingChk')
        page4.check('#exportDeckLegacyChk')
        page4.click('#exportSettingsOverlay button:has-text("Export .apkg to AnkiDroid")')
        page4.wait_for_timeout(120)
        assert page4.eval_on_selector('#exportPreflightBox', 'el => !el.hidden'), 'Preflight must block Mixed export while AI-only speaking card is present'
        assert page4.locator('#exportPreflightBox [data-preflight-fix="dm_ma_ai_sp"]').count() == 1, 'Preflight must flag dm_ma_ai_sp in Mixed export'
        assert page4.evaluate("window._mockApkgPayloads.length") == 0, 'Mixed export must not invoke bridge before Export Valid Only'
        page4.click('#exportValidOnlyBtn')
        page4.wait_for_timeout(120)
        mix_pay = page4.evaluate("window._mockApkgPayloads[0]")
        assert mix_pay and sorted(mix_pay['decks']) == ['legacy', 'listening', 'reading', 'speaking'], f'Mixed payload decks mismatch: {mix_pay}'
        assert 'dm_ma_ai_sp' not in [c['id'] for c in mix_pay['cards']], 'AI-blocked speaking-only card must stay blocked in Mixed export'
        page4.click('#exportRevertBtn')
        page4.wait_for_timeout(80)
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)

        # Milestone B Reader E2E flow across all 4 viewports (Light + Dark Ink)
        page4.evaluate("v2ClearMineDraft()")
        page4.evaluate("() => { localStorage.removeItem('dragonmine_reader_session_v1'); }")
        page4.reload()
        page4.wait_for_load_state('networkidle')
        words_before_rdr = page4.evaluate("DM2.getWordsIndex().length")
        page4.click('#fabQuickMine')
        page4.wait_for_timeout(100)
        page4.click('#mineModeReaderBtn')
        page4.wait_for_timeout(100)
        assert page4.eval_on_selector('#mineReaderPane', 'el => !el.hidden'), 'Reader pane must open'
        assert_no_overflow(page4, f'mb_reader_empty_light@{label}', 'quickMineOverlay')

        # Paste hostile .srt with i+0, i+1, and i+2+ cues
        page4.select_option('#rdrBaselineSel', 'hsk2')
        page4.wait_for_timeout(80)
        srt_text = '\n'.join([
            '1',
            '00:00:01,000 --> 00:00:03,000',
            '你好朋友',
            '',
            '2',
            '00:00:04,000 --> 00:00:06,500',
            '我们去大使馆<img src=x onerror="window._xss=1">',
            '',
            '3',
            '00:00:07,000 --> 00:00:09,000',
            '量子纠缠真神秘。',
        ])
        page4.fill('#rdrRawIn', srt_text)
        page4.click('#rdrScanBtn')
        page4.wait_for_timeout(120)
        assert not page4.evaluate("!!window._xss"), 'Hostile SRT HTML executed XSS!'
        assert_no_overflow(page4, f'mb_reader_scanned_light@{label}', 'quickMineOverlay')

        # Upload .srt via #rdrFileIn and verify scan + XSS safety
        import tempfile
        with tempfile.NamedTemporaryFile('w', suffix='.srt', encoding='utf-8', delete=False) as tf:
            tf.write(srt_text)
            srt_tmp_path = tf.name
        try:
            page4.set_input_files('#rdrFileIn', srt_tmp_path)
            page4.wait_for_timeout(180)
        finally:
            os.unlink(srt_tmp_path)
        assert not page4.evaluate("!!window._xss"), 'Uploaded SRT HTML executed XSS!'
        cnt_all = int(page4.inner_text('#rdrCntAll').strip())
        cnt_i0 = int(page4.inner_text('#rdrCntI0').strip())
        cnt_i1 = int(page4.inner_text('#rdrCntI1').strip())
        cnt_i2 = int(page4.inner_text('#rdrCntI2').strip())
        assert cnt_all == 3 and cnt_i0 + cnt_i1 + cnt_i2 == 3 and cnt_i1 >= 1 and cnt_i2 >= 1, f'Unexpected triage counts: all={cnt_all} i0={cnt_i0} i1={cnt_i1} i2={cnt_i2}'
        # i+2+ cues collapsed by default in All view
        assert page4.locator('#rdrStream .rdr-cue.is-i2').count() == 0, 'i+2+ cues must start collapsed in All view'
        assert page4.locator('#rdrStream [data-rdr-act="toggle-i2"]').count() == 1, 'Expected i+2+ disclosure toggle in All view'

        # Dark Ink check on Reader
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(80)
        assert page4.evaluate('document.documentElement.dataset.theme') == 'dark'
        assert_no_overflow(page4, f'mb_reader_scanned_dark@{label}', 'quickMineOverlay')
        page4.evaluate("toggleTheme()")
        page4.wait_for_timeout(60)

        # Tap i+1 target token -> #readerTokenSheet opens
        i1_target = page4.locator('#rdrStream .rdr-cue.is-i1 .rdr-tok.is-target').first
        i1_tok_txt = i1_target.inner_text().strip()
        i1_target.click()
        page4.wait_for_timeout(120)
        assert page4.eval_on_selector('#readerTokenSheet', 'el => !el.hidden'), '#readerTokenSheet must open on token tap'
        assert page4.inner_text('#rtsHanzi').strip() == i1_tok_txt
        assert_no_overflow(page4, f'mb_reader_sheet_light@{label}', 'quickMineOverlay')

        # 800x360 landscape: docked inspector stays scrollable/reachable
        if viewport['width'] == 800 and viewport['height'] == 360:
            insp_pos = page4.evaluate("getComputedStyle(document.getElementById('readerTokenSheet')).position")
            assert insp_pos == 'static', f'800x360 Reader inspector must dock inline (static), got {insp_pos}'
            page4.locator('#rtsMineLocalBtn').scroll_into_view_if_needed()
            r_loc = page4.evaluate("(() => { const r = document.getElementById('rtsMineLocalBtn').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: window.innerHeight }; })()")
            assert r_loc['bottom'] <= r_loc['vh'] + 2, f'800x360 docked #rtsMineLocalBtn unreachable: {r_loc}'

        # Mark Known + Undo keeps #tab-words count untouched
        page4.click('#rtsKnownBtn')
        page4.wait_for_timeout(100)
        assert page4.eval_on_selector('#rdrUndoBar', 'el => !el.hidden'), 'Undo bar must show after Mark Known'
        assert page4.evaluate("DM2.getWordsIndex().length") == words_before_rdr, 'Mark Known must NOT pollute #tab-words'
        page4.click('#rdrUndoBtn')
        page4.wait_for_timeout(100)
        assert page4.evaluate("DM2.getWordsIndex().length") == words_before_rdr

        # Re-open token -> test non-empty Paste Gloss (mocked readClipboardText)
        page4.locator('#rdrStream .rdr-cue.is-i1 .rdr-tok.is-target').first.click()
        page4.wait_for_timeout(100)
        page4.evaluate("window._mockClipRead = '大使馆\\ndà shǐ guǎn\\nembassy'")
        page4.click('#rtsPasteGlossBtn')
        page4.wait_for_timeout(120)
        assert 'embassy' in page4.input_value('#rtsMeaningIn').lower(), f'Paste Gloss must populate #rtsMeaningIn, got {page4.input_value("#rtsMeaningIn")!r}'
        assert 'shǐ' in page4.inner_text('#rtsPinyin').lower(), f'Paste Gloss must populate #rtsPinyin, got {page4.inner_text("#rtsPinyin")!r}'

        # Toggle Source: AI -> Speaking disabled + #rdrAiWarn visible (close sheet first so phone backdrop doesn't cover toggle)
        page4.click('#rtsCloseBtn')
        page4.wait_for_timeout(80)
        page4.click('#rdrSourceAiBtn')
        page4.wait_for_timeout(100)
        assert page4.eval_on_selector('#rdrAiWarn', 'el => !el.hidden'), '#rdrAiWarn must show on Source: AI'
        page4.locator('#rdrStream .rdr-cue.is-i1 .rdr-tok.is-target').first.click()
        page4.wait_for_timeout(100)
        assert page4.is_disabled('#rtsMineSpeakBtn'), '#rtsMineSpeakBtn must be disabled on Source: AI'

        # + Mine into Local only -> dragonmine_cards_v1 updated, toast does not occlude save dock
        cards_before_mine = page4.evaluate("loadCards().length")
        page4.click('#rtsMineLocalBtn')
        page4.wait_for_timeout(100)
        assert page4.evaluate("loadCards().length") == cards_before_mine + 1, '+ Mine Local only must save new card'
        toast_overlap = page4.evaluate("""() => {
            const t = document.getElementById('toast') || document.querySelector('.toast');
            const d = document.getElementById('rtsMineDock');
            if (!t || !d || d.offsetParent === null || getComputedStyle(t).opacity === '0' || !t.textContent.trim()) return false;
            const tr = t.getBoundingClientRect(), dr = d.getBoundingClientRect();
            return !(tr.bottom <= dr.top || tr.top >= dr.bottom || tr.right <= dr.left || tr.left >= dr.right);
        }""")
        assert not toast_overlap, 'Toast must not cover #rtsMineDock after mining'

        # CP3: mined cue hidden by default behind #rdrMinedToggle; reveal it so Back & CP2 checks run on it
        assert page4.eval_on_selector('#rdrMinedToggle', 'el => !el.hidden'), '#rdrMinedToggle must appear after mining cue'
        assert '1' in page4.inner_text('#rdrMinedToggle'), f'Expected 1 already mined in #rdrMinedToggle, got {page4.inner_text("#rdrMinedToggle")!r}'
        page4.click('#rdrMinedToggle')
        page4.wait_for_timeout(100)
        page4.locator('#rdrStream .rdr-cue.is-i1 .rdr-tok.is-target').first.click()
        page4.wait_for_timeout(100)
        assert page4.eval_on_selector('#readerTokenSheet', 'el => !el.hidden'), '#readerTokenSheet must open on revealed mined cue'

        # Close/reopen Quick Mine -> dragonmine_reader_session_v1 persists without setting fabQuickMine.has-draft
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)
        assert page4.eval_on_selector('#readerTokenSheet', 'el => el.hidden'), 'Android Back must close #readerTokenSheet FIRST'
        assert page4.eval_on_selector('#quickMineOverlay', 'el => !el.hidden'), 'Quick Mine must stay open after closing #readerTokenSheet'
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)
        assert page4.eval_on_selector('#quickMineOverlay', 'el => el.hidden'), 'Second Android Back must close Quick Mine'
        assert not page4.evaluate("document.getElementById('fabQuickMine').classList.contains('has-draft')"), 'Reader session must NOT set fabQuickMine.has-draft'
        assert page4.evaluate("!!localStorage.getItem('dragonmine_reader_session_v1')"), 'dragonmine_reader_session_v1 must persist'

        # Reopen -> session restored -> CP2: open Char Detail closes Quick Mine underneath
        page4.click('#fabQuickMine')
        page4.wait_for_timeout(100)
        page4.click('#mineModeReaderBtn')
        page4.wait_for_timeout(100)
        assert int(page4.inner_text('#rdrCntAll').strip()) == 3, 'Reader session did not restore cues'
        page4.locator('#rdrStream .rdr-cue.is-i1 .rdr-tok.is-target').first.click()
        page4.wait_for_timeout(100)
        zi_btn = page4.locator('#rtsZiStrip [data-rts-open-char]').first
        assert zi_btn.count() == 1, 'Expected 字 breakdown tile in #rtsZiStrip'
        zi_btn.click()
        page4.wait_for_timeout(120)
        assert page4.eval_on_selector('#quickMineOverlay', 'el => el.hidden'), 'CP2: opening Char Detail from Reader must close Quick Mine underneath'
        assert page4.eval_on_selector('#wordDetailOverlay', 'el => !el.hidden'), 'CP2: #wordDetailOverlay must open'
        page4.evaluate("window._handleAndroidBack()")
        page4.wait_for_timeout(80)

        # 800x360 landscape #carouselDialog button reachability
        if viewport['width'] == 800 and viewport['height'] == 360:
            png_tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
            page4.evaluate("(u) => openCarouselModal([u])", png_tiny)
            page4.wait_for_timeout(100)
            for car_sel in ('#carDoneBtn', '#carOcr', '#carMainBtn'):
                page4.locator(car_sel).scroll_into_view_if_needed()
                assert page4.locator(car_sel).is_visible(), f'800x360 carousel button unreachable: {car_sel}'
            assert_no_overflow(page4, f'mb_car_land@{label}', 'carouselDialog')
            page4.evaluate("window._handleAndroidBack()")
            page4.wait_for_timeout(60)

        errors.extend(page4.evaluate("() => Array.isArray(window._dmSecErrors) ? window._dmSecErrors.slice() : []"))
        ctx4.close()
        browser.close()

    assert not external_requests, f'Unexpected external requests on {label}: {external_requests}'
    assert not errors, f'Console/page/CSP errors on {label}: {errors}'
    print(f"  PASS: {label} E2E suite (0 errors, 0 CSP violations, 0 overflow)")


def main():
    if SCREENSHOT_DIR:
        os.makedirs(SCREENSHOT_DIR, exist_ok=True)
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(CspHandler, directory=WWW))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        for vp in (
            {'width': 360, 'height': 800},
            {'width': 390, 'height': 844},
            {'width': 820, 'height': 1180},
            {'width': 800, 'height': 360},
        ):
            run_suite(port, vp)
        print("\nAll headless Chromium E2E checks passed!")
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    sys.exit(main())
