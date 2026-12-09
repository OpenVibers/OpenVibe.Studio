'use strict';
/*
 * The browser side of the adapters: one driver per app, all with the same contract
 * (open(file), save(), run(command, params)). A driver only talks to the app inside the frame;
 * everything around it - the navbar, the sign-in, the OpenVibe files - is the same for every app,
 * so a base can be swapped without touching the page.
 */
(function (root, factory) {
    const drivers = factory();
    if (typeof module === 'object' && module.exports) module.exports = drivers;
    else root.StudioDrivers = drivers;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    /**
     * The next file the app downloads (a click on an <a download> with a blob: address), kept instead of downloaded.
     * The blob is noted as the app makes its address (URL.createObjectURL, wrapped only while waiting): Studio's CSP has
     * no blob: in connect-src, so the address cannot be fetched back.
     */
    function catchExport(win, timeout) {
        return new Promise((resolve) => {
            let done = false;
            let timer = null;
            const blobs = new Map();
            const URLs = win.URL;
            const make = URLs && typeof URLs.createObjectURL === 'function' ? URLs.createObjectURL : null;
            if (make) {
                URLs.createObjectURL = function (obj) {
                    const url = make.call(URLs, obj);
                    if (obj && typeof obj.arrayBuffer === 'function') blobs.set(String(url), obj);
                    return url;
                };
            }
            function finish(value) {
                if (done) return;
                done = true;
                win.document.removeEventListener('click', onClick, true);
                if (make) URLs.createObjectURL = make;
                clearTimeout(timer);
                resolve(value);
            }
            function onClick(event) {
                const a = event.target && typeof event.target.closest === 'function' ? event.target.closest('a[download]') : null;
                const href = a ? String(a.href || '') : '';
                const blob = blobs.get(href);
                if (!blob) return;   // not the app's export: the click goes on as it would
                event.preventDefault();   // to the person's OpenVibe drive, not the browser's downloads
                const name = a.getAttribute('download') || 'photocraft.png';
                blob.arrayBuffer()
                    .then((buf) => finish({ name: name, contentType: blob.type || 'application/octet-stream', bytes: new Uint8Array(buf) }))
                    .catch(() => finish(null));
            }
            win.document.addEventListener('click', onClick, true);
            timer = setTimeout(() => finish(null), timeout);
        });
    }

    // PhotoCraft's canvas, once the app has drawn it (it starts a moment after the frame loads).
    function appCanvas(win, waitMs) {
        return new Promise((resolve) => {
            const started = Date.now();
            (function look() {
                const canvas = typeof win.document.querySelector === 'function' ? win.document.querySelector('canvas') : null;
                const rect = canvas && typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
                if (canvas && rect && rect.width > 0 && rect.height > 0) return resolve({ canvas: canvas, rect: rect });
                if (Date.now() - started >= waitMs) return resolve(null);
                setTimeout(look, 200);
            })();
        });
    }

    function photocraft() {
        return {
            id: 'photocraft',
            async open(ctx, file) {
                const win = ctx.window;
                if (!win || !win.document) {
                    return { ok: false, code: 'photo.frame.missing', detail: 'The PhotoCraft frame is not ready yet.' };
                }
                // eframe (0.37) listens for drops on the app's canvas, not the document: a drop fired on the document
                // never reached it, and the picture stayed on the welcome screen (Codex 12-09). The drop lands at the
                // canvas's top-left corner, the menu bar, where PhotoCraft opens a file as its own picture (on an open
                // document's canvas it would place it as a layer: web.rs listen_drag, v0.21.0).
                const found = await appCanvas(win, ctx.canvasWaitMs || 20000);
                if (!found) {
                    return { ok: false, code: 'photo.canvas.missing', detail: 'PhotoCraft has not finished starting. Wait a moment, then press Open again.' };
                }
                const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
                const transfer = new win.DataTransfer();
                transfer.items.add(new win.File([bytes], file.name || 'photo.jpg', { type: file.type || 'application/octet-stream' }));
                const init = { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: found.rect.left + 4, clientY: found.rect.top + 4 };
                const fire = (type) => found.canvas.dispatchEvent(new win.DragEvent(type, init));
                fire('dragenter');
                fire('dragover');
                fire('drop');
                return { ok: true, detail: 'Opened ' + (file.name || 'the file') + ' in PhotoCraft.' };
            },
            // PhotoCraft's browser build has no export a page can ask for, but its own export (File › Export) hands the
            // file to the browser as a click on a hidden <a download href="blob:…"> (apps/photocraft-web/src/web.rs
            // download(), v0.21.0). The frame is ours (same origin), so Save to OpenVibe asks the person to export and
            // catches that click: the file goes to their OpenVibe drive instead of the browser's downloads (12-09 walk).
            async save(ctx) {
                const win = ctx.window;
                if (!win || !win.document || typeof win.document.addEventListener !== 'function') {
                    return { ok: false, code: 'photo.frame.missing', detail: 'The PhotoCraft frame is not ready yet.' };
                }
                if (typeof ctx.say === 'function') {
                    ctx.say('In PhotoCraft, choose File › Export › Quick Export as PNG (or Export As…). Studio keeps the file for your OpenVibe drive.');
                }
                const file = await catchExport(win, ctx.exportWaitMs || 120000);
                if (!file) {
                    return { ok: false, code: 'photo.save.timeout', detail: 'Nothing was exported in two minutes. Press Save to OpenVibe, then choose File › Export in PhotoCraft.' };
                }
                return { ok: true, detail: 'PhotoCraft exported ' + file.name + '.', file: file };
            },
            async run() {
                return { ok: false, code: 'photo.commands.unsupported', detail: "PhotoCraft's browser build has no scriptable commands." };
            },
        };
    }

    function lightcraft() {
        return {
            id: 'lightcraft',
            async open(ctx, file) {
                const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
                ctx.window.postMessage({ type: 'lightcraft:open', name: file.name || 'photo.jpg', bytes: bytes }, ctx.origin);
                return { ok: true, detail: 'Sent ' + (file.name || 'the file') + ' to LightCraft.' };
            },
            async save(ctx) {
                ctx.window.postMessage({ type: 'lightcraft:cmd', id: 'app.export', params: '{}' }, ctx.origin);
                const handed = await ctx.nextSave(20000);
                if (!handed) {
                    return { ok: false, code: 'light.save.timeout', detail: 'LightCraft did not hand over a file within 20 seconds.' };
                }
                if (handed.ok === false) {
                    return { ok: false, code: 'light.export.failed', detail: String(handed.detail || 'LightCraft could not export that file.') };
                }
                return { ok: true, detail: 'LightCraft handed over ' + handed.file.name + '.', file: handed.file };
            },
            async run(ctx, commandId, params) {
                ctx.window.postMessage({ type: 'lightcraft:cmd', id: commandId, params: JSON.stringify(params || {}) }, ctx.origin);
                const value = await ctx.nextResponse(20000);
                if (!value) {
                    return { ok: false, code: 'light.command.timeout', detail: 'LightCraft did not answer ' + commandId + ' within 20 seconds.' };
                }
                if (value.ok === false) {
                    return { ok: false, code: 'light.command.failed', detail: String(value.value || 'the command failed') };
                }
                return { ok: true, detail: commandId + ' answered.', value: value.value };
            },
        };
    }

    return { photocraft: photocraft, lightcraft: lightcraft };
});
