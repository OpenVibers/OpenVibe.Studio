'use strict';
const { assertAdapter } = require('./contract');

/**
 * PhotoCraft. The web build has no scriptable API of its own: files are opened by dropping them
 * on the app, and there is no export the page can ask for. Both limits are shown in the app, not
 * hidden.
 */
const adapter = {
    id: 'photo',
    title: 'PhotoCraft',
    base: {
        name: 'PhotoCraft',
        repository: 'https://github.com/storytold/photocraft',
        tag: 'v0.21.0',
        licence: 'MIT OR Apache-2.0',
        licenceFiles: ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE', 'ATTRIBUTION.md'],
        upstream: 'https://github.com/storytold/photocraft',
        builtBy: 'our CI (Rust stable, wasm32-unknown-unknown, Trunk 0.21.14)',
    },
    bundle: { path: 'photo', entry: 'index.html', query: '' },
    driver: 'photocraft',
    capabilities: { open: true, save: false, commands: false },
    commands: [],
    // The app's own way to keep a picture, named on the page since Save to OpenVibe cannot reach it (PhotoCraft's
    // docs/user/guides/export-an-image.md; 12-09, UI note #294).
    exportHow: 'File › Export › Export As…, or File › Export › Quick Export as PNG',
};

module.exports = assertAdapter(adapter);
