'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { createSsoClient } = require('openvibe-sdk/sso');
const { createApi } = require('./api');
const { createPages } = require('./pages');
const { createBundleFiles } = require('./bundle-files');
const { createMediaClient } = require('./openvibe/media');
const { createPicsClient } = require('./openvibe/pics');
const { createVideoClient } = require('./openvibe/video');
const { APPS } = require('./product');
const seo = require('openvibe-shared/seo');
const agentDescriptor = require('./agent-descriptor');
const configLib = require('./config');

const SITE_NAME = 'OpenVibe.Studio';
const SUMMARY = require('./layout').DESCRIPTION;
const appText = (id) => {
    const app = APPS.find((one) => one.id === id);
    return app ? `${app.tagline} ${app.what}` : '';
};
// The public pages, for /llms-full.txt: the same pages llms.txt and the sitemap list.
const PUBLIC_PAGES = [
    { title: SITE_NAME, url: '/', text: SUMMARY },
    { title: 'Photo', url: '/photo', text: appText('photo') },
    { title: 'Light', url: '/light', text: appText('light') },
    { title: 'Attribution', url: '/attribution', text: 'The open-source projects Studio hosts, their licences, upstream repositories and the licence files kept with each build.' },
];

function createApp(opts = {}) {
    const config = opts.config || configLib.load();
    const sso = opts.sso || createSsoClient({
        site: 'studio', baseUrl: config.baseUrl, clientId: config.clientId, clientSecret: config.clientSecret,
        networkUrl: config.networkUrl, networkInternalUrl: config.networkInternalUrl, secureCookies: config.secureCookies,
    });
    const media = opts.media || createMediaClient({ baseUrl: config.downloadUrl, fetchImpl: opts.fetchImpl });
    const pics = opts.pics || createPicsClient({ baseUrl: config.picsUrl, fetchImpl: opts.fetchImpl });
    const video = opts.video || createVideoClient({ baseUrl: config.videoUrl, fetchImpl: opts.fetchImpl });
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);
    // GET /metrics (loopback only: Prometheus on the host), the HTTP middleware first, process metrics and release_info.
    const release = require('openvibe-shared/release').createRelease({ service: 'studio', root: path.join(__dirname, '..') });
    const metrics = require('openvibe-shared/metrics').instrument(app, { service: 'studio', release: release.release });
    app.use(helmet({ contentSecurityPolicy: { directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'https://openvibe.network', 'https://static.cloudflareinsights.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://openvibe.network', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https://openvibe.network', 'https://openvibe.media'],
        connectSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.media', 'https://openvibe.download', 'https://openvibe.pics', 'https://cloudflareinsights.com', 'https://openvibe.events', 'https://openvibe.chat'],
        frameSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.chat'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        workerSrc: ["'self'", 'blob:'],
        baseUri: ["'self'"],
        formAction: ["'self'", 'https://openvibe.network'],
    } }, crossOriginEmbedderPolicy: false, referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }));
    // Every public page's Markdown version (openvibe-shared/agent-layer): /photo.md, or Accept: text/markdown. agent.json below stays this site's own.
    require('openvibe-shared/agent-layer').mount({ use: (mw) => app.use((req, res, next) => (req.path === '/.well-known/agent.json' ? next() : mw(req, res, next))) },
        { descriptor: { id: 'studio', name: 'OpenVibe.Studio', home: 'https://openvibe.studio/' } });
    app.use(express.urlencoded({ extended: false }));
    app.use('/auth', sso.router(express));
    app.use(sso.optionalAuth());
    // Readiness in openvibe-shared/ready's shape (12-05: Network's status page had no readiness to check, "unknown").
    // A called service counts as reachable when its front page answers below 500 (public vhosts keep /api/health private):
    // its configuration, and (optional) Download, Pics and Video, the services it publishes to.
    const reach = async (url) => { if (!url) return require('openvibe-shared/ready').skip('not configured'); const r = await fetch(new URL('/', String(url)).href, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(3000) }); return r.status < 500 || `answered ${r.status}`; };
    const ready = require('openvibe-shared/ready').createReadiness({ service: 'studio', release: release.release, checks: [
        { name: 'config', required: true, check: () => !!(config.downloadUrl || config.picsUrl || config.videoUrl) || 'no service addresses' },
        { name: 'download', required: false, cacheMs: 30000, check: () => reach(config.downloadUrl) },
        { name: 'pics', required: false, cacheMs: 30000, check: () => reach(config.picsUrl) },
        { name: 'video', required: false, cacheMs: 30000, check: () => reach(config.videoUrl) },
    ] });
    app.get('/api/ready', ready.handler);
    app.get('/api/health', (_req, res) => res.json({
        status: 'ok', service: 'openvibe-studio', version: require('../package.json').version, drill_port: config.drillPort,
    }));
    app.get('/robots.txt', (_req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(
        '# The indexed-page collection (sitemap): https://openvibe.studio/sitemap.xml\n'
        + seo.robotsTxt({ sitemaps: ['https://openvibe.studio/sitemap.xml'], disallow: ['/api/'] })));
    app.get('/sitemap.xml', (_req, res) => res.type('application/xml').send(
        '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<url><loc>https://openvibe.studio/</loc></url><url><loc>https://openvibe.studio/photo</loc></url>' +
        '<url><loc>https://openvibe.studio/light</loc></url><url><loc>https://openvibe.studio/attribution</loc></url></urlset>'));
    { const legal = require('openvibe-shared/legal'); app.get(legal.PATHS, legal.handler({ id: 'studio', service: 'studio', host: 'openvibe.studio', name: 'OpenVibe.Studio', profile: 'hosting' })); }
    app.get('/llms.txt', (_req, res) => res.type('text/plain').send(seo.llmsTxt({
        name: SITE_NAME, summary: SUMMARY, base: 'https://openvibe.studio', agents: true,
        sections: [
            { title: 'Pages', links: [
                { title: 'Home', url: '/' }, { title: 'Photo', url: '/photo' },
                { title: 'Light', url: '/light' }, { title: 'Attribution', url: '/attribution' },
                { title: 'API docs', url: '/openapi.json' },
                { title: 'Full text for language models', url: '/llms-full.txt' },
                { title: 'Agent descriptor', url: '/.well-known/agent.json' },
            ] },
            { title: 'Command line', lines: [
                'Public Studio JSON and Markdown with curl and jq:', '', '```sh',
                'curl -fsS "https://openvibe.studio/openapi.json" | jq \'.paths | keys | length\'',
                'curl -fsS "https://openvibe.studio/api/v1/studio/apps" | jq \'.apps | length\'',
                'curl -fsS "https://openvibe.studio/llms-full.txt" | head -20', '```',
            ] },
        ],
    })));
    // The same pages with their text, for a model that wants the site in one read (llms-full.txt, llmstxt.org).
    app.get('/llms-full.txt', (_req, res) => res.type('text/plain').send(seo.llmsFull({
        site: SITE_NAME, summary: SUMMARY, base: 'https://openvibe.studio',
        sections: [{ title: 'Pages', pages: PUBLIC_PAGES }],
    })));
    // What openvibe.studio tells an agent about itself (SEO-2, openvibe-shared/agent-layer's shape).
    app.get('/.well-known/agent.json', (_req, res) => res.set('Cache-Control', 'public, max-age=3600').json(agentDescriptor));
    app.get('/openapi.json', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'openapi.json')));
    app.use('/api/v1/studio', require('./image-tools').createImageTools({ config, sso, pics, fetchImpl: opts.fetchImpl }));
    app.use('/api/v1/studio', createApi({ config, sso, media, pics, video }));
    // GET /release.json (ADR-016): the navbar's release watch polls it so open tabs learn of a new release (the 11-09
    // browser sweep found it answering 404 here).
    release.mount(app, { registry: metrics.registry });
    app.use('/shared', require('openvibe-shared/serve').handler());
    app.use('/apps', createBundleFiles({ root: config.bundleRoot }));
    // A script asked for by its content hash (server/pages.js jsUrl) is kept for good; anything else for an hour.
    app.use((req, res, next) => {
        if (/^\/js\/[\w.-]+\.js$/.test(req.path) && /^[0-9a-f]{12}$/.test(String(req.query.v || ''))) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        next();
    });
    app.use(express.static(path.join(__dirname, '..', 'public'), { index: false, maxAge: '1h' }));
    app.use(createPages({ config, sso, media, pics, video }));
    app.use((err, _req, res, _next) => {
        if (res.headersSent) return;
        res.status(err.status || 500).type('text/plain').send('Studio could not complete that request.');
    });
    return { app, config, sso, media, pics };
}

module.exports = { createApp };
