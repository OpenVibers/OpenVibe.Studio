'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createApp } = require('../server/app');
const { DESCRIPTION } = require('../server/layout');
const { catalog } = require('openvibe-shared/crawlable');

const config = {
    port: 0, host: '127.0.0.1', baseUrl: 'http://studio.test', networkUrl: 'https://openvibe.network',
    networkInternalUrl: 'http://127.0.0.1:4000', downloadUrl: 'https://openvibe.download',
    picsUrl: 'https://openvibe.pics', videoUrl: 'https://openvibe.video',
    clientId: 'studio', clientSecret: '', secureCookies: false, trustProxy: 2, drillPort: 15155, bundleRoot: '',
};

test('llms.txt names the other sites and preserves Studio’s public links and example', () => {
    const unavailable = () => { throw new Error('unexpected service call'); };
    const { app } = createApp({
        config,
        sso: { router: () => express.Router(), optionalAuth: () => (_req, _res, next) => next(), extractToken: () => null },
        media: { listFiles: unavailable }, pics: { listImages: unavailable, getImage: unavailable },
        video: { getMedia: unavailable }, fetchImpl: unavailable,
    });
    const route = app._router.stack.find((layer) => layer.route && layer.route.path === '/llms.txt').route;
    let body, type;
    const res = { type(value) { type = value; return this; }, send(value) { body = value; return this; } };
    route.stack[0].handle({}, res);
    assert.equal(type, 'text/plain');
    assert.ok(body.startsWith('# OpenVibe.Studio\n'));
    assert.ok(body.includes(DESCRIPTION));
    for (const link of ['[Home](/)', '[Photo](/photo)', '[Light](/light)', '[Attribution](/attribution)',
        '[API docs](/openapi.json)', '[Full text for language models](/llms-full.txt)',
        '[Agent descriptor](/.well-known/agent.json)']) assert.ok(body.includes(link), link);
    const example = [
        '## Command line', '', 'Public Studio JSON and Markdown with curl and jq:', '', '```sh',
        'curl -fsS "https://openvibe.studio/openapi.json" | jq \'\.paths | keys | length\'',
        'curl -fsS "https://openvibe.studio/api/v1/studio/apps" | jq \'\.apps | length\'',
        'curl -fsS "https://openvibe.studio/llms-full.txt" | head -20', '```',
    ].join('\n');
    assert.ok(body.includes(example), 'existing command example stays verbatim');

    const directory = body.split('## The rest of OpenVibe\n')[1];
    assert.ok(directory, 'the shared directory section is missing');
    const urls = [...directory.matchAll(/^- \[[^\n]*?\]\((https:\/\/[^)]+)\):/gm)].map((m) => m[1]);
    const otherSites = catalog.sites.filter((site) => new URL(site.url).hostname !== 'openvibe.studio');
    assert.deepEqual(urls.slice().sort(), otherSites.map((site) => site.url).sort(), 'one link for every other catalog site');
    assert.equal(urls.includes('https://openvibe.studio/'), false, 'do not list Studio as another site');
});
