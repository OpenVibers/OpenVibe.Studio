'use strict';
const { StudioError } = require('./openvibe/media');

const SLUG = /^[2-9a-km-zA-HJ-NP-Z]{8}$/;

/**
 * The one way Studio writes a picture into a person's Pics (plan 222): an edit of `source` saved as a new picture with
 * the audience asked for (never Pics' default, which may be public) and a line that names and links the original. The
 * same bytes again are a picture the person already has (Pics answers duplicate): its words are left alone. A citation
 * that could not be added is said (`cited: false` and a problem), not counted as done.
 */
async function saveCitedCopy({ pics, token, picsUrl, bytes, type, source, title, audience, how }) {
    const root = String(picsUrl || '').replace(/\/+$/, '');
    const name = String(source.name || source.slug).slice(0, 160);
    const page = /^https:\/\//.test(String(source.page || '')) ? source.page : root + '/i/' + source.slug;
    const saved = await pics.save(token, bytes, type, String(title).slice(0, 200), { audience });
    const slug = String((saved && saved.slug) || '');
    if (!SLUG.test(slug)) throw new StudioError(502, 'pics.save.failed', 'OpenVibe.Pics did not say where the copy is.');
    const out = { saved, picture: { slug, page: root + '/i/' + slug }, source: { slug: source.slug, page }, duplicate: saved.duplicate === true || slug === source.slug, cited: false };
    if (out.duplicate) return out;
    try {
        await pics.edit(token, slug, { description: (how || 'Edited in OpenVibe.Studio') + ' from “' + name + '”: ' + page });
        out.cited = true;
    } catch (e) {
        out.problem = { code: e.code || 'pics.edit.failed', detail: 'The copy is saved, but the link to the original could not be added.' };
    }
    return out;
}

module.exports = { saveCitedCopy, SLUG };
