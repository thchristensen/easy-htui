![screenshot](https://i.imgur.com/xEW590b.png "Easy HTUI Screenshot")

# Easy HTUI

A customizable entertainment hub for managing your apps, games, and streaming services. Designed for TV setups, HTPCs, and kiosks with full keyboard and controller navigation.

## Features

- **Electron Desktop App & Browser Mode** with system tray, global hotkey (`Alt+\`` by default), and sandboxed web app overlay with Home / Back / Reload controls
- **Keyboard & Controller Navigation** with full Xbox/PlayStation controller support
- **Admin Mode** (`Ctrl+A`) for adding, editing, reordering, and deleting apps and categories without touching code
- **Custom Icons & Steam Metadata** — fetch Steam game artwork automatically or upload local icons (PNG, JPG, GIF, WEBP, ICO)
- **Category Styles** (`default`, `compact`, `portrait`, `landscape`, `list`, `large`, `minimal`)
- **Recently Used** row tracked automatically in `localStorage`
- **Weather Widget** powered by OpenWeather with configurable update interval and connection testing
- **Atomic Config Backups** with timestamped rotation and export/import

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 18 or higher (20 recommended)

### Run as Desktop App (Electron)

```bash
npm install
npm run electron
```

### Run as Local Web Server

```bash
npm install
npm start
```

Or double-click `launcher.bat` on Windows to start the server and open `http://127.0.0.1:3000`.

### Build Windows Installer & Portable Executable

```bash
npm run build
```

## Usage

### Navigation Controls

- **Arrow Keys**: Navigate between apps
- **Enter / Space**: Launch selected app (or edit in admin mode)
- **Type**: Start searching immediately
- **`/` or `F`**: Focus search box
- **Escape / Browser Home**: Exit navigation mode, close modals, or return to the dashboard from a web app
- **Ctrl+A**: Toggle admin mode (disabled while typing in form inputs)
- **F11**: Toggle fullscreen (Electron)
- **Alt+`** (configurable in App Settings): Global show/hide hotkey (Electron)

### Controller Support

- **D-Pad / Left Stick**: Navigate
- **A Button**: Launch / Select
- **B Button**: Back / Cancel

### App Types

- **Website**: Any `http://` or `https://` URL (opens inside a sandboxed overlay in Electron)
- **Steam Game**: `steam://rungameid/APPID` (with built-in Steam Store metadata fetcher)
- **Epic Games**: `com.epicgames.launcher://...`
- **Executable**: Full local path to an executable (launched directly without shell `.bat` interpolation)

## Configuration & Data Locations

- **Electron mode**: Stored in `%APPDATA%\Easy HTUI\` (`config/config.json`, `config/backups/`, `user_assets/`, `logs/`)
- **Standalone server mode**: Stored in the project directory (`config/config.json`, `config/backups/`, `user_assets/`, `logs/`)

## File Structure

```text
easy-htui/
├── main.js                 # Electron main process, tray, hotkey, sandboxed WebContentsView
├── preload.js              # Minimal IPC bridge (dashboard origin only)
├── server.js               # Local Express API (bound to 127.0.0.1)
├── index.html              # Main interface shell
├── default_config.json     # Initial configuration template
├── js/
│   ├── app.js              # App controller & card rendering
│   └── modules/
│       ├── admin.js        # Admin mode, CRUD forms, icon uploads, confirm modal
│       ├── navigation.js   # Keyboard & gamepad navigation
│       ├── weather.js      # OpenWeather widget & settings
│       └── utils.js        # Shared helpers (HTML escaping, modal state)
├── assets/
│   ├── css/style.css       # Styles and category presets
│   ├── icons/              # Bundled app & tray icons
│   └── images/             # Background textures
├── launcher.bat            # Standalone Windows launcher
└── stop.bat                # Stops standalone server window
```

## License

MIT
