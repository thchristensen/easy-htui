// Opens the real dashboard in a hidden Edge or Chrome, on a throwaway copy of the
// server, and presses simulated controller buttons. Power actions are never sent.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const BUTTON = { A: 0, B: 1, X: 2, Y: 3, VIEW: 8, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
const browserPath = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
    .flatMap(exe => folders.map(folder => path.join(folder, exe)))
    .find(file => fs.existsSync(file));
const options = { skip: !browserPath && 'needs Chrome or Edge' };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const KEY_CODES = { Enter: 13, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const app = (id) => ({ id, name: id, type: 'website', url: 'https://example.com', color1: '#224466', color2: '#446688' });
const CONFIG = { categories: { One: ['a', 'b', 'c', 'd', 'e'].map(app), Two: ['x', 'y'].map(app) }, categoryStyles: {}, defaultCardsPerRow: 3 };

let dir, server, base, browser, page;
let nextId = 0, buffer = '';
const waiting = new Map();

function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
        waiting.set(++nextId, { resolve, reject });
        browser.stdio[3].write(`${JSON.stringify({ id: nextId, method, params, sessionId })}\0`);
    });
}

async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
}

async function until(expression) {
    for (let i = 0; i < 50; i++) {
        try { if (await evaluate(`Boolean(${expression})`)) return; } catch { /* page is loading */ }
        await sleep(100);
    }
    assert.fail(`Never became true: ${expression}`);
}

async function press(...names) {
    for (const name of names) {
        await evaluate(`held = [${BUTTON[name]}]; nextFrames()`);
        await evaluate('held = []; nextFrames()');
        await sleep(100); // cards can only be stepped through so fast
    }
}

async function key(name) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: KEY_CODES[name], ...(name === 'Enter' && { text: '\r' }) }, page);
}

const order = () => evaluate(`Array.from(document.querySelectorAll('[data-category="One"] .app-card'), card => card.dataset.appId).join('')`);
const savedOrder = async () => (await (await fetch(`${base}/api/config`)).json()).categories.One.map(({ id }) => id).join('');
const selected = () => evaluate(`document.querySelector('.app-card.focused')?.dataset.appId`);

before(async () => {
    if (!browserPath) return;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-htui-dashboard-'));
    for (const item of ['server.js', 'open-meteo.js', 'index.html', 'default_config.json', 'package.json', 'js', 'assets/css']) {
        fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
    }
    const port = await new Promise((resolve) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => {
            const { port: found } = probe.address();
            probe.close(() => resolve(found));
        });
    });
    base = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [path.join(dir, 'server.js')], {
        cwd: dir, stdio: 'ignore', env: { ...process.env, PORT: String(port), HOST: '', NODE_PATH: path.join(ROOT, 'node_modules') }
    });
    for (let i = 0; ; i++) {
        try { if ((await fetch(`${base}/api/status`)).ok) break; } catch { /* not up yet */ }
        if (i > 100) throw new Error('Server did not start');
        await sleep(100);
    }

    browser = spawn(browserPath, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--window-size=1280,900',
        `--user-data-dir=${path.join(dir, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    browser.stdio[4].on('data', (data) => {
        buffer += data;
        for (let end; (end = buffer.indexOf('\0')) >= 0;) {
            const { id, result, error } = JSON.parse(buffer.slice(0, end));
            buffer = buffer.slice(end + 1);
            if (!waiting.has(id)) continue;
            if (error) waiting.get(id).reject(new Error(error.message)); else waiting.get(id).resolve(result);
            waiting.delete(id);
        }
    });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    page = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await send('Page.enable', {}, page);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        var held = [], focused = true, powerCalls = [];
        // The controller is read once per frame, however long that takes
        var nextFrames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
        document.hasFocus = () => focused;
        navigator.getGamepads = () => [{ id: 'test', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i) })) }];
        const realFetch = window.fetch;
        window.fetch = async (url, init) => {
            if (url === '/api/power') { powerCalls.push(JSON.parse(init.body).action); return new Response('{}'); }
            if (url === '/api/status') return new Response('{"canExit":true}');
            return realFetch(url, init);
        };` }, page);
});

after(async () => {
    for (const child of [browser, server]) {
        if (!child || child.exitCode !== null) continue;
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill();
        await exited;
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

beforeEach(async () => {
    if (!browserPath) return;
    await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(CONFIG) });
    await send('Page.navigate', { url: 'about:blank' }, page);
    await send('Page.navigate', { url: base }, page);
    await until(`document.querySelectorAll('.app-card').length === 7 && window.app`);
    await sleep(100);
});

test('ignores the controller while another program is in front', options, async () => {
    await press('RIGHT');
    const start = await selected();
    assert.ok(start);

    await evaluate('focused = false');
    await press('RIGHT', 'MENU', 'VIEW');
    assert.equal(await selected(), start);
    assert.equal(await evaluate(`document.querySelector('#admin-panel, #form-modal')`), null);

    // A button still held on the way back doesn't count until it is let go
    await evaluate(`held = [${BUTTON.RIGHT}]; focused = true`);
    await sleep(700);
    assert.equal(await selected(), start);
    await evaluate('held = []');
    await sleep(100);
    await press('RIGHT');
    assert.notEqual(await selected(), start);
});

test('moves an app with the controller', options, async () => {
    await press('MENU', 'LEFT');
    assert.equal(await selected(), 'a');

    await press('Y', 'RIGHT', 'DOWN');
    assert.equal(await order(), 'bcdea');
    assert.equal(await savedOrder(), 'abcde');
    await press('B');
    assert.equal(await order(), 'abcde');
    assert.equal(await evaluate(`document.querySelector('#reorder-hint, .reordering')`), null);

    await press('Y', 'RIGHT', 'RIGHT', 'A');
    await sleep(300);
    assert.equal(await savedOrder(), 'bcade');
    assert.equal(await order(), 'bcade');
    assert.equal(await selected(), 'a');
    assert.equal(await evaluate(`document.getElementById('form-modal')`), null); // A only dropped it
});

test('moves an app with the keyboard', options, async () => {
    await press('MENU', 'LEFT');
    for (const name of ['m', 'ArrowRight', 'Enter']) await key(name);
    await sleep(300);
    assert.equal(await savedOrder(), 'bacde');
    assert.equal(await evaluate(`document.getElementById('form-modal')`), null);
    for (const name of ['m', 'ArrowRight', 'Escape']) await key(name);
    assert.equal(await order(), 'bacde');
});

test('power menu asks before doing anything drastic', options, async () => {
    await press('VIEW');
    assert.equal(await evaluate('document.activeElement.textContent'), 'Sleep');

    await press('DOWN', 'DOWN', 'A');
    assert.equal(await evaluate('document.activeElement.textContent'), 'Cancel');
    await press('A');
    assert.deepEqual(await evaluate('powerCalls'), []);
    assert.equal(await evaluate(`document.getElementById('confirm-modal')`), null);

    await press('B', 'VIEW', 'DOWN', 'DOWN', 'A', 'UP', 'A');
    assert.deepEqual(await evaluate('powerCalls'), ['shutdown']);
    assert.equal(await evaluate(`document.getElementById('form-modal')`), null);
});

test('Back, Home and Menu on a remote control', options, async () => {
    const adminMode = () => evaluate(`document.body.classList.contains('admin-mode')`);
    await key('ContextMenu');
    await until(`document.querySelector('.power-menu')`);
    await key('BrowserBack');
    assert.equal(await evaluate(`document.getElementById('form-modal')`), null);

    await press('MENU', 'LEFT');
    for (const name of ['m', 'ArrowRight', 'BrowserBack']) await key(name);
    assert.equal(await order(), 'abcde');
    assert.equal(await adminMode(), true);
    await key('BrowserBack');
    assert.equal(await adminMode(), false);
    // The browser goes back by itself as well, which must not leave the dashboard
    for (let i = 0; i < 3; i++) {
        await evaluate('history.back()');
        await sleep(200);
        assert.equal(await evaluate('location.origin'), base);
    }

    await evaluate(`document.getElementById('search-input').value = 'x'; window.app.handleSearch()`);
    await key('BrowserHome');
    assert.equal(await order(), 'abcde');
    assert.equal(await selected(), 'a');
});

test('OK launches the selected app once', options, async () => {
    await evaluate('window.app.launchApp = () => { window.launches = (window.launches || 0) + 1; }');
    await key('ArrowRight');
    await key('Enter');
    assert.equal(await evaluate('window.launches'), 1);
});
