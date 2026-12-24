'use strict';
/*
 * Plan 222: an edit of a Pics picture goes back to Pics as a new private picture that links its original. The real
 * Studio app and its real Pics client run against a stub of the Pics API, so what is checked is what Pics would be sent.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const { createApp } = require('../server/app');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const ORIGINAL = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);

/** OpenVibe.Pics as Studio sees it: the original, someone else's private picture, a broken lookup, and the dedupe. */
function stubPics() {
    const pics = {
        images: { Abc23456: { slug: 'Abc23456', title: 'Mountains', state: 'active', links: { page: 'https://openvibe.pics/i/Abc23456' }, bytes: ORIGINAL } },
        posts: [], patches: [], failPatch: false, failLookup: false, failMeta: false,
    };
    let next = 0;
    pics.fetchImpl = async (url, options = {}) => {
        const u = new URL(url);
        const method = options.method || 'GET';
        const headers = options.headers || {};
        const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
        if (u.origin === 'http://worker.test' && u.pathname === '/edit') return new Response(Buffer.concat([PNG, Buffer.from([6])]), { headers: { 'content-type': 'image/png' } });
        if (u.origin !== 'https://openvibe.pics') return json({ title: 'not stubbed' }, 599);
        assert.equal(headers.authorization, 'Bearer person-a', 'every Pics call is the person\'s own');
        let m = u.pathname.match(/^\/api\/v1\/images\/([^/]+)(\/bytes)?$/);
        if (m && method === 'GET') {
            if (pics.failLookup) return json({ title: 'down' }, 500);
            const row = pics.images[m[1]];
            if (!row) return json({ code: 'pics.not_found' }, 404);
            if (m[2]) return new Response(row.bytes, { headers: { 'content-type': 'image/jpeg' } });
            if (pics.failMeta && m[1] !== 'Abc23456') return json({ title: 'down' }, 503);
            return json({ slug: row.slug, title: row.title, state: row.state, links: row.links, description: row.description || '' });
        }
        if (m && method === 'PATCH') {
            const fields = JSON.parse(options.body);
            pics.patches.push([m[1], fields]);
            if (pics.failPatch) return json({ title: 'busy' }, 503);
            if (pics.images[m[1]] && typeof fields.description === 'string') pics.images[m[1]].description = fields.description;
            return json({ slug: m[1] });
        }
        if (u.pathname === '/api/v1/images' && method === 'POST') {
            const body = Buffer.from(options.body);
            pics.posts.push({ audience: headers['x-share-audience'], title: decodeURIComponent(headers['x-title']), type: headers['content-type'], size: body.length });
            const same = Object.values(pics.images).find((row) => row.bytes.equals(body));
            if (same) return json({ slug: same.slug, duplicate: true }, 200);
            const slug = 'New' + String(23456 + next++).slice(0, 5);
            pics.images[slug] = { slug, title: decodeURIComponent(headers['x-title']), state: 'active', links: { page: 'https://openvibe.pics/i/' + slug }, bytes: body };
            return json({ slug, listed: false }, 201);
        }
        return json({ title: 'no route' }, 404);
    };
    return pics;
}

function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => {
            if ((req.headers.cookie || '').includes('ov_token=person-a')) req.user = { sub: 'usr_a', id: 'usr_a', username: 'person-a', display_name: 'Person A', role: 'user' };
            next();
        },
        extractToken: (req) => {
            const auth = req.headers.authorization || '';
            if (auth.startsWith('Bearer ')) return auth.slice(7);
            const match = (req.headers.cookie || '').match(/(?:^|;\s*)ov_token=([^;]+)/);
            return (match && match[1]) || null;
        },
    };
}

// PhotoCraft as far as Studio's driver sees it: a canvas to drop on, and an export that clicks <a download href=blob:>.
function bundleFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-pics-copy-'));
    fs.mkdirSync(path.join(root, 'photo', 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'photo', 'index.html'), '<!doctype html><title>PhotoCraft</title><canvas width="200" height="120"></canvas><script>' +
        'window.exportNow = function () { var a = document.createElement("a"); a.download = "edit.png"; a.href = URL.createObjectURL(new Blob([new Uint8Array([' +
        Array.from(PNG).join(',') + '])], { type: "image/png" })); document.body.appendChild(a); a.click(); };</script>');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'parts.txt'), 'photocraft-parts 1\n');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'photocraft-web.js'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'photocraft-web-abcdef12.part-0'), 'part');
    return root;
}

async function serve(pics) {
    const config = {
        port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network', networkInternalUrl: 'http://127.0.0.1:4000',
        downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video', imageWorkerUrl: 'http://worker.test',
        clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: bundleFixture(),
    };
    const { app } = createApp({ config, sso: fakeSso(), fetchImpl: pics.fetchImpl });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

const copy = (s, slug, body, headers = {}) => fetch(s.base + '/api/v1/studio/pics/' + slug + '/copy', {
    method: 'POST', body, headers: Object.assign({ authorization: 'Bearer person-a', 'content-type': 'application/octet-stream' }, headers),
});

test('Save a copy to Pics: a new private picture that links its original, checked again right before the write', async (t) => {
    const pics = stubPics();
    const s = await serve(pics); t.after(s.close);

    assert.equal((await fetch(s.base + '/api/v1/studio/pics/Abc23456/copy', { method: 'POST', body: PNG })).status, 401);
    assert.equal((await copy(s, 'Abc23456', PNG, { authorization: '', cookie: 'ov_token=person-a', origin: 'https://evil.test' })).status, 403);
    assert.equal((await copy(s, 'Abc23456', Buffer.from('not a picture'))).status, 415);
    assert.deepEqual(pics.posts, [], 'nothing reaches Pics before the person, the origin and the bytes are right');

    // Someone else's private picture and a missing one answer alike; a lookup that failed is not read as allowed.
    const hidden = await copy(s, 'Zzz23456', PNG);
    assert.equal(hidden.status, 404);
    pics.failLookup = true;
    assert.equal((await copy(s, 'Abc23456', PNG)).status, 500);
    pics.failLookup = false;
    // Hidden by moderation after it was opened: not copied back.
    pics.images.Abc23456.state = 'hidden';
    assert.equal((await copy(s, 'Abc23456', PNG)).status, 409);
    pics.images.Abc23456.state = 'active';
    assert.deepEqual(pics.posts, [], 'a refused original never becomes a copy');

    const res = await copy(s, 'Abc23456', PNG);
    const out = await res.json();
    assert.equal(res.status, 201, JSON.stringify(out));
    assert.deepEqual(pics.posts, [{ audience: 'private', title: 'Mountains (edited in Studio)', type: 'image/png', size: PNG.length }],
        'private every time (Pics\' own default may be public), typed by its bytes, titled after the original');
    assert.equal(out.cited, true);
    assert.equal(out.picture.page, 'https://openvibe.pics/i/' + out.picture.slug);
    assert.deepEqual(pics.patches, [[out.picture.slug, { description: 'Edited in OpenVibe.Studio from “Mountains”: https://openvibe.pics/i/Abc23456' }]]);

    // Twice at once: Pics keeps one, and only the new one gets the line.
    pics.posts.length = 0; pics.patches.length = 0;
    const other = Buffer.concat([PNG, Buffer.from([7])]);
    const both = await Promise.all([copy(s, 'Abc23456', other), copy(s, 'Abc23456', other)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
    // The second may find the copy before the first has added its line, and then adds the same line to the same copy.
    assert.ok(pics.patches.length >= 1 && pics.patches.every(([slug, fields]) => slug === pics.patches[0][0] && fields.description === pics.patches[0][1].description), JSON.stringify(pics.patches));

    // The unchanged original saved again is the original itself: its own words are never overwritten.
    pics.patches.length = 0;
    const same = await copy(s, 'Abc23456', ORIGINAL);
    assert.equal(same.status, 200);
    assert.equal((await same.json()).duplicate, true);
    assert.deepEqual(pics.patches, []);

    // A citation Pics did not take is said, not counted as done.
    pics.failPatch = true;
    const uncited = await (await copy(s, 'Abc23456', Buffer.concat([PNG, Buffer.from([8])]))).json();
    assert.equal(uncited.cited, false);
    assert.match(uncited.problem.detail, /link to the original could not be added/);
    pics.failPatch = false;

    // The twin path: the image tools copy is private and cited the same way.
    pics.posts.length = 0; pics.patches.length = 0;
    pics.images.Abc23456.bytes = ORIGINAL;
    const tool = await fetch(s.base + '/api/v1/studio/images/edit', { method: 'POST', headers: { authorization: 'Bearer person-a', 'content-type': 'application/json' },
        body: JSON.stringify({ picture: 'Abc23456', operation: 'upscale' }) });
    assert.equal(tool.status, 201, await tool.clone().text());
    assert.equal(pics.posts[0].audience, 'private');
    assert.match(pics.patches[0][1].description, /^Made with OpenVibe\.Studio image tools \(upscale\) from “Mountains”: https:\/\/openvibe\.pics\/i\/Abc23456$/);
});

test('the button shows only for a picture from Pics, and two presses save one copy', async (t) => {
    const pics = stubPics();
    const s = await serve(pics); t.after(s.close);
    assert.doesNotMatch(await (await fetch(s.base + '/photo', { headers: { cookie: 'ov_token=person-a' } })).text(), /data-action="save-pics"/);
    const page = await (await fetch(s.base + '/edit?pics=Abc23456&from=pics', { headers: { cookie: 'ov_token=person-a' } })).text();
    assert.match(page, /<button class="button-secondary" type="button" data-action="save-pics">Save a copy to Pics<\/button>/);

    if (!h.findChrome()) throw new Error('Chrome is required for the Save a copy to Pics check');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-pics-copy-chrome-'));
    const browser = await h.launch({ tmpDir: tmp });
    try {
        const bp = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844, block: ['*://openvibe.chat/*', '*://openvibe.network/*'] });
        await bp.send('Network.setCookie', { name: 'ov_token', value: 'person-a', url: s.base });
        await bp.goto(s.base + '/edit?pics=Abc23456&from=pics');
        const result = JSON.parse(await bp.evaluate(`new Promise((resolve, reject) => {
            const started = Date.now();
            const status = () => document.querySelector('[data-role="status"]');
            const button = document.querySelector('[data-action="save-pics"]');
            const frame = document.querySelector('iframe.app-frame');
            const ready = () => /Opened/.test(status().textContent) ? go() : (Date.now() - started > 20000 ? reject(new Error('the hand-off did not open: ' + status().textContent)) : setTimeout(ready, 50));
            const go = () => {
                const rect = button.getBoundingClientRect();
                button.click();
                button.click();
                setTimeout(() => frame.contentWindow.exportNow(), 200);
                const done = () => /Saved|could not/.test(status().textContent) ? resolve(JSON.stringify({ text: status().textContent,
                    href: (status().querySelector('a') || {}).href || '', height: rect.height, wide: document.documentElement.scrollWidth > window.innerWidth }))
                    : (Date.now() - started > 30000 ? reject(new Error('no answer: ' + status().textContent)) : setTimeout(done, 50));
                done();
            };
            ready();
        })`, 40000));
        assert.match(result.text, /^Saved a private copy on Pics\. It links the original\. Open it on Pics$/);
        assert.match(result.href, /^https:\/\/openvibe\.pics\/i\/[2-9a-km-zA-HJ-NP-Z]{8}$/);
        assert.ok(result.height >= 44, 'a 44 px target on a phone');
        assert.equal(result.wide, false, 'no sideways scroll at 390 px');
        assert.equal(pics.posts.length, 1, 'two presses, one copy');
        assert.equal(pics.patches.length, 1);
        await bp.close();
    } finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a retry after the citation failed adds it to the copy Pics already has, and leaves a picture with the person\'s own words alone', async (t) => {
    const pics = stubPics();
    const s = await serve(pics); t.after(s.close);
    const edit = Buffer.concat([PNG, Buffer.from([9])]);

    pics.failPatch = true;
    const first = await (await copy(s, 'Abc23456', edit)).json();
    assert.equal(first.cited, false);
    pics.failPatch = false;
    pics.patches.length = 0;

    // The person presses again: Pics answers duplicate with the uncited copy. It is Studio's own copy (its title, no
    // words of its own yet), so the line that links the original is added now instead of being lost for good.
    const again = await copy(s, 'Abc23456', edit);
    const out = await again.json();
    assert.equal(again.status, 200, JSON.stringify(out));
    assert.equal(out.duplicate, true);
    assert.equal(out.picture.slug, first.picture.slug);
    assert.equal(out.cited, true, JSON.stringify(out));
    assert.deepEqual(pics.patches, [[first.picture.slug, { description: 'Edited in OpenVibe.Studio from “Mountains”: https://openvibe.pics/i/Abc23456' }]]);

    // A third press (or a retry whose first answer was lost after both writes): already cited, nothing is written again.
    pics.patches.length = 0;
    const third = await (await copy(s, 'Abc23456', edit)).json();
    assert.equal(third.cited, true);
    assert.deepEqual(pics.patches, []);

    // The same bytes as a picture the person uploaded with their own title and words: never changed.
    const own = Buffer.concat([PNG, Buffer.from([10])]);
    pics.images.Wwn23456 = { slug: 'Wwn23456', title: 'My holiday', description: 'mine', state: 'active', links: { page: 'https://openvibe.pics/i/Wwn23456' }, bytes: own };
    const mine = await (await copy(s, 'Abc23456', own)).json();
    assert.equal(mine.duplicate, true);
    assert.equal(mine.cited, false);
    assert.deepEqual(pics.patches, []);
    assert.equal(pics.images.Wwn23456.description, 'mine');

    // The duplicate could not be read back: said as a problem, never patched blind and never counted as cited.
    pics.failPatch = true;
    const blind = Buffer.concat([PNG, Buffer.from([11])]);
    await copy(s, 'Abc23456', blind);
    pics.failPatch = false; pics.patches.length = 0; pics.failMeta = true;
    const unread = await (await copy(s, 'Abc23456', blind)).json();
    pics.failMeta = false;
    assert.equal(unread.cited, false);
    assert.ok(unread.problem, JSON.stringify(unread));
    assert.deepEqual(pics.patches, []);
});
