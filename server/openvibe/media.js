'use strict';

class StudioError extends Error {
    constructor(status, code, detail) {
        super(detail || code);
        this.status = status || 502;
        this.code = code || 'studio.upstream_error';
        this.detail = detail || '';
    }
}

/**
 * OpenVibe.Download (MediaHub): the files a person owns, and the upload that puts a file there.
 * The API accepts a person's Network token as a Bearer, the bytes of their own files included
 * (GET /api/v1/files/:id/content, MediaHub #579, 12-09); a public share link is the way only while
 * a Download without that route answers 404 for it (see downloadBytes).
 */
function createMediaClient({ baseUrl, fetchImpl = globalThis.fetch }) {
    const root = String(baseUrl || '').replace(/\/+$/, '');

    async function request(token, path, options = {}) {
        const res = await fetchImpl(root + '/api/v1' + path, {
            method: options.method || 'GET',
            headers: Object.assign({ authorization: 'Bearer ' + token, accept: 'application/json' }, options.headers || {}),
            ...(options.body !== undefined ? { body: options.body } : {}),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new StudioError(res.status, data.code || 'media.upstream_error', data.detail || data.title || 'OpenVibe.Download returned ' + res.status);
        }
        return res.json().catch(() => ({}));
    }

    return {
        root,
        async listFiles(token, options = {}) {
            const limit = Math.min(200, Math.max(1, Number(options.limit) || 50));
            const data = await request(token, '/files?limit=' + encodeURIComponent(limit));
            return {
                files: Array.isArray(data.files) ? data.files : [],
                folders: Array.isArray(data.folders) ? data.folders : [],
                usage: data.usage || null,
            };
        },
        async getFile(token, id) {
            const data = await request(token, '/files/' + encodeURIComponent(id));
            return { file: data.file || null, shares: Array.isArray(data.shares) ? data.shares : [] };
        },
        async downloadBytes(token, id) {
            const info = await this.getFile(token, id);
            const file = info.file;
            if (!file) throw new StudioError(404, 'media.file_not_found', 'No such file in your OpenVibe.Download drive.');
            // The owner's own bytes, with their token: a private file opens too (plan 8.4b, 12-09).
            const own = await fetchImpl(root + '/api/v1/files/' + encodeURIComponent(file.id) + '/content', {
                headers: { authorization: 'Bearer ' + token, accept: '*/*' },
            });
            if (own.ok) {
                return { name: file.name, contentType: file.content_type || 'application/octet-stream', bytes: Buffer.from(await own.arrayBuffer()) };
            }
            // getFile just found it, so a 404 here is a Download without the route yet: a public share link still works.
            if (own.status !== 404) {
                throw new StudioError(own.status, 'media.bytes.unavailable', 'OpenVibe.Download returned ' + own.status + ' for the file\'s bytes.');
            }
            const share = info.shares.find((one) => one && (one.public === true || one.state === 'public'));
            if (!share) {
                throw new StudioError(501, 'media.bytes.unavailable',
                    'OpenVibe.Download has no route that hands a file\'s bytes to a person\'s token yet. Share the file publicly and it can be opened here.');
            }
            const res = await fetchImpl(root + '/s/' + encodeURIComponent(share.slug) + '/f/' + encodeURIComponent(file.id) + '/download', { headers: { accept: '*/*' } });
            if (!res.ok) throw new StudioError(res.status, 'media.bytes.unavailable', 'OpenVibe.Download returned ' + res.status + ' for the share link.');
            return { name: file.name, contentType: file.content_type || 'application/octet-stream', bytes: Buffer.from(await res.arrayBuffer()) };
        },
        async uploadFile(token, file) {
            const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes || []);
            const name = String(file.name || 'export');
            const contentType = file.contentType || 'application/octet-stream';
            const start = await request(token, '/files', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: name, size: bytes.length, content_type: contentType }),
            });
            const upload = start.upload || {};
            if (!upload.id) throw new StudioError(502, 'media.upload.unavailable', 'OpenVibe.Download did not start an upload.');
            const partSize = Number(upload.part_size) || bytes.length || 1;
            const expected = Number(upload.parts_expected) || 1;
            const missing = Array.isArray(upload.missing) && upload.missing.length ? upload.missing : Array.from({ length: expected }, (_, index) => index + 1);
            for (const part of missing) {
                const from = (part - 1) * partSize;
                const to = Math.min(bytes.length, from + partSize);
                await request(token, '/uploads/' + encodeURIComponent(upload.id) + '/parts/' + part, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/octet-stream' },
                    body: bytes.subarray(from, to),
                });
            }
            const done = await request(token, '/uploads/' + encodeURIComponent(upload.id) + '/complete', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            return done.file || { name: name, size: bytes.length };
        },

        /**
         * The same upload from a stream (12-11, plan item 11: "never buffered whole in a Node process"): the size comes
         * first (the request's Content-Length), then each part goes to OpenVibe.Download as soon as it is full, so at most
         * one part is held. A stream longer or shorter than it said is refused before the upload completes.
         */
        async uploadStream(token, file) {
            const size = Number(file.size);
            if (!Number.isSafeInteger(size) || size <= 0) throw new StudioError(411, 'studio.save.length_required', 'Say how big the file is (Content-Length).');
            const name = String(file.name || 'export');
            const contentType = file.contentType || 'application/octet-stream';
            const start = await request(token, '/files', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: name, size: size, content_type: contentType }),
            });
            const upload = start.upload || {};
            if (!upload.id) throw new StudioError(502, 'media.upload.unavailable', 'OpenVibe.Download did not start an upload.');
            const partSize = Math.max(1, Number(upload.part_size) || size);
            const put = (part, body) => request(token, '/uploads/' + encodeURIComponent(upload.id) + '/parts/' + part, {
                method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: body,
            });
            let part = 1;
            let held = [];
            let have = 0;
            let total = 0;
            for await (const chunk of file.stream) {
                const c = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                total += c.length;
                if (total > size) throw new StudioError(413, 'studio.save.too_long', 'The file was longer than it said.');
                held.push(c); have += c.length;
                while (have >= partSize) {
                    const all = held.length === 1 ? held[0] : Buffer.concat(held, have);
                    await put(part++, all.subarray(0, partSize));
                    const rest = all.subarray(partSize);
                    held = rest.length ? [rest] : [];
                    have = rest.length;
                }
            }
            if (total !== size) throw new StudioError(400, 'studio.save.too_short', 'The file was shorter than it said.');
            if (have > 0) await put(part++, held.length === 1 ? held[0] : Buffer.concat(held, have));
            const done = await request(token, '/uploads/' + encodeURIComponent(upload.id) + '/complete', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            return done.file || { name: name, size: size };
        },
    };
}

module.exports = { createMediaClient, StudioError };
