'use strict';
// Plan 221 (#933, #2453): LightCraft's Search Photos field covered toolbar actions in a phone (390) and tablet (768 x
// 1024) frame, because its top bar needs about 834 px. The Light frame is laid out at the app's minimum width, scaled
// down no further than its controls stay usable (icons 24 CSS px, the search label 12 px), and a slider moves it
// sideways when it is still wider than the frame. The page never scrolls sideways, nobody has to turn a phone, and Photo
// is left alone.
//
// The real-toolbar test runs the released LightCraft bundle (STUDIO_TEST_BUNDLE_ROOT, or public/apps after
// scripts/fetch-bundles.sh) and taps its toolbar: Search Photos takes the text focus, and back, forward, the filter,
// Import and the appearance icon beside it each take the tap themselves. It runs at 390, 768 x 1024 and 1024 x 768 by
// touch and at 1280 by mouse, each in the dark (Vibe) and the light (Paper) page theme, with the app switched to the
// same appearance by a tap on its own appearance icon and the switch read back from the pixels the app draws. CI
// fetches the bundle and sets STUDIO_TEST_REQUIRE_BUNDLE=1, so there it cannot skip.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const { createApp } = require('../server/app');
const light = require('../server/adapters/light');
const { fit, panOffset, MIN_SCALE, PAN_STEPS } = require('../public/js/frame-fit');

let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
const noChrome = process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome();
const REAL_ROOT = process.env.STUDIO_TEST_BUNDLE_ROOT || path.join(__dirname, '..', 'public', 'apps');
const hasReal = fs.existsSync(path.join(REAL_ROOT, 'light', 'index.html'));
const requireReal = process.env.STUDIO_TEST_REQUIRE_BUNDLE === '1';
const realSkip = requireReal ? false : noChrome ? 'no Chrome' : !hasReal ? 'no LightCraft bundle (STUDIO_TEST_BUNDLE_ROOT)' : false;

// LightCraft v0.19.0's top bar (crates/ui-egui/src/panels/topbar.rs, crates/ui-egui/src/theme.rs), in its own points:
// 42 high; sidebar 10..40, back centred at 67 and forward at 101; Search Photos 190 wide centred on the window (the
// in-window menus keep it at its minimum) with the filter 22 past its right edge; the right-hand icons every 40 from 30
// short of the edge, Import fourth (Discord, help, Export, Import, Activity) and the appearance icon after them, which
// steps Auto, Light, Dark. Icons are 28 square, the nav buttons 30, the search label 13.5. While a save fails (in a
// fresh browser profile the first library write can), the bar adds its warning cloud after Discord and every icon
// after it moves 40 to the left (topbar.rs right_icons): there Activity stands where the appearance icon was.
const BAR_Y = 21;
const controls = (W, warning = false) => ({
    back: { x: 67, half: 15 },
    forward: { x: 101, half: 15 },
    search: { x: W / 2, half: 95 },
    filter: { x: W / 2 + 95 + 22, half: 14 },
    import: { x: W - 150 - (warning ? 40 : 0), half: 14 },
    appearance: { x: W - 230 - (warning ? 40 : 0), half: 14 },
});
// The empty bar between the filter and the right-hand icons, 3 points from its top: the bar's own colour, dark in the
// app's dark appearance and light in its light one. It shows with the slider in the middle and at its right end.
const gap = (W) => ({ x: (W / 2 + 95 + 22 + 14 + W - 230 - 14) / 2, y: 3 });
const ICON = 28;
const LABEL = 13.5;

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};

function stubRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fit-'));
    for (const app of ['light', 'photo']) {
        fs.mkdirSync(path.join(root, app), { recursive: true });
        fs.writeFileSync(path.join(root, app, 'index.html'), '<!doctype html><title>' + app + '</title><body style="margin:0"></body>');
    }
    return root;
}

async function serve(root) {
    const sso = { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: () => null };
    const none = async () => { throw Object.assign(new Error('unused'), { status: 404 }); };
    const { app } = createApp({ config: Object.assign({}, config, { bundleRoot: root }), sso,
        media: { listFiles: none }, pics: { listImages: none }, video: { getMedia: none } });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('fit: the app is scaled down no further than its toolbar stays usable, and moved sideways past that', () => {
    assert.equal(light.frameMinWidth, 840, 'Light declares the width its top bar needs');
    assert.ok(ICON * MIN_SCALE >= 24 && LABEL * MIN_SCALE >= 12, 'at the smallest scale the icons are 24 CSS px and the search label 12 px');
    assert.deepEqual(fit(1130, 700, 840), { scale: 1, width: 1130, height: 700, overflow: 0 }, 'a wide frame is left as it is');
    const between = fit(760, 600, 840);
    assert.ok(Math.abs(between.scale * 840 - 760) < 1e-9 && between.overflow === 0, 'a little narrower: scaled to fit exactly, nothing to move');
    // the frames of a 390 px phone and a 768 px tablet (Studio's wrapper inside the page's margins)
    for (const [box, name] of [[356, 'phone'], [708, 'tablet']]) {
        const f = fit(box, 600, 840);
        assert.equal(f.width, 840, name + ': laid out at the width its toolbar needs');
        assert.ok(ICON * f.scale >= 24 && LABEL * f.scale >= 12, name + ': controls stay usable, scale ' + f.scale);
        assert.equal(f.overflow, Math.ceil(840 * f.scale - box), name + ': what does not fit is reached by moving it sideways');
        assert.ok(f.height * f.scale <= 600 && f.height * f.scale > 599, name + ': and it keeps the frame height');
    }
    assert.equal(panOffset(0, 392), 0, 'the slider at its left end shows the left edge');
    assert.equal(panOffset(PAN_STEPS / 2, 392), 196, 'in the middle, the centre (Search Photos)');
    assert.equal(panOffset(PAN_STEPS, 392), 392, 'at its right end, the right edge');
    assert.equal(panOffset(250, 392), 392, 'and never past it');
    assert.equal(fit(0, 600, 840), null, 'a frame not laid out yet is left alone');
});

test('the Light page renders the fit and its slider only for Light, with no turn-your-phone note', async (t) => {
    const s = await serve(stubRoot()); t.after(s.close);
    const lightHtml = await (await fetch(s.base + '/light')).text();
    assert.match(lightHtml, /<div class="app-pan" data-role="fit-pan" hidden><label for="app-pan-light">LightCraft is wider than this screen\. Slide to move it sideways\.<\/label><input type="range" id="app-pan-light" min="0" max="100" step="1" value="50" autocomplete="off"><\/div><div class="app-frame-wrap" data-frame-min-width="840"><iframe/);
    assert.match(lightHtml, /<script src="\/js\/frame-fit\.js\?v=[0-9a-f]{12}"><\/script>/);
    assert.doesNotMatch(lightHtml, /sideways for bigger controls|Turn your phone/i, 'nobody is told to rotate their phone');
    const photoHtml = await (await fetch(s.base + '/photo')).text();
    assert.doesNotMatch(photoHtml, /data-frame-min-width|frame-fit\.js|app-pan/, 'Photo has no such toolbar and stays as it was');
});

// ---- the real toolbar, in Chrome ----

const READ = `(() => {
    const wrap = document.querySelector('.app-frame-wrap'), frame = wrap.querySelector('iframe.app-frame'), win = frame.contentWindow;
    const doc = win && win.document, canvas = doc && doc.querySelector('canvas');
    const wr = wrap.getBoundingClientRect(), fr = frame.getBoundingClientRect();
    const pan = document.querySelector('[data-role="fit-pan"]'), range = pan && pan.querySelector('input[type="range"]');
    const active = doc && doc.activeElement;
    return {
        ready: !!(win && win.lightcraft && canvas && canvas.width > 300 && wrap.classList.contains('is-fitted')),
        W: win ? win.innerWidth : 0, scale: win && win.innerWidth ? fr.width / win.innerWidth : 0,
        wrap: { l: wr.left + wrap.clientLeft, t: wr.top + wrap.clientTop, w: wrap.clientWidth, h: wrap.clientHeight },
        frame: { l: fr.left, t: fr.top, h: fr.height }, panShown: !!pan && !pan.hidden, value: range ? Number(range.value) : null,
        range: range ? (() => { const r = range.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })() : null,
        scrollWidth: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
        searchFocused: !!active && active.tagName === 'INPUT',
        theme: document.documentElement.getAttribute('data-theme'), url: location.pathname, title: doc ? doc.title : '',
    };
})()`;

// The label's contrast on the page, WCAG relative luminance.
const CONTRAST = `(() => {
    const rgb = (c) => (c.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = (c) => { const v = rgb(c).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const label = document.querySelector('[data-role="fit-pan"] label');
    let bg = 'rgba(0, 0, 0, 0)';
    for (let el = label; el && /rgba\\(0, 0, 0, 0\\)|transparent/.test(bg); el = el.parentElement) bg = getComputedStyle(el).backgroundColor;
    if (/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) bg = getComputedStyle(document.documentElement).backgroundColor;
    const a = lum(getComputedStyle(label).color), b = lum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
})()`;

/**
 * A quick tap or click. The app (egui) takes a press as a click only while it lasts under 0.8 s by its own frame
 * clock, the start of the frame that reads the press to the start of the one that reads the release: one slow frame
 * drawn between them (a cold start on a loaded runner, drawn without a GPU) makes it a long press that clicks
 * nothing. So the events go out together right after the app's frame has drawn, and reach it in the same frame.
 */
async function tap(p, x, y, touch) {
    await p.evaluate(`new Promise((resolve) => document.querySelector('iframe.app-frame').contentWindow.requestAnimationFrame(() => resolve(true)))`);
    if (touch) {
        await Promise.all([
            p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }),
            p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
        ]);
        return;
    }
    await Promise.all(['mouseMoved', 'mousePressed', 'mouseReleased'].map((type) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })));
}

async function key(p, name, code, keyCode) {
    for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: keyCode });
}

async function state(p) { return p.evaluate(READ); }

/** Whether the app's top bar shows its save warning: library.info → unsavedError, read from the same Session::unsaved. */
async function saveWarning(p) {
    const info = JSON.parse(await p.evaluate(`document.querySelector('iframe.app-frame').contentWindow.lightcraft.command('library.info', '{}')`, 20000));
    return info.unsavedError != null;
}

async function until(p, check, what, timeout = 15000) {
    let last;
    try {
        return await h.eventually(async () => { last = await state(p); assert.ok(check(last)); return last; }, { timeout, every: 100 });
    } catch {
        assert.fail(what + ': ' + JSON.stringify(last));
    }
}

/** Where a control of the app's top bar is on the page, and whether all of it shows inside the frame. */
function place(r, c) {
    const x = r.frame.l + c.x * r.scale, y = r.frame.t + BAR_Y * r.scale, half = c.half * r.scale;
    const shown = x - half >= r.wrap.l - 0.5 && x + half <= r.wrap.l + r.wrap.w + 0.5 && y - 14 * r.scale >= r.wrap.t - 0.5;
    return { x, y, shown };
}

/** The app's start-up dialog is modal: Escape closes it (on a first start; later starts have none). */
async function dismissWelcome(p) {
    await p.evaluate(`document.querySelector('iframe.app-frame').contentWindow.focus()`);
    await key(p, 'Escape', 'Escape', 27);
}

/** Taps Search Photos until it takes the text focus (the first tap after start-up may only close a dialog). */
async function focusSearch(p, touch, at) {
    let r = await state(p);
    for (let tries = 0; tries < 4 && !r.searchFocused; tries++) {
        const s = place(r, controls(r.W).search);
        assert.ok(s.shown, 'Search Photos shows whole at ' + at + ': ' + JSON.stringify(r));
        await tap(p, s.x, s.y, touch);
        try { r = await until(p, (x) => x.searchFocused, 'search', 3000); } catch { await dismissWelcome(p); r = await state(p); }
    }
    assert.ok(r.searchFocused, 'a tap on Search Photos puts the text cursor in it at ' + at + ': ' + JSON.stringify(r));
    return r;
}

/** The usable-size and no-sideways-scroll checks for one frame. */
function checkSize(r, at, wide) {
    assert.ok(r.W >= light.frameMinWidth, 'the app is laid out at least as wide as its toolbar needs at ' + at + ': ' + JSON.stringify(r));
    assert.ok(ICON * r.scale >= 24 - 0.05, 'its 28 px toolbar icons are at least 24 CSS px at ' + at + ': scale ' + r.scale);
    assert.ok(LABEL * r.scale >= 12 - 0.05, 'and the Search Photos label at least 12 px at ' + at + ': scale ' + r.scale);
    assert.ok(r.scrollWidth <= r.viewport, 'the page does not scroll sideways at ' + at + ': ' + JSON.stringify(r));
    assert.ok(Math.abs(r.frame.h - r.wrap.h) <= 2, 'the app fills the frame height at ' + at + ': ' + JSON.stringify(r));
    if (wide) {
        assert.equal(r.panShown, false, 'a frame that fits has no slider at ' + at);
        assert.ok(Math.abs(r.W - r.wrap.w) <= 1 && Math.abs(r.scale - 1) < 0.01, 'and is not scaled at ' + at + ': ' + JSON.stringify(r));
    }
}

/**
 * Each control beside Search Photos takes its own tap: brought into view (with the slider, by keyboard or touch, where
 * the frame is narrower than the app), a tap on back and on the filter leaves the search field, and a tap on Import
 * opens the file chooser.
 */
async function checkNeighbours(p, { touch, at, chooser }) {
    const panTo = async (end, how) => {
        let r = await state(p);
        if (!r.panShown) return r;
        if (how === 'keyboard') {
            await p.evaluate(`document.querySelector('[data-role="fit-pan"] input').focus()`);
            if (end === 'right') await key(p, 'End', 'End', 35); else await key(p, 'Home', 'Home', 36);
            if (end === 'middle') for (let i = 0; i < 5; i++) await key(p, 'ArrowRight', 'ArrowRight', 39);
        } else {
            // drag the slider's thumb by touch to the end
            const y = r.range.t + r.range.h / 2, from = r.range.l + r.range.w * r.value / PAN_STEPS;
            const to = end === 'right' ? r.range.l + r.range.w + 4 : r.range.l - 4;
            await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
            await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (from + to) / 2, y }] });
            await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to, y }] });
            await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        const want = end === 'right' ? PAN_STEPS : end === 'middle' ? PAN_STEPS / 2 : 0;
        r = await until(p, (x) => x.value === want, 'the slider reaches the ' + end + ' by ' + how + ' at ' + at, 5000);
        return r;
    };
    const tapControl = async (name, r) => {
        const c = place(r, controls(r.W, await saveWarning(p))[name]);
        assert.ok(c.shown, name + ' shows whole at ' + at + ': ' + JSON.stringify(r));
        await tap(p, c.x, c.y, touch);
    };

    let r = await focusSearch(p, touch, at);
    await tapControl('filter', r);
    await until(p, (x) => !x.searchFocused, 'a tap on the filter beside the search is the filter\'s, not the search\'s, at ' + at, 5000);
    await focusSearch(p, touch, at);
    await tapControl('filter', await state(p));   // and the filter bar closes again
    await until(p, (x) => !x.searchFocused, 'the second filter tap at ' + at, 5000);

    r = await focusSearch(p, touch, at);
    r = await panTo('left', 'keyboard');
    await tapControl('back', r);
    await until(p, (x) => !x.searchFocused, 'a tap on back, left of the search, is back\'s at ' + at, 5000);
    // forward is drawn disabled in v0.19.0: a tap on it is its own, so it only leaves the search
    r = await panTo('middle', 'keyboard');
    r = await focusSearch(p, touch, at);
    r = await panTo('left', 'keyboard');
    await tapControl('forward', r);
    await until(p, (x) => !x.searchFocused, 'a tap on forward, left of the search, is not the search\'s at ' + at, 5000);

    r = await panTo('right', touch ? 'touch' : 'keyboard');
    const opened = chooser.next();
    await tapControl('import', r);
    await opened;

    if (r.panShown) {
        // back to the middle by keyboard: the arrow keys move it a tenth of the way
        await p.evaluate(`document.querySelector('[data-role="fit-pan"] input').focus()`);
        for (let i = 0; i < 5; i++) await key(p, 'ArrowLeft', 'ArrowLeft', 37);
        r = await until(p, (x) => x.value === PAN_STEPS / 2, 'five ArrowLeft presses bring the slider back to the middle at ' + at, 5000);
        assert.ok(place(r, controls(r.W).search).shown, 'Search Photos shows whole again at ' + at);
    }
}

/** The colour the app draws at a point of its bar, read from the screen: [r, g, b]. */
async function barColour(p, r) {
    const g = gap(r.W);
    const x = r.frame.l + g.x * r.scale, y = r.frame.t + g.y * r.scale;
    assert.ok(x >= r.wrap.l && x < r.wrap.l + r.wrap.w, 'the bar between the filter and the right-hand icons shows: ' + JSON.stringify(r));
    const { data } = await p.send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: 1, height: 1, scale: 1 } });
    // one pixel, one row: whatever its filter, the first pixel's bytes follow the filter byte as they are
    const png = Buffer.from(data, 'base64'), idat = [];
    for (let o = 8; o < png.length;) {
        const len = png.readUInt32BE(o);
        if (png.toString('ascii', o + 4, o + 8) === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
        o += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    return [raw[1], raw[2], raw[3]];
}

/**
 * Puts the app in its dark or light appearance with a tap on its own appearance icon, the leftmost of the right-hand
 * icons and the nearest to the filter: the bar is set to the step before (Auto steps to Light, Light to Dark) and the
 * tap must turn it to the colour asked for.
 */
async function setAppearance(p, { mode, touch, at }) {
    const before = mode === 'dark' ? 'light' : 'auto';
    const reply = await p.evaluate(`document.querySelector('iframe.app-frame').contentWindow.lightcraft.command('view.appearance', ${JSON.stringify(JSON.stringify({ mode: before }))})`, 20000);
    assert.equal(JSON.parse(reply).mode, before);
    const isDark = (c) => Math.max(...c) < 100, isLight = (c) => Math.min(...c) > 170;
    let r = await state(p);
    if (r.panShown) {
        await p.evaluate(`document.querySelector('[data-role="fit-pan"] input').focus()`);
        await key(p, 'End', 'End', 35);
        r = await until(p, (x) => x.value === PAN_STEPS, 'the slider reaches the right end at ' + at, 5000);
    }
    if (mode === 'dark') {
        await h.eventually(async () => assert.ok(isLight(await barColour(p, r))), { timeout: 5000, every: 100 })
            .catch(async () => assert.fail('the bar is light before the tap at ' + at + ': ' + (await barColour(p, r))));
    }
    const c = place(r, controls(r.W, await saveWarning(p)).appearance);
    assert.ok(c.shown, 'the appearance icon shows whole at ' + at + ': ' + JSON.stringify(r));
    await tap(p, c.x, c.y, touch);
    await h.eventually(async () => assert.ok((mode === 'dark' ? isDark : isLight)(await barColour(p, r))), { timeout: 5000, every: 100 })
        .catch(async () => assert.fail('a tap on the appearance icon turns the app ' + mode + ' at ' + at + ': ' + (await barColour(p, r))));
    if (r.panShown) {
        await p.evaluate(`document.querySelector('[data-role="fit-pan"] input').focus()`);
        for (let i = 0; i < 5; i++) await key(p, 'ArrowLeft', 'ArrowLeft', 37);
        await until(p, (x) => x.value === PAN_STEPS / 2, 'the slider is back in the middle at ' + at, 5000);
    }
}

/** A page with a file-chooser watch: Import's tap opens it. */
async function openLight(browser, base, { width, height, theme }) {
    const context = await browser.newContext();
    const p = await h.openPage(browser, context, { width, height });
    if (width >= 700) await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
    const waiting = [];
    p.on('Page.fileChooserOpened', () => { const w = waiting.shift(); if (w) w(); });
    const chooser = { next: () => Promise.race([
        new Promise((resolve) => waiting.push(resolve)),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Import did not open the file chooser')), 8000)),
    ]) };
    await setTheme(p, base, theme);
    await p.goto(base + '/light', { maxMs: 30000 });
    return { p, chooser };
}

/** The page's theme, with the season's stand-in for Vibe off, so Vibe is Vibe. */
async function setTheme(p, base, theme) {
    await p.send('Network.setCookie', { name: 'ov_theme_id', value: theme, url: base });
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('ov_theme', JSON.stringify({ id: ${JSON.stringify(theme)} })); localStorage.setItem('ov_display', '{"seasonal":"off"}'); } catch {}` });
}

async function checkTheme(p, theme, at) {
    const r = await state(p);
    assert.equal(r.theme, theme, 'the page is in ' + theme + ' at ' + at);
    if (r.panShown) {
        const contrast = await p.evaluate(CONTRAST);
        assert.ok(contrast >= 4.5, 'the slider\'s label reads in ' + theme + ' (contrast ' + contrast.toFixed(2) + ') at ' + at);
        assert.ok(r.range.h >= 44 && r.range.w >= 200, 'the slider is a touch target at ' + at + ': ' + JSON.stringify(r.range));
    }
}

/** A small PNG made here (a grey gradient), handed to the app the way Studio's open does (drivers.js: lightcraft:open). */
function png(width, height) {
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body));
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    const rows = [];
    for (let y = 0; y < height; y++) {
        const row = Buffer.alloc(1 + width * 3);
        for (let x = 0; x < width; x++) row.fill((x * 255 / width) | 0, 1 + x * 3, 4 + x * 3);
        rows.push(row);
    }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

async function openPhoto(p, name) {
    const bytes = JSON.stringify(Array.from(png(96, 64)));
    await p.evaluate(`(() => { const f = document.querySelector('iframe.app-frame');
        f.contentWindow.postMessage({ type: 'lightcraft:open', name: ${JSON.stringify(name)}, bytes: new Uint8Array(${bytes}) }, location.origin); })()`);
    return until(p, (x) => x.ready && x.title.indexOf(name) === 0, 'the app opens ' + name, 30000);
}

async function resize(p, width, height) {
    await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
}

test('real-toolbar: LightCraft\'s search and the controls beside it are each usable at 390, 768, 1024 and 1280, cold, open, back and reopened, resized both ways, by touch and keyboard, dark and light',
    { skip: realSkip, timeout: 600000 }, async (t) => {
        assert.ok(hasReal, 'the LightCraft bundle is at ' + REAL_ROOT);
        const s = await serve(REAL_ROOT); t.after(s.close);
        // WebGL in a headless Chrome without a GPU, as scripts/smoke.js runs the app
        const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fit-chrome-')), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
        t.after(() => browser.close());

        // A phone held upright, by touch: cold (Vibe), back from another page, reopened (Paper), then resized wider
        // and back.
        {
            const { p, chooser } = await openLight(browser, s.base, { width: 390, height: 844, theme: 'vibe' });
            let r = await until(p, (x) => x.ready, 'LightCraft starts at 390', 60000);
            await dismissWelcome(p);
            r = await state(p);
            checkSize(r, '390 cold', false);
            assert.equal(r.panShown, true, 'a phone frame is narrower than the app: the slider shows');
            assert.equal(r.value, PAN_STEPS / 2, 'and starts in the middle');
            await checkTheme(p, 'vibe', '390 cold');
            await setAppearance(p, { mode: 'dark', touch: true, at: '390 cold' });
            await checkNeighbours(p, { touch: true, at: '390 cold', chooser });

            r = await openPhoto(p, 'plan-221-open.png');
            checkSize(r, '390 with a photo open', false);
            await checkNeighbours(p, { touch: true, at: '390 with a photo open', chooser });

            await p.goto(s.base + '/', { maxMs: 15000 });
            await p.evaluate('history.back()');
            r = await until(p, (x) => x.ready && x.url === '/light', 'LightCraft is back at 390', 60000);
            checkSize(r, '390 back', false);
            await focusSearch(p, true, '390 back');

            await setTheme(p, s.base, 'paper');
            await p.goto(s.base + '/light', { maxMs: 30000 });
            r = await until(p, (x) => x.ready && x.theme === 'paper', 'LightCraft reopens at 390 in Paper', 60000);
            await dismissWelcome(p);
            checkSize(await state(p), '390 reopened', false);
            await checkTheme(p, 'paper', '390 reopened');
            await setAppearance(p, { mode: 'light', touch: true, at: '390 reopened' });
            await checkNeighbours(p, { touch: true, at: '390 reopened', chooser });

            await resize(p, 1280, 900);
            r = await until(p, (x) => !x.panShown && Math.abs(x.scale - 1) < 0.01 && Math.abs(x.W - x.wrap.w) <= 1, 'narrow then wide: 390 to 1280');
            checkSize(r, '390 to 1280', true);
            await focusSearch(p, false, '390 to 1280');
            await resize(p, 390, 844);
            r = await until(p, (x) => x.panShown && x.W === light.frameMinWidth, 'and narrow again: 1280 to 390');
            checkSize(r, '1280 to 390', false);
            await focusSearch(p, true, '1280 to 390');
            await p.close();
        }

        // A tablet held upright and on its side (touch) and a computer (mouse), each cold in the dark and in the light;
        // the computer is then made narrow and wide again (the other resize order).
        const sizes = [[768, 1024, true, false], [1024, 768, true, true], [1280, 900, false, true]];
        for (const [width, height, touch, wide] of sizes) for (const [theme, mode] of [['vibe', 'dark'], ['paper', 'light']]) {
            const at = width + 'x' + height + ' ' + mode;
            const { p, chooser } = await openLight(browser, s.base, { width, height, theme });
            await until(p, (x) => x.ready, 'LightCraft starts at ' + at, 60000);
            await dismissWelcome(p);
            checkSize(await state(p), at + ' cold', wide);
            await checkTheme(p, theme, at + ' cold');
            await setAppearance(p, { mode, touch, at: at + ' cold' });
            await checkNeighbours(p, { touch, at: at + ' cold', chooser });
            if (width === 1280 && mode === 'dark') {
                await resize(p, 390, 844);
                let r = await until(p, (x) => x.panShown && x.W === light.frameMinWidth, 'wide then narrow: 1280 to 390');
                checkSize(r, '1280 to 390', false);
                await focusSearch(p, true, '1280 to 390 (cold wide)');
                await resize(p, 1280, 900);
                r = await until(p, (x) => !x.panShown && Math.abs(x.scale - 1) < 0.01, 'and wide again: 390 to 1280');
                checkSize(r, '390 to 1280 (cold wide)', true);
                await focusSearch(p, false, '390 to 1280 (cold wide)');
            }
            await p.close();
        }
    });

// A save that fails (in CI a fresh profile's first library write sometimes does) puts LightCraft's warning cloud in the
// top bar and moves the icons after it: the appearance icon and Import are still tapped where the app draws them,
// never Activity or Export beside them. Browser storage is held at one byte for the whole test, so the warning stays.
test('real-toolbar: while LightCraft warns that it cannot save, its appearance icon and Import still take their taps at 390',
    { skip: realSkip, timeout: 300000 }, async (t) => {
        assert.ok(hasReal, 'the LightCraft bundle is at ' + REAL_ROOT);
        const s = await serve(REAL_ROOT); t.after(s.close);
        const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fit-chrome-')), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
        t.after(() => browser.close());

        const { p, chooser } = await openLight(browser, s.base, { width: 390, height: 844, theme: 'vibe' });
        await until(p, (x) => x.ready, 'LightCraft starts at 390', 60000);
        await dismissWelcome(p);
        await p.send('Storage.overrideQuotaForOrigin', { origin: s.base, quotaSize: 1 });
        // the page's write to browser storage fails first; after that the library refuses to call a change saved
        const run = (id, params) => p.evaluate(`document.querySelector('iframe.app-frame').contentWindow.lightcraft.command(${JSON.stringify(id)}, ${JSON.stringify(JSON.stringify(params))}).then(String, (e) => 'refused: ' + String(e && (e.message || e)))`, 20000);
        await run('photo.rate', { rating: 4 });
        await h.eventually(async () => assert.ok(JSON.parse(await run('web.stats', {})).saveError), { timeout: 15000, every: 100 })
            .catch(async () => assert.fail('a write to browser storage fails with a one-byte quota: ' + (await run('web.stats', {}))));
        const rated = await run('photo.rate', { rating: 3 });
        assert.match(rated, /^refused: saved in memory but not written/, 'with no room in browser storage the rating is held in memory');
        assert.equal(await saveWarning(p), true, 'and the top bar shows the save warning');
        await setAppearance(p, { mode: 'dark', touch: true, at: '390 with the save warning' });
        await setAppearance(p, { mode: 'light', touch: true, at: '390 with the save warning' });
        assert.equal(await saveWarning(p), true, 'the warning still shows after both taps');
        await checkNeighbours(p, { touch: true, at: '390 with the save warning', chooser });
        await p.close();
    });
