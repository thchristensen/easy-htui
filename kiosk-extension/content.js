// Controls websites with a game controller. Runs in every frame of a page, but
// only the focused frame reacts, so embedded players work too. It sends nothing
// anywhere: page content is only used to find what can be selected.
(() => {
    const BUTTON = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, VIEW: 8, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
    const REPEAT_DELAY = 400;
    const REPEAT_INTERVAL = 120;
    const HOME_HOLD_MS = 700;
    const SEEK_SECONDS = 10;
    const STICK_DEADZONE = 0.2;
    const POINTER_SPEED = 0.9; // pixels per ms with the stick fully over
    const SCROLL_SPEED = 1.4;

    // Cloud gaming sites need the controller themselves. Going home still works.
    const PASS_THROUGH = ['xbox.com', 'geforcenow.com', 'luna.amazon.com', 'luna.amazon.co.uk', 'boosteroid.com'];
    // Players that break if a script moves the video itself: use their own buttons
    const SEEK_BUTTONS = {
        'netflix.com': { back: '[data-uia="control-back10"]', forward: '[data-uia="control-forward10"]' }
    };

    const isTop = window === window.top;
    const onHost = (host) => location.hostname === host || location.hostname.endsWith(`.${host}`);
    const passThrough = PASS_THROUGH.some(onHost);
    const send = (message) => {
        // Throws once the extension has been reloaded or removed
        try { chrome.runtime.sendMessage(message)?.catch?.(() => {}); } catch { /* page needs a refresh */ }
    };

    // ── The dashboard handles the controller itself ─────────────────────────

    if (['127.0.0.1', 'localhost'].includes(location.hostname)) {
        // Sites on this PC might be the dashboard, so wait until we can tell
        document.addEventListener('DOMContentLoaded', () => {
            if (document.querySelector('meta[name="application-name"][content="Easy HTUI"]')) {
                if (isTop) chrome.storage.local.set({ dashboard: location.origin });
            } else {
                start();
            }
        });
    } else {
        start();
    }

    function start() {
        // ── Highlight ring, pointer and hint ────────────────────────────────

        let overlay = null;
        let current = null;      // element selected with the D-pad
        let pointer = null;      // { x, y } while the stick pointer is in use

        function getOverlay() {
            if (!overlay) {
                const host = document.createElement('div');
                host.popover = 'manual'; // shows above fullscreen video and dialogs
                host.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:none;overflow:hidden;pointer-events:none;z-index:2147483647';
                const root = host.attachShadow({ mode: 'closed' });
                root.innerHTML = `<style>
                    div { position: fixed; box-sizing: border-box; display: none; }
                    #ring { border: 4px solid #8fb0ff; border-radius: 8px; box-shadow: 0 0 0 2px #000a, 0 0 18px #8fb0ffaa; }
                    #pointer { width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; background: #8fb0ffcc; border: 3px solid #fff; box-shadow: 0 0 0 2px #000a; }
                    #hint { left: 50%; bottom: 40px; transform: translateX(-50%); padding: 12px 22px; border-radius: 10px; background: #0f131df0; color: #fff; font: 18px "Segoe UI", sans-serif; white-space: nowrap; }
                </style><div id="ring"></div><div id="pointer"></div><div id="hint"></div>`;
                overlay = { host, ring: root.getElementById('ring'), pointer: root.getElementById('pointer'), hint: root.getElementById('hint') };
            }
            if (!overlay.host.isConnected) document.documentElement.append(overlay.host);
            return overlay;
        }

        // Things shown later sit on top, so reopen the overlay to go above them
        function raiseOverlay() {
            const { host } = getOverlay();
            try {
                if (host.matches(':popover-open')) host.hidePopover();
                host.showPopover();
            } catch { /* page is being torn down */ }
        }

        function drawOverlay() {
            if (!overlay) return;
            const showRing = current?.isConnected && !pointer && !filled;
            overlay.ring.style.display = showRing ? 'block' : 'none';
            if (showRing) {
                const rect = current.getBoundingClientRect();
                Object.assign(overlay.ring.style, {
                    left: `${rect.left - 6}px`, top: `${rect.top - 6}px`,
                    width: `${rect.width + 12}px`, height: `${rect.height + 12}px`
                });
            }
            overlay.pointer.style.display = pointer ? 'block' : 'none';
            if (pointer) Object.assign(overlay.pointer.style, { left: `${pointer.x}px`, top: `${pointer.y}px` });
        }

        function clearSelection() {
            current = null;
            pointer = null;
            drawOverlay();
        }

        // Shown the first few times only
        async function showHint() {
            const { hintsShown } = await chrome.storage.local.get({ hintsShown: 0 });
            if (hintsShown >= 3) return;
            chrome.storage.local.set({ hintsShown: hintsShown + 1 });
            const { hint } = getOverlay();
            hint.textContent = 'D-pad or left stick: move  ·  A: select  ·  B: back  ·  Hold View + Menu: dashboard';
            hint.style.display = 'block';
            raiseOverlay();
            setTimeout(() => { hint.style.display = 'none'; }, 6000);
        }

        // ── Finding things to select ────────────────────────────────────────

        const SELECTABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [contenteditable="true"], [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"]';

        function* findSelectable(root) {
            for (const element of root.querySelectorAll('*')) {
                if (element.matches(SELECTABLE) && !element.disabled) yield element;
                if (element.shadowRoot) yield* findSelectable(element.shadowRoot);
            }
        }

        function elementAt(x, y) {
            let element = document.elementFromPoint(x, y);
            while (element?.shadowRoot) {
                const inner = element.shadowRoot.elementFromPoint(x, y);
                if (!inner || inner === element) break;
                element = inner;
            }
            return element;
        }

        function parentOf(element) {
            return element.parentElement || element.getRootNode().host || null;
        }

        function isInside(element, ancestor) {
            for (let node = element; node; node = parentOf(node)) if (node === ancestor) return true;
            return false;
        }

        // Visible, and not covered by something else such as a dialog
        function isReachable(element, rect) {
            if (rect.width < 8 || rect.height < 8) return false;
            if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
            const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2;
            const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2;
            const onScreen = rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight;
            if (!onScreen) return true; // can't tell until it is scrolled into view
            const hit = elementAt(x, y);
            return Boolean(hit) && (isInside(hit, element) || isInside(element, hit));
        }

        function getCandidates() {
            const candidates = [];
            for (const element of findSelectable(document)) {
                const rect = element.getBoundingClientRect();
                // Look up to one screen beyond the edges
                if (rect.bottom < -innerHeight || rect.top > innerHeight * 2 || rect.right < -innerWidth || rect.left > innerWidth * 2) continue;
                if (!isReachable(element, rect)) continue;
                // A link wrapped around a button of the same size is one target
                const previous = candidates[candidates.length - 1];
                if (previous && isInside(element, previous.element)
                    && Math.abs(previous.rect.width - rect.width) < 12 && Math.abs(previous.rect.height - rect.height) < 12) continue;
                candidates.push({ element, rect });
            }
            return candidates;
        }

        // Distance to a candidate in a direction, or null if it isn't that way.
        // Being out of line costs more than being further away.
        function distance(from, to, direction) {
            const horizontal = direction === 'left' || direction === 'right';
            const [start, end, sideStart, sideEnd] = horizontal
                ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
            const forward = direction === 'right' || direction === 'down';
            const gap = forward ? to[start] - from[end] : from[start] - to[end];
            const centreShift = ((to[start] + to[end]) - (from[start] + from[end])) / 2 * (forward ? 1 : -1);
            const overlapAllowed = Math.min(from[end] - from[start], to[end] - to[start]) / 2;
            if (centreShift <= 1 || gap < -overlapAllowed) return null;
            const outOfLine = Math.max(0, to[sideStart] - from[sideEnd], from[sideStart] - to[sideEnd]);
            const sideShift = Math.abs((to[sideStart] + to[sideEnd]) - (from[sideStart] + from[sideEnd])) / 2;
            return Math.max(gap, 0) + outOfLine * 3 + sideShift * 0.2;
        }

        function select(element) {
            pointer = null;
            current = element;
            // Focusing an embedded page would hand control to it. That is what A is for.
            if (element.tagName === 'IFRAME') document.activeElement?.blur();
            else element.focus({ preventScroll: true });
            element.scrollIntoView({ block: 'center', inline: 'nearest' });
            const rect = element.getBoundingClientRect();
            hover(element, rect.left + rect.width / 2, rect.top + rect.height / 2);
            raiseOverlay();
        }

        function move(direction) {
            const candidates = getCandidates();
            const usable = current?.isConnected && !pointer;
            const currentRect = usable ? current.getBoundingClientRect() : null;

            if (!currentRect) {
                // Start from the pointer, or the first thing on screen
                const visible = candidates.filter(({ rect }) => rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0);
                const from = pointer || { x: 0, y: 0 };
                const nearest = visible
                    .map(({ element, rect }) => ({ element, score: Math.hypot((rect.left + rect.width / 2) - from.x, (rect.top + rect.height / 2) - from.y) }))
                    .sort((a, b) => a.score - b.score)[0];
                if (nearest) select(nearest.element);
                return;
            }

            let best = null;
            for (const { element, rect } of candidates) {
                if (element === current) continue;
                const score = distance(currentRect, rect, direction);
                if (score !== null && (!best || score < best.score)) best = { element, score };
            }
            if (best) select(best.element);
            else if (direction === 'up' || direction === 'down') scroll((direction === 'up' ? -1 : 1) * innerHeight * 0.6);
        }

        // ── Acting on the page ──────────────────────────────────────────────

        function hover(element, x, y) {
            const options = { bubbles: true, composed: true, cancelable: true, view: window, clientX: x, clientY: y };
            element.dispatchEvent(new PointerEvent('pointerover', { ...options, pointerType: 'mouse' }));
            element.dispatchEvent(new MouseEvent('mouseover', options));
            element.dispatchEvent(new PointerEvent('pointermove', { ...options, pointerType: 'mouse' }));
            element.dispatchEvent(new MouseEvent('mousemove', options));
        }

        function activate(element, x, y) {
            if (element.tagName === 'IFRAME') {
                element.focus();
                element.contentWindow.focus();
                clearSelection();
                return;
            }
            if (element.tagName === 'SELECT') {
                // Browsers only open the list for a real click, so step through it
                element.selectedIndex = (element.selectedIndex + 1) % element.options.length;
                element.dispatchEvent(new Event('input', { bubbles: true }));
                element.dispatchEvent(new Event('change', { bubbles: true }));
                return;
            }
            // New windows would be blocked, and there is no way to close one here
            const link = element.closest('a[href]');
            if (link && link.target && link.target !== '_self') link.target = '_self';

            const options = { bubbles: true, composed: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
            element.dispatchEvent(new PointerEvent('pointerdown', { ...options, buttons: 1, pointerType: 'mouse', isPrimary: true }));
            element.dispatchEvent(new MouseEvent('mousedown', { ...options, buttons: 1 }));
            element.focus?.({ preventScroll: true });
            element.dispatchEvent(new PointerEvent('pointerup', { ...options, pointerType: 'mouse', isPrimary: true }));
            element.dispatchEvent(new MouseEvent('mouseup', options));
            if (element.click) element.click();
            else element.dispatchEvent(new MouseEvent('click', options));
        }

        function activateSelection() {
            if (pointer) {
                const element = elementAt(pointer.x, pointer.y);
                if (element) activate(element, pointer.x, pointer.y);
            } else if (current?.isConnected) {
                const rect = current.getBoundingClientRect();
                activate(current, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }
        }

        function movePointer(dx, dy) {
            if (!pointer) {
                const rect = current?.isConnected ? current.getBoundingClientRect() : null;
                pointer = rect
                    ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
                    : { x: innerWidth / 2, y: innerHeight / 2 };
                raiseOverlay();
            }
            pointer.x = Math.min(innerWidth - 1, Math.max(0, pointer.x + dx));
            pointer.y = Math.min(innerHeight - 1, Math.max(0, pointer.y + dy));
            const element = elementAt(pointer.x, pointer.y);
            if (element) hover(element, pointer.x, pointer.y);
        }

        // Scroll whatever is under the selection, or else the page
        function scroll(amount) {
            let node = pointer ? elementAt(pointer.x, pointer.y) : current;
            for (; node; node = parentOf(node)) {
                if (node.scrollHeight > node.clientHeight + 4 && node !== document.body && node !== document.documentElement
                    && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
                    const before = node.scrollTop;
                    node.scrollTop += amount;
                    if (node.scrollTop !== before) return;
                }
            }
            window.scrollBy({ top: amount, behavior: 'instant' });
        }

        // ── Video ───────────────────────────────────────────────────────────

        let filled = null; // elements stretched to fill the window

        function findVideo() {
            return Array.from(document.querySelectorAll('video'))
                .map(video => ({ video, rect: video.getBoundingClientRect() }))
                .filter(({ video, rect }) => rect.width > 200 && rect.height > 100 && video.checkVisibility())
                .sort((a, b) => (a.video.paused - b.video.paused) || (b.rect.width * b.rect.height - a.rect.width * a.rect.height))[0]?.video;
        }

        // Fullscreen needs a real click, but the kiosk already fills the screen, so
        // stretching the player over the page looks the same
        function setFilled(target, inner) {
            if (filled) {
                for (const { element, style } of filled) {
                    if (style === null) element.removeAttribute('style');
                    else element.setAttribute('style', style);
                }
                filled = null;
                window.dispatchEvent(new Event('resize'));
                return;
            }
            filled = [];
            const apply = (element, css) => {
                filled.push({ element, style: element.getAttribute('style') });
                for (const [name, value] of Object.entries(css)) element.style.setProperty(name, value, 'important');
            };
            apply(target, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0', 'box-sizing': 'border-box', 'z-index': '2147483646', background: '#000' });
            for (let node = inner; node && node !== target; node = parentOf(node)) {
                apply(node, { left: '0', top: '0', width: '100%', height: '100%', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0' });
            }
            if (inner) inner.style.setProperty('object-fit', 'contain', 'important');
            else if (target.tagName === 'VIDEO') target.style.setProperty('object-fit', 'contain', 'important');
            apply(document.documentElement, { overflow: 'hidden' }); // hides the scrollbar
            // These would trap a fixed element inside its parent
            for (let node = parentOf(target); node && node !== document.documentElement; node = parentOf(node)) {
                apply(node, { transform: 'none', filter: 'none', perspective: 'none', contain: 'none', 'container-type': 'normal', 'will-change': 'auto', 'backdrop-filter': 'none', overflow: 'visible', 'z-index': 'auto', 'clip-path': 'none' });
            }
            window.dispatchEvent(new Event('resize'));
        }

        // Include the player's own subtitles and controls: the largest parent that
        // is about the same size as the video
        function findPlayer(video) {
            const size = video.getBoundingClientRect();
            let player = video;
            for (let node = parentOf(video); node && node !== document.body; node = parentOf(node)) {
                const rect = node.getBoundingClientRect();
                if (rect.width > size.width * 1.15 || rect.height > size.height * 1.15) break;
                if (rect.width >= size.width * 0.95 && rect.height >= size.height * 0.95) player = node;
            }
            return player;
        }

        function toggleFill() {
            if (filled) {
                setFilled();
            } else {
                const video = findVideo();
                if (!video) return;
                const player = findPlayer(video);
                setFilled(player, player === video ? null : video);
            }
            // Ask the page around an embedded player to make room for it
            if (!isTop) window.parent.postMessage({ easyHtuiFill: Boolean(filled) }, '*');
        }

        let lastFillPress = -Infinity;
        window.addEventListener('message', (event) => {
            if (typeof event.data?.easyHtuiFill !== 'boolean') return;
            // Only just after a real button press, so adverts can't enlarge themselves
            if (performance.now() - lastFillPress > 1500 || event.data.easyHtuiFill === Boolean(filled)) return;
            const frame = Array.from(document.querySelectorAll('iframe')).find(({ contentWindow }) => contentWindow === event.source);
            if (!frame) return;
            setFilled(frame, null);
            if (!isTop) window.parent.postMessage({ easyHtuiFill: Boolean(filled) }, '*');
        });

        function seek(video, seconds) {
            const site = Object.keys(SEEK_BUTTONS).find(onHost);
            if (site) {
                document.querySelector(SEEK_BUTTONS[site][seconds < 0 ? 'back' : 'forward'])?.click();
            } else if (Number.isFinite(video.duration) || video.seekable.length > 0) {
                video.currentTime = Math.max(0, video.currentTime + seconds);
            }
        }

        chrome.runtime.onMessage.addListener(({ type, action }) => {
            if (type !== 'video') return;
            if (action === 'fill') {
                toggleFill();
                return;
            }
            const video = findVideo();
            if (!video) return;
            // Players hide their controls until the mouse moves
            const rect = video.getBoundingClientRect();
            hover(video, rect.left + rect.width / 2, rect.top + rect.height / 2);
            if (action === 'play') {
                if (video.paused) video.play().catch(() => {});
                else video.pause();
            } else {
                seek(video, action === 'back' ? -SEEK_SECONDS : SEEK_SECONDS);
            }
        });

        // ── Reading the controller ──────────────────────────────────────────

        const nextFireTimes = {};
        let waitForRelease = false; // ignore buttons still held from the last page or frame
        let wasActive = null;       // null until the controller is first seen
        let homeHeldSince = null;
        let lastFrame = 0;
        let running = false;

        function getPads() {
            // Embedded pages may be refused access to the controller
            try { return Array.from(navigator.getGamepads()).filter(Boolean); } catch { return []; }
        }

        function fires(button, down, repeat) {
            const now = performance.now();
            if (!down) {
                delete nextFireTimes[button];
                return false;
            }
            if (nextFireTimes[button] === undefined) {
                nextFireTimes[button] = now + REPEAT_DELAY;
                return true;
            }
            if (repeat && now >= nextFireTimes[button]) {
                nextFireTimes[button] = now + REPEAT_INTERVAL;
                return true;
            }
            return false;
        }

        function checkHome(isDown) {
            if (!isTop) return;
            if (!isDown(BUTTON.VIEW) || !isDown(BUTTON.MENU)) {
                homeHeldSince = null;
            } else if (homeHeldSince === null) {
                homeHeldSince = performance.now();
            } else if (performance.now() - homeHeldSince >= HOME_HOLD_MS) {
                homeHeldSince = Infinity; // once per hold
                send({ type: 'home' });
            }
        }

        function update(elapsed) {
            const pads = getPads();
            const isDown = (button) => pads.some(pad => pad.buttons[button]?.pressed);
            const axis = (index) => pads.map(pad => pad.axes[index] || 0).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
            checkHome(isDown);
            if (passThrough) return;

            const fired = {};
            for (const [name, button] of Object.entries(BUTTON)) {
                fired[name] = fires(button, isDown(button), button >= BUTTON.UP);
            }
            if (fired.Y) lastFillPress = performance.now();

            const inEmbeddedFrame = document.activeElement?.tagName === 'IFRAME';
            const active = document.hasFocus() && !inEmbeddedFrame;
            if (active !== wasActive) {
                // The controller stays hidden from a page until a button is pressed, so
                // that first press is a new one unless the page has only just opened
                waitForRelease = wasActive !== null || performance.now() < 1000;
                wasActive = active;
                if (!active) clearSelection();
            }
            if (waitForRelease) {
                if (Object.values(BUTTON).some(isDown)) return;
                waitForRelease = false;
            }
            // B leaves an embedded frame, and the page around it takes over again
            if (inEmbeddedFrame && document.hasFocus() && fired.B) {
                const frame = document.activeElement;
                frame.blur();
                window.focus();
                select(frame);
                return;
            }
            if (!active) return;

            for (const direction of ['UP', 'DOWN', 'LEFT', 'RIGHT']) if (fired[direction]) move(direction.toLowerCase());
            const [x, y, scrollY] = [axis(0), axis(1), axis(3)];
            if (Math.hypot(x, y) > STICK_DEADZONE) movePointer(x * Math.abs(x) * POINTER_SPEED * elapsed, y * Math.abs(y) * POINTER_SPEED * elapsed);
            if (Math.abs(scrollY) > STICK_DEADZONE) scroll(scrollY * SCROLL_SPEED * elapsed);

            if (fired.A) activateSelection();
            if (fired.B && isTop) {
                if (filled) send({ type: 'video', action: 'fill' });
                else history.back();
            }
            if (fired.X) send({ type: 'video', action: 'play' });
            if (fired.Y) send({ type: 'video', action: 'fill' });
            if (fired.LB) send({ type: 'video', action: 'back' });
            if (fired.RB) send({ type: 'video', action: 'forward' });
        }

        function frame(now) {
            if (getPads().length === 0) {
                running = false;
                clearSelection();
                return;
            }
            update(Math.min(now - lastFrame, 50));
            lastFrame = now;
            drawOverlay();
            requestAnimationFrame(frame);
        }

        function run() {
            if (running || getPads().length === 0) return;
            running = true;
            for (const button of Object.keys(nextFireTimes)) delete nextFireTimes[button];
            lastFrame = performance.now();
            requestAnimationFrame(frame);
            if (isTop && !passThrough) showHint();
        }

        window.addEventListener('gamepadconnected', run);
        // A controller that was already in use may not announce itself on a new page
        setInterval(run, 500);
        // Using a real mouse takes over from the controller
        window.addEventListener('mousemove', (event) => { if (event.isTrusted) clearSelection(); }, { passive: true });
    }
})();
