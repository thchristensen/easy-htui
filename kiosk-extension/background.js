const DASHBOARD_URL = 'http://127.0.0.1:3000/';

chrome.runtime.onMessage.addListener((message, sender) => {
    if (message === 'go-home' && sender.tab) {
        chrome.tabs.update(sender.tab.id, { url: DASHBOARD_URL });
    }
});
