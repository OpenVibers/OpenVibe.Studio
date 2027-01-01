'use strict';
// Plan 223 (config-agent-1205 #2518, #3009): a person who tabbed into PhotoCraft could not tab out again. The app draws
// everything on one canvas and keeps Tab for its own controls (eframe stops Tab's default), and Escape did not return to
// the page either. Now Escape, then Tab (or Shift+Tab) moves the focus to the page control after (or before) the frame,
// while a plain Tab and Escape still reach the app. The line under the frame says so.
//
// The stub case runs a canvas that keeps Tab the way eframe does, on Photo and Light, at 390 and 1280, dark (Vibe) and
// light (Paper). The real case runs the released PhotoCraft bundle (STUDIO_TEST_BUNDLE_ROOT, or public/apps after
// scripts/fetch-bundles.sh); CI fetches it and sets STUDIO_TEST_REQUIRE_BUNDLE=1, so there it cannot skip.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../server/app');

let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
const noChrome = process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome();
const REAL_ROOT = process.env.STUDIO_TEST_BUNDLE_ROOT || path.join(__dirname, '..', 'public', 'apps');
const hasReal = fs.existsSync(path.join(REAL_ROOT, 'photo', 'index.html'));
const requireReal = process.env.STUDIO_TEST_REQUIRE_BUNDLE === '1';
const stubSkip = noChrome ? 'no Chrome' : false;
const realSkip = requireReal ? false : noChrome ? 'no Chrome' : !hasReal ? 'no PhotoCraft bundle (STUDIO_TEST_BUNDLE_ROOT)' : false;

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};

// A canvas app like eframe's: the canvas takes the focus, and its keydown handler keeps Tab (preventDefault).
const STUB_APP = '<!doctype html><title>app</title><style>html,body{margin:0;height:100%}canvas{display:block;width:100%;height:100%}</style>' +
    '<body><canvas id="app_canvas" tabindex="0" width="800" height="600"></canvas><script>' +
    'const c = document.getElementById("app_canvas");' +
    'c.addEventListener("keydown", (e) => { if (e.key === "Tab") e.preventDefault(); });' +
    'c.addEventListener("pointerdown", () => c.focus());' +
    '</script></body>';

function stubRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-keys-'));
    for (const app of ['light', 'photo']) {
        fs.mkdirSync(path.join(root, app), { recursive: true });
        fs.writeFileSync(path.join(root, app, 'index.html'), STUB_APP);
    }
    return root;
}

// hold() keeps the app's own page (the frame's index.html) from being answered until the returned release() is called, so
// a test can have studio.js run while the frame still shows its first, blank document, as on a slow connection.
async function serve(root) {
    const sso = { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: () => null };
    const none = async () => { throw Object.assign(new Error('unused'), { status: 404 }); };
    const { app } = createApp({ config: Object.assign({}, config, { bundleRoot: root }), sso,
        media: { listFiles: none }, pics: { listImages: none }, video: { getMedia: none } });
    let gate = Promise.resolve(), open = () => {};
    const server = http.createServer((req, res) => {
        if (/^\/apps\/[^/]+\/index\.html(\?|$)/.test(req.url)) gate.then(() => app(req, res));
        else app(req, res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const hold = () => { gate = new Promise((resolve) => { open = resolve; }); return () => open(); };
    return { base: 'http://127.0.0.1:' + server.address().port, hold,
        close: () => { open(); return new Promise((resolve) => server.close(resolve)); } };
}

// Where the focus is: on the page (and whether before or after the frame), or in the app (and on its canvas). The keys
// the app's canvas received are counted by a listener the test adds on the canvas itself.
const READ = `(() => {
    const frame = document.querySelector('iframe.app-frame'), doc = frame && frame.contentDocument;
    const canvas = doc && doc.querySelector('canvas');
    const a = document.activeElement, pos = a && frame && a !== frame ? frame.compareDocumentPosition(a) : 0;
    const note = document.querySelector('.app-keys');
    return {
        ready: !!(canvas && canvas.width > 300 && (!doc.getElementById('photocraft_loading'))),
        inFrame: a === frame, onCanvas: a === frame && !!doc && doc.activeElement === canvas,
        onBody: a === document.body || !a,
        after: !!(pos & Node.DOCUMENT_POSITION_FOLLOWING), before: !!(pos & Node.DOCUMENT_POSITION_PRECEDING),
        active: a ? (a.tagName + ' ' + (a.textContent || a.getAttribute('aria-label') || '').trim().slice(0, 40)) : '',
        keys: (frame && frame.contentWindow.__keys) || [],
        note: note ? note.textContent : '', noteShown: !!note && note.getClientRects().length > 0,
        describedBy: frame ? frame.getAttribute('aria-describedby') : '', noteId: note ? note.id : '',
        scrollWidth: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
        theme: document.documentElement.getAttribute('data-theme'),
    };
})()`;

const LISTEN = `(() => {
    const win = document.querySelector('iframe.app-frame').contentWindow, canvas = win.document.querySelector('canvas');
    win.__keys = [];
    canvas.addEventListener('keydown', (e) => win.__keys.push((e.shiftKey && e.key !== 'Shift' ? 'Shift+' : '') + e.key));
    return true;
})()`;

// The note's contrast on the page, WCAG relative luminance.
const CONTRAST = `(() => {
    const rgb = (c) => (c.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = (c) => { const v = rgb(c).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const note = document.querySelector('.app-keys');
    let bg = 'rgba(0, 0, 0, 0)';
    for (let el = note; el && /rgba\\(0, 0, 0, 0\\)|transparent/.test(bg); el = el.parentElement) bg = getComputedStyle(el).backgroundColor;
    if (/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) bg = getComputedStyle(document.documentElement).backgroundColor;
    const a = lum(getComputedStyle(note).color), b = lum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
})()`;

const KEYS = {
    Tab: { code: 'Tab', windowsVirtualKeyCode: 9 },
    Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
    Shift: { code: 'ShiftLeft', windowsVirtualKeyCode: 16 },
    b: { code: 'KeyB', windowsVirtualKeyCode: 66, text: 'b' },
};

/** A key press as Chrome gets it from a keyboard; shift holds Shift around it. */
async function press(p, name, { shift = false } = {}) {
    const k = KEYS[name], modifiers = shift ? 8 : 0;
    if (shift) await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, modifiers: 8 });
    await p.send('Input.dispatchKeyEvent', Object.assign({ type: k.text ? 'keyDown' : 'rawKeyDown', key: name, modifiers }, k));
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode, modifiers });
    if (shift) await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, modifiers: 0 });
}

async function state(p) { return p.evaluate(READ); }

async function until(p, check, what, timeout = 5000) {
    let last;
    try {
        return await h.eventually(async () => { last = await state(p); assert.ok(check(last)); return last; }, { timeout, every: 50 });
    } catch {
        assert.fail(what + ': ' + JSON.stringify(last));
    }
}

async function setTheme(p, base, theme) {
    await p.send('Network.setCookie', { name: 'ov_theme_id', value: theme, url: base });
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('ov_theme', JSON.stringify({ id: ${JSON.stringify(theme)} })); localStorage.setItem('ov_display', '{"seasonal":"off"}'); } catch {}` });
}

/**
 * The keyboard walk on one open app page: the page shell takes Tab first; Tab from the page control before the frame
 * goes into the app's canvas; there Tab, Shift+Tab and Escape are the app's and the focus stays; Escape then a letter
 * then Tab is still the app's; Escape then Tab leaves to the control after the frame without the app seeing that Tab,
 * and Escape then Shift+Tab to the control before it.
 */
async function walk(p, at) {
    const keys = async () => (await state(p)).keys;
    // the page shell: from the top, Tab lands on a page control, not the app. Real PhotoCraft takes the focus itself when
    // it starts (eframe focuses its canvas); then the walk starts from the top of the page.
    let r = await state(p);
    if (!r.onBody) {
        assert.ok(r.inFrame, 'at first the focus is on the page or in the app at ' + at + ': ' + JSON.stringify(r));
        await p.evaluate(`(() => { document.querySelector('iframe.app-frame').blur(); document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); })()`);
        r = await until(p, (x) => x.onBody, 'the page can take the focus back at ' + at);
    }
    await press(p, 'Tab');
    r = await until(p, (x) => !x.onBody && !x.inFrame && x.before, 'the first Tab lands on the page, before the app, at ' + at);

    // into the app from the control just before the frame (as a person tabs in)
    await p.evaluate(`(() => { const f = document.querySelector('iframe.app-frame');
        const all = Array.from(document.querySelectorAll('button, a[href], summary, input, iframe')).filter((e) => e === f || (e.tabIndex >= 0 && e.checkVisibility({ visibilityProperty: true })));
        all[all.indexOf(f) - 1].focus(); })()`);
    await press(p, 'Tab');
    r = await until(p, (x) => x.onCanvas, 'Tab from the control before the frame goes into the app at ' + at);
    assert.deepEqual(r.keys, [], 'the app has had no key yet at ' + at);

    // the app's own keys stay the app's
    for (let i = 0; i < 3; i++) await press(p, 'Tab');
    await press(p, 'Tab', { shift: true });
    await press(p, 'Escape');
    r = await state(p);
    assert.ok(r.onCanvas, 'Tab, Shift+Tab and Escape leave the focus in the app at ' + at + ': ' + JSON.stringify(r));
    assert.deepEqual(r.keys, ['Tab', 'Tab', 'Tab', 'Shift', 'Shift+Tab', 'Escape'], 'and each reached the app at ' + at);

    // a key between Escape and Tab: the Tab is the app's again
    await press(p, 'b');
    await press(p, 'Tab');
    r = await state(p);
    assert.ok(r.onCanvas, 'Escape, a letter, then Tab stays in the app at ' + at + ': ' + JSON.stringify(r));
    assert.deepEqual(r.keys.slice(-2), ['b', 'Tab'], 'the letter and the Tab reached the app at ' + at);

    // Escape, then Tab: out to the page, after the frame
    await press(p, 'Escape');
    const before = (await keys()).length;
    await press(p, 'Tab');
    r = await until(p, (x) => !x.inFrame && !x.onBody && x.after, 'Escape then Tab moves to the page control after the app at ' + at);
    assert.deepEqual(r.keys.slice(before - 1), ['Escape'], 'the app had the Escape, not the Tab that left, at ' + at);

    // back in with Shift+Tab, then Escape, Shift+Tab: out to the page, before the frame
    await press(p, 'Tab', { shift: true });
    r = await until(p, (x) => x.inFrame, 'Shift+Tab from after the frame goes back into the app at ' + at);
    if (!r.onCanvas) await p.evaluate(`document.querySelector('iframe.app-frame').contentDocument.querySelector('canvas').focus()`);
    await press(p, 'Escape');
    await press(p, 'Tab', { shift: true });
    r = await until(p, (x) => !x.inFrame && !x.onBody && x.before, 'Escape then Shift+Tab moves to the page control before the app at ' + at);
    return r;
}

async function checkNote(p, at, title) {
    const r = await state(p);
    assert.equal(r.note, 'Keys go to ' + title + '. To leave it, press Esc, then Tab.', 'the line under the frame says how to leave at ' + at);
    assert.ok(r.noteShown, 'and shows at ' + at);
    assert.equal(r.describedBy, r.noteId, 'the frame is described by it, so a screen reader says it on entering, at ' + at);
    assert.ok(r.scrollWidth <= r.viewport, 'the page does not scroll sideways at ' + at + ': ' + JSON.stringify(r));
    const contrast = await p.evaluate(CONTRAST);
    assert.ok(contrast >= 4.5, 'the line reads (contrast ' + contrast.toFixed(2) + ') at ' + at);
}

async function openApp(browser, base, route, { width, height, theme }) {
    const p = await h.openPage(browser, await browser.newContext(), { width, height });
    await setTheme(p, base, theme);
    await p.goto(base + route, { maxMs: 30000 });
    return p;
}

test('the app pages say how to leave the editor by keyboard', async (t) => {
    const s = await serve(stubRoot()); t.after(s.close);
    for (const [route, title] of [['/photo', 'PhotoCraft'], ['/light', 'LightCraft']]) {
        const html = await (await fetch(s.base + route)).text();
        assert.match(html, new RegExp('aria-describedby="app-keys-' + route.slice(1) + '"'));
        assert.match(html, new RegExp('<p class="fine-print app-keys" id="app-keys-' + route.slice(1) + '">Keys go to ' + title + '\\. To leave it, press Esc, then Tab\\.</p>'));
    }
});

test('Escape then Tab or Shift+Tab leaves a canvas app that keeps Tab, on Photo and Light, at 390 and 1280, dark and light',
    { skip: stubSkip, timeout: 180000 }, async (t) => {
        const s = await serve(stubRoot()); t.after(s.close);
        const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-keys-chrome-')) });
        t.after(() => browser.close());
        for (const [route, title] of [['/photo', 'PhotoCraft'], ['/light', 'LightCraft']]) {
            for (const [width, height] of [[390, 844], [1280, 900]]) {
                for (const theme of ['vibe', 'paper']) {
                    const at = route + ' ' + width + ' ' + theme;
                    const p = await openApp(browser, s.base, route, { width, height, theme });
                    await until(p, (x) => x.ready, 'the app starts at ' + at, 15000);
                    assert.equal((await state(p)).theme, theme, 'the page is in ' + theme + ' at ' + at);
                    await p.evaluate(LISTEN);
                    await walk(p, at);
                    await checkNote(p, at, title);
                    await p.close();
                }
            }
        }
    });

// Review of #402: with the app's page slower than studio.js, the frame still shows its first, blank document when
// studio.js runs. Every document the frame shows has the same WindowProxy, so a listener keyed by the window was never
// put on a later document and Escape then Tab stayed in the app. Chrome may keep the blank document's Window (and its
// listeners) for the first same-origin page, but never for the next one, so the walk runs on a held first load and again
// after the app's document is loaded anew in the frame.
test('delayed-frame: Escape then Tab or Shift+Tab still leaves when the app loads after studio.js, and after it loads again, on Photo and Light, at 390 and 1280',
    { skip: stubSkip, timeout: 180000 }, async (t) => {
        const s = await serve(stubRoot()); t.after(s.close);
        const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-keys-chrome-')) });
        t.after(() => browser.close());
        for (const route of ['/photo', '/light']) {
            for (const [width, height] of [[390, 844], [1280, 900]]) {
                const at = 'delayed ' + route + ' ' + width;
                const p = await h.openPage(browser, await browser.newContext(), { width, height });
                await setTheme(p, s.base, 'vibe');
                const release = s.hold();
                await p.send('Page.navigate', { url: s.base + route });
                // studio.js is a plain script after the frame, so it has run once the page is past 'loading'; the frame
                // is still on its blank document because its page is held.
                let seen;
                try {
                    await h.eventually(async () => {
                        seen = await p.evaluate(`(() => { const f = document.querySelector('iframe.app-frame');
                            return { state: document.readyState, frame: f && f.contentDocument ? f.contentDocument.URL : null }; })()`);
                        assert.ok(seen.state !== 'loading' && seen.frame === 'about:blank');
                    }, { timeout: 15000, every: 50 });
                } catch {
                    assert.fail('studio.js runs while the frame is still blank at ' + at + ': ' + JSON.stringify(seen));
                }
                release();
                await until(p, (x) => x.ready, 'the app starts after its page is let through at ' + at, 15000);
                await p.evaluate(LISTEN);
                await walk(p, at);

                // the app's document loads anew in the frame (a new Window behind the same WindowProxy)
                await p.evaluate(`(() => { const w = document.querySelector('iframe.app-frame').contentWindow; w.__old = true; w.location.reload(); return true; })()`);
                try {
                    await h.eventually(async () => {
                        assert.ok(await p.evaluate(`(() => { const w = document.querySelector('iframe.app-frame').contentWindow;
                            return !w.__old && w.document.readyState === 'complete' && !!w.document.querySelector('canvas'); })()`));
                    }, { timeout: 15000, every: 50 });
                } catch {
                    assert.fail('the app loads again in the frame at ' + at);
                }
                await until(p, (x) => x.ready, 'the app starts again at ' + at, 15000);
                await p.evaluate(LISTEN);
                // the first walk ended on the page control before the frame; the second starts from the top again
                await p.evaluate(`(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); return true; })()`);
                await walk(p, at + ' after a reload');
                await p.close();
            }
        }
    });

test('real PhotoCraft: Escape then Tab or Shift+Tab leaves the app, while its own Tab and Escape stay its own, at 390 and 1280',
    { skip: realSkip, timeout: 300000 }, async (t) => {
        assert.ok(hasReal, 'the PhotoCraft bundle is at ' + REAL_ROOT);
        const s = await serve(REAL_ROOT); t.after(s.close);
        // WebGL in a headless Chrome without a GPU, as scripts/smoke.js runs the app
        const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-keys-chrome-')), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
        t.after(() => browser.close());
        for (const [width, height, theme] of [[1280, 900, 'paper'], [390, 844, 'vibe']]) {
            const at = 'PhotoCraft ' + width + ' ' + theme;
            const p = await openApp(browser, s.base, '/photo', { width, height, theme });
            await until(p, (x) => x.ready, 'PhotoCraft starts at ' + at, 90000);
            await p.evaluate(LISTEN);
            await walk(p, at);
            await checkNote(p, at, 'PhotoCraft');
            await p.close();
        }
    });
