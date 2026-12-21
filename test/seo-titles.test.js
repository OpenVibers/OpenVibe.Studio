'use strict';
// M6-1: every public page serves its own complete description (≤160, identical
// across HTML/OG/X and in the JSON-LD), the home summary is the one shared
// text also served by llms.txt/llms-full, and titles suffix-fit at 60.
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('node:http');
const express = require('express');
const { createApp } = require('../server/app');
const { page } = require('../server/layout');

const HOME_DESC = 'Edit photos in your browser: PhotoCraft — layers, masks, curves and PSD files; LightCraft — RAW development, presets and your photo library.';
const PAGE_DESCS = {
    '/photo': 'PhotoCraft in Studio: layers and masks, curves and adjustments, and PSD files — edit photos in your browser.',
    '/light': 'LightCraft in Studio: develop RAW files with presets, and keep your photo library in your browser.',
    '/image-tools': 'Edit a picture with AI on OpenVibe Pics: upscale, remove the background or restyle, as an unlisted copy; the original stays unchanged.',
    '/attribution': 'Attribution: the open-source projects Studio hosts, their licences, upstream repositories and the licence files kept with each build.',
};
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download', picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};
function fakeSso() {
    return {
        router: () => express.Router(),
        optionalAuth: () => (_req, _res, next) => next(),
        extractToken: () => null,
    };
}
function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

let failed = 0;
const check = async (name, fn) => {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
};

(async () => {
    await check('a long title drops the brand suffix instead of clipping', () => {
        const html = page({ title: 'a'.repeat(50), body: '<p>x</p>', config, path: '/' });
        assert.strictEqual(titleOf(html), 'a'.repeat(50));
    });

    const { app } = createApp({
        config, sso: fakeSso(),
        media: { listFiles: async () => ({ files: [], folders: [], usage: { bytes: 0 } }) },
        pics: { listImages: async () => [], getImage: async () => { throw Object.assign(new Error('not found'), { status: 404 }); } },
        video: { getMedia: async () => { throw Object.assign(new Error('not found'), { status: 404 }); } },
    });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
        await check('the served home carries the shared searched summary everywhere', async () => {
            const home = await get(server, '/');
            assert.strictEqual(home.status, 200, 'home answers');
            assert.strictEqual(metaOf(home.body, 'description'), HOME_DESC);
            assert.strictEqual(metaOf(home.body, 'og:description'), HOME_DESC);
            assert.strictEqual(metaOf(home.body, 'twitter:description'), HOME_DESC);
            assert.ok(HOME_DESC.length <= 160, `home description too long (${HOME_DESC.length})`);
            assert.ok(home.body.includes(HOME_DESC), 'JSON-LD carries the shared summary');
        });
        for (const [path, desc] of Object.entries(PAGE_DESCS)) {
            await check(`${path} serves its own complete description`, async () => {
                const r = await get(server, path);
                assert.strictEqual(r.status, 200, `${path} answers`);
                assert.strictEqual(metaOf(r.body, 'description'), desc);
                assert.strictEqual(metaOf(r.body, 'og:description'), desc);
                assert.strictEqual(metaOf(r.body, 'twitter:description'), desc);
                assert.ok(desc.length <= 160, `${path} description too long (${desc.length})`);
            });
        }
        await check('JSON-LD keeps one stable WebSite description; each WebPage carries its own by canonical URL', async () => {
            const parseLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
            for (const path of ['/', '/photo', '/light', '/image-tools', '/attribution']) {
                const r = await get(server, path);
                assert.strictEqual(r.status, 200, `${path} answers`);
                const blocks = parseLd(r.body);
                const site = blocks.find((b) => b['@type'] === 'WebSite');
                const pageNode = blocks.find((b) => b['@type'] === 'WebPage');
                assert.ok(site && pageNode, `${path}: WebSite and WebPage nodes present`);
                assert.strictEqual(site['@id'], 'http://studio.test/#site', `${path}: WebSite id`);
                assert.strictEqual(site.description, HOME_DESC, `${path}: WebSite description is the stable home summary`);
                assert.strictEqual(pageNode['@id'], `http://studio.test${path}#page`, `${path}: WebPage id`);
                assert.strictEqual(pageNode.url, `http://studio.test${path}`, `${path}: WebPage url is the canonical`);
                assert.strictEqual(pageNode.description, metaOf(r.body, 'description'), `${path}: WebPage description matches the meta description`);
                assert.strictEqual(pageNode.isPartOf['@id'], site['@id'], `${path}: WebPage is part of the WebSite`);
            }
        });
        await check('served llms.txt and llms-full.txt carry the shared home summary', async () => {
            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes(HOME_DESC), 'llms.txt summary is the shared summary');
            const full = await get(server, '/llms-full.txt');
            assert.strictEqual(full.status, 200);
            assert.ok(full.body.includes(HOME_DESC), 'llms-full home text is the shared summary');
        });
    } finally {
        server.close();
    }
    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
