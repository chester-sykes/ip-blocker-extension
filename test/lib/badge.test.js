import { test } from "node:test";
import assert from "node:assert/strict";

import { showBlockingStatus } from "../../extension/lib/badge.js";

/** @typedef {"text" | "title" | "color"} Setting */

/**
 * Stand-in for chrome.action that remembers what was set, starting with
 * nothing set. `failing` lists the settings ("text", "title", "color") that
 * reject. Settings applied earlier take longer to land, so the order only
 * holds if each call is awaited.
 *
 * @param {{ failing?: Setting[] }} [options]
 */
function createFakeAction({ failing = [] } = {}) {
    /** @type {Record<Setting, string | undefined>} */
    const state = { text: undefined, title: undefined, color: undefined };

    /** @type {Setting[]} */
    const order = [];

    /**
     * @template {Setting} Key
     * @param {Key} key
     * @returns {(details: Record<Key, string>) => Promise<void>}
     */
    const set = (key) => async (details) => {
        const delay = { color: 10, text: 5, title: 0 }[key];
        await new Promise((resolve) => setTimeout(resolve, delay));

        if (failing.includes(key)) {
            throw new Error("simulated chrome.action failure");
        }

        state[key] = details[key];
        order.push(key);
    };

    return {
        state,
        order,
        setBadgeText: set("text"),
        setTitle: set("title"),
        setBadgeBackgroundColor: set("color"),
    };
}

test("showBlockingStatus() - it shows no badge while blocking is active", async () => {
    const action = createFakeAction();

    await showBlockingStatus(action, true);

    assert.equal(action.state.text, "");
    assert.equal(action.state.title, "IP Blocker");
});

test("showBlockingStatus() - it shows a warning badge and tooltip when blocking is not active", async () => {
    const action = createFakeAction();

    await showBlockingStatus(action, false);

    assert.equal(action.state.text, "!");
    assert.match(action.state.title ?? "", /could not/i);
    assert.equal(action.state.color, "#d93025");
});

test("showBlockingStatus() - it sets the colour before the badge appears", async () => {
    const action = createFakeAction();

    await showBlockingStatus(action, false);

    assert.deepEqual(action.order, ["color", "text", "title"]);
});

test("showBlockingStatus() - it still sets the rest when one setting fails", async () => {
    const noText = createFakeAction({ failing: ["text"] });
    await showBlockingStatus(noText, false);
    assert.match(noText.state.title ?? "", /could not/i);

    const noColour = createFakeAction({ failing: ["color"] });
    await showBlockingStatus(noColour, false);
    assert.equal(noColour.state.text, "!");

    const noTitle = createFakeAction({ failing: ["title"] });
    await showBlockingStatus(noTitle, false);
    assert.equal(noTitle.state.text, "!");
});

test("showBlockingStatus() - it clears the warning once blocking is active again", async () => {
    const action = createFakeAction();

    await showBlockingStatus(action, false);
    await showBlockingStatus(action, true);

    assert.equal(action.state.text, "");
    assert.equal(action.state.title, "IP Blocker");
});

test("showBlockingStatus() - it does not throw if the badge cannot be set", async () => {
    await assert.doesNotReject(showBlockingStatus(createFakeAction({ failing: ["text", "title", "color"] }), false));
});
