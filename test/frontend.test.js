// Catches calls to methods that don't exist, which otherwise only fail when
// someone clicks the button
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// "this" is a page element inside some event handlers
const DOM_METHODS = new Set(['closest']);
const JS_DIR = path.join(__dirname, '..', 'js');
const read = (file) => fs.readFileSync(path.join(JS_DIR, file), 'utf8');
const sources = {
    app: read('app.js'),
    admin: read('modules/admin.js'),
    navigation: read('modules/navigation.js'),
    weather: read('modules/weather.js'),
    power: read('modules/power.js')
};
const methods = Object.fromEntries(Object.entries(sources).map(([name, source]) => [
    name, new Set([...source.matchAll(/^ {0,4}(?:async )?(\w+)\([^\n]*\) \{\r?$/gm)].map(match => match[1]))
]));

test('every method that is called exists', () => {
    const missing = [];
    const check = (from, owner, method) => {
        if (!methods[owner].has(method)) missing.push(`${from}.js calls ${owner}.${method}()`);
    };
    for (const [name, source] of Object.entries(sources)) {
        for (const [, method] of source.matchAll(/\bthis\.(\w+)\(/g)) {
            if (!DOM_METHODS.has(method)) check(name, name, method);
        }
        for (const [, method] of source.matchAll(/\bthis\.app\.(\w+)\(/g)) check(name, 'app', method);
        for (const [, owner, method] of source.matchAll(/\b(?:this|this\.app|window\.app)\.(admin|navigation|weather|power)\.(\w+)\(/g)) {
            check(name, owner, method);
        }
    }
    assert.deepEqual(missing, []);
});
