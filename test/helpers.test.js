/**
 * @file The test helpers carry rules of their own about what Chrome accepts
 * and how it picks a winner, so those rules are tested here with rules
 * written out by hand.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { applyUpdate, decide } from "./helpers.js";

const blockAll = { id: 1, priority: 1, action: { type: "block" }, condition: { regexFilter: "^https?://", resourceTypes: ["main_frame"] } };
const allowExample = { id: 2, priority: 2, action: { type: "allow" }, condition: { regexFilter: "^https?://example\\.com/", resourceTypes: ["main_frame"] } };

test("applyUpdate() - it removes first, then adds", () => {
    const replacement = { ...allowExample, id: 1 };

    assert.deepEqual(applyUpdate([blockAll], { removeRuleIds: [1], addRules: [replacement] }), [replacement]);
});

test("applyUpdate() - it ignores an id to remove that is not stored", () => {
    assert.deepEqual(applyUpdate([blockAll], { removeRuleIds: [99] }), [blockAll]);
});

test("applyUpdate() - it refuses a rule Chrome would not store", () => {
    const cases = {
        "an id that is already stored": { ...allowExample, id: 1 },
        "an id of zero": { ...allowExample, id: 0 },
        "a priority of zero": { ...allowExample, priority: 0 },
        "an unknown action type": { ...allowExample, action: { type: "alow" } },
        "no action": { ...allowExample, action: undefined },
        "an empty resourceTypes list": { ...allowExample, condition: { ...allowExample.condition, resourceTypes: [] } },
        "both kinds of filter": { ...allowExample, condition: { ...allowExample.condition, urlFilter: "example.com" } },
        "a pattern that does not compile": { ...allowExample, condition: { ...allowExample.condition, regexFilter: "(" } },
    };

    for (const [name, rule] of Object.entries(cases)) {
        assert.throws(() => applyUpdate([blockAll], { addRules: [rule] }), Error, name);
    }
});

test("decide() - it lets the highest priority matching rule win", () => {
    assert.equal(decide([blockAll, allowExample], "http://example.com/"), "allow");
    assert.equal(decide([blockAll, allowExample], "http://example.org/"), "block");
    assert.equal(decide([allowExample], "http://example.org/"), "allow");
});

test("decide() - it applies a rule only to the resource types it lists", () => {
    assert.equal(decide([blockAll], "http://example.org/", "main_frame"), "block");
    assert.equal(decide([blockAll], "http://example.org/", "image"), "allow");
});

test("decide() - it applies a rule with no resourceTypes to everything except a top-level navigation", () => {
    const anyType = { ...blockAll, condition: { regexFilter: "^https?://" } };

    assert.equal(decide([anyType], "http://example.org/", "main_frame"), "allow");
    assert.equal(decide([anyType], "http://example.org/", "image"), "block");
});
