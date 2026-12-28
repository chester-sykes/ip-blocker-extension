import { showBlockingStatus } from "./lib/badge.js";
import { ensureBlocking } from "./lib/store.js";

/**
 * Installs the blocking rules, and upgrades rules left by an older version.
 * If that fails, a warning badge is put on the toolbar icon, and the popup
 * shows the same warning. Nothing is blocked in that state, so it must not
 * pass unnoticed.
 *
 * The rules are stored by Chrome and stay in force while this service worker
 * is asleep. The check runs whenever the worker starts, and on install, update
 * and browser start-up; it only writes when something is out of date. The
 * popup runs the same check each time it is opened.
 */
async function sync() {
    const active = await ensureBlocking(chrome.declarativeNetRequest);
    await showBlockingStatus(chrome.action, active);
}

chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
sync();
