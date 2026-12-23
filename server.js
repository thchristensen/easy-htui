const express = require('express');
const fs = require('fs').promises;
const path = require('path');
const cors = require('cors');
const bodyParser = require('body-parser');
const { spawn } = require('child_process');
const https = require('https');
const { fetchOpenMeteo } = require('./open-meteo');

const app = express();
const PORT = (process.env.PORT !== undefined && process.env.PORT !== '') ? Number(process.env.PORT) : 3000;
const HOST = process.env.HOST || '127.0.0.1';

const DATA_DIR = __dirname;
const staticDir = __dirname;

const CONFIG_DIR      = path.join(DATA_DIR, 'config');
const CONFIG_FILE     = path.join(CONFIG_DIR, 'config.json');
const DEFAULT_CONFIG  = path.join(staticDir, 'default_config.json');
const BACKUP_DIR      = path.join(CONFIG_DIR, 'backups');
const ASSETS_DIR      = path.join(staticDir, 'assets');      // read-only, stays with the app
const USER_ASSETS_DIR = path.join(DATA_DIR, 'user_assets');  // writable user assets
const LOGS_DIR        = path.join(DATA_DIR, 'logs');
const LAUNCHERS_DIR   = path.join(DATA_DIR, 'launchers');    // legacy .bat launchers cleanup

const MAX_BACKUPS = 20;
const ALLOWED_BACKUP_NAME = /^config-[\w.-]+\.json$/;
const ALLOWED_APP_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const ALLOWED_ICON_EXTS = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/x-icon': '.ico',
    'image/vnd.microsoft.icon': '.ico',
};
const MAX_ICON_BYTES = 5 * 1024 * 1024; // 5 MB

// Only answer to local hostnames, so a website can't reach this server by
// pointing its own domain at 127.0.0.1 (DNS rebinding)
const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', HOST]);
app.use((req, res, next) => {
    if (ALLOWED_HOSTNAMES.has(req.hostname)) return next();
    res.status(403).json({ error: 'Forbidden' });
});

// Restrict CORS to local origins only
app.use(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true); // same-origin / curl
        try {
            const parsed = new URL(origin);
            if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
                return callback(null, true);
            }
        } catch {
            // fall through to reject
        }
        return callback(new Error('Not allowed by CORS'));
    }
}));

app.use(bodyParser.json({ limit: '8mb' }));

// Serve only the dashboard's own scripts. Never serve the project root: it
// contains the config (with API keys), logs and .git.
app.use('/js', express.static(path.join(staticDir, 'js')));

// Serve app built-in assets with proper caching
app.use('/assets', express.static(ASSETS_DIR, {
    maxAge: '1d',
    etag: true
}));

// Serve user-provided assets (icons, backgrounds)
app.use('/user-assets', express.static(USER_ASSETS_DIR, {
    maxAge: '1d',
    etag: true
}));

// Helper: validate that a resolved path stays within a base directory
function isPathInside(baseDir, targetPath) {
    const resolvedBase = path.resolve(baseDir) + path.sep;
    const resolvedTarget = path.resolve(targetPath);
    return resolvedTarget.startsWith(resolvedBase);
}

// Helper: validate config shape
function isValidConfig(cfg) {
    return (
        cfg !== null &&
        typeof cfg === 'object' &&
        !Array.isArray(cfg) &&
        cfg.categories !== null &&
        typeof cfg.categories === 'object' &&
        !Array.isArray(cfg.categories)
    );
}

// Steam API helper function
async function fetchSteamAppDetails(appId) {
    return new Promise((resolve, reject) => {
        const url = `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appId)}&l=english`;

        https.get(url, (res) => {
            let data = '';

            res.on('data', (chunk) => {
                data += chunk;
            });

            res.on('end', () => {
                try {
                    const response = JSON.parse(data);
                    const appData = response[appId];

                    if (appData && appData.success && appData.data) {
                        const gameData = appData.data;
                        resolve({
                            success: true,
                            name: gameData.name,
                            icon: `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
                            description: gameData.short_description,
                            developer: gameData.developers?.[0],
                            publisher: gameData.publishers?.[0],
                            releaseDate: gameData.release_date?.date,
                            genres: gameData.genres?.map(g => g.description).join(', '),
                            steamUrl: `https://store.steampowered.com/app/${appId}/`,
                            appId: appId
                        });
                    } else {
                        resolve({
                            success: false,
                            error: 'Game not found or not available'
                        });
                    }
                } catch (error) {
                    reject(new Error('Failed to parse Steam API response'));
                }
            });
        }).on('error', (error) => {
            reject(new Error('Failed to fetch from Steam API: ' + error.message));
        });
    });
}

// Ensure required writable directories exist
async function ensureDirectories() {
    const dirs = [
        CONFIG_DIR,
        BACKUP_DIR,
        USER_ASSETS_DIR,
        LOGS_DIR,
        LAUNCHERS_DIR
    ];

    for (const dir of dirs) {
        try {
            await fs.mkdir(dir, { recursive: true });
        } catch (error) {
            if (error.code !== 'EEXIST') {
                console.error(`Error creating directory ${dir}:`, error);
            }
        }
    }
}

// Logging utility
async function logMessage(message, level = 'info') {
    const timestamp = new Date().toISOString();
    const logEntry = `[${timestamp}] ${level.toUpperCase()}: ${message}\n`;

    try {
        const logFile = path.join(LOGS_DIR, level === 'error' ? 'error.log' : 'server.log');
        await fs.appendFile(logFile, logEntry);
    } catch (error) {
        console.error('Failed to write to log file:', error);
    }

    console.log(logEntry.trim());
}

// Utility function to read config (with legacy migration & default bootstrap)
async function readConfig() {
    try {
        const data = await fs.readFile(CONFIG_FILE, 'utf8');
        const parsed = JSON.parse(data);
        if (!parsed.categoryStyles || typeof parsed.categoryStyles !== 'object') {
            parsed.categoryStyles = {};
        }
        return parsed;
    } catch (error) {
        await logMessage(`Error reading config: ${error.message}`, 'error');

        // Attempt migration from legacy root config.json (standalone mode)
        const oldConfigPath = path.join(DATA_DIR, 'config.json');
        try {
            const oldData = await fs.readFile(oldConfigPath, 'utf8');
            const parsed = JSON.parse(oldData);
            await logMessage('Found config in old location, migrating...', 'info');
            await fs.mkdir(CONFIG_DIR, { recursive: true });
            await fs.writeFile(CONFIG_FILE, JSON.stringify(parsed, null, 2), 'utf8');
            await fs.unlink(oldConfigPath);
            if (!parsed.categoryStyles || typeof parsed.categoryStyles !== 'object') {
                parsed.categoryStyles = {};
            }
            return parsed;
        } catch {
            // Fall through to default config bootstrap
        }

        // Bootstrap from default_config.json if no config exists
        try {
            const defaultData = await fs.readFile(DEFAULT_CONFIG, 'utf8');
            const parsed = JSON.parse(defaultData);
            await fs.mkdir(CONFIG_DIR, { recursive: true });
            await fs.writeFile(CONFIG_FILE, JSON.stringify(parsed, null, 2), 'utf8');
            await logMessage('Created default configuration file', 'info');
            if (!parsed.categoryStyles || typeof parsed.categoryStyles !== 'object') {
                parsed.categoryStyles = {};
            }
            return parsed;
        } catch (defaultError) {
            await logMessage(`Failed to bootstrap default config: ${defaultError.message}`, 'error');
            throw new Error('Configuration file not found');
        }
    }
}

// Rotate old backup files, keeping only the latest MAX_BACKUPS
async function rotateBackups() {
    try {
        const files = (await fs.readdir(BACKUP_DIR))
            .filter(file => ALLOWED_BACKUP_NAME.test(file))
            .sort((a, b) => b.localeCompare(a));

        for (const stale of files.slice(MAX_BACKUPS)) {
            await fs.unlink(path.join(BACKUP_DIR, stale)).catch(() => {});
        }
    } catch {
        // Non-fatal
    }
}

// Utility function to write config atomically with timestamped backup
async function writeConfig(config) {
    if (!isValidConfig(config)) {
        throw new Error('Invalid configuration format: missing categories object');
    }

    if (!config.categoryStyles || typeof config.categoryStyles !== 'object') {
        config.categoryStyles = {};
    }

    await fs.mkdir(CONFIG_DIR, { recursive: true });
    await fs.mkdir(BACKUP_DIR, { recursive: true });

    try {
        // Backup existing config with full timestamp so same-day edits don't overwrite
        try {
            const currentConfig = await fs.readFile(CONFIG_FILE, 'utf8');
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
            const backupFile = path.join(BACKUP_DIR, `config-${stamp}.json`);
            await fs.writeFile(backupFile, currentConfig, 'utf8');
            await rotateBackups();
        } catch (backupError) {
            if (backupError.code !== 'ENOENT') {
                await logMessage(`Backup failed: ${backupError.message}`, 'error');
            }
        }

        // Atomic write via temp file + rename
        const tempFile = path.join(CONFIG_DIR, `.config.${Date.now()}.tmp`);
        await fs.writeFile(tempFile, JSON.stringify(config, null, 2), 'utf8');
        await fs.rename(tempFile, CONFIG_FILE);
        await logMessage('Configuration updated successfully', 'info');
    } catch (error) {
        await logMessage(`Error writing config: ${error.message}`, 'error');
        throw new Error('Failed to write configuration');
    }
}

// Generate unique ID for new apps
function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// Remove any legacy .bat launcher file safely
async function deleteLegacyBatFile(appId) {
    if (!ALLOWED_APP_ID.test(appId)) return;
    try {
        const batFilePath = path.join(LAUNCHERS_DIR, `${appId}.bat`);
        if (!isPathInside(LAUNCHERS_DIR, batFilePath)) return;

        try {
            await fs.access(batFilePath);
            await fs.unlink(batFilePath);
            await logMessage(`Deleted legacy launcher: ${appId}.bat`, 'info');
        } catch (accessError) {
            if (accessError.code !== 'ENOENT') throw accessError;
        }
    } catch (error) {
        await logMessage(`Failed to delete legacy .bat file for app ID ${appId}: ${error.message}`, 'error');
    }
}

// API Routes

// Steam metadata lookup
app.get('/api/steam/:appId', async (req, res) => {
    try {
        const { appId } = req.params;

        if (!appId || !/^\d+$/.test(appId)) {
            return res.status(400).json({ error: 'Invalid Steam App ID' });
        }

        await logMessage(`Fetching Steam data for App ID: ${appId}`, 'info');
        const steamData = await fetchSteamAppDetails(appId);

        if (steamData.success) {
            await logMessage(`Successfully fetched Steam data for: ${steamData.name}`, 'info');
            res.json(steamData);
        } else {
            res.status(404).json({ error: steamData.error || 'Game not found' });
        }
    } catch (error) {
        await logMessage(`Steam API error: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to fetch Steam game data' });
    }
});

// List available built-in and user-uploaded icons
app.get('/api/icons', async (req, res) => {
    try {
        const iconExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico']);
        const readIconsFromDir = async (dir, urlPrefix, source, exclude = new Set()) => {
            try {
                const files = await fs.readdir(dir);
                return files
                    .filter(f => iconExts.has(path.extname(f).toLowerCase()) && !exclude.has(f.toLowerCase()))
                    .sort((a, b) => a.localeCompare(b))
                    .map(f => ({
                        name: f,
                        url: `${urlPrefix}/${encodeURIComponent(f)}`,
                        source
                    }));
            } catch (err) {
                if (err.code === 'ENOENT') return [];
                throw err;
            }
        };

        const [builtIn, uploaded] = await Promise.all([
            readIconsFromDir(path.join(ASSETS_DIR, 'icons'), '/assets/icons', 'built-in', new Set(['icon.ico'])),
            readIconsFromDir(USER_ASSETS_DIR, '/user-assets', 'uploaded')
        ]);

        res.json({ builtIn, uploaded });
    } catch (error) {
        await logMessage(`Failed to list icons: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to list available icons' });
    }
});

// Upload custom icon to user_assets
app.post('/api/upload-icon', async (req, res) => {
    try {
        const { filename, dataUrl } = req.body || {};
        if (!dataUrl || typeof dataUrl !== 'string') {
            return res.status(400).json({ error: 'Missing image data' });
        }

        const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) {
            return res.status(400).json({ error: 'Invalid image data URL' });
        }

        const mimeType = match[1].toLowerCase();
        const ext = ALLOWED_ICON_EXTS[mimeType];
        if (!ext) {
            return res.status(400).json({ error: 'Unsupported image format. Use PNG, JPG, GIF, WEBP, or ICO.' });
        }

        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length === 0 || buffer.length > MAX_ICON_BYTES) {
            return res.status(400).json({ error: 'Image must be smaller than 5 MB' });
        }

        await fs.mkdir(USER_ASSETS_DIR, { recursive: true });

        const baseName = (typeof filename === 'string' ? path.parse(filename).name : 'icon')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 40) || 'icon';
        const storedName = `${baseName}-${Date.now().toString(36)}${ext}`;
        const destPath = path.join(USER_ASSETS_DIR, storedName);

        if (!isPathInside(USER_ASSETS_DIR, destPath)) {
            return res.status(400).json({ error: 'Invalid filename' });
        }

        await fs.writeFile(destPath, buffer);
        await logMessage(`Uploaded user icon: ${storedName}`, 'info');

        res.json({ success: true, url: `/user-assets/${storedName}` });
    } catch (error) {
        await logMessage(`Icon upload failed: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to upload icon' });
    }
});

// Get current configuration
app.get('/api/config', async (req, res) => {
    try {
        const config = await readConfig();
        res.json(config);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update entire configuration
app.put('/api/config', async (req, res) => {
    try {
        if (!isValidConfig(req.body)) {
            return res.status(400).json({ error: 'Invalid configuration: must include a categories object' });
        }
        await writeConfig(req.body);
        res.json({ success: true, message: 'Configuration updated successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get configuration backups
app.get('/api/backups', async (req, res) => {
    try {
        const files = await fs.readdir(BACKUP_DIR);
        const backups = files
            .filter(file => ALLOWED_BACKUP_NAME.test(file))
            .map(file => ({
                filename: file,
                date: file.replace('config-', '').replace('.json', '')
            }))
            .sort((a, b) => b.date.localeCompare(a.date));

        res.json(backups);
    } catch (error) {
        res.status(500).json({ error: 'Failed to list backups' });
    }
});

// Restore from backup (strictly validated against path traversal)
app.post('/api/restore/:filename', async (req, res) => {
    try {
        const { filename } = req.params;
        if (!filename || !ALLOWED_BACKUP_NAME.test(filename)) {
            return res.status(400).json({ error: 'Invalid backup filename' });
        }

        const backupFile = path.join(BACKUP_DIR, filename);
        if (!isPathInside(BACKUP_DIR, backupFile)) {
            return res.status(400).json({ error: 'Invalid backup path' });
        }

        const backupData = await fs.readFile(backupFile, 'utf8');
        const backupConfig = JSON.parse(backupData);
        if (!isValidConfig(backupConfig)) {
            return res.status(400).json({ error: 'Backup file does not contain a valid configuration' });
        }

        await writeConfig(backupConfig);
        await logMessage(`Restored configuration from backup: ${filename}`, 'info');

        res.json({ success: true, message: 'Configuration restored successfully' });
    } catch (error) {
        await logMessage(`Restore failed: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to restore backup' });
    }
});

// Add new app to a category
app.post('/api/apps', async (req, res) => {
    try {
        const { category, app: newApp } = req.body || {};

        if (!category || !newApp || typeof newApp !== 'object') {
            return res.status(400).json({ error: 'Category and app data are required' });
        }

        const config = await readConfig();

        if (!config.categories[category]) {
            config.categories[category] = [];
        }

        newApp.id = generateId();
        delete newApp.batFile;

        config.categories[category].push(newApp);

        await writeConfig(config);
        await logMessage(`Added app "${newApp.name}" to category "${category}"`, 'info');

        res.json({ success: true, message: 'App added successfully', app: newApp });
    } catch (error) {
        await logMessage(`Failed to add app: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Update existing app
app.put('/api/apps/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { category, app: updatedApp } = req.body || {};

        if (!updatedApp || typeof updatedApp !== 'object') {
            return res.status(400).json({ error: 'App data is required' });
        }

        const config = await readConfig();
        let found = false;
        let oldCategory = '';

        for (const [catName, apps] of Object.entries(config.categories)) {
            const appIndex = apps.findIndex(a => a.id === id);
            if (appIndex !== -1) {
                oldCategory = catName;
                const oldApp = apps[appIndex];

                // Clean up any legacy .bat file from previous versions
                if (oldApp.type === 'executable') {
                    await deleteLegacyBatFile(id);
                }
                delete updatedApp.batFile;

                const savedApp = { ...updatedApp, id };

                if (category && category !== catName) {
                    apps.splice(appIndex, 1);
                    if (!config.categories[category]) {
                        config.categories[category] = [];
                    }
                    config.categories[category].push(savedApp);
                } else {
                    config.categories[catName][appIndex] = savedApp;
                }
                found = true;
                break;
            }
        }

        if (!found) {
            return res.status(404).json({ error: 'App not found' });
        }

        await writeConfig(config);
        await logMessage(`Updated app "${updatedApp.name}" (from "${oldCategory}" to "${category || oldCategory}")`, 'info');

        res.json({ success: true, message: 'App updated successfully' });
    } catch (error) {
        await logMessage(`Failed to update app: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Move app within category
app.post('/api/apps/:id/move', async (req, res) => {
    try {
        const { id } = req.params;
        const { category, direction, index } = req.body || {};
        const toIndex = Number.isInteger(index);

        if (!category || (!toIndex && !['left', 'right'].includes(direction))) {
            return res.status(400).json({ error: 'Category and either an index or a direction (left/right) are required' });
        }

        const config = await readConfig();

        if (!config.categories[category]) {
            return res.status(404).json({ error: 'Category not found' });
        }

        const apps = config.categories[category];
        const currentIndex = apps.findIndex(a => a.id === id);

        if (currentIndex === -1) {
            return res.status(404).json({ error: 'App not found in specified category' });
        }

        const newIndex = toIndex ? index : currentIndex + (direction === 'left' ? -1 : 1);
        const destination = toIndex ? `to position ${newIndex + 1}` : direction;

        if (newIndex < 0 || newIndex >= apps.length) {
            return res.status(400).json({ error: `Cannot move app ${destination} - outside the category` });
        }

        const [moved] = apps.splice(currentIndex, 1);
        apps.splice(newIndex, 0, moved);

        await writeConfig(config);
        await logMessage(`Moved app "${moved.name}" ${destination} in category "${category}"`, 'info');

        res.json({
            success: true,
            message: `App moved ${destination} successfully`,
            newPosition: newIndex
        });
    } catch (error) {
        await logMessage(`Failed to move app: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Delete app
app.delete('/api/apps/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const config = await readConfig();
        let found = false;
        let deletedApp = null;

        for (const apps of Object.values(config.categories)) {
            const appIndex = apps.findIndex(a => a.id === id);
            if (appIndex !== -1) {
                deletedApp = apps[appIndex];
                if (deletedApp.type === 'executable') {
                    await deleteLegacyBatFile(id);
                }
                apps.splice(appIndex, 1);
                found = true;
                break;
            }
        }

        if (!found) {
            return res.status(404).json({ error: 'App not found' });
        }

        await writeConfig(config);
        await logMessage(`Deleted app "${deletedApp.name}"`, 'info');

        res.json({ success: true, message: 'App deleted successfully' });
    } catch (error) {
        await logMessage(`Failed to delete app: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Create new category
app.post('/api/categories', async (req, res) => {
    try {
        const name = (req.body?.name || '').trim();

        if (!name) {
            return res.status(400).json({ error: 'Category name is required' });
        }

        const config = await readConfig();

        if (config.categories[name]) {
            return res.status(400).json({ error: 'Category already exists' });
        }

        config.categories[name] = [];
        await writeConfig(config);
        await logMessage(`Created category "${name}"`, 'info');

        res.json({ success: true, message: 'Category created successfully' });
    } catch (error) {
        await logMessage(`Failed to create category: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Delete category
app.delete('/api/categories/:name', async (req, res) => {
    try {
        const { name } = req.params;
        const config = await readConfig();

        if (!config.categories[name]) {
            return res.status(404).json({ error: 'Category not found' });
        }

        const apps = config.categories[name];
        for (const a of apps) {
            if (a.type === 'executable') {
                await deleteLegacyBatFile(a.id);
            }
        }

        const appCount = apps.length;
        delete config.categories[name];
        if (config.categoryStyles) {
            delete config.categoryStyles[name];
        }
        await writeConfig(config);
        await logMessage(`Deleted category "${name}" with ${appCount} apps`, 'info');

        res.json({ success: true, message: 'Category deleted successfully' });
    } catch (error) {
        await logMessage(`Failed to delete category: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Update category style
app.put('/api/categories/:name/style', async (req, res) => {
    try {
        const { name } = req.params;
        const { style } = req.body || {};
        const config = await readConfig();
        if (!config.categories[name]) {
            return res.status(404).json({ error: 'Category not found' });
        }
        const allowedStyles = ['', 'compact', 'portrait', 'landscape', 'list', 'large', 'minimal'];
        if (!allowedStyles.includes(style)) {
            return res.status(400).json({ error: `Invalid style. Must be one of: ${allowedStyles.join(', ')}` });
        }
        config.categoryStyles = config.categoryStyles || {};
        config.categoryStyles[name] = style;
        await writeConfig(config);
        await logMessage(`Updated style for category "${name}" to "${style}"`, 'info');
        res.json({ success: true, message: `Category "${name}" style updated to "${style}"` });
    } catch (error) {
        await logMessage(`Failed to update category style: ${error.message}`, 'error');
        res.status(500).json({ error: error.message });
    }
});

// Launch application directly without .bat shell interpolation
app.post('/api/launch/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const config = await readConfig();

        let targetApp = null;
        for (const apps of Object.values(config.categories)) {
            const found = apps.find(a => a.id === id);
            if (found) {
                targetApp = found;
                break;
            }
        }

        if (!targetApp) {
            return res.status(404).json({ error: 'App not found' });
        }

        if (targetApp.type !== 'executable') {
            return res.status(400).json({ error: 'App is not an executable type' });
        }

        const exePath = (targetApp.path || '').trim();
        if (!exePath) {
            return res.status(400).json({ error: 'No executable path specified for this app' });
        }

        try {
            await fs.access(exePath);
        } catch {
            await logMessage(`Executable not found: ${exePath}`, 'error');
            return res.status(404).json({ error: `Executable not found at "${exePath}"` });
        }

        const args = Array.isArray(targetApp.args) ? targetApp.args.map(String) : [];
        const cwd = path.dirname(exePath);

        const child = spawn(exePath, args, {
            cwd,
            detached: true,
            stdio: 'ignore',
            shell: false,
            windowsHide: false
        });

        child.on('error', (spawnErr) => {
            logMessage(`Spawn error for ${targetApp.name}: ${spawnErr.message}`, 'error');
        });
        child.unref();

        await logMessage(`Launched executable: ${targetApp.name} (${exePath})`, 'info');
        res.json({ success: true, message: `Launched ${targetApp.name}` });
    } catch (error) {
        await logMessage(`Launch endpoint error: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to launch application' });
    }
});

// kiosk.js sets this and listens for the exit message
const canExit = Boolean(process.send && process.env.EASYHTUI_KIOSK);

const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const POWER_COMMANDS = {
    // Unlike the common rundll32 command, this doesn't hibernate instead of sleeping
    sleep: [path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command',
        "Add-Type -AssemblyName System.Windows.Forms; if (-not [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)) { exit 1 }"]],
    restart: [path.join(SYSTEM32, 'shutdown.exe'), ['/r', '/t', '0']],
    shutdown: [path.join(SYSTEM32, 'shutdown.exe'), ['/s', '/t', '0']]
};

app.post('/api/power', async (req, res) => {
    const { action } = req.body || {};
    // Never let another computer turn this one off, even if HOST opens up the server
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
        return res.status(403).json({ error: 'Only available on this computer' });
    }

    if (action === 'exit') {
        if (!canExit) return res.status(409).json({ error: 'Easy HTUI was not started by the kiosk launcher' });
        await logMessage('Closing the kiosk', 'info');
        res.json({ success: true });
        process.send({ type: 'exit' });
        return;
    }

    if (typeof action !== 'string' || !Object.hasOwn(POWER_COMMANDS, action)) {
        return res.status(400).json({ error: 'Unknown power action' });
    }

    await logMessage(`Power action: ${action}`, 'info');
    const [command, args] = POWER_COMMANDS[action];
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
    child.on('error', error => logMessage(`Power action ${action} failed: ${error.message}`, 'error'));
    child.on('exit', code => {
        if (code) logMessage(`Power action ${action} failed with code ${code}`, 'error');
    });
    res.json({ success: true });
});

// Get server status and stats
app.get('/api/status', async (req, res) => {
    try {
        const config = await readConfig();
        const totalApps = Object.values(config.categories).reduce((sum, apps) => sum + apps.length, 0);
        const totalCategories = Object.keys(config.categories).length;

        let backupCount = 0;
        try {
            const backupFiles = await fs.readdir(BACKUP_DIR);
            backupCount = backupFiles.filter(f => ALLOWED_BACKUP_NAME.test(f)).length;
        } catch {}

        let launcherCount = 0;
        try {
            const launcherFiles = await fs.readdir(LAUNCHERS_DIR);
            launcherCount = launcherFiles.filter(f => f.endsWith('.bat')).length;
        } catch {}

        res.json({
            status: 'running',
            uptime: process.uptime(),
            canExit,
            stats: {
                totalApps,
                totalCategories,
                backupCount,
                launcherCount
            },
            version: require('./package.json').version
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to get server status' });
    }
});

// Clean up legacy/orphaned .bat files
app.post('/api/cleanup-launchers', async (req, res) => {
    try {
        let deletedCount = 0;
        try {
            const launcherFiles = await fs.readdir(LAUNCHERS_DIR);
            const batFiles = launcherFiles.filter(file => file.endsWith('.bat'));

            for (const batFile of batFiles) {
                const target = path.join(LAUNCHERS_DIR, batFile);
                if (isPathInside(LAUNCHERS_DIR, target)) {
                    await fs.unlink(target);
                    deletedCount++;
                    await logMessage(`Cleaned up legacy launcher: ${batFile}`, 'info');
                }
            }
        } catch (err) {
            if (err.code !== 'ENOENT') throw err;
        }

        res.json({
            success: true,
            message: `Cleaned up ${deletedCount} legacy launcher file${deletedCount === 1 ? '' : 's'}`,
            deletedCount
        });
    } catch (error) {
        await logMessage(`Failed to cleanup launchers: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to cleanup launcher files' });
    }
});

const hasWeatherKey = (weather) => Boolean(weather?.apiKey && weather.apiKey !== 'YOUR_OPENWEATHER_API_KEY');

// OpenWeather if there is a key for it, otherwise Open-Meteo, which needs none
function fetchWeather(weather) {
    const units = weather.units || 'metric';
    return hasWeatherKey(weather)
        ? fetchOpenWeather(weather.apiKey, weather.location, units)
        : fetchOpenMeteo(weather.location, units);
}

async function fetchOpenWeather(apiKey, location, units) {
    return new Promise((resolve, reject) => {
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(location)}&appid=${encodeURIComponent(apiKey)}&units=${encodeURIComponent(units)}`;

        https.get(url, (res) => {
            let data = '';

            res.on('data', (chunk) => {
                data += chunk;
            });

            res.on('end', () => {
                try {
                    const response = JSON.parse(data);

                    if (response.cod === 200) {
                        resolve({
                            success: true,
                            location: response.name,
                            country: response.sys.country,
                            temperature: Math.round(response.main.temp),
                            description: response.weather[0].description,
                            icon: response.weather[0].icon,
                            humidity: response.main.humidity,
                            windSpeed: response.wind.speed,
                            units: units
                        });
                    } else {
                        resolve({
                            success: false,
                            error: response.message || 'Weather data not available'
                        });
                    }
                } catch (error) {
                    reject(new Error('Failed to parse weather API response'));
                }
            });
        }).on('error', (error) => {
            reject(new Error('Failed to fetch weather data: ' + error.message));
        });
    });
}

// In-memory weather cache to avoid burning API quota on reloads
let weatherCache = { key: null, data: null, expiresAt: 0 };

// Weather API endpoint
app.get('/api/weather', async (req, res) => {
    try {
        const config = await readConfig();

        if (!config.weather || !config.weather.enabled) {
            return res.status(404).json({ error: 'Weather feature is disabled' });
        }

        if (!config.weather.location) {
            return res.status(400).json({ error: 'Weather location not configured' });
        }

        const units = config.weather.units || 'metric';
        const ttl = Math.max(60000, Number(config.weather.updateInterval) || 600000);
        const cacheKey = `${config.weather.location}|${units}|${config.weather.apiKey}`;
        const forceRefresh = req.query.refresh === '1';

        if (!forceRefresh && weatherCache.key === cacheKey && weatherCache.data && Date.now() < weatherCache.expiresAt) {
            return res.json({ ...weatherCache.data, cached: true });
        }

        const weatherData = await fetchWeather(config.weather);

        if (weatherData.success) {
            weatherCache = { key: cacheKey, data: weatherData, expiresAt: Date.now() + ttl };
            res.json(weatherData);
        } else {
            res.status(404).json({ error: weatherData.error });
        }
    } catch (error) {
        await logMessage(`Weather API error: ${error.message}`, 'error');
        res.status(500).json({ error: 'Failed to fetch weather data' });
    }
});

app.get('/api/weather/test', async (req, res) => {
    try {
        const config = await readConfig();

        const testResult = {
            timestamp: new Date().toISOString(),
            configExists: !!config.weather,
            weatherEnabled: config.weather?.enabled || false,
            hasApiKey: hasWeatherKey(config.weather),
            apiKeyLength: config.weather?.apiKey?.length || 0,
            location: config.weather?.location || 'Not set',
            units: config.weather?.units || 'Not set',
            updateInterval: config.weather?.updateInterval || 'Not set'
        };

        if (testResult.weatherEnabled && config.weather.location) {
            try {
                const weatherData = await fetchWeather(config.weather);
                testResult.apiCallResult = weatherData.success ? 'SUCCESS' : 'FAILED';
                testResult.apiError = weatherData.success ? null : weatherData.error;
                testResult.weatherData = weatherData.success ? weatherData : null;
            } catch (apiError) {
                testResult.apiCallResult = 'ERROR';
                testResult.apiError = apiError.message;
            }
        } else {
            testResult.apiCallResult = 'SKIPPED';
            testResult.apiError = 'Turn the weather on, enter a location and save first';
        }

        res.json(testResult);
    } catch (error) {
        res.status(500).json({
            error: 'Test failed',
            message: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

// Serve the main application
app.get('/', (req, res) => {
    res.sendFile(path.join(staticDir, 'index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
    logMessage(`Server error: ${err.message}`, 'error');
    res.status(500).json({ error: 'Internal server error' });
});

// Initialize and start server
async function startServer() {
    try {
        await ensureDirectories();
        await logMessage('Easy HTUI server starting...', 'info');

        return await new Promise((resolve, reject) => {
            const server = app.listen(PORT, HOST, () => {
                logMessage(`Server running on http://${HOST}:${PORT}`, 'info');
                console.log(`Access the app at: http://${HOST}:${PORT}`);
                resolve(server);
            });
            server.on('error', reject);
        });
    } catch (error) {
        await logMessage(`Failed to start server: ${error.message}`, 'error');
        process.exit(1);
    }
}

process.on('SIGINT', async () => {
    await logMessage('Shutting down server...', 'info');
    process.exit(0);
});

startServer();
