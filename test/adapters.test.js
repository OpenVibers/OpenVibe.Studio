'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ADAPTERS, byId, assertAdapter, assertDriver } = require('../server/adapters');
const drivers = require('../public/js/drivers.js');

test('every adapter keeps the same contract, so a base can be swapped', () => {
    assert.equal(ADAPTERS.length, 2);
    for (const adapter of ADAPTERS) {
        assert.doesNotThrow(() => assertAdapter(adapter));
        assert.ok(adapter.base.repository.startsWith('https://github.com/'));
        assert.match(adapter.base.tag, /^v\d+\.\d+\.\d+$/);
        assert.ok(adapter.base.licenceFiles.length > 0);
        assert.ok(adapter.base.builtBy.length > 0);
        assert.equal(typeof adapter.bundle.path, 'string');
        assert.equal(typeof adapter.bundle.entry, 'string');
    }
    assert.equal(byId('light').title, 'LightCraft');
    assert.equal(byId('nope'), null);
});

test('an adapter that is missing a part of the contract is refused', () => {
    const broken = Object.assign({}, byId('light'));
    delete broken.base;
    assert.throws(() => assertAdapter(broken), /base/);
    const noCommands = Object.assign({}, byId('light'), { commands: [{ id: 'x' }] });
    assert.throws(() => assertAdapter(noCommands), /command/);
});

function fakeAppWindow({ canvas = true } = {}) {
    const events = [];
    const docEvents = [];
    const dropped = [];
    class FakeFile {
        constructor(parts, name, options) { this.parts = parts; this.name = name; this.type = (options || {}).type; }
    }
    class FakeDataTransfer {
        constructor() { this.items = { add: (file) => dropped.push(file) }; }
    }
    class FakeDragEvent {
        constructor(type, init) { const o = init || {}; this.type = type; this.dataTransfer = o.dataTransfer; this.clientX = o.clientX; this.clientY = o.clientY; }
    }
    // The app's canvas (PhotoCraft's eframe listens for drops here), placed below a 40 px bar.
    const appCanvas = canvas ? { dispatchEvent: (event) => { events.push(event); return true; }, getBoundingClientRect: () => ({ left: 0, top: 40, width: 800, height: 560 }) } : null;
    return {
        events, docEvents, dropped,
        DataTransfer: FakeDataTransfer,
        File: FakeFile,
        DragEvent: FakeDragEvent,
        document: { dispatchEvent: (event) => { docEvents.push(event); return true; }, querySelector: (sel) => (sel === 'canvas' ? appCanvas : null) },
    };
}

function fakeCtx(overrides = {}) {
    const sent = [];
    const win = fakeAppWindow();
    const ctx = {
        origin: 'https://studio.test',
        window: { postMessage: (message) => sent.push(message) },
        iframe: { contentWindow: null },
        nextSave: async () => ({ ok: true, file: { name: 'export.jpg', bytes: new Uint8Array([1, 2, 3]) } }),
        nextResponse: async () => ({ ok: true, value: '{"photos":3}' }),
    };
    return Object.assign(ctx, overrides, { sent, win });
}

test('every driver keeps the same contract', () => {
    for (const [name, make] of Object.entries(drivers)) {
        const driver = make();
        assert.doesNotThrow(() => assertDriver(driver));
        assert.equal(driver.id, name);
    }
});

test('the light driver opens a file through the documented bridge', async () => {
    const ctx = fakeCtx();
    const result = await drivers.lightcraft().open(ctx, { name: 'sunset.jpg', bytes: new Uint8Array([1, 2, 3]) });
    assert.equal(result.ok, true);
    assert.equal(ctx.sent.length, 1);
    assert.equal(ctx.sent[0].type, 'lightcraft:open');
    assert.equal(ctx.sent[0].name, 'sunset.jpg');
    assert.ok(ctx.sent[0].bytes instanceof Uint8Array);
});

test('the light driver asks the app to export and waits for the file the app hands over', async () => {
    const ctx = fakeCtx();
    const result = await drivers.lightcraft().save(ctx);
    assert.equal(result.ok, true);
    assert.equal(result.file.name, 'export.jpg');
    assert.equal(ctx.sent[0].type, 'lightcraft:cmd');
    assert.equal(ctx.sent[0].id, 'app.export');
});

test('the light driver reports a command that failed, with the app\'s own words', async () => {
    const ctx = fakeCtx({ nextResponse: async () => ({ ok: false, value: 'unknown command' }) });
    const result = await drivers.lightcraft().run(ctx, 'library.info', {});
    assert.equal(result.ok, false);
    assert.match(result.detail, /unknown command/);
    assert.equal(ctx.sent[0].id, 'library.info');
    assert.equal(ctx.sent[0].params, '{}');
});

/** A frame window with listeners, URL.createObjectURL and PhotoCraft's download() (web.rs v0.21.0): a blob address on a
 *  hidden <a download>, then a click that downloads unless a listener prevents it. */
function exportingWindow() {
    const listeners = [];
    let n = 0;
    const downloads = [];
    const win = fakeAppWindow();
    win.document.addEventListener = (type, fn, capture) => listeners.push({ type, fn, capture });
    win.document.removeEventListener = (type, fn) => { const i = listeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); };
    win.URL = { createObjectURL: () => `blob:https://studio.test/${++n}` };
    win.listeners = listeners;
    win.downloads = downloads;
    win.click = (a) => {
        let prevented = false;
        const event = { target: a, preventDefault: () => { prevented = true; } };
        for (const l of listeners.slice()) if (l.type === 'click') l.fn(event);
        if (!prevented) downloads.push(a.getAttribute('download'));
    };
    win.anchor = (href, name) => ({ href, getAttribute: (k) => (k === 'download' ? name : null), closest(sel) { return sel === 'a[download]' ? this : null; } });
    // What the app does on File › Export › Quick Export as PNG.
    win.exportPng = (name, bytes) => {
        const blob = { type: 'image/png', arrayBuffer: async () => new Uint8Array(bytes).buffer };
        const url = win.URL.createObjectURL(blob);
        win.click(win.anchor(url, name));
    };
    return win;
}

test("Save to OpenVibe catches PhotoCraft's own export and keeps it from the browser's downloads (12-09 walk)", async () => {
    const said = [];
    const win = exportingWindow();
    const ctx = fakeCtx({ say: (t) => said.push(t), exportWaitMs: 2000 });
    ctx.window = win;
    const realMake = win.URL.createObjectURL;
    const saving = drivers.photocraft().save(ctx);
    assert.match(said[0], /File › Export › Quick Export as PNG/, 'the person is told what to choose');
    win.click(win.anchor('https://example.test/help', 'help.html'));   // an ordinary link: not the app's export
    assert.deepEqual(win.downloads, ['help.html'], 'a click that is not an export goes on as it would');
    win.exportPng('sunset.png', [137, 80, 78, 71]);
    const saved = await saving;
    assert.equal(saved.ok, true, saved.detail);
    assert.deepEqual([saved.file.name, saved.file.contentType, Array.from(saved.file.bytes)], ['sunset.png', 'image/png', [137, 80, 78, 71]]);
    assert.deepEqual(win.downloads, ['help.html'], 'the export did not also download');
    assert.equal(win.listeners.length, 0, 'the listener is gone');
    assert.equal(win.URL.createObjectURL, realMake, 'and createObjectURL is the app\'s own again');
    win.exportPng('later.png', [1]);
    assert.deepEqual(win.downloads, ['help.html', 'later.png'], 'an export after the save downloads as usual');
});

test('Save to OpenVibe gives up when nothing is exported, and says so', async () => {
    const win = exportingWindow();
    const ctx = fakeCtx({ exportWaitMs: 50 });
    ctx.window = win;
    const saved = await drivers.photocraft().save(ctx);
    assert.equal(saved.ok, false);
    assert.equal(saved.code, 'photo.save.timeout');
    assert.match(saved.detail, /File › Export/);
    assert.equal(win.listeners.length, 0);
});

test('the photo driver drops the file on the app', async () => {
    const ctx = fakeCtx();
    const win = fakeAppWindow();
    ctx.window = win;
    const result = await drivers.photocraft().open(ctx, { name: 'sunset.jpg', bytes: new Uint8Array([1, 2, 3]) });
    assert.equal(result.ok, true);
    assert.equal(result.detail, 'Opened sunset.jpg in PhotoCraft.');
    // Codex 12-09: a drop fired on the document never reached the app (eframe listens on its canvas), so the picture
    // stayed on the welcome screen. It goes to the canvas, at its top-left corner (the menu bar: opened, not placed).
    assert.deepEqual(win.events.map((event) => event.type), ['dragenter', 'dragover', 'drop']);
    assert.deepEqual(win.docEvents, [], 'nothing is fired on the document');
    assert.deepEqual([win.events[2].clientX, win.events[2].clientY], [4, 44]);
    assert.equal(win.dropped.length, 1);
    assert.equal(win.dropped[0].name, 'sunset.jpg');
    const save = await drivers.photocraft().save(ctx);
    assert.equal(save.ok, false);
    assert.equal(save.code, 'photo.frame.missing', 'a frame it cannot listen in answers at once');
    const run = await drivers.photocraft().run(ctx, 'library.info', {});
    assert.equal(run.ok, false);
});

test('the photo driver waits for the app to start, and says so when it never does', async () => {
    const ctx = fakeCtx({ canvasWaitMs: 300 });
    const win = fakeAppWindow({ canvas: false });
    ctx.window = win;
    const result = await drivers.photocraft().open(ctx, { name: 'sunset.jpg', bytes: new Uint8Array([1]) });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'photo.canvas.missing');
    assert.match(result.detail, /press Open again/);
    assert.deepEqual([win.events, win.docEvents], [[], []], 'nothing was dropped anywhere');
});

test('a fake app is enough to drive every driver, and each one answers', async () => {
    for (const [name, make] of Object.entries(drivers)) {
        const ctx = fakeCtx();
        ctx.window = Object.assign(fakeAppWindow(), { postMessage: (message) => ctx.sent.push(message) });
        const driver = make();
        const opened = await driver.open(ctx, { name: 'a.jpg', bytes: new Uint8Array([9]) });
        assert.equal(typeof opened.ok, 'boolean', name + ' open');
        const saved = await driver.save(ctx);
        assert.equal(typeof saved.ok, 'boolean', name + ' save');
        const ran = await driver.run(ctx, 'library.info', {});
        assert.equal(typeof ran.ok, 'boolean', name + ' run');
    }
});
