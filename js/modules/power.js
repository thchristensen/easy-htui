// Power module - sleep, restart, shut down, or close the kiosk
const ACTIONS = {
    sleep: { label: 'Sleep' },
    restart: { label: 'Restart', confirm: 'Restart the computer? Unsaved work in other programs will be lost.' },
    shutdown: { label: 'Shut Down', confirm: 'Shut down the computer? Unsaved work in other programs will be lost.' },
    exit: { label: 'Close Easy HTUI', confirm: 'Close Easy HTUI and go to the desktop?' }
};

export class PowerManager {
    constructor(app) {
        this.app = app;
        this.canExit = false;
    }

    setupPowerButton() {
        document.getElementById('power-button')?.addEventListener('click', () => this.showMenu());
    }

    async showMenu() {
        // Closing only works when the launcher started the server
        try {
            this.canExit = (await (await fetch('/api/status')).json()).canExit === true;
        } catch {
            this.canExit = false;
        }

        const buttons = Object.entries(ACTIONS)
            .filter(([action]) => action !== 'exit' || this.canExit)
            .map(([action, { label }]) => `<button type="button" data-power="${action}">${label}</button>`)
            .join('');
        this.app.admin.showFormModal(`
            <h3>Power</h3>
            <div class="power-menu">
                ${buttons}
                <button type="button" onclick="closeModal()">Cancel</button>
            </div>
        `);

        const menuButtons = document.querySelectorAll('.power-menu [data-power]');
        menuButtons.forEach(button => button.addEventListener('click', () => this.run(button.dataset.power)));
        menuButtons[0].focus();
    }

    async run(action) {
        const { label, confirm } = ACTIONS[action];
        if (confirm && !(await this.app.admin.showConfirmModal(confirm, { confirmLabel: label, focusCancel: true }))) return;
        this.app.admin.closeModal();

        try {
            const response = await fetch('/api/power', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action })
            });
            if (!response.ok) throw new Error((await response.json()).error || response.statusText);
        } catch (error) {
            this.app.showError(`${label} failed: ${error.message}`);
        }
    }
}
