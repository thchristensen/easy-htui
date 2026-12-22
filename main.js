const {
    app, BrowserWindow, WebContentsView, ipcMain, shell,
    Tray, Menu, globalShortcut, nativeImage, screen, dialog,
} = require('electron');
const path = require('path');
const net  = require('net');
const fs   = require('fs');

const DEFAULT_HOTKEY = 'Alt+`';
const TOOLBAR_HEIGHT = 40;

let mainWindow;
let tray;
let appView = null;
let barView = null;
let isAppHtmlFullscreen = false;
let dashboardPort = null;
let activeHotkey = DEFAULT_HOTKEY;

// ── Security helpers ──────────────────────────────────────────────────────────

function isDashboardUrl(url) {
    if (!dashboardPort || !url) return false;
    return (
        url.startsWith(`http://127.0.0.1:${dashboardPort}`) ||
        url.startsWith(`http://localhost:${dashboardPort}`)
    );
}

function isTrustedSender(event) {
    const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
    return isDashboardUrl(senderUrl);
}

function isHttpUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

// ── Port utilities ────────────────────────────────────────────────────────────

function findFreePort(preferred = 3000) {
    return new Promise((resolve) => {
        const s = net.createServer();
        s.listen(preferred, '127.0.0.1', () => { s.close(() => resolve(preferred)); });
        s.on('error', () => {
            const s2 = net.createServer();
            s2.listen(0, '127.0.0.1', () => { const p = s2.address().port; s2.close(() => resolve(p)); });
        });
    });
}

function waitForPort(port, retries = 30) {
    return new Promise((resolve, reject) => {
        const attempt = () => {
            const s = net.createConnection(port, '127.0.0.1');
            s.on('connect', () => { s.destroy(); resolve(); });
            s.on('error', () => {
                if (--retries <= 0) return reject(new Error('Express server did not start in time'));
                setTimeout(attempt, 200);
            });
        };
        attempt();
    });
}

// ── Sandboxed web app overlay (no preload exposed to remote sites) ────────────

function buildToolbarHtml() {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    height: ${TOOLBAR_HEIGHT}px;
    background: #0f131d;
    border-bottom: 1px solid rgba(122, 146, 199, 0.25);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    font-family: "Segoe UI", sans-serif;
    user-select: none;
    overflow: hidden;
  }
  a {
    color: rgba(255, 255, 255, 0.9);
    text-decoration: none;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 6px;
    padding: 4px 12px;
    font-size: 13px;
    line-height: 1.4;
    transition: background 0.15s ease;
  }
  a:hover { background: rgba(122, 146, 199, 0.35); }
  a.home {
    background: rgba(46, 81, 185, 0.45);
    border-color: rgba(122, 146, 199, 0.45);
  }
  .spacer { flex: 1; }
  .hint {
    color: rgba(255, 255, 255, 0.45);
    font-size: 11px;
  }
</style>
</head>
<body>
  <a class="home" href="htui://home">&#8962; Home</a>
  <a href="htui://back">&#8592; Back</a>
  <a href="htui://reload">&#8635; Reload</a>
  <span class="spacer"></span>
  <span class="hint">Esc / Browser Home to return</span>
</body>
</html>`;
}

function layoutOverlayViews() {
    if (!mainWindow || !appView || !barView) return;
    const { width, height } = mainWindow.getContentBounds();
    if (isAppHtmlFullscreen) {
        barView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        appView.setBounds({ x: 0, y: 0, width, height });
    } else {
        barView.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT });
        appView.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) });
    }
}

function closeWebAppView() {
    if (!mainWindow) return;
    isAppHtmlFullscreen = false;
    if (barView) {
        try { mainWindow.contentView.removeChildView(barView); } catch {}
        try { barView.webContents.close(); } catch {}
        barView = null;
    }
    if (appView) {
        try { mainWindow.contentView.removeChildView(appView); } catch {}
        try { appView.webContents.close(); } catch {}
        appView = null;
    }
    mainWindow.webContents.focus();
}

function openWebAppView(url) {
    if (!mainWindow || !isHttpUrl(url)) return;

    if (appView) {
        appView.webContents.loadURL(url);
        return;
    }

    barView = new WebContentsView({
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });
    barView.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildToolbarHtml())}`);
    barView.webContents.on('will-navigate', (event, navUrl) => {
        event.preventDefault();
        if (navUrl.startsWith('htui://home')) {
            closeWebAppView();
        } else if (navUrl.startsWith('htui://back')) {
            if (appView && appView.webContents.navigationHistory?.canGoBack?.()) {
                appView.webContents.navigationHistory.goBack();
            } else {
                closeWebAppView();
            }
        } else if (navUrl.startsWith('htui://reload')) {
            if (appView) appView.webContents.reload();
        }
    });

    appView = new WebContentsView({
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            // Intentionally NO preload script for untrusted external websites
        },
    });

    appView.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
        if (isHttpUrl(popupUrl)) {
            appView.webContents.loadURL(popupUrl);
        } else {
            shell.openExternal(popupUrl);
        }
        return { action: 'deny' };
    });

    appView.webContents.on('will-navigate', (event, navUrl) => {
        if (!isHttpUrl(navUrl)) {
            event.preventDefault();
            shell.openExternal(navUrl);
        }
    });

    appView.webContents.on('enter-html-full-screen', () => {
        isAppHtmlFullscreen = true;
        layoutOverlayViews();
    });

    appView.webContents.on('leave-html-full-screen', () => {
        isAppHtmlFullscreen = false;
        layoutOverlayViews();
    });

    appView.webContents.on('before-input-event', (event, input) => {
        if (input.key === 'F12' && input.type === 'keyDown') {
            appView.webContents.openDevTools();
            return;
        }
        if (input.type === 'keyDown' && (input.key === 'Escape' || input.key === 'BrowserHome')) {
            event.preventDefault();
            closeWebAppView();
        } else if (input.type === 'keyDown' && input.key === 'BrowserBack') {
            event.preventDefault();
            if (appView.webContents.navigationHistory?.canGoBack?.()) {
                appView.webContents.navigationHistory.goBack();
            } else {
                closeWebAppView();
            }
        }
    });

    mainWindow.contentView.addChildView(barView);
    mainWindow.contentView.addChildView(appView);
    layoutOverlayViews();
    appView.webContents.loadURL(url);
    appView.webContents.focus();
}

// ── Window toggle ─────────────────────────────────────────────────────────────

function toggleWindow() {
    if (!mainWindow) return;
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
        // If currently viewing an external web app, return to dashboard instead of hiding
        if (appView) {
            closeWebAppView();
        } else {
            mainWindow.hide();
        }
    } else {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
    }
}

// ── Single instance lock ──────────────────────────────────────────────────────

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        }
    });

    // ── App ready ─────────────────────────────────────────────────────────────

    app.whenReady().then(async () => {
        try {
            // userData = %APPDATA%\Easy HTUI\ — always writable, works in packaged + portable
            const userData = app.getPath('userData');
            const configPath = path.join(userData, 'config', 'config.json');

            // Bootstrap on first run: create dirs and copy default config
            if (!fs.existsSync(configPath)) {
                fs.mkdirSync(path.join(userData, 'config', 'backups'), { recursive: true });
                fs.mkdirSync(path.join(userData, 'logs'),              { recursive: true });
                fs.mkdirSync(path.join(userData, 'user_assets'),       { recursive: true });
                const defaultCfg = path.join(__dirname, 'default_config.json');
                fs.copyFileSync(defaultCfg, configPath);
            }

            // Tell server.js where to write its data
            process.env.APP_DATA_DIR = userData;
            process.env.HOST = '127.0.0.1';

            // Start Express server
            const port = await findFreePort(3000);
            dashboardPort = port;
            process.env.PORT = String(port);
            const { serverPromise } = require('./server.js');
            await serverPromise;
            await waitForPort(port);

            // Read startup preferences and hotkey from config
            let initialConfig = {};
            try {
                initialConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
            } catch {
                // ignore
            }

            // Create window
            const { width, height } = screen.getPrimaryDisplay().workAreaSize;
            mainWindow = new BrowserWindow({
                width,
                height,
                show: !initialConfig.startMinimized,
                fullscreen: Boolean(initialConfig.startFullscreen),
                backgroundColor: '#0d0d0d',
                autoHideMenuBar: true,
                title: 'Easy HTUI',
                webPreferences: {
                    preload: path.join(__dirname, 'preload.js'),
                    contextIsolation: true,
                    nodeIntegration: false,
                    sandbox: true,
                },
            });

            mainWindow.on('resize', layoutOverlayViews);
            mainWindow.loadURL(`http://127.0.0.1:${port}`);
            if (!initialConfig.startMinimized && !initialConfig.startFullscreen) {
                mainWindow.maximize();
            }

            // Route steam/epic URLs to the system, and web apps to the sandboxed WebContentsView
            mainWindow.webContents.on('will-navigate', (event, url) => {
                if (isDashboardUrl(url)) return;
                event.preventDefault();
                if (isHttpUrl(url)) {
                    openWebAppView(url);
                } else {
                    shell.openExternal(url);
                }
            });

            mainWindow.webContents.setWindowOpenHandler(({ url }) => {
                if (isHttpUrl(url)) {
                    openWebAppView(url);
                } else {
                    shell.openExternal(url);
                }
                return { action: 'deny' };
            });

            // Input interception (F12 for DevTools, BrowserHome to return to dashboard)
            mainWindow.webContents.on('before-input-event', (event, input) => {
                if (input.key === 'F12' && input.type === 'keyDown') {
                    mainWindow.webContents.openDevTools();
                }
                if (input.type === 'keyDown' && input.key === 'BrowserHome' && appView) {
                    event.preventDefault();
                    closeWebAppView();
                }
            });

            // Closing the window hides to tray instead of quitting
            mainWindow.on('close', (e) => {
                if (!app.isQuitting) {
                    e.preventDefault();
                    mainWindow.hide();
                }
            });

            // ── System tray ───────────────────────────────────────────────────

            const iconDir = __dirname.includes('app.asar')
                ? __dirname.replace('app.asar', 'app.asar.unpacked')
                : __dirname;
            const iconPath = path.join(iconDir, 'assets', 'icons', 'icon.ico');
            const trayIcon = fs.existsSync(iconPath)
                ? nativeImage.createFromPath(iconPath)
                : nativeImage.createEmpty();

            tray = new Tray(trayIcon);
            tray.setToolTip('Easy HTUI');
            tray.on('click', toggleWindow);
            tray.setContextMenu(Menu.buildFromTemplate([
                { label: 'Show / Hide', click: toggleWindow },
                {
                    label: 'Start with Windows',
                    type: 'checkbox',
                    checked: app.getLoginItemSettings().openAtLogin,
                    click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
                },
                { type: 'separator' },
                { label: 'Quit Easy HTUI', click: () => { app.isQuitting = true; app.quit(); } },
            ]));

            // ── Global hotkey ─────────────────────────────────────────────────

            const userHotkey = initialConfig.hotkey || DEFAULT_HOTKEY;

            if (globalShortcut.register(userHotkey, toggleWindow)) {
                activeHotkey = userHotkey;
            } else if (globalShortcut.register(DEFAULT_HOTKEY, toggleWindow)) {
                activeHotkey = DEFAULT_HOTKEY;
                console.log('Failed to register hotkey', userHotkey, ', fell back to default');
            }

        } catch (err) {
            dialog.showErrorBox('Easy HTUI — startup error', err.stack || err.message);
            app.quit();
        }
    });

    app.on('window-all-closed', () => {
        // Do not quit — the tray keeps the app alive
    });

    app.on('will-quit', () => {
        globalShortcut.unregisterAll();
    });
}

// ── IPC handlers (restricted to dashboard origin) ─────────────────────────────

ipcMain.handle('toggle-fullscreen', (event) => {
    if (!isTrustedSender(event) || !mainWindow) return false;
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
    layoutOverlayViews();
    return mainWindow.isFullScreen();
});

ipcMain.handle('quit-app', (event) => {
    if (!isTrustedSender(event)) return;
    app.isQuitting = true;
    app.quit();
});

ipcMain.handle('set-hotkey', (event, accelerator) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Unauthorized sender' };
    if (!accelerator || typeof accelerator !== 'string') {
        return { ok: false, error: 'Invalid hotkey' };
    }

    const previous = activeHotkey;
    if (previous === accelerator) {
        return { ok: true };
    }

    // Try registering the new hotkey first while keeping the old one intact if it fails
    let registered = false;
    try {
        registered = globalShortcut.register(accelerator, toggleWindow);
    } catch {
        registered = false;
    }

    if (!registered) {
        return { ok: false, error: 'Could not register hotkey' };
    }

    if (previous && globalShortcut.isRegistered(previous)) {
        globalShortcut.unregister(previous);
    }
    activeHotkey = accelerator;
    return { ok: true };
});

ipcMain.handle('open-external', (event, url) => {
    if (!isTrustedSender(event)) return false;
    if (!isHttpUrl(url)) return false;
    shell.openExternal(url);
    return true;
});

ipcMain.handle('open-app-url', (event, url) => {
    if (!isTrustedSender(event)) return false;
    if (!isHttpUrl(url)) return false;
    openWebAppView(url);
    return true;
});
