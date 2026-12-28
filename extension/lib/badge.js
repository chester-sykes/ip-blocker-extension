// Shows on the toolbar icon whether blocking is working, so a problem is
// visible without opening the popup. `action` is chrome.action, passed in so
// this can be tested without a browser.

const TITLE = "IP Blocker";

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
 * @param {object} action the parts of chrome.action this function uses
 * @param {(details: { color: string }) => Promise<void>} action.setBadgeBackgroundColor
 * @param {(details: { text: string }) => Promise<void>} action.setBadgeText
 * @param {(details: { title: string }) => Promise<void>} action.setTitle
 * @param {boolean} active whether the blocking rules are in place
 * @returns {Promise<void>}
 */
export async function showBlockingStatus(action, active) {
    // Colour first, so the badge never appears in the default colour.
    await apply(() => action.setBadgeBackgroundColor({ color: "#d93025" }));
    await apply(() => action.setBadgeText({ text: active ? "" : "!" }));
    await apply(() => action.setTitle({ title: active ? TITLE : `${TITLE}: the blocking rules could not be set up` }));
}
