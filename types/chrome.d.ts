/**
 * @file Declares the parts of Chrome's `chrome` global that the extension
 * uses, so the type check knows them. Nothing here is shipped or run. Add an
 * API here when the code starts using it.
 */

/**
 * Describes a Chrome event, such as chrome.runtime.onStartup.
 */
interface ChromeEvent {
    addListener(listener: () => void): void;
}

declare const chrome: {
    action: import("../extension/lib/badge.js").ToolbarAction;
    declarativeNetRequest: import("../extension/lib/store.js").RulesApi;
    runtime: {
        onInstalled: ChromeEvent;
        onStartup: ChromeEvent;
    };
};
