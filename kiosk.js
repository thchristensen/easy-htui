// Runs the kiosk with no console windows: starts the server, opens Edge (or
// Chrome) fullscreen, and stops the server again once the kiosk is closed.
//
// `node kiosk.js --setup` opens the kiosk's browser profile in a normal window
// instead, for installing the controller extension.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const URL_BASE = `http://127.0.0.1:${PORT}`;
const LOG_FILE = path.join(__dirname, 'logs', 'kiosk.log');
// First one installed wins. Edge comes with Windows and some streaming sites are
// reported to play in higher quality there. Browsers can't share a profile, so each has its own.
const BROWSERS = [
    { name: 'Edge', exe: ['Microsoft', 'Edge', 'Application', 'msedge.exe'], profile: 'EdgeProfile' },
    { name: 'Chrome', exe: ['Google', 'Chrome', 'Application', 'chrome.exe'], profile: 'ChromeProfile' }
];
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

// A separate profile is needed because --kiosk is ignored when the browser is
// already open with the same one. It holds cookies, so it lives outside this folder.
function findBrowser() {
    const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
    // EASYHTUI_BROWSER=edge or chrome picks one when both are installed
    const wanted = (process.env.EASYHTUI_BROWSER || '').toLowerCase();
    for (const browser of BROWSERS) {
        if (wanted && browser.name.toLowerCase() !== wanted) continue;
        const exePath = folders.map(dir => path.join(dir, ...browser.exe)).find(file => fs.existsSync(file));
        if (exePath) {
            const profileDir = process.env.EASYHTUI_PROFILE
                || path.join(process.env.LOCALAPPDATA || '', 'EasyHTUI', browser.profile);
            return { name: browser.name, exePath, profileDir };
        }
    }
    throw new Error('Neither Google Chrome nor Microsoft Edge was found. Install one, then try again.');
}

// Returns the server process, or null if one was already running
async function startServer() {
    if (await isServerReady()) return null;

    const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
        cwd: __dirname, windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'], // for "Close Easy HTUI" in the power menu
        env: { ...process.env, EASYHTUI_KIOSK: '1' }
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

// The browser keeps "lockfile" in the profile for as long as it is running. Checking it
// matters when our process just hands over to one that was already open.
async function waitForKioskToClose(browserProcess, profileDir) {
    await new Promise((resolve, reject) => {
        browserProcess.on('error', reject);
        browserProcess.on('exit', resolve);
    });
    while (fs.existsSync(path.join(profileDir, 'lockfile'))) await sleep(1000);
}

// Brings the dashboard back from games (see kiosk-helper.cs). The kiosk works without it.
function startHelper(browserId) {
    const helper = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -Path $env:HTUI_HELPER -ReferencedAssemblies System.Windows.Forms; [KioskHelper]::Run([int]$env:HTUI_BROWSER_ID)"
    ], {
        windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, HTUI_HELPER: path.join(__dirname, 'kiosk-helper.cs'), HTUI_BROWSER_ID: String(browserId) }
    });
    let errors = '';
    helper.stderr.on('data', data => { errors += data; });
    helper.on('error', error => log(`Helper could not start: ${error.message}`));
    helper.on('exit', code => { if (code) log(`Helper stopped with code ${code}: ${errors.trim()}`); });
    return helper;
}

// Ask the browser to close like Alt+F4 does, so it saves its data. Force it if it won't.
async function closeBrowser(browserProcess) {
    const taskkill = (...args) => spawn('taskkill', ['/PID', String(browserProcess.pid), ...args], { windowsHide: true, stdio: 'ignore' })
        .on('error', error => log(`Could not close the browser: ${error.message}`));
    taskkill();
    await sleep(5000);
    if (browserProcess.exitCode === null) taskkill('/T', '/F');
}

async function main() {
    const { name, exePath, profileDir } = findBrowser();
    const profileArgs = [
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        // Edge would otherwise sign in with the Windows account, sync its passwords
        // into the kiosk, and cover the dashboard with a notice about it
        ...(name === 'Edge' ? ['--allow-browser-signin=false', '--disable-sync'] : [])
    ];

    if (process.argv.includes('--setup')) {
        spawn(exePath, profileArgs, { detached: true, stdio: 'ignore' }).unref();
        console.log(`Opened ${name}.`);
        return;
    }

    const server = await startServer();
    log(`${server ? 'Server started' : 'Using the server that is already running'}, opening ${name}`);

    let helper;
    try {
        const browserProcess = spawn(exePath, [
            '--kiosk',
            `--app=${URL_BASE}`,
            ...profileArgs,
            // Controller presses don't count as clicks, which videos otherwise wait for
            '--autoplay-policy=no-user-gesture-required',
            '--disable-background-mode',
            '--hide-crash-restore-bubble'
        ], { stdio: 'ignore' });
        if (browserProcess.pid) helper = startHelper(browserProcess.pid);
        if (server) {
            server.on('exit', () => process.exit(0)); // stopped by stop.bat
            server.on('message', ({ type }) => { if (type === 'exit') closeBrowser(browserProcess); });
        }
        await waitForKioskToClose(browserProcess, profileDir);
        log('Kiosk closed');
    } finally {
        if (helper) {
            helper.removeAllListeners('exit');
            helper.kill();
        }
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
