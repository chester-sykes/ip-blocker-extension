// Shows on the toolbar icon whether blocking is working, so a problem is
// visible without opening the popup. `action` is chrome.action, passed in so
// this can be tested without a browser.

const TITLE = "IP Blocker";
const WARNING_TITLE = `${TITLE}: the blocking rules could not be set up`;
const WARNING_COLOUR = "#d93025";

// Each setting is applied on its own, so one failing does not stop the others.
async function apply(setting) {
    try {
        await setting();
    } catch (error) {
        console.error("IP Blocker: could not update the toolbar icon", error);
    }
}

export async function showBlockingStatus(action, active) {
    // Colour first, so the badge never appears in the default colour.
    await apply(() => action.setBadgeBackgroundColor({ color: WARNING_COLOUR }));
    await apply(() => action.setBadgeText({ text: active ? "" : "!" }));
    await apply(() => action.setTitle({ title: active ? TITLE : WARNING_TITLE }));
}
