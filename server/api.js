'use strict';
const express = require('express');
const { Readable } = require('node:stream');
const { ADAPTERS } = require('./adapters');
const { StudioError } = require('./openvibe/media');
const { saveCitedCopy, SLUG } = require('./pics-copy');

/** PNG, JPEG or WebP by the file's own first bytes (never the name or the header a page sends), or null. */
function imageType(b) {
    if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    return null;
}

/** The Studio API: what the apps are, what a person owns, and the way in and out. */
function createApi({ config, sso, media, pics, video }) {
    const r = express.Router();

    const token = (req, res) => {
        const value = sso.extractToken(req);
        if (!value) {
            res.status(401).type('application/problem+json').json({
                type: 'about:blank', title: 'Sign in required', status: 401, code: 'studio.auth.required',
                detail: 'Sign in with OpenVibe to open and save files.',
            });
            return null;
        }
        return value;
    };

    const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch((e) => {
        if (res.headersSent) return next(e);
        const status = Number(e.status) || 502;
        res.status(status).type('application/problem+json').json({
            type: 'about:blank', title: e.message || 'OpenVibe request failed', status,
            code: e.code || 'studio.upstream_error', detail: e.detail || '',
        });
    });

    r.get('/apps', (_req, res) => res.json({
        apps: ADAPTERS.map((adapter) => ({
            id: adapter.id, title: adapter.title, capabilities: adapter.capabilities,
            commands: adapter.commands, base: adapter.base,
        })),
    }));

    r.get('/files', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const out = { download: { files: [], folders: [], usage: null }, pics: { images: [] }, problems: [] };
        try {
            const data = await media.listFiles(value, { limit: req.query.limit });
            out.download = data;
        } catch (e) {
            out.problems.push({ source: 'download', code: e.code || 'media.upstream_error', detail: e.detail || e.message });
        }
        try {
            out.pics.images = await pics.listImages(value);
        } catch (e) {
            out.problems.push({ source: 'pics', code: e.code || 'pics.upstream_error', detail: e.detail || e.message });
        }
        res.json(out);
    }));

    r.get('/files/:source/:id/bytes', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const source = req.params.source;
        const id = req.params.id;
        const file = source === 'pics' ? await pics.bytes(id, value) : await media.downloadBytes(value, id);
        const name = String(file.name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_');
        res.set('Content-Type', file.contentType || 'application/octet-stream');
        res.set('Content-Disposition', 'attachment; filename="' + name + '"');
        res.set('Cache-Control', 'private, no-store');
        res.send(file.bytes);
    }));

    /** The video bytes a Studio editor previews: the person's token goes to Video, which decides access. */
    r.get('/media/:id/bytes', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const out = await video.bytes(value, String(req.params.id || ''), req.get('range'));
        res.status(out.status);
        res.set('Cache-Control', 'private, no-store');
        for (const name of ['content-type', 'content-range', 'content-length', 'accept-ranges']) {
            const v = out.headers.get(name);
            if (v) res.set(name, v);
        }
        Readable.fromWeb(out.body).pipe(res);
    }));

    /** The reverse link: publish an edit back on OpenVibe.Video (Video makes the copy). */
    r.post('/publish', express.json({ limit: '16kb' }), wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const bearer = /^Bearer /i.test(req.get('authorization') || '');
        if (!bearer && req.get('origin') !== config.baseUrl && req.get('sec-fetch-site') !== 'same-origin') {
            throw new StudioError(403, 'request.cross_site', 'Publish from Studio itself.');
        }
        const b = req.body || {};
        if (typeof b.media !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(b.media)) {
            throw new StudioError(422, 'studio.publish.invalid', 'Open a video with /edit?media=<id> first.');
        }
        const start = Number(b.start);
        const end = Number(b.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) throw new StudioError(422, 'studio.publish.invalid', 'Choose a start and an end inside the video.');
        if (b.cover !== undefined && b.cover !== null && b.cover !== '' && !Number.isFinite(Number(b.cover))) throw new StudioError(422, 'studio.publish.invalid', 'Choose a cover frame inside the video.');
        if (b.title !== undefined && typeof b.title !== 'string') throw new StudioError(422, 'studio.publish.invalid', 'The title must be text.');
        if (b.visibility !== undefined && !['private', 'unlisted', 'public'].includes(b.visibility)) throw new StudioError(422, 'studio.publish.invalid', 'Choose private, unlisted or public.');
        const out = await video.publish(value, { media: b.media, start, end, cover: b.cover, title: b.title, visibility: b.visibility });
        res.status(202).json(out);
    }));

    /** Poll the trim Studio queued: queued, measuring, rendering, done (with the copy) or failed. */
    r.get('/publish/:id', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const out = await video.cut(value, String(req.params.id || ''));
        res.json(out);
    }));

    /**
     * Save an edit of a Pics picture back on Pics as a new picture: private, titled after the original and with a line
     * that links it (plan 222: keep the citation, never a preview only). The original is asked again here, with the
     * person's own token, right before the write: one made private, deleted or hidden since it was opened is not copied,
     * and someone else's private one answers 404 like a missing one. The same bytes again are the picture the person
     * already has (Pics answers duplicate), and that one's words are never changed.
     */
    const COPY_MAX = 20 * 1024 * 1024;
    const rawImage = express.raw({ type: () => true, limit: COPY_MAX });
    r.post('/pics/:slug/copy', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const bearer = /^Bearer /i.test(req.get('authorization') || '');
        if (!bearer && req.get('origin') !== config.baseUrl && req.get('sec-fetch-site') !== 'same-origin') {
            throw new StudioError(403, 'request.cross_site', 'Save from Studio itself.');
        }
        const slug = String(req.params.slug || '');
        if (!SLUG.test(slug)) throw new StudioError(404, 'pics.not_found', 'No such picture on OpenVibe.Pics.');
        const body = await new Promise((resolve, reject) => rawImage(req, res, (err) => (err ? reject(err) : resolve(req.body))))
            .catch((err) => { throw err && err.type === 'entity.too.large' ? new StudioError(413, 'studio.copy.too_big', 'Too big to save on Pics here (20 MB at most).') : err; });
        const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
        const type = imageType(bytes);
        if (!type) throw new StudioError(415, 'studio.copy.not_an_image', 'Pics takes a PNG, JPEG or WebP picture. Export one from the app first.');
        const source = await pics.getImage(value, slug);
        if (source.state && source.state !== 'active') {
            throw new StudioError(409, 'studio.copy.source_hidden', 'This picture is hidden on Pics, so Studio will not copy it there.');
        }
        const out = await saveCitedCopy({ pics, token: value, picsUrl: config.picsUrl, bytes, type, source: Object.assign({}, source, { slug }),
            title: String(source.name || slug).slice(0, 160) + ' (edited in Studio)', audience: 'private' });
        delete out.saved;
        res.status(out.duplicate ? 200 : 201).json(out);
    }));

    // The export streams through to OpenVibe.Download a part at a time (12-11, plan item 11): it used to be read whole into
    // memory (express.raw, up to 256 MB) before the first byte went on.
    const SAVE_MAX = 256 * 1024 * 1024;
    r.post('/save', wrap(async (req, res) => {
        const value = token(req, res);
        if (!value) return;
        const size = Number(req.get('content-length'));
        if (!Number.isSafeInteger(size) || size <= 0) {
            res.status(size === 0 ? 422 : 411).type('application/problem+json').json(size === 0
                ? { type: 'about:blank', title: 'Nothing to save', status: 422, code: 'studio.save.empty' }
                : { type: 'about:blank', title: 'Say how big the file is', status: 411, code: 'studio.save.length_required' });
            return;
        }
        if (size > SAVE_MAX) {
            res.status(413).type('application/problem+json').json({ type: 'about:blank', title: 'Too big to save here (256 MB at most)', status: 413, code: 'studio.save.too_big' });
            return;
        }
        const name = String(req.get('x-file-name') || 'export');
        const contentType = req.get('content-type') || 'application/octet-stream';
        const file = await media.uploadStream(value, { name: name, contentType: contentType, size: size, stream: req });
        res.status(201).json({ file });
    }));

    return r;
}

module.exports = { createApi, imageType };
