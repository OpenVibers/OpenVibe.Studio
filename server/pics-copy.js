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
    const sent = String(title).slice(0, 200);
    const saved = await pics.save(token, bytes, type, sent, { audience });
    const slug = String((saved && saved.slug) || '');
    if (!SLUG.test(slug)) throw new StudioError(502, 'pics.save.failed', 'OpenVibe.Pics did not say where the copy is.');
    const out = { saved, picture: { slug, page: root + '/i/' + slug }, source: { slug: source.slug, page }, duplicate: saved.duplicate === true || slug === source.slug, cited: false };
    const citation = (how || 'Edited in OpenVibe.Studio') + ' from “' + name + '”: ' + page;
    if (slug === source.slug) return out;
    if (out.duplicate) {
        // The same bytes again: a retry, or a second press. If that picture is Studio's own copy whose line could not be
        // added the first time (its title is the one Studio gave it and it has no words yet), the line is added now;
        // a picture with the person's own title or words is left alone. One that could not be read back is said.
        let existing;
        try {
            existing = await pics.getImage(token, slug);
        } catch (e) {
            out.problem = { code: e.code || 'pics.upstream_error', detail: 'This picture is already on Pics, but Studio could not check that it links the original.' };
            return out;
        }
        const words = String(existing.description || '');
        if (words === citation) { out.cited = true; return out; }
        if (words || existing.name !== sent) return out;
    }
    try {
        await pics.edit(token, slug, { description: citation });
        out.cited = true;
    } catch (e) {
        out.problem = { code: e.code || 'pics.edit.failed', detail: 'The copy is saved, but the link to the original could not be added.' };
    }
    return out;
}

module.exports = { saveCitedCopy, SLUG };
