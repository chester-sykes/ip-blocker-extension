import { showBlockingStatus } from "./lib/badge.js";
import { ensureBlocking } from "./lib/store.js";

/**
 * Brings the rules up to date and shows a warning on the toolbar icon if
 * that fails, because nothing is blocked in that state. Chrome keeps
 * enforcing the rules while this service worker is asleep, so this only
 * has to run when the worker starts.
 */
async function sync() {
    const active = await ensureBlocking(chrome.declarativeNetRequest);
    await showBlockingStatus(chrome.action, active);
}

chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
sync();
