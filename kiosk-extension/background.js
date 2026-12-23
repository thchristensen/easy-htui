const DEFAULT_DASHBOARD = 'http://127.0.0.1:3000';

chrome.runtime.onMessage.addListener((message, sender) => {
    if (!sender.tab) return;
    if (message.type === 'home') {
        chrome.storage.local.get({ dashboard: DEFAULT_DASHBOARD }).then(({ dashboard }) => {
            chrome.tabs.update(sender.tab.id, { url: `${dashboard}/` });
        });
    } else if (message.type === 'video') {
        // The video may be in a different frame from the one being navigated
        chrome.tabs.sendMessage(sender.tab.id, message).catch(() => {});
    }
});
