import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { showBlockingStatus } from "../lib/badge.js";

// Stand-in for chrome.action that remembers what was last set.
// `failing` lists the settings ("text", "title", "color") that reject.
function createFakeAction({ failing = [] } = {}) {
    const state = { text: "", title: "IP Blocker", color: null };
    const order = [];
    const set = (key) => async (details) => {
        if (failing.includes(key)) throw new Error("simulated chrome.action failure");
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

describe("showBlockingStatus", () => {
    test("shows no badge while blocking is active", async () => {
        const action = createFakeAction();
        await showBlockingStatus(action, true);
        assert.equal(action.state.text, "");
        assert.equal(action.state.title, "IP Blocker");
    });

    test("shows a warning badge and tooltip when blocking is not active", async () => {
        const action = createFakeAction();
        await showBlockingStatus(action, false);
        assert.equal(action.state.text, "!");
        assert.match(action.state.title, /could not/i);
        assert.notEqual(action.state.color, null);
    });

    test("sets the colour before the badge appears", async () => {
        const action = createFakeAction();
        await showBlockingStatus(action, false);
        assert.ok(action.order.indexOf("color") < action.order.indexOf("text"));
    });

    test("still sets the rest when one setting fails", async () => {
        const noText = createFakeAction({ failing: ["text"] });
        await showBlockingStatus(noText, false);
        assert.match(noText.state.title, /could not/i);

        const noColour = createFakeAction({ failing: ["color"] });
        await showBlockingStatus(noColour, false);
        assert.equal(noColour.state.text, "!");

        const noTitle = createFakeAction({ failing: ["title"] });
        await showBlockingStatus(noTitle, false);
        assert.equal(noTitle.state.text, "!");
    });

    test("clears the warning once blocking is active again", async () => {
        const action = createFakeAction();
        await showBlockingStatus(action, false);
        await showBlockingStatus(action, true);
        assert.equal(action.state.text, "");
        assert.equal(action.state.title, "IP Blocker");
    });

    test("does not throw if the badge cannot be set", async () => {
        await assert.doesNotReject(showBlockingStatus(createFakeAction({ failing: ["text", "title", "color"] }), false));
    });
});
