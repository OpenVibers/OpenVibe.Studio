'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMediaClient } = require('../server/openvibe/media');

function fakeFetch(routes) {
    const seen = [];
    const fetchImpl = async (url, options = {}) => {
        seen.push([url, options.method || 'GET', options.body ? Buffer.from(options.body).toString('utf8') : null]);
        const route = routes[url];
        if (!route) return { ok: false, status: 404, json: async () => ({ detail: 'no route' }) };
        return typeof route === 'function' ? route(options) : route;
    }
    return { fetchImpl, seen };
}

const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });

test('the files of a person are listed with the bearer token', async () => {
    const { fetchImpl, seen } = fakeFetch({
        'https://openvibe.download/api/v1/files?limit=10': ok({ files: [{ id: 'f1', name: 'a.jpg' }], folders: [], usage: { bytes: 3 } }),
    });
    const media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    const data = await media.listFiles('person-token', { limit: 10 });
    assert.equal(data.files[0].name, 'a.jpg');
    assert.equal(seen[0][1], 'GET');
});

test('a save is a start, the parts and a complete', async () => {
    const { fetchImpl, seen } = fakeFetch({
        'https://openvibe.download/api/v1/files': ok({ upload: { id: 'up1', part_size: 4, parts_expected: 2, missing: [1, 2] } }, 201),
        'https://openvibe.download/api/v1/uploads/up1/parts/1': ok({}),
        'https://openvibe.download/api/v1/uploads/up1/parts/2': ok({}),
        'https://openvibe.download/api/v1/uploads/up1/complete': ok({ file: { id: 'file_new', name: 'export.jpg' } }),
    });
    const media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    const file = await media.uploadFile('person-token', { name: 'export.jpg', contentType: 'image/jpeg', bytes: Buffer.from('abcdefgh') });
    assert.equal(file.name, 'export.jpg');
    const paths = seen.map((entry) => entry[0] + ' ' + entry[1]);
    assert.deepEqual(paths, [
        'https://openvibe.download/api/v1/files POST',
        'https://openvibe.download/api/v1/uploads/up1/parts/1 PUT',
        'https://openvibe.download/api/v1/uploads/up1/parts/2 PUT',
        'https://openvibe.download/api/v1/uploads/up1/complete POST',
    ]);
    assert.equal(seen[1][2], 'abcd');
    assert.equal(seen[2][2], 'efgh');
});

test('a save streams a part at a time, and a stream that lies about its length is refused (12-11)', async () => {
    const { Readable } = require('stream');
    const routes = {
        'https://openvibe.download/api/v1/files': ok({ upload: { id: 'up2', part_size: 4, parts_expected: 3, missing: [1, 2, 3] } }, 201),
        'https://openvibe.download/api/v1/uploads/up2/parts/1': ok({}),
        'https://openvibe.download/api/v1/uploads/up2/parts/2': ok({}),
        'https://openvibe.download/api/v1/uploads/up2/parts/3': ok({}),
        'https://openvibe.download/api/v1/uploads/up2/complete': ok({ file: { id: 'file_s', name: 'big.mp4' } }),
    };
    let { fetchImpl, seen } = fakeFetch(routes);
    let media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    // Chunks that do not line up with parts: 'ab', 'cdefg', 'hij' → parts 'abcd', 'efgh', 'ij'.
    const file = await media.uploadStream('person-token', { name: 'big.mp4', contentType: 'video/mp4', size: 10, stream: Readable.from([Buffer.from('ab'), Buffer.from('cdefg'), Buffer.from('hij')]) });
    assert.equal(file.id, 'file_s');
    assert.deepEqual(seen.map((e) => e[0].replace('https://openvibe.download/api/v1', '') + ' ' + e[1]), ['/files POST', '/uploads/up2/parts/1 PUT', '/uploads/up2/parts/2 PUT', '/uploads/up2/parts/3 PUT', '/uploads/up2/complete POST']);
    assert.deepEqual([seen[1][2], seen[2][2], seen[3][2]], ['abcd', 'efgh', 'ij']);
    assert.equal(JSON.parse(seen[0][2]).size, 10, 'the size goes first');
    ({ fetchImpl, seen } = fakeFetch(routes));
    media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    await assert.rejects(media.uploadStream('t', { name: 'x', size: 4, stream: Readable.from([Buffer.from('abcdef')]) }), /longer than it said/);
    assert.ok(!seen.some((e) => /complete/.test(e[0])), 'never completed');
    ({ fetchImpl, seen } = fakeFetch(routes));
    media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    await assert.rejects(media.uploadStream('t', { name: 'x', size: 10, stream: Readable.from([Buffer.from('abc')]) }), /shorter than it said/);
    assert.ok(!seen.some((e) => /complete/.test(e[0])), 'never completed');
    await assert.rejects(media.uploadStream('t', { name: 'x', size: 0, stream: Readable.from([]) }), /how big/);
});

test('the owner\'s bytes come with their own token, a private file included (12-09)', async () => {
    const { fetchImpl, seen } = fakeFetch({
        'https://openvibe.download/api/v1/files/f1': ok({ file: { id: 'f1', name: 'a.jpg', content_type: 'image/jpeg' }, shares: [] }),
        'https://openvibe.download/api/v1/files/f1/content': (options) => {
            assert.equal(options.headers.authorization, 'Bearer person-token');
            return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([7, 8, 9, 10]).buffer };
        },
    });
    const media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    const file = await media.downloadBytes('person-token', 'f1');
    assert.equal(file.name, 'a.jpg');
    assert.equal(file.contentType, 'image/jpeg');
    assert.deepEqual([...file.bytes], [7, 8, 9, 10]);
    assert.ok(!seen.some((entry) => entry[0].includes('/s/')), 'no share link needed');

    const refused = fakeFetch({
        'https://openvibe.download/api/v1/files/f1': ok({ file: { id: 'f1', name: 'a.jpg' }, shares: [{ slug: 'abc', public: true }] }),
        'https://openvibe.download/api/v1/files/f1/content': { ok: false, status: 429, json: async () => ({}) },
    });
    const busy = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl: refused.fetchImpl });
    await assert.rejects(() => busy.downloadBytes('person-token', 'f1'), (error) => error.status === 429 && error.code === 'media.bytes.unavailable');
});

test('without the content route (404), the bytes come through a public share, or the layer says so', async () => {
    const { fetchImpl } = fakeFetch({
        'https://openvibe.download/api/v1/files/f1': ok({ file: { id: 'f1', name: 'a.jpg', content_type: 'image/jpeg' }, shares: [] }),
    });
    const media = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl });
    await assert.rejects(() => media.downloadBytes('person-token', 'f1'), (error) => {
        assert.equal(error.status, 501);
        assert.equal(error.code, 'media.bytes.unavailable');
        assert.match(error.detail, /[Ss]hare/);
        return true;
    });

    const shared = fakeFetch({
        'https://openvibe.download/api/v1/files/f1': ok({ file: { id: 'f1', name: 'a.jpg', content_type: 'image/jpeg' }, shares: [{ slug: 'abc', public: true }] }),
        'https://openvibe.download/s/abc/f/f1/download': { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer },
    });
    const client = createMediaClient({ baseUrl: 'https://openvibe.download', fetchImpl: shared.fetchImpl });
    const file = await client.downloadBytes('person-token', 'f1');
    assert.equal(file.name, 'a.jpg');
    assert.equal(file.bytes.length, 3);
});
