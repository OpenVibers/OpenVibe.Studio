'use strict';
// Studio's primary button takes the theme's strong accent and the ink made to go with it (12-16, Studio notes 828, 829,
// 1044…: white on the light teal accent read 1.86:1). Checked on the live page in default, Abyss and Sakura Night, dark
// and light: contrast clean in all six.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'studio.css'), 'utf8');
assert.match(css, /\.button-primary \{ background: var\(--accent-strong, var\(--accent\)\); color: var\(--on-accent-strong, #fff\) !important; \}/);
assert.doesNotMatch(css, /\.button-primary \{ background: var\(--accent\); color: white/);
console.log('primary-button-ink: the strong accent and its own ink');
