// Shows on the toolbar icon whether blocking is working, so a problem is
// visible without opening the popup. `action` is chrome.action, passed in so
// this can be tested without a browser.

const TITLE = "IP Blocker";
const WARNING_COLOUR = "#d93025";

export async function showBlockingStatus(action, active) {
    try {
        await action.setBadgeText({ text: active ? "" : "!" });
        await action.setTitle({ title: active ? TITLE : `${TITLE}: blocking is not active` });
        if (!active) await action.setBadgeBackgroundColor({ color: WARNING_COLOUR });
    } catch (error) {
        console.error("IP Blocker: could not update the toolbar icon", error);
    }
}
