import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { showBlockingStatus } from "../lib/badge.js";

// Stand-in for chrome.action that remembers what was last set.
function createFakeAction({ failing = false } = {}) {
    const state = { text: "", title: "IP Blocker", color: null };
    const set = (key) => async (details) => {
        if (failing) throw new Error("simulated chrome.action failure");
        state[key] = details[key];
    };
    return {
        state,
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
        assert.match(action.state.title, /not active/i);
        assert.notEqual(action.state.color, null);
    });

    test("clears the warning once blocking is active again", async () => {
        const action = createFakeAction();
        await showBlockingStatus(action, false);
        await showBlockingStatus(action, true);
        assert.equal(action.state.text, "");
        assert.equal(action.state.title, "IP Blocker");
    });

    test("does not throw if the badge cannot be set", async () => {
        await assert.doesNotReject(showBlockingStatus(createFakeAction({ failing: true }), false));
    });
});
