// Shared frontend utility helpers

export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function isModalOpen() {
    const formModal = document.getElementById('form-modal');
    const confirmModal = document.getElementById('confirm-modal');
    const errorModal = document.getElementById('error-modal');
    return Boolean(
        formModal ||
        confirmModal ||
        (errorModal && !errorModal.classList.contains('hidden'))
    );
}
