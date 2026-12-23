// Runs the kiosk with no console windows: starts the server, opens Chrome
// fullscreen, and stops the server again once the kiosk is closed.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const URL_BASE = `http://127.0.0.1:${PORT}`;
const LOG_FILE = path.join(__dirname, 'logs', 'kiosk.log');
// A separate Chrome profile is needed because --kiosk is ignored when Chrome is
// already open with the same profile. It holds cookies, so keep it out of here.
const PROFILE_DIR = process.env.EASYHTUI_PROFILE
    || path.join(process.env.LOCALAPPDATA || '', 'EasyHTUI', 'ChromeProfile');
const START_TIMEOUT_MS = 30000;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function log(message) {
    try {
        fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
        fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${message}\n`);
    } catch {
        // Logging must never stop the kiosk
    }
}

// There is no console to print to, so show startup problems in a message box
function showError(message) {
    log(`ERROR: ${message}`);
    return new Promise((resolve) => {
        const box = spawn('powershell', ['-NoProfile', '-Command',
            "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:HTUI_ERROR, 'Easy HTUI')"
        ], { windowsHide: true, stdio: 'ignore', env: { ...process.env, HTUI_ERROR: message } });
        box.on('error', resolve);
        box.on('exit', resolve);
    });
}

async function isServerReady() {
    try {
        const response = await fetch(`${URL_BASE}/api/status`, { signal: AbortSignal.timeout(2000) });
        return (await response.json()).status === 'running';
    } catch {
        return false;
    }
}

function findChrome() {
    return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
        .filter(Boolean)
        .map(dir => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'))
        .find(file => fs.existsSync(file));
}

// Returns the server process, or null if one was already running
async function startServer() {
    if (await isServerReady()) return null;

    const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
        cwd: __dirname, windowsHide: true, stdio: 'ignore'
    });
    let failed = false;
    server.on('error', () => { failed = true; });
    server.on('exit', () => { failed = true; });

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!(await isServerReady())) {
        if (failed || Date.now() > deadline) {
            server.kill();
            throw new Error(`The server could not start. Port ${PORT} may be in use by another program.\n\nSee logs\\error.log for details.`);
        }
        await sleep(100);
    }
    return server;
}

// Chrome keeps "lockfile" in the profile for as long as it is running. Checking it
// matters when our chrome.exe just hands over to one that was already open.
async function waitForKioskToClose(chrome) {
    await new Promise((resolve, reject) => {
        chrome.on('error', reject);
        chrome.on('exit', resolve);
    });
    while (fs.existsSync(path.join(PROFILE_DIR, 'lockfile'))) await sleep(1000);
}

async function main() {
    const chromePath = findChrome();
    if (!chromePath) throw new Error('Google Chrome was not found. Install it, then try again.');

    const server = await startServer();
    log(server ? 'Server started' : 'Using the server that is already running');

    try {
        const chrome = spawn(chromePath, [
            '--kiosk',
            `--app=${URL_BASE}`,
            `--user-data-dir=${PROFILE_DIR}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-background-mode',
            '--hide-crash-restore-bubble'
        ], { stdio: 'ignore' });
        if (server) server.on('exit', () => process.exit(0)); // stopped by stop.bat
        await waitForKioskToClose(chrome);
        log('Kiosk closed');
    } finally {
        if (server) {
            server.removeAllListeners('exit');
            server.kill();
        }
    }
}

main().then(() => process.exit(0), async (error) => {
    await showError(error.message);
    process.exit(1);
});
