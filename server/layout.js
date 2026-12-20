'use strict';
const shell = require('openvibe-shared/shell');
const serve = require('openvibe-shared/serve');
const seo = require('openvibe-shared/seo');
const NAV = [
    { label: 'Home', href: '/' },
    { label: 'Photo', href: '/photo' },
    { label: 'Light', href: '/light' },
];
// The one home summary: the layout default, the JSON-LD and the llms summaries
// all serve this text; public pages pass their own description.
const DESCRIPTION = 'Edit photos in your browser: PhotoCraft — layers, masks, curves and PSD files; LightCraft — RAW development, presets and your photo library.';

function page({ title, body, viewer, config, path = '/', robots = 'index, follow', description = DESCRIPTION }) {
    const nav = { service: 'studio', apiBase: config.networkUrl, links: NAV.map((x) => ({ ...x, active: path === x.href })), history: { type: 'page', title }, silentLogin: `${config.baseUrl}/auth/login?silent=1&next={url}`, sessionUrl: '/auth/me', loginUrl: '/auth/login?next={path}', logoutUrl: '/auth/logout?next={path}' };
    const footer = { service: 'studio', variant: 'full', brandName: 'OpenVibe.Studio' };
    // Suffix-fit: the brand joins the title only when the whole fits 60.
    const fullTitle = `${title} · OpenVibe.Studio`;
    return shell.page({ name: 'OpenVibe.Studio', lang: 'en', title: fullTitle.length <= 60 ? fullTitle : String(title), titleSuffix: '', siteName: 'OpenVibe.Studio', description, canonical: `${config.baseUrl}${path}`, robots, jsonLd: [seo.jsonLd.website({ name: 'OpenVibe.Studio', url: `${config.baseUrl}/`, description: DESCRIPTION }), seo.jsonLd.webPage({ name: String(title), url: `${config.baseUrl}${path}`, description, siteUrl: `${config.baseUrl}/` })], home: '/', navLinks: NAV, navbar: nav, footer,
        head: `<link rel="stylesheet" href="${serve.url('kit.css')}"><link rel="stylesheet" href="/css/studio.css"><meta name="referrer" content="strict-origin-when-cross-origin">`,
        body: `<div id="navbar-mount"></div><main id="main" class="studio-page">${body}</main>` });
}
/**
 * A person is signed in (11-18): the session's claims are Network's (sub, username …) and carry no `kind`; only an
 * anonymous viewer is marked. Checking for kind 'user' sent every real person from /edit to sign in and back, round
 * and round until nginx answered 429, and cached their pages as public.
 */
function isPerson(viewer) { return !!viewer && viewer.kind !== 'anonymous' && (viewer.kind === 'user' || !!(viewer.sub || viewer.id)); }
function send(res, opts, status = 200) { res.set('Cache-Control', isPerson(opts.viewer) ? 'private, no-store' : 'public, max-age=60'); res.set('Vary', 'Cookie'); res.status(status).type('html').send(page(opts)); }
module.exports = { page, send, NAV, isPerson, DESCRIPTION };
