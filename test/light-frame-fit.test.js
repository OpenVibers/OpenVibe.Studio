'use strict';
// Plan 221 (#933, #2453): LightCraft's Search Photos field covered toolbar actions in a phone (390) and tablet (768 x
// 1024) frame, because its top bar needs about 834 px. The Light frame is laid out at the app's minimum width and
// scaled down to fit; the app sees the width it needs, the page never scrolls sideways, and Photo is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../server/app');
const light = require('../server/adapters/light');
const { fit, NARROW } = require('../public/js/frame-fit');

let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
const noChrome = process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome();

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};

async function serve() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fit-'));
    for (const app of ['light', 'photo']) {
        fs.mkdirSync(path.join(root, app), { recursive: true });
        fs.writeFileSync(path.join(root, app, 'index.html'), '<!doctype html><title>' + app + '</title><body style="margin:0"></body>');
    }
    const sso = { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: () => null };
    const none = async () => { throw Object.assign(new Error('unused'), { status: 404 }); };
    const { app } = createApp({ config: Object.assign({}, config, { bundleRoot: root }), sso,
        media: { listFiles: none }, pics: { listImages: none }, video: { getMedia: none } });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('fit: a frame narrower than the app needs is laid out at its width and scaled down', () => {
    assert.equal(light.frameMinWidth, 840, 'Light declares the width its top bar needs');
    assert.deepEqual(fit(1130, 700, 840), { scale: 1, width: 1130, height: 700, narrow: false }, 'a wide frame is left as it is');
    const tablet = fit(718, 600, 840);
    assert.equal(tablet.width, 840);
    assert.ok(Math.abs(tablet.scale * 840 - 718) < 1e-9, 'scaled, it fills the box exactly');
    assert.ok(tablet.height * tablet.scale <= 600 && tablet.height * tablet.scale > 599, 'and keeps its height');
    assert.equal(tablet.narrow, false, 'a tablet needs no hint');
    const phone = fit(356, 600, 840);
    assert.ok(phone.scale < NARROW && phone.narrow, 'a phone held upright gets the turn-sideways hint');
    assert.equal(fit(0, 600, 840), null, 'a frame not laid out yet is left alone');
});

test('the Light page renders the fit only for Light', async (t) => {
    const s = await serve(); t.after(s.close);
    const lightHtml = await (await fetch(s.base + '/light')).text();
    assert.match(lightHtml, /<div class="app-frame-wrap" data-frame-min-width="840"><iframe/);
    assert.match(lightHtml, /<p class="fine-print app-fit-note" data-role="fit-note" hidden>LightCraft is made for a wide screen\. Turn your phone sideways for bigger controls\.<\/p>/);
    assert.match(lightHtml, /<script src="\/js\/frame-fit\.js\?v=[0-9a-f]{12}"><\/script>/);
    const photoHtml = await (await fetch(s.base + '/photo')).text();
    assert.doesNotMatch(photoHtml, /data-frame-min-width|frame-fit\.js|app-fit-note/, 'Photo has no such toolbar and stays as it was');
});

test('in Chrome the Light app sees the width its toolbar needs at 390, 768 and 1280, with no sideways scroll', { skip: noChrome && 'no Chrome' }, async (t) => {
    const s = await serve(); t.after(s.close);
    const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-fit-chrome-')) });
    t.after(() => browser.close());
    const read = `new Promise((done) => {
        const frame = document.querySelector('iframe.app-frame');
        const look = () => {
            const win = frame.contentWindow;
            if (!win || !win.document || win.document.readyState !== 'complete' || !frame.parentNode.classList.contains('is-fitted')) return setTimeout(look, 50);
            requestAnimationFrame(() => requestAnimationFrame(() => {
                const wrap = frame.parentNode.getBoundingClientRect(), seen = frame.getBoundingClientRect();
                const note = document.querySelector('[data-role="fit-note"]');
                done({ inner: win.innerWidth, wrapLeft: wrap.left, wrapRight: wrap.right, wrapHeight: wrap.height, seenRight: seen.right, seenHeight: seen.height,
                    scrollWidth: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth, noteShown: !!note && !note.hidden });
            }));
        };
        look();
    })`;
    for (const [width, height, wide, hint] of [[390, 844, false, true], [768, 1024, false, false], [1280, 900, true, false]]) {
        const p = await h.openPage(browser, await browser.newContext(), { width, height });
        await p.goto(s.base + '/light', { maxMs: 8000 });
        const r = await p.evaluate(read, 8000);
        const at = width + ' px: ' + JSON.stringify(r);
        assert.ok(r.inner >= light.frameMinWidth, 'the app is laid out at least as wide as its toolbar needs at ' + at);
        if (wide) assert.ok(Math.abs(r.inner - (r.wrapRight - r.wrapLeft - 2)) <= 1, 'a wide frame is not scaled at ' + at);
        assert.ok(r.seenRight <= r.wrapRight + 0.5, 'what is seen of the app stays inside its frame at ' + at);
        assert.ok(r.seenHeight <= r.wrapHeight && r.seenHeight > r.wrapHeight - 4, 'and fills its height at ' + at);
        assert.ok(r.scrollWidth <= r.viewport, 'the page does not scroll sideways at ' + at);
        assert.equal(r.noteShown, hint, 'the turn-sideways hint shows only on a phone held upright at ' + at);
        await p.close();
    }
});
