'use strict';
// What a crawler or an agent reads here: every page in the sitemap has a Markdown version, robots.txt welcomes AI by name and keeps sign-in out,
// and agent.json is still this site's own.
const assert = require('node:assert/strict');
const { createApp } = require('../server/app');

(async () => {
    const made = await createApp();
    const server = (made.app || made).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const get = async (path, headers = {}) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers, redirect: 'manual' }); return { status: r.status, type: r.headers.get('content-type') || '', text: await r.text() }; };
    const commandsIn = (text) => {
        const block = /## Command line[\s\S]*?```sh\n([\s\S]*?)```/.exec(text);
        assert.ok(block, 'llms.txt has a fenced Command line shell block');
        return block[1].split('\n').map((line) => line.trim()).filter(Boolean);
    };
    try {
        const pages = [...(await get('/sitemap.xml')).text.matchAll(/<loc>https:\/\/openvibe\.studio([^<]*)<\/loc>/g)].map((m) => m[1] || '/');
        assert.ok(pages.length >= 4, pages.join(' '));
        for (const page of pages) {
            assert.match((await get(page, { accept: 'text/html' })).type, /^text\/html/, page);
            const twin = await get(page === '/' ? '/index.md' : `${page}.md`);
            assert.equal(twin.status, 200, page); assert.match(twin.type, /^text\/markdown/, page); assert.ok(twin.text.length > 200, page);
        }
        assert.equal((await get('/no-such-page.md')).status, 404);
        const robots = (await get('/robots.txt')).text;
        for (const line of ['User-agent: GPTBot', 'Disallow: /auth/', 'Disallow: /api/', 'Sitemap: https://openvibe.studio/sitemap.xml']) assert.ok(robots.includes(line), line);
        for (const line of [
            '# The indexed-page collection (sitemap): https://openvibe.studio/sitemap.xml',
            '# Hello, crawlers and AI agents: every one of you is welcome on every OpenVibe site.',
            '# Start at /llms.txt. Every page has a Markdown version: add .md to its address, or send Accept: text/markdown.',
            '# To act for a person (follow, post, clip, search): /.well-known/mcp.json and the network MCP server https://openvibe.services/mcp',
            '# The whole network, every site: https://openvibe.network/llms.txt',
        ]) assert.ok(robots.includes(line), `robots greeting: ${line}`);
        assert.equal((robots.match(/# Hello,/g) || []).length, 1, 'reuses Shared default greeting once');
        assert.ok(!/^Disallow: \/$/m.test(robots));
        assert.ok((await get('/.well-known/agent.json')).text.includes('OpenVibe.Studio'));
        const llms = await get('/llms.txt');
        assert.equal(llms.status, 200);
        assert.match(llms.type, /^text\/plain/);
        assert.deepEqual(commandsIn(llms.text), [
            `curl -fsS "https://openvibe.studio/openapi.json" | jq '.paths | keys | length'`,
            `curl -fsS "https://openvibe.studio/api/v1/studio/apps" | jq '.apps | length'`,
            `curl -fsS "https://openvibe.studio/llms-full.txt" | head -20`,
        ], 'all three complete printed recipes match exactly');

        // Verify the printed recipes against the local fixture without shell tools.
        const spec = await get('/openapi.json');
        assert.equal(spec.status, 200);
        assert.match(spec.type, /^application\/json/);
        assert.deepEqual(Object.keys(JSON.parse(spec.text).paths).sort(), [
            '/api/v1/studio/apps', '/api/v1/studio/files', '/api/v1/studio/files/{source}/{id}/bytes',
            '/api/v1/studio/media/{id}/bytes', '/api/v1/studio/pics/{slug}/copy', '/api/v1/studio/publish', '/api/v1/studio/publish/{id}', '/api/v1/studio/save',
        ].sort(), 'the OpenAPI path count is the actual eight routes');
        // The Save a copy to Pics route the spec names is a real one: unsigned it asks for sign-in, it is not a missing route.
        const copy = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/studio/pics/some-slug/copy`, { method: 'POST', redirect: 'manual' });
        assert.equal(copy.status, 401, 'POST /api/v1/studio/pics/{slug}/copy is served and asks for sign-in');
        const apps = await get('/api/v1/studio/apps');
        assert.equal(apps.status, 200);
        assert.match(apps.type, /^application\/json/);
        const appList = JSON.parse(apps.text).apps;
        assert.equal(appList.length, 2, 'the apps recipe count is two');
        assert.deepEqual(appList.map((app) => app.id), ['photo', 'light']);
        const full = await get('/llms-full.txt');
        assert.equal(full.status, 200);
        assert.match(full.type, /^text\/plain/);
        const fullLines = full.text.split('\n');
        assert.ok(fullLines.length >= 20, 'llms-full has at least 20 lines');
        assert.deepEqual(fullLines.slice(0, 20), [
            '# OpenVibe.Studio', '',
            '> Edit photos in your browser: PhotoCraft — layers, masks, curves and PSD files; LightCraft — RAW development, presets and your photo library.', '',
            '## Pages', '',
            '### OpenVibe.Studio', '',
            'URL: https://openvibe.studio/', '',
            'Edit photos in your browser: PhotoCraft — layers, masks, curves and PSD files; LightCraft — RAW development, presets and your photo library.', '',
            '### Photo', '',
            'URL: https://openvibe.studio/photo', '',
            'A layered photo editor, in the browser. PhotoCraft is an open-source photo editor with layers, masks, curves and RAW development. Studio serves a build of it inside an OpenVibe page: sign in, drop in a file from your OpenVibe library, and work.', '',
            '### Light', '',
        ], 'the first 20 llms-full lines are the exact excerpt the recipe prints');
        console.log(`agent twins: ${pages.length} pages, each with its Markdown version`);
    } finally { server.close(); }
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
