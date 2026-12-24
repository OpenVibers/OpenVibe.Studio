'use strict';
const { StudioError } = require('./media');

/**
 * OpenVibe.Pics: the pictures a person owns. The image bytes are public (the site serves them
 * under /i/<slug>), so a picture can be fetched without the owner's session.
 */
function createPicsClient({ baseUrl, fetchImpl = globalThis.fetch }) {
    const root = String(baseUrl || '').replace(/\/+$/, '');

    async function request(path, token) {
        const res = await fetchImpl(root + '/api/v1' + path, {
            headers: Object.assign({ accept: 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new StudioError(res.status, data.code || 'pics.upstream_error', data.detail || data.title || 'OpenVibe.Pics returned ' + res.status);
        }
        return res.json().catch(() => ({}));
    }

    const wire = (image) => ({
        id: image.slug || image.id || null,
        slug: image.slug || null,
        name: image.name || image.title || image.slug || 'image',
        // The picture's own words as Pics keeps them ('' when it has none or an older Pics does not say).
        description: typeof image.description === 'string' ? image.description : '',
        contentType: image.mime_type || image.content_type || 'image/jpeg',
        direct: (image.links && image.links.direct) || null,
        page: (image.links && image.links.page) || null,
        thumb: (image.links && image.links.thumb) || null,
        // active, hidden (by moderation; only its owner still sees it) or removed; an older Pics sends none.
        state: typeof image.state === 'string' ? image.state : null,
    });

    return {
        root,
        async listImages(token) {
            const data = await request('/me/images', token);
            const images = Array.isArray(data.images) ? data.images : (Array.isArray(data) ? data : []);
            return images.map(wire);
        },
        /** One picture's metadata as the person may read it (404 for someone else's private one). */
        async getImage(token, slug) {
            const data = await request('/images/' + encodeURIComponent(slug), token);
            const image = wire(data.image || data);
            if (!image.slug) image.slug = String(slug);
            return image;
        },
        async bytes(slug, token) {
            const data = await request('/images/' + encodeURIComponent(slug), token);
            const image = wire(data.image || data);
            const res = await fetchImpl(root + '/api/v1/images/' + encodeURIComponent(slug) + '/bytes', { redirect: 'error', headers: { authorization: 'Bearer ' + token } });
            if (!res.ok) throw new StudioError(res.status, 'pics.bytes.unavailable', 'This picture is unavailable.');
            return { name: image.name, contentType: image.contentType, page: image.page, state: image.state, bytes: Buffer.from(await res.arrayBuffer()) };
        },
        /**
         * A new picture of the person's own. `audience` (public, link, people or private) is sent every time: without it
         * Pics uses the person's default, which may be public. The same bytes again answer 200 with the picture they
         * already have and `duplicate: true` (nothing stored twice).
         */
        async save(token, bytes, contentType, title, options = {}) {
            const headers = { authorization: 'Bearer ' + token, 'content-type': contentType, 'x-title': encodeURIComponent(title) };
            if (options.audience) headers['x-share-audience'] = options.audience;
            const res = await fetchImpl(root + '/api/v1/images', { method: 'POST', redirect: 'error', headers, body: bytes });
            if (!res.ok) throw new StudioError(res.status, 'pics.save.failed', 'The edited picture could not be saved.');
            const out = await res.json();
            if (res.status === 200 && out && out.duplicate !== true) out.duplicate = true;
            return out;
        },
        /** Change a picture's own words (title, description, alt): the person's token, so only its uploader can. */
        async edit(token, slug, fields) {
            const res = await fetchImpl(root + '/api/v1/images/' + encodeURIComponent(slug), {
                method: 'PATCH', redirect: 'error',
                headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify(fields),
            });
            if (!res.ok) throw new StudioError(res.status, 'pics.edit.failed', 'OpenVibe.Pics did not take the change.');
            return res.json().catch(() => ({}));
        },
    };
}

module.exports = { createPicsClient };
