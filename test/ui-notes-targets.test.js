'use strict';
const assert=require('assert'), fs=require('fs'), path=require('path');
const pages=fs.readFileSync(path.join(__dirname,'..','server','pages.js'),'utf8');
assert.ok(pages.includes('this page names those files and links each upstream repository'), 'Attribution describes what the page actually shows');
assert.ok(!pages.includes('here they are in full'), 'Attribution no longer claims full text');
console.log('ui-notes-targets: Studio attribution copy passes');
