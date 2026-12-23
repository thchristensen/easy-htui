// Compiles the helper the way kiosk.js does and checks how it reads controllers.
// Switching windows would disturb whoever is using the computer, so that isn't tested here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const DUALSHOCK4 = 0x09CC, DUALSENSE = 0x0CE6;
// [name, maker, product, report number, report length, position of the buttons, buttons, expected]
const CASES = [
    ['DualShock 4 USB', 0x054C, DUALSHOCK4, 0x01, 64, 6, 0x30, 'True'],
    ['DualShock 4 Bluetooth', 0x054C, DUALSHOCK4, 0x11, 78, 8, 0x30, 'True'],
    ['DualSense USB', 0x054C, DUALSENSE, 0x01, 64, 9, 0x30, 'True'],
    ['DualSense simple Bluetooth', 0x054C, DUALSENSE, 0x01, 78, 6, 0x30, 'True'],
    ['DualSense Bluetooth', 0x054C, DUALSENSE, 0x31, 78, 10, 0x30, 'True'],
    ['only Share', 0x054C, DUALSHOCK4, 0x01, 64, 6, 0x10, 'False'],
    ['only Options', 0x054C, DUALSENSE, 0x31, 78, 10, 0x20, 'False'],
    ['with other buttons', 0x054C, DUALSHOCK4, 0x01, 64, 6, 0xFF, 'True'],
    ['report without buttons', 0x054C, DUALSHOCK4, 0x05, 64, 6, 0x30, 'null'],
    ['report cut short', 0x054C, DUALSENSE, 0x31, 9, 8, 0x30, 'null'],
    ['another maker', 0x1234, DUALSHOCK4, 0x01, 64, 6, 0x30, 'null']
];

test('recognises the return buttons on PlayStation controllers', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
    const checks = CASES.map(([, maker, product, report, length, at, buttons]) =>
        `$r = New-Object byte[] ${length}; $r[0] = ${report}; $r[${at}] = ${buttons}; $v = [KioskHelper]::IsPlayStationHolding(${maker}, ${product}, $r); if ($null -eq $v) { 'null' } else { "$v" }`);
    const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
        `$ErrorActionPreference = 'Stop'; Add-Type -Path $env:HTUI_HELPER -ReferencedAssemblies System.Windows.Forms; ${checks.join('; ')}`
    ], { encoding: 'utf8', env: { ...process.env, HTUI_HELPER: path.join(__dirname, '..', 'kiosk-helper.cs') } });
    assert.deepEqual(output.trim().split(/\r?\n/).map((result, i) => `${CASES[i][0]}: ${result}`), CASES.map(([name, , , , , , , expected]) => `${name}: ${expected}`));
});
