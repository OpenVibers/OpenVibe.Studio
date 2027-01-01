'use strict';
const express = require('express');
const { esc } = require('./html');
const { send, isPerson } = require('./layout');
const { ADAPTERS } = require('./adapters');
const { hasBundle, hasBundleFile } = require('./bundles');
const { APPS } = require('./product');

// The page's own scripts by content (12-09, Codex: after a deploy Cloudflare and the browser kept serving the old
// drivers.js for up to the hour /js was cached, so Save to OpenVibe ran old code). The hash changes with the file, so a
// new release is a new address; app.js keeps an address with ?v= for good.
const PUBLIC_JS = require('path').join(__dirname, '..', 'public', 'js');
const versions = new Map();
function jsUrl(file) {
    if (!versions.has(file)) {
        let v = '';
        try { v = require('crypto').createHash('sha256').update(require('fs').readFileSync(require('path').join(PUBLIC_JS, file))).digest('hex').slice(0, 12); } catch { v = ''; }
        versions.set(file, v);
    }
    return `/js/${file}${versions.get(file) ? `?v=${versions.get(file)}` : ''}`;
}

function createPages({ config, sso, pics, video }) {
    const r = express.Router();
    const viewerOf = (req) => req.user || req.viewer || { kind: 'anonymous' };

    // The home is short (Opus's design pass, 11-08): one promise, two apps with three features each, three plain notes,
    // one credit line. The measured detail lives on each app's page and in the docs, not here.
    const HOME_APPS = [
        { id: 'photo', name: 'Photo', line: 'Layers, masks and retouching.', features: ['Layers and masks', 'Curves and adjustments', 'Opens PSD files'] },
        { id: 'light', name: 'Light', line: 'Your photo library and RAW developer.', features: ['RAW files', 'Develop and presets', 'A library in your browser'] },
    ];
    const appCard = (app) => '<article class="app-card"><h3>' + esc(app.name) + '</h3><p>' + esc(app.line) + '</p>' +
        '<ul class="app-features">' + app.features.map((f) => '<li>' + esc(f) + '</li>').join('') + '</ul>' +
        '<p><a class="button-primary" href="/' + esc(app.id) + '">Open ' + esc(app.name) + '</a></p></article>';

    r.get('/image-tools', (req, res) => {
        const picture = /^[2-9a-km-zA-HJ-NP-Z]{8}$/.test(String(req.query.picture || '')) ? String(req.query.picture) : '';
        send(res, { title: 'Image tools', description: 'Edit a picture with AI on OpenVibe Pics: upscale, remove the background or restyle, as a private copy; the original stays unchanged.', viewer: viewerOf(req), config, path: '/image-tools', body:
            '<h1>Edit a picture with AI</h1><p>Make an edited copy on Pics. The original stays unchanged and the new picture starts private: only you see it until you share it on Pics.</p>' +
            '<form id="image-tools"><label>Picture slug <input name="picture" required value="' + esc(picture) + '"></label>' +
            '<label>Operation <select name="operation"><option value="upscale">Upscale</option><option value="remove-background">Remove background</option><option value="restyle">Restyle</option></select></label>' +
            '<label>Style instructions <textarea name="prompt" maxlength="1000"></textarea></label><button type="submit">Make edited copy</button></form>' +
            '<p id="image-tools-status" role="status"></p><script src="/js/image-tools.js" defer></script>' });
    });
    r.get('/', (req, res) => {
        const viewer = viewerOf(req);
        const photo = APPS.find((x) => x.id === 'photo'), light = APPS.find((x) => x.id === 'light');
        const body = '<section class="hero"><div>' +
            '<h1>Edit photos right in your browser.</h1>' +
            '<p>Photo for layers and retouching. Light for your library and RAW files. Free and open source, with your files on OpenVibe.</p>' +
            '</div></section>' +
            '<section id="apps"><div class="app-grid">' + HOME_APPS.map(appCard).join('') + '</div></section>' +
            '<section id="limits"><h2>Good to know</h2><ul class="limit-list">' +
            '<li>The first open takes a few seconds while the app loads.</li>' +
            '<li>On a phone with 4 GB of memory, very large files can run out of memory.</li>' +
            '<li>It needs a connection: there is no offline mode yet. Video editing comes later.</li></ul></section>' +
            '<section id="licences"><p class="fine-print">Photo is <a href="' + esc(photo.upstream) + '" rel="noopener">PhotoCraft</a> and Light is ' +
            '<a href="' + esc(light.upstream) + '" rel="noopener">LightCraft</a>, open-source apps (' + esc(photo.licence) + ') that we build from their releases. ' +
            '<a href="/attribution">Attribution</a></p></section>';
        send(res, { title: 'Studio: edit photos in your browser', body: body, viewer: viewer, config: config, path: '/' });
    });

    /**
     * The app page, with a hand-off source when it was opened from another site. `open` is
     * { source: 'pics', id, name, label, href } or null; the browser layer reads the data-*
     * attributes and puts the bytes into the app after its frame has started.
     */
    const appPage = (adapter, viewer, open = null) => {
        const installed = hasBundle(config.bundleRoot, adapter.id);
        const src = '/apps/' + adapter.bundle.path + '/' + adapter.bundle.entry + (adapter.bundle.query || '');
        const commands = adapter.commands.map((command) =>
            '<button class="button-quiet" type="button" data-command="' + esc(command.id) + '" title="' + esc(command.description || command.title) + '">' + esc(command.title) + '</button>').join('');
        // An app that cannot hand its file to the page says how to keep it in its own words (its menu command), and shows
        // no disabled Save button (12-09, UI note #294).
        const saveNote = adapter.capabilities.save ? '' :
            (adapter.exportHow ? `To keep your picture, use ${adapter.exportHow} in the app: the file downloads to your device.`
                : 'To keep your picture, export it from the app: the file downloads to your device.');
        const sourceLine = open && open.label
            ? '<p class="fine-print app-source">From ' + (open.href ? '<a href="' + esc(open.href) + '" rel="noopener">' + esc(open.label) + '</a>' : esc(open.label)) +
              (open.name ? ' · ' + esc(open.name) : '') + '</p>'
            : '';
        // The editor opens near the top on a phone: the build and licence go below it (12-09, UI note #294).
        const head = '<section class="app-head"><div>' +
            '<h1>' + esc(adapter.title) + '</h1>' + sourceLine +
            '</div><div class="app-actions">' +
            '<button class="button-secondary" type="button" data-action="open">Open from OpenVibe</button>' +
            (adapter.capabilities.save ? '<button class="button-secondary" type="button" data-action="save">Save to OpenVibe</button>' : '') +
            // A picture opened from Pics can go back there as a new private picture that links its original (plan 222).
            (adapter.capabilities.save && open && open.source === 'pics' ? '<button class="button-secondary" type="button" data-action="save-pics">Save a copy to Pics</button>' : '') +
            (commands ? '<details class="app-more"><summary>More actions</summary><span class="app-commands">' + commands + '</span></details>' : '') +
            '</div>' +
            '<p class="app-status" data-role="status" aria-live="polite"></p>' +
            (saveNote ? '<p class="app-export">' + esc(saveNote) + '</p>' : '') +
            '</section>';
        const build = '<p class="fine-print app-build">Build ' + esc(adapter.base.tag) + ' of ' + esc(adapter.base.repository.replace('https://github.com/', '')) +
            ', built by ' + esc(adapter.base.builtBy) + '. Licence: ' + esc(adapter.base.licence) + '.</p>';
        const files = '<div class="app-files" data-role="files" hidden><h2>Your OpenVibe files</h2>' +
            '<ul data-role="file-list"></ul><p data-role="files-note" class="fine-print"></p></div>' +
            '<pre class="app-output" data-role="output" hidden></pre>';
        // An app whose toolbar needs a minimum width is laid out at it in a narrower frame, scaled down no further than its
        // controls stay usable, with a slider to move it sideways when it is still wider than the frame (#933, #2453).
        const minWidth = Number(adapter.frameMinWidth) || 0;
        const panId = 'app-pan-' + adapter.id;
        const keysId = 'app-keys-' + adapter.id;
        const frame = installed
            ? (minWidth ? '<div class="app-pan" data-role="fit-pan" hidden><label for="' + esc(panId) + '">' + esc(adapter.title) +
                  ' is wider than this screen. Slide to move it sideways.</label><input type="range" id="' + esc(panId) +
                  '" min="0" max="100" step="1" value="50" autocomplete="off"></div>' : '') +
              '<div class="app-frame-wrap"' + (minWidth ? ' data-frame-min-width="' + minWidth + '"' : '') + '><iframe class="app-frame" src="' + esc(src) + '" title="' + esc(adapter.title) +
              '" aria-describedby="' + esc(keysId) + '" allow="fullscreen; clipboard-read; clipboard-write; persistent-storage \'none\'" allowfullscreen></iframe></div>' +
              // The keys go to the app; Escape then Tab (or Shift+Tab) comes back to the page (public/js/studio.js, plan 223).
              '<p class="fine-print app-keys" id="' + esc(keysId) + '">Keys go to ' + esc(adapter.title) + '. To leave it, press Esc, then Tab.</p>'
            : '<p class="app-missing">The ' + esc(adapter.title) + ' bundle is not installed on this server yet. ' +
              'The deploy fetches it from the build artifacts by tag and checksum; a bundle is never kept in git.</p>';
        const scripts = `<script src="${jsUrl('drivers.js')}"></script><script src="${jsUrl('studio.js')}"></script>` +
            (minWidth && installed ? `<script src="${jsUrl('frame-fit.js')}"></script>` : '');
        const openAttrs = open && open.source
            ? ' data-studio-open-source="' + esc(open.source) + '" data-studio-open-id="' + esc(open.id || '') +
              '" data-studio-open-name="' + esc(open.name || '') + '"'
            : '';
        return '<section class="app-shell" data-studio-app="' + esc(adapter.id) + '" data-studio-driver="' + esc(adapter.driver) +
            '" data-studio-signed-in="' + (isPerson(viewer) ? 'true' : 'false') + '"' + openAttrs + '>' + head + files + frame + build + '</section>' + scripts;
    };

    const clock = (seconds) => {
        const n = Math.max(0, Math.round(Number(seconds) || 0));
        return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
    };
    const spoken = (seconds) => {
        const n = Math.max(0, Math.round(Number(seconds) || 0));
        return n >= 60 ? Math.floor(n / 60) + ' min' + (n % 60 ? ' ' + (n % 60) + ' s' : '') : n + ' s';
    };

    /** Studio's video tools: trim a range, take a cover frame, title it, and publish it back on Video. */
    const videoEditor = (media, source) => {
        const duration = Number(media.duration_seconds) > 0 ? Number(media.duration_seconds) : 0;
        const durationText = duration > 0 ? clock(duration) : 'the whole video';
        const preview = '<div class="app-frame-wrap"><video class="app-frame" data-studio-video controls preload="metadata" playsinline src="/api/v1/studio/media/' +
            encodeURIComponent(media.id) + '/bytes"></video></div>';
        const sourceLine = '<p class="fine-print app-source">From <a href="' + esc(source.url) + '" rel="noopener">' + esc(source.name) +
            '</a> · ' + esc(media.title) + ' · ' + esc(durationText) + '</p>';
        if (!media.can_edit) {
            return '<section class="page-intro"><h1>Trim and publish</h1>' + sourceLine + '</section>' +
                '<p class="app-status">You can watch this video here, but only its owner can edit it. <a class="ovk-btn ovk-btn--quiet" href="' +
                esc(source.url) + '" rel="noopener">Open on Video</a></p>' + preview;
        }
        if (media.status !== 'ready') {
            return '<section class="page-intro"><h1>Trim and publish</h1>' + sourceLine + '</section>' +
                '<p class="app-status">The video is still processing on OpenVibe.Video. Reload this page when it is ready. <a href="' +
                esc(source.url) + '">Open on Video</a></p>' + preview;
        }
        const form = '<form data-studio-publish data-media="' + esc(media.id) + '" data-duration="' + esc(duration) + '">' +
            '<p class="fine-print">At <span data-role="time">0:00</span> · use the player controls or the fields below.</p>' +
            '<fieldset class="app-trim"><legend>Keep a range</legend>' +
            '<label for="edit-start">Start (seconds)</label> <input id="edit-start" name="start" type="number" min="0" step="0.1" value="0"> ' +
            '<button class="ovk-btn ovk-btn--quiet" type="button" data-set-start>Set start here</button>' +
            '<label for="edit-end">End (seconds)</label> <input id="edit-end" name="end" type="number" min="0" step="0.1" value="' + esc(duration.toFixed(2)) + '"> ' +
            '<button class="ovk-btn ovk-btn--quiet" type="button" data-set-end>Set end here</button>' +
            '<p class="fine-print" data-role="range">Keeps ' + clock(0) + ' to ' + clock(duration) + ' (' + spoken(duration) + ')</p></fieldset>' +
            '<p><button class="ovk-btn ovk-btn--quiet" type="button" data-set-cover>Use this frame as the cover</button> ' +
            '<span class="fine-print" data-role="cover">Cover: not chosen yet</span></p>' +
            '<label for="edit-title">Title</label> <input id="edit-title" name="title" type="text" maxlength="120" required value="' + esc(media.title) + '">' +
            '<label for="edit-visibility">Who can see the copy</label> <select id="edit-visibility" name="visibility">' +
            '<option value="private" selected>Only you</option><option value="unlisted">Only people with the link</option><option value="public">Anyone</option></select>' +
            '<p class="fine-print">Publishing makes a new copy on OpenVibe.Video through its cuts service. The original stays as it is; the copy starts processing there.</p>' +
            '<p><button class="ovk-btn ovk-btn--primary" type="submit">Publish on Video</button> ' +
            '<a class="ovk-btn ovk-btn--quiet" href="' + esc(source.url) + '" rel="noopener">Open on Video</a></p>' +
            '<p class="app-status" data-role="status" role="status" aria-live="polite"></p></form>';
        return '<section class="page-intro"><h1>Trim and publish</h1>' + sourceLine + '</section>' +
            '<section class="app-shell" data-studio-edit-video data-studio-media="' + esc(media.id) + '">' + preview + form +
            '<script src="/js/edit-video.js" defer></script></section>';
    };

    const editFail = (res, viewer, status, title, detail) => send(res, {
        title, viewer, config, path: '/edit',
        body: '<section class="page-intro"><h1>' + esc(title) + '</h1><p>' + esc(detail) + '</p><p><a class="button-primary" href="/">Back to Studio</a></p></section>',
    }, status);
    // Sign in, then back here once: the way back carries signed=1, and a refusal after that is said on the page, never sent
    // round again (11-18: Edit in Studio went /edit → /auth/login → /edit … until nginx answered 429).
    const editSignIn = (res, req) => {
        const here = String(req.originalUrl || '/edit');
        if (req.query && req.query.signed === '1') {
            const again = here.replace(/([?&])signed=1(&|$)/, (_m, a, b) => (b ? a : '')).replace(/[?&]$/, '');
            send(res, { title: 'Studio could not open this', viewer: viewerOf(req), config, path: '/edit',
                body: '<section class="page-intro"><h1>Studio could not open this</h1><p>You are signed in, but the place it comes from did not accept that sign-in just now.</p>' +
                    '<p><a class="button-primary" href="/auth/login?next=' + esc(encodeURIComponent(again)) + '">Sign in again</a> <a class="button-secondary" href="/">Back to Studio</a></p></section>' }, 401);
            return;
        }
        res.redirect(302, '/auth/login?next=' + encodeURIComponent(here + (here.includes('?') ? '&' : '?') + 'signed=1'));
    };

    /**
     * GET /edit?media=<OpenVibe.Video id>&from=video     a recording opened from Video
     * GET /edit?pics=<Pics slug>&from=cam&app=photo|light  a picture opened from Cam or Pics
     *
     * Both are signed-in hand-offs: Studio asks the source service, with the person's own
     * Network token, whether that person may read the object. A private object of someone
     * else answers 404 exactly as a missing id does. The route then loads it into the
     * matching editor and says where it came from.
     */
    r.get('/edit', async (req, res) => {
        const viewer = viewerOf(req);
        const token = sso.extractToken(req);
        if (!isPerson(viewer) || !token) { editSignIn(res, req); return; }
        const picsSlug = String(req.query.pics || '');
        const mediaId = String(req.query.media || '');
        const from = String(req.query.from || '').slice(0, 20);
        if (picsSlug) {
            if (!/^[2-9a-km-zA-HJ-NP-Z]{8}$/.test(picsSlug)) { editFail(res, viewer, 400, 'No picture to open', 'That picture address is not one Studio can open.'); return; }
            try {
                const image = await pics.getImage(token, picsSlug);
                const appId = req.query.app === 'light' ? 'light' : 'photo';
                const adapter = ADAPTERS.find((one) => one.id === appId) || ADAPTERS[0];
                const label = from === 'cam' ? 'OpenVibe.Cam' : 'OpenVibe.Pics';
                const href = from === 'cam' ? 'https://openvibe.cam' : (image.page || 'https://openvibe.pics');
                send(res, { title: 'Edit ' + (image.name || 'a picture') + ' in Studio', viewer, config, path: '/edit',
                    body: appPage(adapter, viewer, { source: 'pics', id: picsSlug, name: image.name || picsSlug, label, href }) });
            } catch (err) {
                if (err && err.status === 404) editFail(res, viewer, 404, 'That picture is not yours to edit', 'It does not exist, or its owner has not shared it with you.');
                else if (err && err.status === 401) editSignIn(res, req);
                else editFail(res, viewer, 502, 'The picture could not be opened', 'OpenVibe.Pics did not answer just now. Try again in a minute.');
            }
            return;
        }
        if (!mediaId) { editFail(res, viewer, 400, 'Nothing to open', 'Open a video with /edit?media=<id> or a picture with /edit?pics=<slug>.'); return; }
        if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(mediaId)) { editFail(res, viewer, 400, 'No video to open', 'That video address is not one Studio can open.'); return; }
        try {
            const data = await video.getMedia(token, mediaId);
            send(res, { title: 'Edit ' + (data.media.title || 'a video') + ' in Studio', viewer, config, path: '/edit',
                body: videoEditor(data.media, data.source) });
        } catch (err) {
            if (err && err.status === 404) editFail(res, viewer, 404, 'That video is not yours to edit', 'It does not exist, or its owner has not shared it with you.');
            else if (err && err.status === 401) editSignIn(res, req);
            else editFail(res, viewer, 502, 'The video could not be opened', 'OpenVibe.Video did not answer just now. Try again in a minute.');
        }
    });

    r.get('/:app(photo|light)', (req, res) => {
        const adapter = ADAPTERS.find((one) => one.id === req.params.app);
        if (!adapter) {
            send(res, {
                title: 'No such app',
                body: '<section class="page-intro"><h1>No such app</h1><p><a href="/">Back to Studio</a></p></section>',
                viewer: viewerOf(req), config: config, path: '/',
            }, 404);
            return;
        }
        const viewer = viewerOf(req);
        send(res, { title: adapter.title + ' in Studio', description: adapter.id === 'photo' ? 'PhotoCraft in Studio: layers and masks, curves and adjustments, and PSD files — edit photos in your browser.' : 'LightCraft in Studio: develop RAW files with presets, and keep your photo library in your browser.', body: appPage(adapter, viewer), viewer: viewer, config: config, path: '/' + adapter.id });
    });

    r.get('/attribution', (req, res) => {
        // Each licence file opens from the build this server runs, or says it is not here (#1496: the page named files
        // nobody could find, and one LightCraft never had). Checked on every request: a deploy may add or swap a bundle.
        const fileItem = (adapter, name) => hasBundleFile(config.bundleRoot, adapter.bundle.path, name)
            ? '<li><a href="/apps/' + esc(adapter.bundle.path) + '/' + esc(encodeURIComponent(name)) + '">' + esc(name) + '</a></li>'
            : '<li>' + esc(name) + ' <span class="fine-print">(not on this server)</span></li>';
        const rows = ADAPTERS.map((adapter) => '<li><strong>' + esc(adapter.base.name) + '</strong> — ' + esc(adapter.base.licence) +
            '. Built by ' + esc(adapter.base.builtBy) + ' from <a href="' + esc(adapter.base.repository) + '" rel="noopener">' + esc(adapter.base.repository) +
            '</a> at tag ' + esc(adapter.base.tag) + '. ' +
            (hasBundle(config.bundleRoot, adapter.id) ? 'Licence files kept with the build:' : 'The build is not installed on this server yet; the upstream repository above has its licence. Files the build keeps:') +
            '<ul class="licence-files">' + adapter.base.licenceFiles.map((name) => fileItem(adapter, name)).join('') + '</ul></li>').join('');
        const body = '<section class="page-intro"><h1>Attribution</h1>' +
            '<p>Studio hosts builds of open-source projects. Each one keeps its own licence and attribution files with the build; this page names those files and links each upstream repository. A file this server has opens from its link.</p></section>' +
            '<ul class="limit-list">' + rows + '</ul>' +
            '<p class="fine-print">OpenVibe.Studio is MIT licensed. The apps are the work of their own authors and are used under their own terms; ' +
            'OpenVibe.Studio hosts a build of them and is not otherwise connected to the upstream projects.</p>';
        send(res, { title: 'Attribution', description: 'Attribution: the open-source projects Studio hosts, their licences, upstream repositories and the licence files kept with each build.', body: body, viewer: viewerOf(req), config: config, path: '/attribution' });
    });

    // Anything else (12-09, the error-page walk, UI note #354: Express's bare "Cannot GET /…", no bar, no footer, a
    // 980 px layout on a phone): a browser gets the network's not-found card in the Studio page; the API and other
    // clients a JSON 404. Never indexed.
    r.use((req, res) => {
        res.status(404);
        if (!/\btext\/html\b/.test(req.get('accept') || '') || req.path.startsWith('/api/')) return res.json({ error: 'not_found' });
        const body = require('openvibe-shared/kit').gone({ title: 'Page not found', text: 'There is nothing at this address. It may have moved, or the link has a typo.',
            actions: [{ href: '/', label: 'Studio home' }, { href: '/photo', label: 'Open Photo' }, { href: '/light', label: 'Open Light' }] });
        return send(res, { title: 'Page not found', body, viewer: viewerOf(req), config, path: req.path, robots: 'noindex, follow' }, 404);
    });
    return r;
}

module.exports = { createPages };
