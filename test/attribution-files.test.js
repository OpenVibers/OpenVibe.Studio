'use strict';
// #1496: the Attribution page named licence files nobody could open, and one (LightCraft's ATTRIBUTION.md) that the
// upstream tag never had. Each file now opens from the installed build, or the page says it is not on this server.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../server/app');
const { ADAPTERS } = require('../server/adapters');
const { bundleHeaders, hasBundleFile } = require('../server/bundles');

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};
const sso = { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: () => null };
const none = async () => { throw Object.assign(new Error('unused'), { status: 404 }); };

async function serve(root) {
    const { app } = createApp({ config: Object.assign({}, config, { bundleRoot: root }), sso,
        media: { listFiles: none }, pics: { listImages: none, getImage: none }, video: { getMedia: none } });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

function bundles() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-licences-'));
    for (const app of ['photo', 'light']) {
        fs.mkdirSync(path.join(root, app), { recursive: true });
        fs.writeFileSync(path.join(root, app, 'index.html'), '<!doctype html><title>' + app + '</title>');
    }
    fs.writeFileSync(path.join(root, 'photo', 'LICENSE-MIT'), 'MIT License\nPhotoCraft authors\n');
    fs.writeFileSync(path.join(root, 'photo', 'ATTRIBUTION.md'), '# PhotoCraft attribution\n');
    fs.writeFileSync(path.join(root, 'light', 'NOTICE'), 'LightCraft notice\n');
    fs.writeFileSync(path.join(root, 'light', 'OFL-noto-sans-thai.txt'), 'SIL Open Font License 1.1\n');
    return root;
}

const rowOf = (html, name) => {
    const start = html.indexOf('<strong>' + name + '</strong>');
    assert.ok(start >= 0, name + ' has a row');
    return html.slice(start, html.indexOf('</ul></li>', start));
};

test('each licence file the build keeps opens as text, and a missing one says so', async (t) => {
    const root = bundles();
    const s = await serve(root); t.after(s.close);
    const html = await (await fetch(s.base + '/attribution')).text();
    const photo = rowOf(html, 'PhotoCraft');
    const light = rowOf(html, 'LightCraft');

    for (const [row, href, text] of [[photo, '/apps/photo/LICENSE-MIT', 'MIT License'], [photo, '/apps/photo/ATTRIBUTION.md', '# PhotoCraft'],
        [light, '/apps/light/NOTICE', 'LightCraft notice'], [light, '/apps/light/OFL-noto-sans-thai.txt', 'SIL Open Font']]) {
        assert.ok(row.includes('<a href="' + href + '">'), href + ' is linked');
        const res = await fetch(s.base + href);
        assert.equal(res.status, 200, href + ' opens');
        assert.match(res.headers.get('content-type') || '', /^text\/plain/, href + ' opens as text, not a download with no type');
        assert.ok((await res.text()).startsWith(text));
    }
    for (const [row, name] of [[photo, 'NOTICE'], [photo, 'LICENSE-APACHE'], [light, 'LICENSE-MIT'], [light, 'OFL-biz-ud-pgothic.txt']]) {
        assert.ok(row.includes('<li>' + name + ' <span class="fine-print">(not on this server)</span></li>'), name + ' says it is not here');
        assert.ok(!row.includes('/' + name + '"'), name + ' is not a dead link');
    }
    assert.ok(!light.includes('ATTRIBUTION.md'), 'LightCraft is not said to keep a file its tag does not have');
    assert.ok(light.includes('OFL-biz-ud-pgothic.txt'), 'and its embedded fonts\' licences are named');

    // A deploy that adds a file after the server started: the next request links it.
    fs.writeFileSync(path.join(root, 'light', 'LICENSE-MIT'), 'MIT License\nLightCraft authors\n');
    const again = rowOf(await (await fetch(s.base + '/attribution')).text(), 'LightCraft');
    assert.ok(again.includes('<a href="/apps/light/LICENSE-MIT">'), 'a file added later is linked on the next request');
});

test('without an installed build the page says so and links no file', async (t) => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-licences-none-'));
    const s = await serve(empty); t.after(s.close);
    const html = await (await fetch(s.base + '/attribution')).text();
    assert.ok(!html.includes('href="/apps/'), 'no link to a file that is not here');
    for (const name of ['PhotoCraft', 'LightCraft']) assert.ok(rowOf(html, name).includes('not installed on this server yet'), name + ' says its build is not here');
});

test('only a real file inside the bundle counts', () => {
    const root = bundles();
    assert.equal(hasBundleFile(root, 'photo', 'LICENSE-MIT'), true);
    assert.equal(hasBundleFile(root, 'photo', ''), false, 'the bundle folder itself');
    assert.equal(hasBundleFile(root, 'photo', '../light/NOTICE'), false, 'a path out of the bundle');
    assert.equal(hasBundleFile(root, 'photo', 'NOTICE'), false);
    assert.equal(hasBundleFile('', 'photo', 'LICENSE-MIT'), false, 'no bundle root configured');
});

test('the adapters and STATUS.json name the same licence files', () => {
    const status = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'STATUS.json'), 'utf8'));
    const listed = new Map((status.apps || status.bases || []).map((one) => [one.id, one.licence_files]));
    for (const adapter of ADAPTERS) assert.deepEqual(adapter.base.licenceFiles, listed.get(adapter.id), adapter.id + ' licence files agree');
});

// Production never reaches server/bundle-files.js for /apps/: nginx serves the bundle root itself (deploy/nginx), and
// its default type is application/octet-stream, which with nosniff made every linked licence file a download. The
// type nginx picks, read from the real config: a nested regex location of /apps/ first, then the types by extension,
// then default_type (12-23 review of #1496, checked against nginx 1.27).
function nginxApps() {
    const conf = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'nginx', 'openvibe.studio.conf'), 'utf8');
    const start = conf.indexOf('location /apps/ {');
    assert.ok(start >= 0, 'the config serves /apps/');
    let depth = 0, end = start;
    for (let i = conf.indexOf('{', start); i < conf.length; i++) {
        if (conf[i] === '{') depth++;
        if (conf[i] === '}' && --depth === 0) { end = i; break; }
    }
    const block = conf.slice(start, end);
    const types = new Map();
    for (const [, type, exts] of block.match(/types \{([^}]*)\}/)[1].matchAll(/([\w.+/-]+)\s+([^;]+);/g)) {
        for (const ext of exts.trim().split(/\s+/)) types.set(ext, type);
    }
    const nested = [...block.matchAll(/location (~\*?) (\S+) \{([^}]*)\}/g)].map(([, op, re, body]) => ({
        re: new RegExp(re, op === '~*' ? 'i' : ''), defaultType: (body.match(/default_type ([^;]+);/) || [])[1],
    }));
    const outerDefault = block.replace(/location [^{]*\{[^}]*\}/g, '').match(/default_type ([^;]+);/)[1];
    return (uri) => {
        const inner = nested.find((one) => one.re.test(uri));
        const name = uri.slice(uri.lastIndexOf('/') + 1);
        const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
        return types.get(ext) || (inner && inner.defaultType) || outerDefault;
    };
}

test('nginx serves each licence file as text, as the Node server does', () => {
    const typeOf = nginxApps();
    for (const adapter of ADAPTERS) {
        for (const name of adapter.base.licenceFiles) {
            const uri = '/apps/' + adapter.bundle.path + '/' + name;
            assert.equal(typeOf(uri), 'text/plain', uri + ' opens as text in production');
            assert.equal(bundleHeaders(adapter.id, name)['Content-Type'].split(';')[0], typeOf(uri), uri + ' has the same type from Node and nginx');
        }
    }
    assert.equal(typeOf('/apps/light/index.html'), 'text/html', 'other files keep their type');
    assert.equal(typeOf('/apps/photo/app/photocraft-web_bg.wasm'), 'application/wasm');
    assert.equal(typeOf('/apps/light/some-data.bin'), 'application/octet-stream', 'and an unknown file is still not text');
    assert.equal(typeOf('/apps/photo/.git/LICENSE'), 'application/octet-stream', 'a dot folder is left to the deny rule');
});
