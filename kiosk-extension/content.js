// Hold View + Menu (Share + Options on PlayStation) to go back to the dashboard.
// Nothing about the page is read or changed.
(() => {
    if (location.origin === 'http://127.0.0.1:3000') return;

    const VIEW_BUTTON = 8;
    const MENU_BUTTON = 9;
    const HOLD_MS = 700;
    let heldSince = null;

    setInterval(() => {
        const held = !document.hidden && Array.from(navigator.getGamepads()).some(pad =>
            pad?.buttons[VIEW_BUTTON]?.pressed && pad.buttons[MENU_BUTTON]?.pressed);

        if (!held) {
            heldSince = null;
        } else if (heldSince === null) {
            heldSince = Date.now();
        } else if (Date.now() - heldSince >= HOLD_MS) {
            heldSince = Infinity; // once per hold
            chrome.runtime.sendMessage('go-home');
        }
    }, 100);
})();
