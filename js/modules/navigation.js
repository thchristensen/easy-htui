// Navigation module - handles keyboard and gamepad navigation
import { AppState } from '../app.js';
import { isModalOpen } from './utils.js';

// Holding a direction on the controller repeats after a short delay (ms)
const GAMEPAD_REPEAT_DELAY = 400;
const GAMEPAD_REPEAT_INTERVAL = 120;

export class NavigationManager {
    constructor(app) {
        this.app = app;
        this.focusableElements = [];
        this.currentFocusIndex = 0;
        this.currentScrollAnimation = null;
        this.gamepadIndex = -1;
        this.nextFireTimes = {}; // held gamepad buttons -> when they may repeat
        this.gamepadReady = false;
        this.hasHadFocus = false;
        this.waitForRelease = false;
        this.reorder = null; // { card, grid, startIndex } while a card is picked up
        this.navigationDelay = 75; // ms
        this.lastNavigationTime = 0;
    }

    // Update list of focusable elements
    updateFocusableElements() {
        const previousIndex = this.currentFocusIndex;
        this.focusableElements = Array.from(document.querySelectorAll('.app-card'));
        if (this.focusableElements.length === 0) {
            this.currentFocusIndex = 0;
            return;
        }
        this.currentFocusIndex = Math.min(previousIndex, this.focusableElements.length - 1);
        
        // Focus element if in navigation mode
        if (AppState.isNavigationMode) {
            this.focusElement(this.currentFocusIndex);
        }
    }

    // Focus on specific element by index with conditional scrolling
    focusElement(index, shouldCenter = true) {
        if (index < 0 || index >= this.focusableElements.length) return;
        
        // Remove focus from current element
        if (this.focusableElements[this.currentFocusIndex]) {
            this.focusableElements[this.currentFocusIndex].classList.remove('focused');
            const currentCategory = this.focusableElements[this.currentFocusIndex].closest('.category');
            if (currentCategory) {
                currentCategory.classList.remove('focused-category');
            }
        }
        
        this.currentFocusIndex = index;
        const element = this.focusableElements[this.currentFocusIndex];
        
        if (element) {
            element.focus();
            element.classList.add('focused');
            const category = element.closest('.category');
            if (category) {
                category.classList.add('focused-category');
            }
            
            if (shouldCenter) {
                this.centerElementInView(element);
            } else {
                this.ensureElementVisible(element);
            }
        }
    }

    // Ensure element is visible without aggressive centering
    ensureElementVisible(element) {
        const elementRect = element.getBoundingClientRect();
        const viewportHeight = window.innerHeight;
        const headerHeight = 200; // Approximate header height
        const footerHeight = 100; // Buffer for footer
        
        // Only scroll if the element is significantly out of view
        if (elementRect.top < headerHeight) {
            // Element is above the visible area
            const targetScrollTop = window.pageYOffset + elementRect.top - headerHeight - 20;
            this.smoothScrollTo(targetScrollTop);
        } else if (elementRect.bottom > viewportHeight - footerHeight) {
            // Element is below the visible area
            const targetScrollTop = window.pageYOffset + elementRect.bottom - viewportHeight + footerHeight + 20;
            this.smoothScrollTo(targetScrollTop);
        }
        // If element is already visible, don't scroll
    }

    centerElementInView(element) {
    if (this.currentScrollAnimation) {
        cancelAnimationFrame(this.currentScrollAnimation);
        this.currentScrollAnimation = null;
    }
    
    // Check if this element is in the global top row
    if (this.isInGlobalTopRow(element)) {
        // For top row elements, always scroll to top of page
        this.smoothScrollTo(0);
    } else {
        // For all other elements, center them
        const elementRect = element.getBoundingClientRect();
        const viewportHeight = window.innerHeight;
        const elementCenter = elementRect.top + elementRect.height / 2;
        const targetScrollTop = window.pageYOffset + elementCenter - (viewportHeight / 2);
        this.smoothScrollTo(targetScrollTop);
    }
}

// Helper to check if element is in the global top row across all categories
isInGlobalTopRow(element) {
    // Get the absolute top position of this element
    const elementRect = element.getBoundingClientRect();
    const elementTopAbsolute = window.pageYOffset + elementRect.top;
    
    // Get all app cards across all categories
    const allCards = Array.from(document.querySelectorAll('.app-card'));
    if (allCards.length === 0) return false;
    
    // Find the minimum absolute top position across all cards
    const minTopAbsolute = Math.min(...allCards.map(card => {
        const rect = card.getBoundingClientRect();
        return window.pageYOffset + rect.top;
    }));
    
    // Check if our element is in the top row (within threshold)
    const rowThreshold = 30; // pixels
    return Math.abs(elementTopAbsolute - minTopAbsolute) <= rowThreshold;
}

    // Smooth scroll to a target position
    smoothScrollTo(targetScrollTop) {
        if (this.currentScrollAnimation) {
            cancelAnimationFrame(this.currentScrollAnimation);
            this.currentScrollAnimation = null;
        }

        const startScrollTop = window.pageYOffset;
        const distance = targetScrollTop - startScrollTop;
        
        if (Math.abs(distance) < 20) return;
        
        const viewportHeight = window.innerHeight;
        const duration = 1000 * Math.min(1, Math.abs(distance) / viewportHeight);
        const startTime = performance.now();
        
        const animateScroll = (currentTime) => {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);
            
            const easeOut = 1 - (1 - progress) * (1 - progress);
            const currentScrollTop = startScrollTop + (distance * easeOut);
            
            window.scrollTo(0, currentScrollTop);
            
            if (progress < 1) {
                this.currentScrollAnimation = requestAnimationFrame(animateScroll);
            } else {
                this.currentScrollAnimation = null;
            }
        };
        
        this.currentScrollAnimation = requestAnimationFrame(animateScroll);
    }

    // Check if two elements are on the same visual row
    areElementsOnSameRow(element1, element2, tolerance = 20) {
        const rect1 = element1.getBoundingClientRect();
        const rect2 = element2.getBoundingClientRect();
        
        // Consider elements on the same row if their vertical centers are within tolerance
        const center1Y = rect1.top + rect1.height / 2;
        const center2Y = rect2.top + rect2.height / 2;
        
        return Math.abs(center1Y - center2Y) <= tolerance;
    }

    // Find the best horizontal neighbor with cross-category navigation
    findHorizontalNeighbor(direction) {
        if (this.focusableElements.length === 0) return { index: -1, sameRow: false };

        const currentElement = this.focusableElements[this.currentFocusIndex];
        const currentCategory = currentElement.closest('.category');
        if (!currentCategory) return { index: -1, sameRow: false };
        
        // Get all categories and current category info
        const allCategories = Array.from(document.querySelectorAll('.category'));
        const currentCategoryIndex = allCategories.indexOf(currentCategory);
        
        // Get all elements in the same category
        const categoryElements = this.focusableElements.filter(el => 
            el.closest('.category') === currentCategory
        );
        
        const currentIndexInCategory = categoryElements.indexOf(currentElement);
        if (currentIndexInCategory === -1) return { index: -1, sameRow: false };
        
        const currentRect = currentElement.getBoundingClientRect();
        const currentCenterY = currentRect.top + currentRect.height / 2;
        const currentCenterX = currentRect.left + currentRect.width / 2;
        
        // First, try to find elements on the same row in the correct direction within current category
        let sameRowCandidates = [];
        
        categoryElements.forEach((element, categoryIndex) => {
            if (element === currentElement) return;
            
            const rect = element.getBoundingClientRect();
            const centerY = rect.top + rect.height / 2;
            const centerX = rect.left + rect.width / 2;
            
            const isOnSameRow = Math.abs(centerY - currentCenterY) <= 20;
            const isInCorrectDirection = (direction === 'left' && centerX < currentCenterX) || 
                                       (direction === 'right' && centerX > currentCenterX);
            
            if (isOnSameRow && isInCorrectDirection) {
                sameRowCandidates.push({
                    element,
                    index: this.focusableElements.indexOf(element),
                    distance: Math.abs(centerX - currentCenterX)
                });
            }
        });
        
        // If we have same-row candidates in current category, pick the closest
        if (sameRowCandidates.length > 0) {
            const closest = sameRowCandidates.reduce((best, current) => 
                current.distance < best.distance ? current : best
            );
            return { index: closest.index, sameRow: true };
        }
        
        // No same-row candidates in current category, try adjacent within category first
        let targetIndexInCategory = -1;
        if (direction === 'left' && currentIndexInCategory > 0) {
            targetIndexInCategory = currentIndexInCategory - 1;
        } else if (direction === 'right' && currentIndexInCategory < categoryElements.length - 1) {
            targetIndexInCategory = currentIndexInCategory + 1;
        }
        
        // If we found an adjacent element in the same category, use it
        if (targetIndexInCategory !== -1) {
            const targetElement = categoryElements[targetIndexInCategory];
            const targetIndex = this.focusableElements.indexOf(targetElement);
            const isOnSameRow = this.areElementsOnSameRow(currentElement, targetElement);
            return { index: targetIndex, sameRow: isOnSameRow };
        }
        
        // No adjacent element in current category, try next/previous category
        if (direction === 'right' && currentCategoryIndex < allCategories.length - 1) {
            // Move to first element of next category
            const nextCategory = allCategories[currentCategoryIndex + 1];
            const nextCategoryElements = this.focusableElements.filter(el => 
                el.closest('.category') === nextCategory
            );
            if (nextCategoryElements.length > 0) {
                const targetIndex = this.focusableElements.indexOf(nextCategoryElements[0]);
                return { index: targetIndex, sameRow: false };
            }
        } else if (direction === 'left' && currentCategoryIndex > 0) {
            // Move to last element of previous category
            const prevCategory = allCategories[currentCategoryIndex - 1];
            const prevCategoryElements = this.focusableElements.filter(el => 
                el.closest('.category') === prevCategory
            );
            if (prevCategoryElements.length > 0) {
                const targetIndex = this.focusableElements.indexOf(prevCategoryElements[prevCategoryElements.length - 1]);
                return { index: targetIndex, sameRow: false };
            }
        }
        
        // At the very edges, wrap around completely: DISABLED for now
        // if (direction === 'right') {
        //     // Wrap to very first element
        //     return { index: 0, sameRow: false };
        // } else if (direction === 'left') {
        //     // Wrap to very last element
        //     return { index: this.focusableElements.length - 1, sameRow: false };
        // }
        
        return { index: -1, sameRow: false };
    }

    // Navigate using proper grid position calculation
    navigateGrid(direction) {
        if (this.focusableElements.length === 0) return;

        const now = Date.now();
        if (now - this.lastNavigationTime < this.navigationDelay) return;
        this.lastNavigationTime = now;

        const currentElement = this.focusableElements[this.currentFocusIndex];
        const currentCategory = currentElement.closest('.category');
        if (!currentCategory) return;

        let bestIndex = -1;

        if (direction === 'left' || direction === 'right') {
            // Use improved horizontal navigation with row wrapping
            const result = this.findHorizontalNeighbor(direction);
            
            // If no target found, don't move
            if (result.index === -1) return;
            
            const targetIndex = result.index;
            const sameRow = result.sameRow;
            
            // Focus with appropriate scrolling based on row change
            if (targetIndex !== this.currentFocusIndex) {
                const oldIndex = this.currentFocusIndex;
                this.currentFocusIndex = targetIndex;
                const element = this.focusableElements[this.currentFocusIndex];
                
                // Remove focus from old element
                if (this.focusableElements[oldIndex]) {
                    this.focusableElements[oldIndex].classList.remove('focused');
                    const oldCategory = this.focusableElements[oldIndex].closest('.category');
                    if (oldCategory) {
                        oldCategory.classList.remove('focused-category');
                    }
                }
                
                // Add focus to new element
                element.focus();
                element.classList.add('focused');
                const category = element.closest('.category');
                if (category) {
                    category.classList.add('focused-category');
                }
                
                // Choose scrolling behavior based on whether we're on the same row
                if (sameRow) {
                    // Minimal scrolling for same-row navigation
                    this.ensureElementVisible(element);
                } else {
                    // Center for row wrapping to make the transition clear
                    this.centerElementInView(element);
                }
            }
            return;
        }

        // Vertical navigation (existing logic)
        const categories = Array.from(document.querySelectorAll('.category'));
        const currentCategoryIndex = categories.indexOf(currentCategory);

        let allowedCategories = [currentCategory];

        if (direction === 'up' && currentCategoryIndex > 0) {
            allowedCategories.push(categories[currentCategoryIndex - 1]);
        } else if (direction === 'down' && currentCategoryIndex < categories.length - 1) {
            allowedCategories.push(categories[currentCategoryIndex + 1]);
        }

        const currentRect = currentElement.getBoundingClientRect();
        const currentCenter = {
            x: currentRect.left + currentRect.width / 2,
            y: currentRect.top + currentRect.height / 2
        };

        let bestElement = null;
        let bestDistance = Infinity;

        this.focusableElements.forEach((element, index) => {
            if (index === this.currentFocusIndex) return;

            const category = element.closest('.category');
            if (!allowedCategories.includes(category)) return;

            const rect = element.getBoundingClientRect();
            const center = {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2
            };

            if (direction === 'up' && center.y >= currentCenter.y - 10) return;
            if (direction === 'down' && center.y <= currentCenter.y + 10) return;

            const horizontalDistance = Math.abs(center.x - currentCenter.x);
            const verticalDistance = Math.abs(center.y - currentCenter.y);
            const distance = horizontalDistance * 2 + verticalDistance;

            if (distance < bestDistance) {
                bestDistance = distance;
                bestElement = element;
                bestIndex = index;
            }
        });

        if (bestIndex !== -1 && bestIndex !== this.currentFocusIndex) {
            this.focusElement(bestIndex, true); // Center for vertical navigation
        }
    }

    // Enter navigation mode
    enterNavigationMode() {
        if (!AppState.isNavigationMode) {
            AppState.isNavigationMode = true;
            document.body.classList.add('navigation-mode');
            this.updateFocusableElements();
            if (this.focusableElements.length > 0) {
                this.focusElement(0);
            }
        }
    }

    // Exit navigation mode
    exitNavigationMode() {
        this.cancelReorder();
        AppState.isNavigationMode = false;
        document.body.classList.remove('navigation-mode');
        
        // Remove focus from current element
        if (this.focusableElements[this.currentFocusIndex]) {
            this.focusableElements[this.currentFocusIndex].classList.remove('focused');
            this.focusableElements[this.currentFocusIndex].blur();
            const currentCategory = this.focusableElements[this.currentFocusIndex].closest('.category');
            if (currentCategory) {
                currentCategory.classList.remove('focused-category');
            }
        }
    }

    // ── Moving a card with the controller or keyboard (admin mode) ──────────

    startReorder() {
        const card = this.focusableElements[this.currentFocusIndex];
        if (!card || !AppState.isAdminMode || !AppState.isNavigationMode) return;
        // Search results leave cards out, so a position there means nothing
        if (this.app.searchInput.value.trim()) {
            this.app.showBriefMessage('Clear the search to move apps');
            return;
        }
        const grid = card.parentElement;
        this.reorder = { card, grid, startIndex: Array.from(grid.children).indexOf(card) };
        card.classList.add('reordering');

        const hint = document.createElement('div');
        hint.id = 'reorder-hint';
        hint.className = 'reorder-hint';
        hint.textContent = `Moving ${card.dataset.appName}  ·  A / Enter: drop  ·  B / Esc: cancel`;
        document.body.appendChild(hint);
    }

    moveReorder(direction) {
        const { card, grid } = this.reorder;
        const cards = Array.from(grid.children);
        const index = cards.indexOf(card);
        const columns = cards.filter(other => other.offsetTop === cards[0].offsetTop).length;
        const lastRow = Math.floor((cards.length - 1) / columns);

        let target = index;
        if (direction === 'left') target = index - 1;
        if (direction === 'right') target = index + 1;
        if (direction === 'up') target = index - columns;
        if (direction === 'down' && Math.floor(index / columns) < lastRow) {
            target = Math.min(index + columns, cards.length - 1);
        }
        if (target < 0 || target >= cards.length || target === index) return;
        this.placeReorderCard(target);
    }

    placeReorderCard(index) {
        const { card, grid } = this.reorder;
        const others = Array.from(grid.children).filter(other => other !== card);
        grid.insertBefore(card, others[index] || null);
        this.focusableElements = Array.from(document.querySelectorAll('.app-card'));
        this.currentFocusIndex = this.focusableElements.indexOf(card);
        this.focusElement(this.currentFocusIndex, false);
    }

    async finishReorder() {
        const { card, grid, startIndex } = this.reorder;
        const index = Array.from(grid.children).indexOf(card);
        this.endReorder();
        if (index !== startIndex) {
            await this.app.admin.saveAppPosition(card.dataset.appId, grid.parentElement.dataset.category, index);
        }
    }

    cancelReorder() {
        if (!this.reorder) return;
        this.placeReorderCard(this.reorder.startIndex);
        this.endReorder();
    }

    endReorder() {
        this.reorder.card.classList.remove('reordering');
        document.getElementById('reorder-hint')?.remove();
        this.reorder = null;
    }

    // Runs before every other key handler, so Enter drops the card instead of opening it
    handleReorderKey(e) {
        if (!this.reorder) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key.startsWith('Arrow')) this.moveReorder(e.key.slice(5).toLowerCase());
        else if (!e.repeat && ['Enter', ' ', 'm', 'M'].includes(e.key)) this.finishReorder();
        else if (['Escape', 'BrowserBack', 'GoBack'].includes(e.key)) this.cancelReorder();
    }

    // A page can't stop the browser going back when a remote's Back button is pressed,
    // so give it a spare history entry to go back to instead of the last website
    keepBackOnDashboard() {
        const addSpare = () => {
            if (!history.state?.spare) history.pushState({ spare: true }, '');
        };
        addSpare();
        window.addEventListener('popstate', addSpare);
    }

    // Back, Home and Menu on a remote control
    handleRemoteKey(e) {
        const isBack = e.key === 'BrowserBack' || e.key === 'GoBack';
        const isHome = e.key === 'BrowserHome' || e.key === 'GoHome';
        if (!isBack && !isHome && e.key !== 'ContextMenu') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.type !== 'keydown' || e.repeat) return;

        if (isBack) this.goBack();
        else if (isHome) this.goHome();
        else if (!isModalOpen()) this.app.power.showMenu();
    }

    // Undo the most recent thing: close the pop-up, clear the search, leave admin mode
    goBack() {
        if (isModalOpen()) {
            this.app.admin.closeModal();
        } else if (this.app.searchInput.value || document.activeElement === this.app.searchInput) {
            this.clearSearch();
            this.enterNavigationMode();
        } else if (AppState.isAdminMode) {
            this.app.admin.toggleAdminMode();
        }
    }

    goHome() {
        this.app.admin.closeModal();
        if (this.app.searchInput.value) this.clearSearch();
        if (AppState.isAdminMode) this.app.admin.toggleAdminMode();
        this.enterNavigationMode();
        this.focusElement(0);
    }

    clearSearch() {
        this.app.searchInput.value = '';
        this.app.handleSearch();
        this.app.searchInput.blur();
    }

    // Setup keyboard event listeners
    setupKeyboardEvents() {
        document.addEventListener('keydown', (e) => this.handleReorderKey(e), true);
        this.keepBackOnDashboard();
        for (const type of ['keydown', 'keyup']) document.addEventListener(type, (e) => this.handleRemoteKey(e), true);

        document.addEventListener('keydown', (e) => {
            const activeTag = document.activeElement?.tagName;
            const isFormControl = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
            const modalOpen = isModalOpen();

            // Admin mode shortcut (don't steal Ctrl+A "Select All" inside inputs)
            if (e.ctrlKey && e.key.toLowerCase() === 'a' && !isFormControl && !modalOpen) {
                e.preventDefault();
                this.app.admin.toggleAdminMode();
                return;
            }

            // While a modal is open, only handle Escape to close it
            if (modalOpen) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    this.app.admin.closeModal();
                } else if (activeTag === 'BUTTON' && e.key.startsWith('Arrow')) {
                    // TV remotes have arrows but no Tab key
                    e.preventDefault();
                    const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
                    this.moveControlFocus(this.getControls(this.getActiveModal()), forward ? 1 : -1);
                }
                return;
            }

            // Pick up the selected card
            if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.altKey && !e.metaKey
                && !isFormControl && AppState.isAdminMode && AppState.isNavigationMode) {
                e.preventDefault();
                this.startReorder();
                return;
            }
            
            // Don't interfere with search input
            if (document.activeElement === this.app.searchInput || isFormControl) {
                if (e.key === 'Escape') {
                    this.clearSearch();
                    this.enterNavigationMode();
                } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                    }
                    this.app.searchInput.blur();
                    this.enterNavigationMode();
                }
                return;
            }
            
            // Navigation mode controls
            switch (e.key) {
                case 'ArrowUp':
                    e.preventDefault();
                    this.enterNavigationMode();
                    this.navigateGrid('up');
                    break;
                    
                case 'ArrowDown':
                    e.preventDefault();
                    this.enterNavigationMode();
                    this.navigateGrid('down');
                    break;
                    
                case 'ArrowLeft':
                    e.preventDefault();
                    this.enterNavigationMode();
                    this.navigateGrid('left');
                    break;
                    
                case 'ArrowRight':
                    e.preventDefault();
                    this.enterNavigationMode();
                    this.navigateGrid('right');
                    break;
                    
                case 'Enter':
                case ' ':
                    // The selected card may have handled this already
                    if (!e.defaultPrevented && AppState.isNavigationMode && this.focusableElements[this.currentFocusIndex]) {
                        e.preventDefault();
                        this.focusableElements[this.currentFocusIndex].click();
                    }
                    break;
                    
                case 'Escape':
                    e.preventDefault();
                    this.exitNavigationMode();
                    this.app.admin.closeModal();
                    break;
                    
                case '/':
                case 'f':
                    e.preventDefault();
                    this.exitNavigationMode();
                    this.app.searchInput.focus();
                    if (e.key === '/') {
                        this.app.searchInput.value = '';
                    }
                    break;
                    
                default:
                    // Start typing to search
                    if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1) {
                        this.exitNavigationMode();
                        this.app.searchInput.focus();
                        this.app.searchInput.value = e.key;
                        this.app.handleSearch();
                    }
                    break;
            }
        });
    }

    // Setup gamepad support
    setupGamepadSupport() {
        const pollGamepad = () => {
            requestAnimationFrame(pollGamepad);

            // Browsers report the controller even while another program is in front,
            // so leave it alone then. A dashboard that has never had focus still
            // responds, because Windows can start programs without focusing them.
            if (document.hasFocus()) {
                this.hasHadFocus = true;
            } else if (this.hasHadFocus) {
                this.waitForRelease = true;
                return;
            }

            const gamepads = navigator.getGamepads();
            
            for (let i = 0; i < gamepads.length; i++) {
                const gamepad = gamepads[i];
                if (!gamepad) continue;
                
                if (this.gamepadIndex === -1) {
                    this.gamepadIndex = i;
                    console.log('Gamepad connected:', gamepad.id);
                }
                
                if (i === this.gamepadIndex) {
                    this.handleGamepadInput(gamepad);
                }
            }
        };
        
        // Start polling
        pollGamepad();
    }

    // True when a button should act: on the first press, then repeatedly while
    // held if repeat is on
    shouldFire(name, isDown, repeat = false) {
        const now = Date.now();
        if (!isDown) {
            delete this.nextFireTimes[name];
            return false;
        }
        const nextFireTime = this.nextFireTimes[name];
        if (nextFireTime === undefined) {
            this.nextFireTimes[name] = now + GAMEPAD_REPEAT_DELAY;
            return true;
        }
        if (repeat && now >= nextFireTime) {
            this.nextFireTimes[name] = now + GAMEPAD_REPEAT_INTERVAL;
            return true;
        }
        return false;
    }

    // Handle gamepad input
    handleGamepadInput(gamepad) {
        const threshold = 0.5;
        const isPressed = (index) => Boolean(gamepad.buttons[index]?.pressed);
        const direction = {
            left: gamepad.axes[0] < -threshold || isPressed(14),
            right: gamepad.axes[0] > threshold || isPressed(15),
            up: gamepad.axes[1] < -threshold || isPressed(12),
            down: gamepad.axes[1] > threshold || isPressed(13)
        };

        // Evaluate every button each frame so none is left stuck as "held"
        const fired = {
            left: this.shouldFire('left', direction.left, true),
            right: this.shouldFire('right', direction.right, true),
            up: this.shouldFire('up', direction.up, true),
            down: this.shouldFire('down', direction.down, true),
            a: this.shouldFire('a', isPressed(0)),
            b: this.shouldFire('b', isPressed(1)),
            x: this.shouldFire('x', isPressed(2)),
            y: this.shouldFire('y', isPressed(3)),
            view: this.shouldFire('view', isPressed(8)),
            menu: this.shouldFire('menu', isPressed(9))
        };

        // Ignore buttons already held when the page opened, such as the
        // View + Menu hold that returns here from a website
        if (!this.gamepadReady) {
            this.gamepadReady = true;
            if (isPressed(8) || isPressed(9)) return;
        }
        // The same goes for buttons still held when another program closes
        if (this.waitForRelease) {
            if (gamepad.buttons.some(button => button.pressed)) return;
            this.waitForRelease = false;
        }

        // If a modal is open, route D-pad / A / B to the modal
        if (isModalOpen()) {
            const activeModal = this.getActiveModal();
            const controls = this.getControls(activeModal);

            if (fired.down || fired.right) this.moveControlFocus(controls, 1);
            if (fired.up || fired.left) this.moveControlFocus(controls, -1);
            if (fired.a) {
                const active = document.activeElement;
                if (active && activeModal?.contains(active)) {
                    active.click();
                } else {
                    controls[0]?.click();
                }
            }
            if (fired.b) this.app.admin.closeModal();
            return;
        }

        if (this.reorder) {
            for (const name of ['left', 'right', 'up', 'down']) if (fired[name]) this.moveReorder(name);
            if (fired.a || fired.y) this.finishReorder();
            else if (fired.b) this.cancelReorder();
            return;
        }

        // Right stick smooth scrolling
        const rightStickY = gamepad.axes[3] || 0;
        if (Math.abs(rightStickY) > 0.25) {
            window.scrollBy(0, rightStickY * 18);
        }

        if (fired.view) {
            this.app.power.showMenu();
            return;
        }

        // Menu toggles admin mode, X jumps to the admin panel
        if (fired.menu && !isPressed(8)) {
            this.app.admin.toggleAdminMode();
            return;
        }
        const adminPanel = document.getElementById('admin-panel');
        if (adminPanel?.contains(document.activeElement)) {
            this.handleAdminPanelInput(adminPanel, fired);
            return;
        }
        if (fired.x && adminPanel) {
            this.exitNavigationMode();
            this.getControls(adminPanel)[0]?.focus();
            return;
        }

        for (const name of ['left', 'right', 'up', 'down']) {
            if (fired[name]) {
                this.enterNavigationMode();
                this.navigateGrid(name);
            }
        }

        if (fired.y) this.startReorder();
        if (fired.a && AppState.isNavigationMode) {
            this.focusableElements[this.currentFocusIndex]?.click();
        }
        if (fired.b) this.exitNavigationMode();
    }

    // Up/down moves through the panel, left/right adjusts a slider, B or X leaves
    handleAdminPanelInput(adminPanel, fired) {
        const active = document.activeElement;
        const isSlider = active.type === 'range';

        if (fired.b || fired.x) {
            active.blur();
            this.enterNavigationMode();
        } else if (fired.down) {
            this.moveControlFocus(this.getControls(adminPanel), 1);
        } else if (fired.up) {
            this.moveControlFocus(this.getControls(adminPanel), -1);
        } else if (isSlider && (fired.left || fired.right)) {
            if (fired.right) active.stepUp();
            else active.stepDown();
            active.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (fired.a && !isSlider) {
            active.click();
        }
    }

    getActiveModal() {
        return document.getElementById('confirm-modal') ||
            document.getElementById('form-modal') ||
            document.getElementById('error-modal');
    }

    // Visible, usable controls inside a modal or panel
    getControls(container) {
        if (!container) return [];
        return Array.from(container.querySelectorAll('button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), a[href]'))
            .filter(el => el.getClientRects().length > 0);
    }

    moveControlFocus(controls, delta) {
        if (controls.length === 0) return;
        const current = controls.indexOf(document.activeElement);
        const next = current === -1
            ? (delta > 0 ? 0 : controls.length - 1)
            : (current + delta + controls.length) % controls.length;
        controls[next].focus();
    }

    setupMouseMoveExit() {
        let lastMouseX = 0, lastMouseY = 0;
        document.addEventListener('mousemove', (e) => {
            if (!AppState.isNavigationMode) {
                lastMouseX = e.clientX;
                lastMouseY = e.clientY;
                return;
            }
            const dx = Math.abs(e.clientX - lastMouseX);
            const dy = Math.abs(e.clientY - lastMouseY);
            if (dx > 8 || dy > 8) {
                this.exitNavigationMode();
            }
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
        });
    }
}