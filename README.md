![screenshot](https://i.imgur.com/xEW590b.png "Easy HTUI Screenshot")

# Easy HTUI

A customizable entertainment hub for managing your apps, games, and streaming services. Designed for TV setups, HTPCs, and kiosks with full keyboard and controller navigation.

**Runs on Windows 10 and 11.**

## Features

- **Kiosk Launcher** (`launcher.bat`) that opens the dashboard borderless and fullscreen in Edge or Chrome
- **Controller and Remote Support on Websites** (optional browser extension) for browsing, video controls, and getting back to the dashboard
- **Keyboard & Controller Navigation** with full Xbox/PlayStation controller support
- **Admin Mode** (`Ctrl+A`) for adding, editing, reordering, and deleting apps and categories without touching code
- **Custom Icons & Steam Metadata** — fetch Steam game artwork automatically or upload local icons (PNG, JPG, GIF, WEBP, ICO)
- **Category Styles** (`default`, `compact`, `portrait`, `landscape`, `list`, `large`, `minimal`)
- **Recently Used** row tracked automatically in `localStorage`
- **Weather Widget** that needs no API key (Open-Meteo), or uses your OpenWeather key if you have one
- **Return from Games** with Home on a remote or a button combination on a controller
- **Power Menu** for sleep, restart, shut down, and closing the kiosk
- **Atomic Config Backups** with timestamped rotation and export/import

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 18 or higher (20 recommended)
- Microsoft Edge (included with Windows) or [Google Chrome](https://www.google.com/chrome/) for kiosk mode. Edge is used if both are installed. To use Chrome instead, run `setx EASYHTUI_BROWSER chrome`, then sign out of Windows and back in

### Run in Kiosk Mode (Windows)

Double-click `launcher.bat`. It installs dependencies on first run, starts the server in the background, and opens the dashboard fullscreen. Press **Alt+F4** or use the power menu to close the kiosk; the server stops with it. To start with Windows, put a shortcut to `launcher.bat` in your Startup folder (`Win+R`, then `shell:startup`).

If something goes wrong, look in `logs/`. `stop.bat` stops the server by hand.

The kiosk uses its own browser profile in `%LOCALAPPDATA%\EasyHTUI`, so you need to sign in to your streaming services there once.

### Use a Controller on Websites

The dashboard can't control other websites, so this needs a small browser extension, installed once by hand:

1. Close the kiosk and run `install-controller-support.bat`. It opens the kiosk's browser profile in a normal window.
2. Go to `edge://extensions` (Chrome: `chrome://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `kiosk-extension` folder. The script puts its path on your clipboard.
4. Close the browser and start the kiosk again.

Keep the Easy HTUI folder where it is, because the browser loads the extension from there. After updating Easy HTUI, press the extension's reload button on the same page.

| Button | On a website |
| --- | --- |
| D-pad | Jump between links and buttons |
| Left stick | Move a pointer |
| Right stick | Scroll |
| A | Select |
| B | Back, or leave an embedded player |
| X | Play / pause |
| LB / RB | Skip back / forward 10 seconds |
| Y | Fill the screen with the video |
| Hold View + Menu | Return to the dashboard (Share + Options on PlayStation) |

With a remote control (or keyboard):

| Button | On a website |
| --- | --- |
| Arrows | Jump between links and buttons. Left / right skip 10 seconds in a full-size video |
| OK / Enter | Select. Play / pause in a full-size video |
| Back | Go back a page |
| Menu | Fill the screen with the video |
| Home | Return to the dashboard |

Good to know:

- The browser will say the extension can read and change your data on all websites. It needs that to find links and videos. It doesn't collect or send anything, and the code is in `kiosk-extension/`.
- You still need a keyboard to type, for example to sign in or search.
- Some sites may ignore certain buttons, because browsers can tell these presses from real clicks.
- Cloud gaming sites such as Xbox and GeForce NOW keep the controller for themselves. Only View + Menu works there.
- If Steam is running, its desktop layout may also move the mouse with your controller. Turn that off in Steam's controller settings.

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
- **M** (admin mode): Move the selected app with the arrow keys, then Enter to drop or Escape to cancel

### Controller Support

- **D-Pad / Left Stick**: Navigate
- **A Button**: Launch / Select
- **B Button**: Back / Cancel
- **Menu**: Toggle admin mode
- **View** (Share on PlayStation): Power menu
- **Y Button** (admin mode): Pick up the selected app, move it with the D-pad, then A to drop or B to cancel
- **X Button**: Enter or leave the admin panel (left/right adjusts the card size slider)
- See [Use a Controller on Websites](#use-a-controller-on-websites) for controls outside the dashboard
- Hold a direction to keep moving
- The dashboard ignores the controller while another program is in front

### Remote Control

Remotes that act as a keyboard work, such as most with a USB receiver, or an infrared remote with a Flirc receiver.

- **Arrows / OK**: Navigate and launch
- **Back**: Close a pop-up, clear the search, or leave admin mode
- **Home**: Go to the first app
- **Menu**: Power menu

If a button doesn't work, `remote-test.ps1` shows what each button sends.

### Return from Games and Programs

In kiosk mode, press **Home** on a remote, or hold **View + Menu** (Share + Options on PlayStation) for about a second. The game keeps running in the background, so quit it from its own menu when you are done. The dashboard also comes back when a program closes and leaves only the desktop.

- Works with Xbox (XInput), DualShock 4 and DualSense controllers. The game sees the buttons as well.
- Programs running as administrator may not give way.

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
├── open-meteo.js           # Weather without an API key
├── kiosk-helper.cs         # Brings the dashboard back from games (started by kiosk.js)
├── kiosk.js                # Runs the server and kiosk browser without console windows
├── kiosk-extension/        # Optional browser extension: controller support on websites
├── test/                   # Automated tests (npm test)
├── index.html              # Main interface shell
├── default_config.json     # Initial configuration template
├── js/
│   ├── app.js              # App controller & card rendering
│   └── modules/
│       ├── admin.js        # Admin mode, CRUD forms, icon uploads, confirm modal
│       ├── navigation.js   # Keyboard & gamepad navigation
│       ├── weather.js      # Weather widget & settings
│       ├── power.js        # Power menu
│       └── utils.js        # Shared helpers (HTML escaping, modal state)
├── assets/
│   ├── css/style.css       # Styles and category presets
│   ├── icons/              # Bundled app icons
│   └── images/             # Background textures
├── remote-test.ps1         # Shows what each button on a remote control sends
├── launcher.bat            # Windows kiosk launcher
├── install-controller-support.bat  # Opens the kiosk profile to install the extension
└── stop.bat                # Stops the background server
```

## License

MIT
