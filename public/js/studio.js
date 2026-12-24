'use strict';
/*
 * The layer around an app: the OpenVibe files a person owns, the way into the app, the way back
 * out, and the app's own commands. It talks to the app only through the driver, so the app can
 * be swapped without changing this file.
 */
(function () {
    const root = document.querySelector('[data-studio-app]');
    if (!root) return;
    const appId = root.getAttribute('data-studio-app');
    const driverName = root.getAttribute('data-studio-driver');
    const signedIn = root.getAttribute('data-studio-signed-in') === 'true';
    const drivers = window.StudioDrivers || {};
    const factory = drivers[driverName];
    if (!factory) return;
    const driver = factory();
    const statusEl = root.querySelector('[data-role="status"]');
    const outputEl = root.querySelector('[data-role="output"]');
    const filesEl = root.querySelector('[data-role="files"]');
    const fileListEl = root.querySelector('[data-role="file-list"]');
    const filesNoteEl = root.querySelector('[data-role="files-note"]');
    const iframe = root.querySelector('iframe');

    let pendingSave = null;
    let pendingResponse = null;

    function say(text) {
        if (statusEl) statusEl.textContent = text || '';
    }

    function show(value) {
        if (!outputEl) return;
        if (!value) {
            outputEl.hidden = true;
            outputEl.textContent = '';
            return;
        }
        outputEl.hidden = false;
        outputEl.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    }

    function nextSave(timeout) {
        return new Promise((resolve) => {
            pendingSave = resolve;
            window.setTimeout(() => {
                if (pendingSave === resolve) {
                    pendingSave = null;
                    resolve(null);
                }
            }, timeout || 20000);
        });
    }

    function nextResponse(timeout) {
        return new Promise((resolve) => {
            pendingResponse = resolve;
            window.setTimeout(() => {
                if (pendingResponse === resolve) {
                    pendingResponse = null;
                    resolve(null);
                }
            }, timeout || 20000);
        });
    }

    const ctx = {
        origin: window.location.origin,
        iframe: iframe,
        window: iframe ? iframe.contentWindow : null,
        nextSave: nextSave,
        nextResponse: nextResponse,
        say: say,   // a driver that needs the person's hand says what to do (PhotoCraft's export)
    };

    window.addEventListener('message', (event) => {
        if (!iframe || event.source !== iframe.contentWindow) return;
        const data = event.data || {};
        if (data.type === 'lightcraft:save') {
            const file = { name: data.name || 'export', bytes: data.bytes instanceof ArrayBuffer ? new Uint8Array(data.bytes) : new Uint8Array(data.bytes || []) };
            if (pendingSave) {
                const resolve = pendingSave;
                pendingSave = null;
                resolve({ ok: true, file: file });
            }
            return;
        }
        if (data.type === 'lightcraft:response') {
            const answer = { ok: data.ok !== false, value: data.value };
            if (pendingSave) {
                const resolve = pendingSave;
                pendingSave = null;
                resolve({ ok: answer.ok, detail: answer.value });
                return;
            }
            if (pendingResponse) {
                const resolve = pendingResponse;
                pendingResponse = null;
                resolve(answer);
            }
            return;
        }
        if (data.type === 'lightcraft:failed') {
            say('The app could not start: ' + (data.error || 'no reason given'));
        }
    });

    function addFileItem(list, label, note, onOpen) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button-quiet';
        button.textContent = 'Open';
        button.addEventListener('click', onOpen);
        const name = document.createElement('span');
        name.className = 'file-name';
        name.textContent = label;
        item.appendChild(name);
        if (note) {
            const meta = document.createElement('small');
            meta.textContent = note;
            item.appendChild(meta);
        }
        item.appendChild(button);
        list.appendChild(item);
    }

    async function openBytes(source, id, name) {
        say('Opening ' + name + '…');
        const res = await fetch('/api/v1/studio/files/' + encodeURIComponent(source) + '/' + encodeURIComponent(id) + '/bytes', { credentials: 'same-origin' });
        if (!res.ok) {
            const problem = await res.json().catch(() => ({}));
            say(problem.detail || problem.title || 'That file could not be opened.');
            return;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        const result = await driver.open(ctx, { name: name, type: res.headers.get('content-type') || 'application/octet-stream', bytes: bytes });
        say(result.detail || (result.ok ? 'Opened.' : 'The app did not take the file.'));
    }

    async function loadFiles() {
        if (filesEl) filesEl.hidden = false;
        if (fileListEl) fileListEl.textContent = '';
        say('Looking up your OpenVibe files…');
        const res = await fetch('/api/v1/studio/files', { credentials: 'same-origin' });
        if (res.status === 401) {
            say('Sign in to open files from OpenVibe.');
            if (filesNoteEl) {
                filesNoteEl.textContent = '';
                const link = document.createElement('a');
                link.href = '/auth/login?next=' + encodeURIComponent(window.location.pathname);
                link.textContent = 'Sign in with OpenVibe';
                filesNoteEl.appendChild(link);
            }
            return;
        }
        if (!res.ok) {
            say('Your OpenVibe files could not be read just now.');
            return;
        }
        const data = await res.json();
        const problems = Array.isArray(data.problems) ? data.problems : [];
        if (fileListEl) {
            for (const file of (data.download && data.download.files) || []) {
                addFileItem(fileListEl, file.name || file.id, file.content_type || '', () => openBytes('download', file.id, file.name || file.id));
            }
            for (const image of (data.pics && data.pics.images) || []) {
                addFileItem(fileListEl, image.name || image.slug || image.id, 'OpenVibe.Pics', () => openBytes('pics', image.slug || image.id, image.name || image.slug || image.id));
            }
            if (!fileListEl.childNodes.length) {
                const empty = document.createElement('li');
                empty.textContent = 'No files found in your OpenVibe drive.';
                fileListEl.appendChild(empty);
            }
        }
        if (filesNoteEl) {
            filesNoteEl.textContent = problems.length
                ? problems.map((one) => one.source + ': ' + (one.detail || one.code)).join(' · ')
                : 'Files come from OpenVibe.Download and OpenVibe.Pics.';
        }
        say('Your OpenVibe files are listed below.');
    }

    async function saveToOpenVibe() {
        if (!signedIn) {
            say('Sign in to save to OpenVibe.');
            return;
        }
        say('Asking the app for the file…');
        const result = await driver.save(ctx);
        if (!result.ok || !result.file) {
            say(result.detail || 'There was nothing to save.');
            return;
        }
        const res = await fetch('/api/v1/studio/save', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': result.file.contentType || 'application/octet-stream', 'x-file-name': result.file.name || 'export' },
            body: result.file.bytes,
        });
        if (!res.ok) {
            const problem = await res.json().catch(() => ({}));
            say(problem.detail || problem.title || 'The file could not be saved to OpenVibe.');
            return;
        }
        say('Saved ' + (result.file.name || 'the file') + ' to your OpenVibe drive.');
    }

    // A picture opened from Pics goes back there as a new private picture that links its original; Studio's server asks
    // Pics again, with this person's token, whether they may still read the original.
    async function saveCopyToPics(slug) {
        if (!signedIn) {
            say('Sign in to save to Pics.');
            return;
        }
        say('Asking the app for the picture…');
        const result = await driver.save(ctx);
        if (!result.ok || !result.file) {
            say(result.detail || 'There was nothing to save.');
            return;
        }
        say('Saving a copy to Pics…');
        const res = await fetch('/api/v1/studio/pics/' + encodeURIComponent(slug) + '/copy', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/octet-stream' },
            body: result.file.bytes,
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) {
            say(out.detail || out.title || 'The copy could not be saved to Pics.');
            return;
        }
        const problem = (out.problem && out.problem.detail) || '';
        say(out.duplicate ? (out.cited ? 'This copy is already on Pics. It links the original.' : (problem || 'You already have this exact picture on Pics. Nothing new was saved.'))
            : (out.cited ? 'Saved a private copy on Pics. It links the original.' : 'Saved a private copy on Pics. ' + ((out.problem && out.problem.detail) || '')));
        const page = out.picture && out.picture.page;
        if (statusEl && typeof page === 'string' && /^https:\/\/[^/]+\/i\/[2-9a-km-zA-HJ-NP-Z]{8}$/.test(page)) {
            const link = document.createElement('a');
            link.href = page;
            link.rel = 'noopener';
            link.textContent = 'Open it on Pics';
            statusEl.appendChild(document.createTextNode(' '));
            statusEl.appendChild(link);
        }
    }

    // One save at a time: a second press while the first waits for the app or the upload does nothing (it would save twice).
    let saving = false;
    async function once(job) {
        if (saving) return;
        saving = true;
        const buttons = root.querySelectorAll('[data-action="save"], [data-action="save-pics"]');
        buttons.forEach((one) => { one.disabled = true; });
        try { await job(); } finally {
            saving = false;
            buttons.forEach((one) => { one.disabled = false; });
        }
    }

    root.addEventListener('click', async (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        const action = button.getAttribute('data-action');
        if (action === 'open') {
            event.preventDefault();
            await loadFiles();
            return;
        }
        if (action === 'save') {
            event.preventDefault();
            await once(saveToOpenVibe);
            return;
        }
        if (action === 'save-pics') {
            event.preventDefault();
            const slug = root.getAttribute('data-studio-open-source') === 'pics' ? root.getAttribute('data-studio-open-id') : '';
            if (slug) await once(() => saveCopyToPics(slug));
            return;
        }
        const command = button.getAttribute('data-command');
        if (command) {
            event.preventDefault();
            say('Running ' + command + '…');
            const result = await driver.run(ctx, command, {});
            say(result.detail || 'Done.');
            show(result.ok ? result.value : null);
        }
    });

    // A hand-off from Cam/Pics/Video: the page says which object to open; the bytes come through
    // Studio's own API, which asks the source service whether this person may read it.
    const openSource = root.getAttribute('data-studio-open-source');
    const openId = root.getAttribute('data-studio-open-id');
    const openName = root.getAttribute('data-studio-open-name');
    if (openSource && openId) {
        const start = () => openBytes(openSource, openId, openName || 'the file');
        if (!iframe) start();
        else if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') window.setTimeout(start, 1000);
        else iframe.addEventListener('load', () => window.setTimeout(start, 1000), { once: true });
    }

    say(appId + ' is ready.');
})();

/* Task 179: a cross-origin editor iframe takes focus inside its own document, where :focus-within is not reliable. The parent still sees its own blur and the iframe as activeElement, so mark the wrapper there. */
(function () {
  document.querySelectorAll('.app-frame-wrap').forEach(function (wrap) {
    var frame = wrap.querySelector('iframe.app-frame');
    if (!frame) return;
    function sync() { wrap.classList.toggle('is-frame-focused', document.activeElement === frame); }
    frame.addEventListener('focus', function () { setTimeout(sync, 0); });
    frame.addEventListener('blur', function () { setTimeout(sync, 0); });
    window.addEventListener('blur', function () { setTimeout(sync, 0); });
    window.addEventListener('focus', sync);
    sync();
  });
})();
