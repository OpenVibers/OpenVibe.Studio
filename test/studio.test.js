'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const { createApp } = require('../server/app');

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};

function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (req, _res, next) => {
            // The claims Network signs (sub, username, display_name …): no `kind` (11-18: a fake with kind 'user' hid the /edit loop).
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

const fakeMedia = {
    calls: [],
    listFiles: async (token) => { fakeMedia.calls.push(['list', token]); return { files: [{ id: 'file_a', name: 'sunset.jpg', content_type: 'image/jpeg', size: 12 }], folders: [], usage: { bytes: 12 } }; },
    downloadBytes: async (token, id) => { fakeMedia.calls.push(['bytes', token, id]); throw Object.assign(new Error('no byte route'), { status: 501, code: 'media.bytes.unavailable', detail: 'no public share' }); },
    // The save streams (12-11): the fake reads the stream the route hands it, so the count is what really arrived.
    uploadStream: async (token, file) => { let n = 0; for await (const c of file.stream) n += c.length; fakeMedia.calls.push(['upload', token, file.name, n, file.size]); return { id: 'file_new', name: file.name, size: n }; },
    uploadFile: async (token, file) => { fakeMedia.calls.push(['upload', token, file.name, file.bytes.length]); return { id: 'file_new', name: file.name, size: file.bytes.length }; },
};

const fakePics = {
    listImages: async () => [{ id: 'img_a', slug: 'img_a', name: 'mountains.jpg' }],
    getImage: async (_token, slug) => {
        if (slug !== 'Abc23456') throw Object.assign(new Error('not found'), { status: 404, code: 'pics.not_found', detail: 'no such picture' });
        return { id: 'Abc23456', slug: 'Abc23456', name: 'mountains.jpg', page: 'https://openvibe.pics/i/Abc23456' };
    },
    bytes: async () => ({ name: 'mountains.jpg', contentType: 'image/jpeg', bytes: Buffer.from([1, 2, 3]) }),
};

const fakeVideo = {
    calls: [],
    getMedia: async (token, id) => {
        fakeVideo.calls.push(['get', token, id]);
        if (id === 'vup_refused') throw Object.assign(new Error('refused'), { status: 401, code: 'auth.invalid', detail: 'token refused' });
        if (id !== 'vup_ok') throw Object.assign(new Error('not found'), { status: 404, code: 'studio.media_not_found', detail: 'no such video' });
        return {
            media: { id: 'vup_ok', kind: 'video', title: 'A recording', status: 'ready', can_edit: true, duration_seconds: 12,
                watch_url: 'https://openvibe.video/watch?v=abcdefghijk' },
            source: { id: 'video', name: 'OpenVibe.Video', url: 'https://openvibe.video/watch?v=abcdefghijk' },
        };
    },
    bytes: async (token, id, range) => {
        fakeVideo.calls.push(['bytes', token, id, range || null]);
        if (id !== 'vup_ok') throw Object.assign(new Error('not found'), { status: 404, code: 'studio.media_not_found', detail: 'no such video' });
        return {
            status: 206,
            headers: new Headers({ 'content-type': 'video/webm', 'content-range': 'bytes 0-3/4', 'content-length': '4', 'accept-ranges': 'bytes' }),
            body: new Response('abcd').body,
        };
    },
    publish: async (token, input) => {
        fakeVideo.calls.push(['publish', token, input]);
        if (input.media !== 'vup_ok') throw Object.assign(new Error('not found'), { status: 404, code: 'studio.media_not_found', detail: 'no such video' });
        return { cut: { id: 'vcut_01J0000000000000000000001', status: 'queued', mode: 'trim' } };
    },
    cut: async (token, id) => {
        fakeVideo.calls.push(['cut', token, id]);
        if (id !== 'vcut_01J0000000000000000000001') throw Object.assign(new Error('not found'), { status: 404, code: 'studio.cut_not_found', detail: 'no such edit' });
        return { cut: { id, status: 'done', result: { watch_url: 'https://openvibe.video/watch?v=copycopycop' } } };
    },
};

function bundleFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-bundles-'));
    fs.mkdirSync(path.join(root, 'light'), { recursive: true });
    fs.mkdirSync(path.join(root, 'photo', 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'light', 'index.html'), '<!doctype html><title>LightCraft</title>');
    fs.writeFileSync(path.join(root, 'light', 'lightcraft_web_bg.wasm'), Buffer.from([0, 97, 115, 109]));
    fs.writeFileSync(path.join(root, 'photo', 'index.html'), '<!doctype html><title>PhotoCraft</title><input id="open" type="file"><script>document.getElementById("open").addEventListener("change", async function () { const f = this.files && this.files[0]; if (!f) return; window.__fileBytes = Array.from(new Uint8Array(await f.arrayBuffer())); });</script>');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'parts.txt'), 'photocraft-parts 1\n');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'photocraft-web.js'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'photo', 'app', 'photocraft-web-abcdef12.part-0'), 'part');
    return root;
}

async function serve(opts = {}) {
    const { app } = createApp({
        config: Object.assign({}, config, { bundleRoot: bundleFixture() }, opts.config || {}),
        sso: fakeSso(),
        media: opts.media || fakeMedia,
        pics: opts.pics || fakePics,
        video: opts.video || fakeVideo,
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('the home names both apps, their limits and their licences', async (t) => {
    const s = await serve(); t.after(s.close);
    const res = await fetch(s.base);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<script type="application\/ld\+json">[^<]*"@type":"WebSite"/, 'the home carries the site entity for search engines');
    assert.match(html, /"name":"OpenVibe\.Studio"/);
    assert.match(html, /PhotoCraft/);
    assert.match(html, /LightCraft/);
    assert.match(html, /Good to know/);
    assert.match(html, /MIT OR Apache-2\.0/);
    assert.match(html, /github\.com\/storytold\/photocraft/);
    assert.match(html, /github\.com\/storytold\/lightcraft/);
    assert.match(html, /Video editing comes later/);
    assert.match(html, /4 GB/);
    assert.doesNotMatch(html, /<img/);
});

test('the app pages wrap the app in the layer, with the sign-in state', async (t) => {
    const s = await serve(); t.after(s.close);
    const guest = await fetch(s.base + '/light');
    const guestHtml = await guest.text();
    assert.equal(guest.status, 200);
    assert.match(guestHtml, /Open from OpenVibe/);
    assert.match(guestHtml, /Save to OpenVibe/);
    assert.match(guestHtml, /data-studio-app="light"/);
    assert.match(guestHtml, /data-studio-driver="lightcraft"/);
    assert.match(guestHtml, /allow="[^"]*persistent-storage 'none'/, 'the embedded app cannot ask for persistent storage before the visitor opens a file (#2452)');
    assert.match(guestHtml, /data-studio-signed-in="false"/);
    assert.match(guestHtml, /apps\/light\/index\.html\?host=parent/);

    const person = await fetch(s.base + '/light', { headers: { cookie: 'ov_token=person-a' } });
    assert.match(await person.text(), /data-studio-signed-in="true"/);

    // Photo saves to OpenVibe by catching the app's own export (public/js/drivers.js, 12-09 walk), and the build and
    // licence sit under the editor so it opens near the top on a phone (12-09, UI note #294).
    const photoPage = await (await fetch(s.base + '/photo')).text();
    // Its scripts by content (12-09: a deploy kept serving the old drivers.js for an hour): ?v=<hash>, kept for good.
    const src = /<script src="(\/js\/drivers\.js\?v=([0-9a-f]{12}))"><\/script>/.exec(photoPage);
    assert.ok(src, 'drivers.js is named by its content hash');
    const want = require('crypto').createHash('sha256').update(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'drivers.js'))).digest('hex').slice(0, 12);
    assert.strictEqual(src[2], want, 'the hash is the file\'s');
    assert.match(photoPage, /<script src="\/js\/studio\.js\?v=[0-9a-f]{12}"><\/script>/);
    const js = await fetch(s.base + src[1]);
    assert.strictEqual(js.status, 200);
    assert.match(js.headers.get('cache-control') || '', /immutable/, 'a hashed address is kept for good');
    assert.doesNotMatch((await fetch(s.base + '/js/drivers.js')).headers.get('cache-control') || '', /immutable/, 'a bare one is not');
    assert.match(photoPage, /data-action="save">Save to OpenVibe</, 'Photo offers Save to OpenVibe');
    assert.doesNotMatch(photoPage, /the file downloads to your device/, 'and no longer says the file can only download');
    const head = photoPage.indexOf('class="app-head"');
    const build = photoPage.indexOf('class="fine-print app-build"');
    assert.ok(head >= 0 && build > head && build > photoPage.indexOf('app-files'), 'the build line comes after the editor');

    const photo = await fetch(s.base + '/photo');
    const photoHtml = await photo.text();
    assert.match(photoHtml, /data-studio-driver="photocraft"/);
    assert.match(photoHtml, /data-action="save"/); // Save to OpenVibe catches the app's own export (12-09 walk)
});

test('the bundles are served with the type and the cache rules the apps need', async (t) => {
    const s = await serve(); t.after(s.close);
    const wasm = await fetch(s.base + '/apps/light/lightcraft_web_bg.wasm');
    assert.equal(wasm.status, 200);
    assert.match(wasm.headers.get('content-type'), /application\/wasm/);
    assert.equal(wasm.headers.get('cache-control'), 'no-cache');

    const part = await fetch(s.base + '/apps/photo/app/photocraft-web-abcdef12.part-0');
    assert.equal(part.status, 200);
    assert.match(part.headers.get('cache-control'), /immutable/);

    const loader = await fetch(s.base + '/apps/photo/app/photocraft-web.js');
    assert.equal(loader.headers.get('cache-control'), 'no-cache');
    assert.match(loader.headers.get('content-type'), /javascript/);

    const list = await fetch(s.base + '/apps/photo/app/parts.txt');
    assert.equal(list.headers.get('cache-control'), 'no-cache');
    assert.match(list.headers.get('content-type'), /text\/plain/);

    const page = await fetch(s.base + '/apps/photo/index.html');
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    const etag = page.headers.get('etag');
    assert.match(etag, /-g[0-9a-f]{16}"$/, 'the transformed HTML has its own ETag version');
    assert.match(await page.text(), /navigator\.storage[\s\S]*Promise\.resolve\(false\)/, 'the served editor index gates persistent storage before the app boots');
    const cached = await fetch(s.base + '/apps/photo/index.html', { headers: { 'if-none-match': etag } });
    assert.equal(cached.status, 304, 'the versioned ETag revalidates the transformed HTML');

    if (!h.findChrome()) throw new Error('Chrome is required for the iframe persistence gate');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-gate-'));
    const browser = await h.launch({ tmpDir: tmp });
    try {
        const bp = await h.openPage(browser, await browser.newContext(), { width: 390, height: 844 });
        await bp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__nativePersistCalls = 0; window.__nativePersistSpy = false; try { const native = window.StorageManager && StorageManager.prototype.persist; if (native) { Object.defineProperty(StorageManager.prototype, 'persist', { configurable: true, value: function () { window.__nativePersistCalls += 1; return native.apply(this, arguments); } }); window.__nativePersistSpy = true; } } catch (e) { window.__nativePersistInstallError = String(e); }` });
        await bp.goto(s.base + '/photo');
        const iframe = await bp.evaluate(`new Promise((resolve, reject) => {
            const started = Date.now();
            const wait = () => {
                const f = document.querySelector('iframe.app-frame');
                if (f && f.contentWindow && f.contentDocument && f.contentDocument.readyState === 'complete') {
                    const input = f.contentDocument.querySelector('input[type=file]');
                    if (input) {
                        const dt = new f.contentWindow.DataTransfer();
                        dt.items.add(new f.contentWindow.File(['photo'], 'photo.jpg', { type: 'image/jpeg' }));
                        Object.defineProperty(input, 'files', { configurable: true, value: dt.files });
                        input.dispatchEvent(new f.contentWindow.Event('change', { bubbles: true }));
                    }
                    const files = () => {
                        if (f.contentWindow.__fileBytes) return Promise.resolve(f.contentWindow.__fileBytes);
                        if (Date.now() - started > 15000) return Promise.reject(new Error('the iframe file handler did not read the fixture'));
                        return new Promise((r) => setTimeout(r, 25)).then(files);
                    };
                    return Promise.all([Promise.resolve(f.contentWindow.navigator.storage && f.contentWindow.navigator.storage.persist()), files()]).then(([allowed, bytes]) => resolve(JSON.stringify({ allowed, bytes, nativeSpy: f.contentWindow.__nativePersistSpy, nativeCalls: f.contentWindow.__nativePersistCalls, fileInput: Boolean(input), files: input ? input.files.length : 0, src: f.src })), reject);
                }
                if (Date.now() - started > 15000) return reject(new Error('the editor iframe did not load'));
                setTimeout(wait, 25);
            };
            wait();
        })`);
        const top = JSON.parse(await bp.evaluate(`JSON.stringify({ path: location.pathname, frames: document.querySelectorAll('iframe.app-frame').length })`));
        assert.strictEqual(top.path, '/photo', 'the test is on the Studio editor page');
        assert.strictEqual(top.frames, 1, 'the editor is loaded inside the Studio iframe');
        const frame = JSON.parse(iframe);
        assert.match(frame.src, /\/apps\/photo\/index\.html(?:\?.*)?$/, 'the iframe uses the bundle document');
        assert.strictEqual(frame.allowed, false, 'the real transformed editor iframe cannot ask for persistent storage as a guest');
        assert.strictEqual(frame.nativeSpy, true, 'the pre-document native persist spy is installed in the iframe');
        assert.strictEqual(frame.nativeCalls, 0, 'native StorageManager.persist() is never called');
        assert.ok(frame.fileInput, 'the editor file chooser is present after the gate');
        assert.strictEqual(frame.files, 1, 'a file can be opened in the editor after the gate');
        assert.deepStrictEqual(frame.bytes, [112, 104, 111, 116, 111], 'the iframe file handler reads the fixture bytes');
        const childHeaders = await fetch(s.base + '/apps/photo/index.html');
        assert.match(childHeaders.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
        assert.doesNotMatch(childHeaders.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
        await bp.close();
    } finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }

    assert.equal((await fetch(s.base + '/apps/light/nothing-here')).status, 404);
    assert.equal((await fetch(s.base + '/apps/../package.json')).status, 404);
});

test('saving needs a signed-in person', async (t) => {
    fakeMedia.calls.length = 0;
    const s = await serve(); t.after(s.close);
    const guest = await fetch(s.base + '/api/v1/studio/save', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: 'bytes' });
    assert.equal(guest.status, 401);
    assert.equal(fakeMedia.calls.filter((call) => call[0] === 'upload').length, 0);

    const person = await fetch(s.base + '/api/v1/studio/save', {
        method: 'POST',
        headers: { cookie: 'ov_token=person-a', 'content-type': 'image/jpeg', 'x-file-name': 'export.jpg' },
        body: 'bytes',
    });
    assert.equal(person.status, 201);
    const upload = fakeMedia.calls.find((call) => call[0] === 'upload');
    assert.deepEqual(upload, ['upload', 'person-a', 'export.jpg', 5, 5], 'all five bytes, streamed, and the size it said');
});

test('the files listing uses the person token and reports a source that fails', async (t) => {
    fakeMedia.calls.length = 0;
    const s = await serve(); t.after(s.close);
    assert.equal((await fetch(s.base + '/api/v1/studio/files')).status, 401);
    const res = await fetch(s.base + '/api/v1/studio/files', { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.download.files[0].name, 'sunset.jpg');
    assert.equal(data.pics.images[0].slug, 'img_a');
    assert.deepEqual(data.problems, []);
    assert.deepEqual(fakeMedia.calls[0], ['list', 'person-a']);

    const broken = await serve({
        media: Object.assign({}, fakeMedia, {
            listFiles: async () => { throw Object.assign(new Error('nope'), { status: 502, code: 'media.upstream_error', detail: 'the drive is down' }); },
        }),
    });
    t.after(broken.close);
    const failed = await (await fetch(broken.base + '/api/v1/studio/files', { headers: { cookie: 'ov_token=person-a' } })).json();
    assert.equal(failed.problems[0].source, 'download');
    assert.equal(failed.problems[0].detail, 'the drive is down');
});

test('the app catalogue, the attribution page and the small endpoints answer', async (t) => {
    const s = await serve(); t.after(s.close);
    const apps = await (await fetch(s.base + '/api/v1/studio/apps')).json();
    assert.deepEqual(apps.apps.map((one) => one.id), ['photo', 'light']);
    assert.equal(apps.apps[1].capabilities.save, true);
    assert.equal(apps.apps[0].capabilities.save, true, 'Photo saves through its export (12-09)');
    const attribution = await fetch(s.base + '/attribution');
    assert.equal(attribution.status, 200);
    const attributionHtml = await attribution.text();
    assert.match(attributionHtml, /storytold\/lightcraft/);
    assert.match(attributionHtml, /v0\.19\.0/);
    assert.equal((await fetch(s.base + '/api/health')).status, 200);
    const llms = await fetch(s.base + '/llms.txt');
    assert.equal(llms.status, 200);
    const llmsText = await llms.text();
    assert.ok(llmsText.includes('(/llms-full.txt)') && llmsText.includes('(/.well-known/agent.json)'), 'llms.txt names the full text and the agent descriptor');
    const full = await fetch(s.base + '/llms-full.txt');
    assert.equal(full.status, 200);
    assert.match(full.headers.get('content-type'), /^text\/plain/);
    const fullText = await full.text();
    assert.ok(fullText.startsWith('# OpenVibe.Studio\n'), 'llms-full.txt opens with the site heading');
    assert.ok(fullText.length > 500, `llms-full.txt carries the pages (${fullText.length} characters)`);
    for (const page of ['/photo', '/light', '/attribution']) assert.ok(fullText.includes(`URL: https://openvibe.studio${page}`), `llms-full.txt lists ${page}`);
    assert.ok(fullText.includes('PhotoCraft') && fullText.includes('LightCraft'), 'and the apps it serves');
    const agent = await fetch(s.base + '/.well-known/agent.json');
    assert.equal(agent.status, 200);
    assert.match(agent.headers.get('content-type'), /^application\/json/);
    const manifest = await agent.json();
    assert.equal(manifest.id, 'studio');
    assert.equal(manifest.home, 'https://openvibe.studio');
    assert.equal(manifest.llmsFull, 'https://openvibe.studio/llms-full.txt');
    assert.equal(manifest.openapi, 'https://openvibe.studio/openapi.json');
    assert.equal((await fetch(s.base + '/robots.txt')).status, 200);
    { const r = await fetch(s.base + '/release.json'); assert.equal(r.status, 200, 'the navbar release watch polls /release.json'); assert.equal((await r.json()).service, 'studio'); }
    // The release watch then listens on openvibe.events for new releases: the page's CSP must let it (11-09 sweep).
    assert.match((await fetch(s.base + '/')).headers.get('content-security-policy') || '', /connect-src[^;]*https:\/\/openvibe\.events/);
    // The network bar asks openvibe.chat for a signed-in person's unread DMs (12-09, Codex's 404 recheck: refused on every
    // Studio page, signed in, the only site of 36 whose policy left Chat out).
    assert.match((await fetch(s.base + '/')).headers.get('content-security-policy') || '', /connect-src[^;]*https:\/\/openvibe\.chat/);
    // Avatars are served from openvibe.media (the Network's /avatar/<name> redirects there): img-src must let them show.
    assert.match((await fetch(s.base + '/')).headers.get('content-security-policy') || '', /img-src[^;]*https:\/\/openvibe\.media(?:[ ;]|$)/);
    assert.match((await fetch(s.base + '/')).headers.get('content-security-policy') || '', /frame-src 'self' https:\/\/openvibe\.network https:\/\/openvibe\.chat(?:;|$)/);
    assert.equal((await fetch(s.base + '/nope')).status, 404);
});


test('Edit in Studio is a signed-in hand-off: the source decides who may read the object', async (t) => {
    fakeVideo.calls.length = 0;
    const s = await serve(); t.after(s.close);
    const guest = await fetch(s.base + '/edit?media=vup_ok', { redirect: 'manual' });
    assert.equal(guest.status, 302);
    assert.match(guest.headers.get('location'), /^\/auth\/login\?next=/);
    assert.equal((await fetch(s.base + '/edit?pics=img_a', { redirect: 'manual' })).status, 302);

    const video = await fetch(s.base + '/edit?media=vup_ok&from=video', { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(video.status, 200);
    const videoHtml = await video.text();
    assert.match(videoHtml, /data-studio-edit-video/);
    assert.match(videoHtml, /<h1>Trim and publish<\/h1>/);
    assert.match(videoHtml, /Set start here/);
    assert.match(videoHtml, /Set end here/);
    assert.match(videoHtml, /Use this frame as the cover/);
    assert.match(videoHtml, /id="edit-start"/);
    assert.match(videoHtml, /id="edit-end"/);
    assert.match(videoHtml, /Keeps 0:00 to 0:12 \(12 s\)/);
    assert.match(videoHtml, /From <a href="https:\/\/openvibe\.video\/watch\?v=abcdefghijk"/);
    assert.match(videoHtml, /OpenVibe\.Video/);
    assert.match(videoHtml, /Publish on Video/);
    assert.match(videoHtml, /\/api\/v1\/studio\/media\/vup_ok\/bytes/);
    assert.deepEqual(fakeVideo.calls[0], ['get', 'person-a', 'vup_ok']);

    // A guessed id answers 404 and never shows another person's title.
    const hidden = await fetch(s.base + '/edit?media=vup_private', { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(hidden.status, 404);
    assert.doesNotMatch(await hidden.text(), /A recording/);
    assert.equal((await fetch(s.base + '/edit?media=vup_private', { headers: { cookie: 'ov_token=person-a' } })).status, 404);

    const picture = await fetch(s.base + '/edit?pics=Abc23456&from=cam', { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(picture.status, 200);
    const pictureHtml = await picture.text();
    assert.match(pictureHtml, /data-studio-open-source="pics"/);
    assert.match(pictureHtml, /data-studio-open-id="Abc23456"/);
    assert.match(pictureHtml, /From <a href="https:\/\/openvibe\.cam"/);
    assert.match(pictureHtml, /OpenVibe\.Cam/);
    assert.equal((await fetch(s.base + '/edit?pics=Zyx98765&from=cam', { headers: { cookie: 'ov_token=person-a' } })).status, 404);
});

test('Edit in Studio never loops: a signed-in person opens it, and a refusal after signing in is said, not sent round (11-18)', async (t) => {
    const s = await serve(); t.after(s.close);
    // Signed in (Network's claims, no kind): the editor, not a trip to sign in.
    const opened = await fetch(s.base + '/edit?media=vup_ok&from=video', { headers: { cookie: 'ov_token=person-a' }, redirect: 'manual' });
    assert.equal(opened.status, 200);
    assert.match(opened.headers.get('cache-control') || '', /private/);
    // A guest goes to sign in once, and the way back says so.
    const guest = await fetch(s.base + '/edit?media=vup_ok&from=video', { redirect: 'manual' });
    assert.equal(guest.status, 302);
    const next = new URL(guest.headers.get('location'), s.base).searchParams.get('next');
    assert.equal(next, '/edit?media=vup_ok&from=video&signed=1');
    // The source refuses the sign-in: the first time, sign in again; back from that, a page that says so (no redirect).
    const refused = await fetch(s.base + '/edit?media=vup_refused', { headers: { cookie: 'ov_token=person-a' }, redirect: 'manual' });
    assert.equal(refused.status, 302);
    const after = await fetch(s.base + '/edit?media=vup_refused&signed=1', { headers: { cookie: 'ov_token=person-a' }, redirect: 'manual' });
    assert.equal(after.status, 401);
    const body = await after.text();
    assert.match(body, /Studio could not open this/);
    assert.match(body, /href="\/auth\/login\?next=%2Fedit%3Fmedia%3Dvup_refused"/);
});

test('the video preview and Publish on Video use the person token, and refuse a guessed id', async (t) => {
    fakeVideo.calls.length = 0;
    const s = await serve(); t.after(s.close);
    assert.equal((await fetch(s.base + '/api/v1/studio/media/vup_ok/bytes')).status, 401);
    const bytes = await fetch(s.base + '/api/v1/studio/media/vup_ok/bytes', { headers: { cookie: 'ov_token=person-a', range: 'bytes=0-3' } });
    assert.equal(bytes.status, 206);
    assert.equal(bytes.headers.get('content-range'), 'bytes 0-3/4');
    assert.equal(await bytes.text(), 'abcd');

    assert.equal((await fetch(s.base + '/api/v1/studio/publish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const publish = await fetch(s.base + '/api/v1/studio/publish', {
        method: 'POST',
        headers: { cookie: 'ov_token=person-a', 'content-type': 'application/json', origin: 'http://studio.test' },
        body: JSON.stringify({ media: 'vup_ok', start: 1, end: 4, cover: 2.5, title: 'A copy', visibility: 'private' }),
    });
    const publishText = await publish.text();
    assert.equal(publish.status, 202, publishText);
    const out = JSON.parse(publishText);
    assert.equal(out.cut.id, 'vcut_01J0000000000000000000001');
    assert.equal(out.cut.status, 'queued');
    assert.deepEqual(fakeVideo.calls.find((call) => call[0] === 'publish').slice(1), ['person-a', { media: 'vup_ok', start: 1, end: 4, cover: 2.5, title: 'A copy', visibility: 'private' }]);
    const poll = await fetch(s.base + '/api/v1/studio/publish/vcut_01J0000000000000000000001', { headers: { cookie: 'ov_token=person-a' } });
    assert.equal(poll.status, 200);
    assert.equal((await poll.json()).cut.result.watch_url, 'https://openvibe.video/watch?v=copycopycop');

    const hidden = await fetch(s.base + '/api/v1/studio/publish', {
        method: 'POST',
        headers: { cookie: 'ov_token=person-a', 'content-type': 'application/json', origin: 'http://studio.test' },
        body: JSON.stringify({ media: 'vup_private', start: 0, end: 2 }),
    });
    assert.equal(hidden.status, 404);
});

// /metrics (2026-11-16, Report's stats for every site): Prometheus on the host reads it over loopback. It carries the
// release, the HTTP counts and the process's own numbers; a request a proxy relayed is turned away as if it were absent.
async function checkMetrics(base, service) {
    assert.equal((await fetch(base + '/api/health')).status, 200);
    const r = await fetch(base + '/metrics');
    assert.equal(r.status, 200, 'loopback reads /metrics');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const text = await r.text();
    assert.match(text, new RegExp(`release_info\\{service="${service}",release="[^"]+"\\} 1`), 'the release it runs');
    assert.match(text, /http_requests_total\{[^}]*route="\/api\/health"/, 'the request just made is counted');
    assert.match(text, /nodejs_eventloop_lag_seconds/, 'the event loop lag (stalls look like a slow database)');
    for (const h of [{ 'X-Forwarded-For': '203.0.113.9' }, { 'CF-Connecting-IP': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }]) {
        assert.equal((await fetch(base + '/metrics', { headers: h })).status, 404, `relayed (${Object.keys(h)[0]}) is not served`);
    }
}

test('GET /metrics: the release, HTTP counts and process numbers, to loopback only', async (t) => {
    const s = await serve(); t.after(s.close);
    await checkMetrics(s.base, 'studio');
});

test('a missing page answers 404 with the not-found card in the Studio page, never Express\'s bare line', async (t) => {
    // 12-09, the error-page walk (UI note #354): "Cannot GET /…" with no bar, no footer and a 980 px layout on a phone.
    const s = await serve(); t.after(s.close);
    const res = await fetch(s.base + '/this-page-does-not-exist-1209', { headers: { accept: 'text/html' } });
    const html = await res.text();
    assert.equal(res.status, 404);
    assert.match(html, /<meta name="viewport"/, 'a phone layout');
    assert.match(html, /id="navbar-mount"/, 'the network bar');
    assert.match(html, /<h1 id="ovk-gone-h" class="ovk-gone-title">Page not found<\/h1>/, 'the not-found card');
    assert.match(html, />Studio home</, 'a way on');
    assert.match(html, /noindex/, 'never indexed');
    assert.ok(!/Cannot GET/.test(html));
    const api = await fetch(s.base + '/api/v1/studio/nope-1209', { headers: { accept: 'application/json' } });
    assert.equal(api.status, 404);
    const client = await fetch(s.base + '/nope-1209', { headers: { accept: 'application/json' } });
    assert.equal(client.status, 404);
    assert.deepEqual(await client.json(), { error: 'not_found' }, 'a client that is not a browser gets JSON');
});
