![screenshot](https://i.imgur.com/xEW590b.png "Easy HTUI Screenshot")

# Easy HTUI

A customizable entertainment hub for managing your apps, games, and streaming services. Designed for TV setups, HTPCs, and kiosks with full keyboard and controller navigation.

## Features

- **Kiosk Launcher** (`launcher.bat`) that opens the dashboard borderless and fullscreen in Chrome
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
- [Google Chrome](https://www.google.com/chrome/) for kiosk mode

### Run in Kiosk Mode (Windows)

Double-click `launcher.bat`. It installs dependencies on first run, starts the server, and opens the dashboard fullscreen in Chrome. Press **Alt+F4** to close the kiosk, then any key in the launcher window to stop the server.

The kiosk uses its own Chrome profile in `%LOCALAPPDATA%\EasyHTUI\ChromeProfile`, so you need to sign in to your streaming services there once.

### Run as Local Web Server

```bash
npm install
npm start
```

Then open `http://127.0.0.1:3000`.

## Usage

### Navigation Controls

- **Arrow Keys**: Navigate between apps
- **Enter / Space**: Launch selected app (or edit in admin mode)
- **Type**: Start searching immediately
- **`/` or `F`**: Focus search box
- **Escape**: Exit navigation mode or close modals
- **Alt+Left**: Go back to the dashboard from a website
- **Ctrl+A**: Toggle admin mode (disabled while typing in form inputs)

### Controller Support

- **D-Pad / Left Stick**: Navigate
- **A Button**: Launch / Select
- **B Button**: Back / Cancel

### App Types

- **Website**: Any `http://` or `https://` URL
- **Steam Game**: `steam://rungameid/APPID` (with built-in Steam Store metadata fetcher)
- **Epic Games**: `com.epicgames.launcher://...`
- **Executable**: Full local path to an executable (launched directly without shell `.bat` interpolation)

## Configuration & Data Locations

Stored in the project directory (`config/config.json`, `config/backups/`, `user_assets/`, `logs/`)

## File Structure

```text
easy-htui/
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
│   ├── icons/              # Bundled app icons
│   └── images/             # Background textures
├── launcher.bat            # Windows kiosk launcher
└── stop.bat                # Stops standalone server window
```

## License

MIT
