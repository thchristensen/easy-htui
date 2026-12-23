// Loads the real extension into a hidden Edge or Chrome and presses simulated
// controller buttons. Skipped when neither browser is installed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const EXTENSION_DIR = path.join(__dirname, '..', 'kiosk-extension');
const EXTENSION_NAME = 'Easy HTUI Controller Support';
const BUTTON = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, VIEW: 8, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
const wanted = (process.env.EASYHTUI_BROWSER || '').toLowerCase();
const browserPath = [['edge', 'Microsoft/Edge/Application/msedge.exe'], ['chrome', 'Google/Chrome/Application/chrome.exe']]
    .filter(([name]) => !wanted || name === wanted)
    .flatMap(([, exe]) => folders.map(folder => path.join(folder, exe)))
    .find(file => fs.existsSync(file));
const options = { skip: !browserPath && 'needs Chrome or Edge' };

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// One minute of silence, which a <video> element plays like any other file
function silentWav() {
    const samples = 8000 * 60;
    const wav = Buffer.alloc(44 + samples, 128);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34);
    wav.write('data', 36); wav.writeUInt32LE(samples, 40);
    return wav;
}
const WAV = silentWav();
const PLAYER = '<div id="player" style="position:relative;width:400px;height:225px;transform:scale(1)"><video src="/a.wav" style="width:400px;height:225px"></video></div>';
const PAGES = {
    '/dashboard': '<meta name="application-name" content="Easy HTUI"><title>dashboard</title>dashboard',
    '/start': '<title>start</title>start',
    '/links': `<title>links</title><style>a,button{position:absolute;width:150px;height:60px}</style>
        <a id="one" href="/one" style="left:20px;top:20px">1</a><a id="two" href="/two" style="left:220px;top:20px">2</a>
        <a id="three" href="/three" target="_blank" style="left:20px;top:120px">3</a>
        <button id="hidden" style="left:220px;top:120px;visibility:hidden">h</button>
        <button id="covered" style="left:420px;top:20px">c</button><div style="position:absolute;left:410px;top:10px;width:180px;height:90px;background:red"></div>
        <div id="shadow" style="position:absolute;left:20px;top:220px"></div>
        <div id="far" style="position:absolute;top:1500px;height:900px">far</div>
        <script>let over; addEventListener('mousemove', event => { over = event.target.id });
        document.getElementById('shadow').attachShadow({mode:'open'}).innerHTML='<button id="inner" style="width:150px;height:60px">s</button>'</script>`,
    '/video': `<title>video</title>${PLAYER}`,
    '/form': `<title>form</title><style>input,a{display:block;width:200px;height:40px;margin:10px}</style>
        <a id="above" href="/one">1</a><input id="text"><input id="slider" type="range" min="0" max="10" value="5"><a id="below" href="/two">2</a>`,
    '/big': '<title>big</title><style>body{margin:0}video{width:100vw;height:100vh;display:block}#bar{position:fixed;left:20px;bottom:20px;width:120px;height:40px}</style><video src="/a.wav"></video><button id="bar" onclick="document.title=\'pressed\'">b</button>',
    '/embed': '<title>embed</title><a href="/one" style="display:block;width:200px;height:40px">top</a><div style="overflow:hidden;transform:scale(1)"><iframe id="frame" style="width:420px;height:300px" allow="gamepad"></iframe></div><script>frame.src=`http://localhost:${location.port}/embedded`</script>',
    '/embedded': `<title>embedded</title>${PLAYER}<button id="in" style="width:120px;height:40px" onclick="document.title='clicked'">b</button>`
};

let site, base, browser, profile, page;
let nextId = 0, buffer = '';
let padsHidden = false; // whether new pages start without seeing a controller
const waiting = new Map();
const contexts = []; // the extension's own script context in each frame

function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
        waiting.set(++nextId, { resolve, reject });
        browser.stdio[3].write(`${JSON.stringify({ id: nextId, method, params, sessionId })}\0`);
    });
}

function onMessage({ id, result, error, method, params, sessionId }) {
    if (id) {
        const { resolve, reject } = waiting.get(id);
        waiting.delete(id);
        if (error) reject(new Error(error.message)); else resolve(result);
    } else if (method === 'Runtime.executionContextCreated' && params.context.name === EXTENSION_NAME) {
        contexts.push({ sessionId, contextId: params.context.id });
        const stub = padsHidden
            ? send('Runtime.evaluate', { contextId: params.context.id, expression: 'navigator.getGamepads = () => []' }, sessionId)
            : setPads(sessionId, params.context.id, []);
        stub.catch(() => {});
    } else if (method === 'Runtime.executionContextsCleared') {
        for (let i = contexts.length - 1; i >= 0; i--) if (contexts[i].sessionId === sessionId) contexts.splice(i, 1);
    } else if (method === 'Runtime.executionContextDestroyed') {
        const index = contexts.findIndex(context => context.sessionId === sessionId && context.contextId === params.executionContextId);
        if (index !== -1) contexts.splice(index, 1);
    } else if (method === 'Target.attachedToTarget') {
        // Embedded pages from other sites are separate targets
        send('Runtime.enable', {}, params.sessionId).catch(() => {});
    }
}

const setPads = (sessionId, contextId, held, axes = [0, 0, 0, 0]) => send('Runtime.evaluate', {
    contextId,
    expression: `navigator.getGamepads = () => [{ axes: ${JSON.stringify(axes)}, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: ${JSON.stringify(held)}.includes(i) })) }]`
}, sessionId);
const setAll = (held, axes) => Promise.all(contexts.map(({ sessionId, contextId }) => setPads(sessionId, contextId, held, axes).catch(() => {})));

async function press(names, ms = 80) {
    await setAll([].concat(names).map(name => BUTTON[name]));
    await sleep(ms);
    await setAll([]);
    await sleep(120);
}

const KEY_CODES = { Enter: 13, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, BrowserBack: 166, BrowserHome: 172, ContextMenu: 93 };
async function key(...names) {
    for (const name of names) {
        for (const type of ['keyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', {
                type, key: name, code: name, windowsVirtualKeyCode: KEY_CODES[name] || name.toUpperCase().charCodeAt(0),
                ...(type === 'keyDown' && name === 'Enter' && { text: '\r' }), ...(type === 'keyDown' && name.length === 1 && { text: name })
            }, page);
        }
        await sleep(150);
    }
}

async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
}

async function until(expression, description) {
    for (let i = 0; i < 50; i++) {
        try { if (await evaluate(expression)) return; } catch { /* page is changing */ }
        await sleep(100);
    }
    assert.fail(`${description}: ${expression} (at ${await evaluate('location.href')}, focused ${await evaluate('document.activeElement?.id')})`);
}

async function open(url) {
    await send('Page.navigate', { url: base + url }, page);
    await until(`location.pathname === '${url}' && document.readyState === 'complete'`, 'page load');
    await sleep(900); // the extension looks for controllers twice a second
}

const focused = () => evaluate('(document.activeElement.shadowRoot?.activeElement || document.activeElement).id');

before(async () => {
    if (!browserPath) return;
    site = http.createServer((req, res) => {
        if (req.url === '/a.wav') {
            const [, from, to] = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '') || [];
            const start = Number(from) || 0;
            const end = to ? Number(to) : WAV.length - 1;
            res.writeHead(from ? 206 : 200, {
                'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
                ...(from && { 'Content-Range': `bytes ${start}-${end}/${WAV.length}` })
            });
            return res.end(WAV.subarray(start, end + 1));
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<!DOCTYPE html>${PAGES[req.url] || `<title>${req.url}</title>${req.url}`}`);
    });
    await new Promise(resolve => site.listen(0, resolve));
    base = `http://127.0.0.1:${site.address().port}`;

    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-htui-browser-'));
    browser = spawn(browserPath, [
        '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
        '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720', `--user-data-dir=${profile}`, 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    browser.stdio[4].on('data', (data) => {
        buffer += data;
        for (let end; (end = buffer.indexOf('\0')) >= 0;) {
            const message = JSON.parse(buffer.slice(0, end));
            buffer = buffer.slice(end + 1);
            onMessage(message);
        }
    });

    await send('Extensions.loadUnpacked', { path: EXTENSION_DIR });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, page);
    await send('Runtime.enable', {}, page);
    await send('Page.bringToFront', {}, page);
});

after(async () => {
    if (browser && browser.exitCode === null) {
        const exited = new Promise(resolve => browser.once('exit', resolve));
        send('Browser.close').catch(() => {});
        await Promise.race([exited, sleep(5000)]);
        browser.kill();
    }
    site?.closeAllConnections();
    site?.close();
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('D-pad moves between visible links, including inside components', options, async () => {
    await open('/links');
    await press('DOWN');
    assert.equal(await focused(), 'one');
    await press('RIGHT');
    assert.equal(await focused(), 'two');
    await press('RIGHT');
    assert.equal(await focused(), 'two', 'skips a covered button');
    await press('LEFT');
    await press('DOWN');
    assert.equal(await focused(), 'three');
    await press('DOWN');
    assert.equal(await focused(), 'inner');
    await press('DOWN');
    assert.ok(await evaluate('scrollY') > 0, 'scrolls when there is nothing further down');
});

test('A opens links in the same window and B goes back', options, async () => {
    await open('/links');
    await press('DOWN');
    await press('DOWN');
    assert.equal(await focused(), 'three');
    await press('A');
    await until("location.pathname === '/three'", 'opens a new-window link here');
    await sleep(900);
    await press('B');
    await until("location.pathname === '/links'", 'goes back');
});

// Browsers hide the controller from a new page until a button is pressed
test('the first press on a page counts, but one held from the last page does not', options, async () => {
    padsHidden = true;
    await open('/links');
    padsHidden = false;
    await sleep(300); // past the first second of the page
    await press('DOWN', 800); // long enough to be noticed, and it also repeats
    assert.notEqual(await focused(), '', 'first press counts');

    await open('/links');
    await press('DOWN');
    await press('A', 60);
    await until("location.pathname === '/one' && document.readyState === 'complete'", 'opens the link');
    await setAll([BUTTON.B]); // straight away, as if still held
    await sleep(700);
    await setAll([]);
    assert.equal(await evaluate('location.pathname'), '/one');
});

test('left stick moves a pointer that A clicks', options, async () => {
    await open('/links');
    await press('DOWN');
    await setAll([], [0.6, 0, 0, 0]); // from the first link towards the second
    await until("over === 'two'", 'pointer reaches the second link');
    await setAll([]);
    await sleep(100);
    await press('A');
    await until("location.pathname === '/two'", 'clicks under the pointer');
});

test('controls video and fills the window', options, async () => {
    await open('/video');
    const video = "document.querySelector('video')";
    await press('X');
    await until(`!${video}.paused`, 'plays');
    await press('RB');
    await until(`${video}.currentTime > 9`, 'skips forward');
    await press('LB');
    await until(`${video}.currentTime < 9`, 'skips back');
    await press('X');
    await until(`${video}.paused`, 'pauses');

    const size = `(() => { const r = ${video}.getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight && r.top === 0; })()`;
    await press('Y');
    await until(size, 'fills');
    await press('B');
    await until(`!${size}`, 'B restores');
    assert.equal(await evaluate("document.getElementById('player').getAttribute('style')"), 'position:relative;width:400px;height:225px;transform:scale(1)');
    assert.equal(await evaluate('location.pathname'), '/video');
});

test('works with a player embedded from another site', options, async () => {
    await open('/embed');
    await until("document.getElementById('frame').src !== ''", 'embed');
    await press('DOWN'); // the link
    await press('DOWN'); // the embedded player: highlighted, but not entered yet
    assert.equal(await focused(), '');

    const fills = "(() => { const r = document.getElementById('frame').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight; })()";
    await press('Y');
    await until(fills, 'embedded player fills the window');
    await press('Y');
    await until(`!${fills}`, 'and goes back');

    await press('A'); // enter the frame
    await press('DOWN');
    await press('A');
    assert.ok(await isEmbeddedClicked(), 'clicks inside the frame');
    await press('B'); // leave it
    await press('UP');
    assert.equal(await evaluate('document.activeElement.tagName'), 'A');
    assert.equal(await evaluate('location.pathname'), '/embed');
});

async function isEmbeddedClicked() {
    for (const { sessionId, contextId } of contexts) {
        const { result } = await send('Runtime.evaluate', { contextId, expression: 'document.title' }, sessionId);
        if (result.value === 'clicked') return true;
    }
    return false;
}

test('holding View + Menu returns to the dashboard on whatever port it uses', options, async () => {
    await open('/dashboard');
    await open('/start');
    await press('MENU', 900);
    await press(['VIEW', 'MENU'], 300);
    await sleep(300);
    assert.equal(await evaluate('location.pathname'), '/start');
    await press(['VIEW', 'MENU'], 900);
    await until("location.pathname === '/' && document.readyState === 'complete'", 'goes home');
});

// ── Remote control ──────────────────────────────────────────────────────────

// Back isn't here: Windows makes the browser go back by itself, which can't be simulated
test('remote: arrows and OK follow links, Home opens the dashboard', options, async () => {
    await setAll([]);
    await open('/dashboard');
    await open('/links');
    await key('ArrowDown', 'ArrowRight');
    assert.equal(await focused(), 'two');
    await key('ArrowLeft', 'ArrowDown');
    assert.equal(await focused(), 'three');
    await key('Enter');
    await until("location.pathname === '/three' && document.readyState === 'complete'", 'opens a new-window link here');
    await key('BrowserHome');
    await until("location.pathname === '/'", 'goes home');
});

test('remote: typing and sliders keep their keys', options, async () => {
    await open('/form');
    await key('ArrowDown', 'ArrowDown');
    assert.equal(await focused(), 'text');
    await key('a', 'c', 'ArrowLeft', 'b');
    assert.equal(await evaluate("document.getElementById('text').value"), 'abc');
    await key('ArrowDown');
    assert.equal(await focused(), 'slider');
    await key('ArrowRight');
    assert.equal(await evaluate("document.getElementById('slider').value"), '6');
    await key('ArrowDown');
    assert.equal(await focused(), 'below');
});

test('remote: controls a full-size video', options, async () => {
    await open('/big');
    const video = "document.querySelector('video')";
    await key('Enter');
    await until(`!${video}.paused`, 'plays');
    await key('ArrowRight');
    await until(`${video}.currentTime > 9`, 'skips forward');
    await key('ArrowLeft');
    await until(`${video}.currentTime < 9`, 'skips back');
    await key('ArrowDown', 'Enter'); // the player's own button
    await until("document.title === 'pressed'", 'presses the button');
    assert.equal(await evaluate(`${video}.paused`), false);
    await evaluate("document.getElementById('bar').style.opacity = 0"); // the player hides its controls
    await key('Enter');
    await until(`${video}.paused`, 'pauses');
});

test('remote: enters, fills and leaves an embedded player', options, async () => {
    await open('/embed');
    await key('ArrowDown', 'ArrowDown');
    const fills = "(() => { const r = document.getElementById('frame').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight; })()";
    await key('ContextMenu');
    await until(fills, 'Menu fills the window');
    await key('ContextMenu');
    await until(`!${fills}`, 'and restores it');

    await key('Enter');
    await until("document.activeElement.id === 'frame'", 'enters the frame');
    await sendToFrame('ArrowUp'); // selects the only button
    await sendToFrame('ArrowUp');
    await until("document.activeElement.id !== 'frame'", 'leaves the frame');
    await key('ArrowUp');
    assert.equal(await evaluate('document.activeElement.tagName'), 'A');
    assert.equal(await evaluate('location.pathname'), '/embed');
});

// Simulated keys go to one page target, and the embedded site has its own
async function sendToFrame(name) {
    const { sessionId } = contexts.findLast(context => context.sessionId !== page);
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: KEY_CODES[name] }, sessionId);
}
