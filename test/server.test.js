// Runs the real server against a throwaway copy, so your own config is never touched
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let dir, server, port;
const messages = [];

function freePort() {
    return new Promise((resolve) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => {
            const { port: found } = probe.address();
            probe.close(() => resolve(found));
        });
    });
}

// http.request rather than fetch, because fetch can't send a custom Host header
function request(method, url, { body, headers } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1', port, method, path: url,
            headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }
        }, (res) => {
            let text = '';
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => {
                let json;
                try { json = JSON.parse(text); } catch { /* not JSON */ }
                resolve({ status: res.statusCode, text, json });
            });
        });
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
    });
}

const getConfig = async () => (await request('GET', '/api/config')).json;

before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-htui-test-'));
    for (const item of ['server.js', 'open-meteo.js', 'index.html', 'default_config.json', 'package.json', 'js', 'assets/css']) {
        fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
    }
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(path.join(dir, '.git', 'config'), 'secret');

    port = await freePort();
    server = spawn(process.execPath, [path.join(dir, 'server.js')], {
        cwd: dir, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: { ...process.env, EASYHTUI_KIOSK: '1', PORT: String(port), HOST: '', NODE_PATH: path.join(ROOT, 'node_modules') }
    });
    server.on('message', message => messages.push(message));
    for (let i = 0; i < 100; i++) {
        try {
            if ((await request('GET', '/api/status')).status === 200) return;
        } catch { /* not up yet */ }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Server did not start');
});

after(async () => {
    if (server && server.exitCode === null) {
        const exited = new Promise(resolve => server.once('exit', resolve));
        server.kill();
        await exited;
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('serves the dashboard and its files', async () => {
    for (const url of ['/', '/js/app.js', '/js/modules/admin.js', '/assets/css/style.css']) {
        assert.equal((await request('GET', url)).status, 200, url);
    }
});

test('does not serve private files', async () => {
    for (const url of ['/config/config.json', '/.git/config', '/logs/server.log', '/server.js', '/js/../config/config.json', '/js/%2e%2e/config/config.json']) {
        assert.notEqual((await request('GET', url)).status, 200, url);
    }
});

test('rejects other hostnames and cross-site requests', async () => {
    assert.equal((await request('GET', '/api/config', { headers: { Host: 'evil.example' } })).status, 403);
    assert.notEqual((await request('GET', '/api/config', { headers: { Origin: 'https://evil.example' } })).status, 200);
    assert.equal((await request('GET', '/api/config', { headers: { Host: `localhost:${port}` } })).status, 200);
});

test('saves the config, backs up the old one and restores it', async () => {
    const original = await getConfig();
    assert.equal((await request('PUT', '/api/config', { body: { ...original, defaultCardsPerRow: 5 } })).status, 200);
    assert.equal((await getConfig()).defaultCardsPerRow, 5);

    const backups = (await request('GET', '/api/backups')).json;
    assert.ok(backups.length > 0);
    assert.equal((await request('POST', `/api/restore/${backups[0].filename}`)).status, 200);
    assert.deepEqual(await getConfig(), original);
});

test('rejects a broken config and unsafe backup names', async () => {
    const original = await getConfig();
    assert.equal((await request('PUT', '/api/config', { body: { title: 'no categories' } })).status, 400);
    assert.equal((await request('POST', '/api/restore/..%2F..%2Fpackage.json')).status, 400);
    assert.deepEqual(await getConfig(), original);
});

test('moves an app to a position', async () => {
    const original = await getConfig();
    const config = { ...original, categories: { Move: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id, type: 'website', url: 'https://example.com' })) } };
    await request('PUT', '/api/config', { body: config });
    const order = async () => (await getConfig()).categories.Move.map(({ id }) => id).join('');
    const move = async (id, body) => (await request('POST', `/api/apps/${id}/move`, { body: { category: 'Move', ...body } })).status;

    assert.equal(await move('a', { index: 2 }), 200);
    assert.equal(await order(), 'bcad');
    assert.equal(await move('d', { index: 0 }), 200);
    assert.equal(await order(), 'dbca');
    assert.equal(await move('b', { direction: 'left' }), 200);
    assert.equal(await order(), 'bdca');
    for (const body of [{ index: 4 }, { index: -1 }, { index: '1' }, { direction: 'up' }, {}]) assert.equal(await move('a', body), 400);
    assert.equal(await order(), 'bdca');
    await request('PUT', '/api/config', { body: original });
});

// Only actions that can't affect the computer running the tests
test('power menu closes the kiosk and rejects anything unknown', async () => {
    const power = (action, headers) => request('POST', '/api/power', { body: { action }, headers });
    for (const action of ['', 'explode', 'constructor', undefined]) assert.equal((await power(action)).status, 400);
    assert.notEqual((await power('exit', { Origin: 'https://evil.example' })).status, 200);
    assert.deepEqual(messages, []);

    assert.equal((await request('GET', '/api/status')).json.canExit, true);
    assert.equal((await power('exit')).status, 200);
    for (let i = 0; i < 20 && messages.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(messages, [{ type: 'exit' }]);
});

test('launches programs with their arguments', async () => {
    const config = await getConfig();
    const marker = path.join(dir, 'launched file.txt');
    config.categories.Test = [
        { id: 'ok', name: 'OK', type: 'executable', path: process.execPath, args: ['-e', 'require("fs").writeFileSync(process.argv[1], "ok")', marker] },
        { id: 'gone', name: 'Gone', type: 'executable', path: path.join(dir, 'missing.exe') },
        { id: 'web', name: 'Web', type: 'website', url: 'https://example.com' }
    ];
    assert.equal((await request('PUT', '/api/config', { body: config })).status, 200);

    assert.equal((await request('POST', '/api/launch/ok')).status, 200);
    for (let i = 0; i < 50 && !fs.existsSync(marker); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(fs.existsSync(marker), 'program did not run');

    assert.equal((await request('POST', '/api/launch/gone')).status, 404);
    assert.equal((await request('POST', '/api/launch/web')).status, 400);
    assert.equal((await request('POST', '/api/launch/unknown')).status, 404);
});
