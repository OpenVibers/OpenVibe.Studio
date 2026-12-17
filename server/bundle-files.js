'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { bundleHeaders, bundlePath } = require('./bundles');

// The embedded photo editors ask for persistent storage as soon as they boot. The page's iframe policy is not
// enough in every browser, so the served index.html installs a no-op before the app can ask: a guest keeps the
// library in ordinary site storage, and no permission prompt appears before they open a file (#2452).
const PERSIST_GATE = `<script>(function(){try{var s=navigator.storage;if(s&&typeof s.persist==='function'){Object.defineProperty(s,'persist',{configurable:true,value:function(){return Promise.resolve(false);}});}}catch(e){}})();</script>`;
const GATED_APPS = new Set(['light', 'photo']);
// The bundle route is the one place a Studio app document is framed, by Studio's same-origin editor page.
const allowSameOriginFraming = (res) => {
    const current = res.getHeader('Content-Security-Policy');
    const text = Array.isArray(current) ? current.join('; ') : String(current || '');
    res.setHeader('Content-Security-Policy', text
        ? text.replace(/frame-ancestors[^;]*/i, "frame-ancestors 'self'")
        : "frame-ancestors 'self'");
};
const gateHtml = (html) => {
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + PERSIST_GATE);
    if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + PERSIST_GATE);
    if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, (m) => m + PERSIST_GATE);
    return PERSIST_GATE + html;
};

/**
 * The app bundles are static files with rules of their own: the WebAssembly module needs the
 * application/wasm type, hashed parts may be cached forever and the loader may not be. The
 * bundles live outside git; the deploy fetches them from the build artifacts by tag and checksum.
 */
function createBundleFiles({ root }) {
    return (req, res, next) => {
        const rel = decodeURIComponent(req.path || '').replace(/^\/+/, '');
        const parts = rel.split('/').filter(Boolean);
        const appId = parts.shift() || '';
        const rest = parts.join('/');
        const file = bundlePath(root, appId, rest);
        if (!file) return next();
        let stat;
        try {
            stat = fs.statSync(file);
        } catch {
            return next();
        }
        if (!stat.isFile()) return next();
        const headers = bundleHeaders(appId, rest);
        for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
        allowSameOriginFraming(res);
        const etag = '"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
        const gated = GATED_APPS.has(appId) && /(^|\/)index\.html$/i.test(rest);
        const body = gated ? Buffer.from(gateHtml(fs.readFileSync(file, 'utf8'))) : null;
        const responseEtag = body ? etag.slice(0, -1) + '-g' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 16) + '"' : etag;
        res.setHeader('ETag', responseEtag);
        res.setHeader('Last-Modified', stat.mtime.toUTCString());
        if (gated) {
            res.setHeader('Content-Length', body.length);
            if (req.headers['if-none-match'] === responseEtag) { res.status(304).end(); return; }
            if (req.method === 'HEAD') { res.status(200).end(); return; }
            res.status(200).end(body);
            return;
        }
        res.setHeader('Content-Length', stat.size);
        if (req.headers['if-none-match'] === responseEtag) {
            res.status(304).end();
            return;
        }
        if (req.method === 'HEAD') {
            res.status(200).end();
            return;
        }
        res.status(200);
        fs.createReadStream(file).pipe(res);
    };
}

module.exports = { createBundleFiles };
