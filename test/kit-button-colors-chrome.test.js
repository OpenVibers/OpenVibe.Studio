'use strict';
// A kit button on a Studio page keeps its own colours (12-13, Codex's UI note #791: in Abyss the accent is white, and
// .studio-page a { color: var(--accent) } painted the 404's primary "Studio home" white on its white fill). In real
// Chrome with the Shared kit.css and studio.css and Abyss's tokens: the primary button's text is the theme's
// on-accent-strong, and a plain text link still takes the accent.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) { console.log('kit-button-colors-chrome: skipped (no Chrome)'); process.exit(0); }

const kit = fs.readFileSync(path.join(path.dirname(require.resolve('openvibe-shared/kit')), 'kit.css'), 'utf8');
const studio = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'studio.css'), 'utf8');
const page = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/kit.css"><link rel="stylesheet" href="/studio.css">
<style>html:root { --accent: #ffffff; --accent-strong: #ffffff; --on-accent-strong: #0b0d10; --on-accent: #0b0d10; --bg-primary: #05070c; --text-primary: #e6edf7; }</style></head><body>
<main class="studio-page"><p class="ovk-gone-ways"><a id="btn" class="ovk-btn ovk-btn--primary" href="/"><span>Studio home</span></a></p><p><a id="link" href="/photo">Open Photo</a></p></main></body></html>`;
const server = http.createServer((req, res) => {
    if (req.url === '/kit.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(kit); }
    if (req.url === '/studio.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(studio); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page);
});

(async () => {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-btn-')) });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 390, height: 600 });
        await p.goto(`http://127.0.0.1:${server.address().port}/`, { maxMs: 6000 });
        const c = await p.evaluate(`({ btn: getComputedStyle(document.querySelector('#btn span')).color, link: getComputedStyle(document.getElementById('link')).color })`);
        assert.notStrictEqual(c.btn, 'rgb(255, 255, 255)', `the primary button's words are not white on its white fill: ${JSON.stringify(c)}`);
        assert.strictEqual(c.btn, 'rgb(11, 13, 16)', `they are the theme's on-accent-strong: ${JSON.stringify(c)}`);
        assert.strictEqual(c.link, 'rgb(255, 255, 255)', 'a text link still takes the accent');
        console.log(`kit-button-colors-chrome: the primary button reads ${c.btn} on Abyss's white accent: passed`);
    } finally {
        await browser.close();
        server.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
