/**
 * @file Shows on the toolbar icon whether blocking is working, so a problem is
 * visible without opening the popup. `action` is chrome.action, passed in so
 * this can be tested without a browser.
 */

/**
 * Applies one setting on its own, so that one failing does not stop the others.
 *
 * @param {() => Promise<void>} setting
 * @returns {Promise<void>}
 */
async function apply(setting) {
    try {
        await setting();
    } catch (error) {
        console.error("IP Blocker: could not update the toolbar icon", error);
    }
}

/**
 * The parts of chrome.action this file uses.
 *
 * @typedef {object} ToolbarAction
 * @property {(details: { color: string }) => Promise<void>} setBadgeBackgroundColor
 * @property {(details: { text: string }) => Promise<void>} setBadgeText
 * @property {(details: { title: string }) => Promise<void>} setTitle
 */

/**
 * @param {ToolbarAction} action
 * @param {boolean} active whether the blocking rules are in place
 * @returns {Promise<void>}
 */
export async function showBlockingStatus(action, active) {
    const title = "IP Blocker";

    // Colour first, so the badge never appears in the default colour.
    await apply(() => action.setBadgeBackgroundColor({ color: "#d93025" }));
    await apply(() => action.setBadgeText({ text: active ? "" : "!" }));
    await apply(() => action.setTitle({ title: active ? title : `${title}: the blocking rules could not be set up` }));
}
