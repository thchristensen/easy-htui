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

Double-click `launcher.bat`. It installs dependencies on first run, starts the server in the background, and opens the dashboard fullscreen in Chrome. Press **Alt+F4** to close the kiosk; the server stops with it. To start with Windows, put a shortcut to `launcher.bat` in your Startup folder (`Win+R`, then `shell:startup`).

If something goes wrong, look in `logs/`. `stop.bat` stops the server by hand.

The kiosk uses its own Chrome profile in `%LOCALAPPDATA%\EasyHTUI\ChromeProfile`, so you need to sign in to your streaming services there once.

### Return to the Dashboard with a Controller

Websites can't be controlled by the dashboard, so this needs a small Chrome extension, installed once by hand:

1. Close the kiosk and run `install-controller-home.bat`. It opens the kiosk's Chrome profile in a normal window.
2. Go to `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `kiosk-extension` folder.
4. Close Chrome and start the kiosk again.

Then hold **View + Menu** (Share + Options on PlayStation) on any website to go back. It assumes the default port, 3000.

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
- **Menu**: Toggle admin mode
- **X Button**: Enter or leave the admin panel (left/right adjusts the card size slider)
- **View + Menu (hold)**: Return from a website (needs the extension above)
- Hold a direction to keep moving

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
├── kiosk.js                # Runs the server and Chrome kiosk without console windows
├── kiosk-extension/        # Optional Chrome extension: controller button to return home
├── test/                   # Automated tests (npm test)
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
├── install-controller-home.bat  # Opens the kiosk profile to install the extension
└── stop.bat                # Stops the background server
```

## License

MIT
