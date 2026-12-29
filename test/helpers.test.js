/**
 * @file Tests for the test helpers. The helpers contain logic of their own,
 * such as which rule wins when two match, so a mistake in them could make
 * other tests pass when they should fail.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { applyUpdate, createFakeRulesApi, decide, legacyRules } from "./helpers.js";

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
        "a fractional id": { ...allowExample, id: 2.5 },
        "a priority of zero": { ...allowExample, priority: 0 },
        "a fractional priority": { ...allowExample, priority: 1.5 },
        "an unknown action type": { ...allowExample, action: { type: "alow" } },
        "no action": { ...allowExample, action: undefined },
        "an empty resourceTypes list": { ...allowExample, condition: { ...allowExample.condition, resourceTypes: [] } },
        "resourceTypes that is not a list": { ...allowExample, condition: { ...allowExample.condition, resourceTypes: "main_frame" } },
        "a resource type that is not a string": { ...allowExample, condition: { ...allowExample.condition, resourceTypes: [1] } },
        "both kinds of filter": { ...allowExample, condition: { ...allowExample.condition, urlFilter: "example.com" } },
        "a pattern that does not compile": { ...allowExample, condition: { ...allowExample.condition, regexFilter: "(" } },
    };

    for (const [name, rule] of Object.entries(cases)) {
        assert.throws(() => applyUpdate([blockAll], { addRules: [rule] }), Error, name);
    }
});

test("applyUpdate() - it accepts a rule with no priority", () => {
    const { priority, ...withoutPriority } = allowExample;

    assert.deepEqual(applyUpdate([], { addRules: [withoutPriority] }), [withoutPriority]);
});

test("applyUpdate() - it accepts each action type the extension has stored", () => {
    for (const type of ["block", "allow", "allowAllRequests"]) {
        const rule = { ...allowExample, action: { type } };

        assert.deepEqual(applyUpdate([], { addRules: [rule] }), [rule], type);
    }
});

test("createFakeRulesApi() - it counts the updates that succeed", async () => {
    const rulesApi = createFakeRulesApi();
    assert.equal(rulesApi.updateCount, 0);

    await rulesApi.updateDynamicRules({ addRules: [blockAll] });
    assert.equal(rulesApi.updateCount, 1);

    rulesApi.failNextUpdate = true;
    await assert.rejects(rulesApi.updateDynamicRules({ addRules: [allowExample] }));
    assert.equal(rulesApi.updateCount, 1);
});

test("createFakeRulesApi() - it fails one call for each flag, then works again", async () => {
    const rulesApi = createFakeRulesApi([blockAll]);

    rulesApi.failNextRead = true;
    await assert.rejects(rulesApi.getDynamicRules());
    assert.deepEqual(await rulesApi.getDynamicRules(), [blockAll]);

    rulesApi.failNextUpdate = true;
    await assert.rejects(rulesApi.updateDynamicRules({ addRules: [allowExample] }));
    assert.deepEqual(rulesApi.snapshot(), [blockAll]);

    await rulesApi.updateDynamicRules({ addRules: [allowExample] });
    assert.deepEqual(rulesApi.snapshot(), [blockAll, allowExample]);
});

test("createFakeRulesApi() - it lands a write later, not at the moment of the call", async () => {
    const rulesApi = createFakeRulesApi();

    const write = rulesApi.updateDynamicRules({ addRules: [blockAll] });
    assert.deepEqual(rulesApi.snapshot(), []);

    await write;
    assert.deepEqual(rulesApi.snapshot(), [blockAll]);
});

test("createFakeRulesApi() - it lands a read later, not at the moment of the call", async () => {
    const rulesApi = createFakeRulesApi();

    // The read is started first and the failure switch is turned on straight
    // after. The read still fails, which shows it had not finished at the
    // moment it was called.
    const read = rulesApi.getDynamicRules();
    rulesApi.failNextRead = true;

    await assert.rejects(read);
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

test("decide() - it lets allow beat block when priorities tie, whichever comes first", () => {
    const allowAtSamePriority = { ...allowExample, priority: blockAll.priority };

    assert.equal(decide([blockAll, allowAtSamePriority], "http://example.com/"), "allow");
    assert.equal(decide([allowAtSamePriority, blockAll], "http://example.com/"), "allow");
});

test("decide() - it gives a rule with no priority the priority 1, as Chrome does", () => {
    const { priority, ...blockWithoutPriority } = blockAll;
    const { priority: unused, ...allowWithoutPriority } = allowExample;

    assert.equal(decide([blockWithoutPriority, { ...allowExample, priority: 1 }], "http://example.com/"), "allow");
    assert.equal(decide([allowWithoutPriority, { ...blockAll, priority: 1 }], "http://example.com/"), "allow");
    assert.equal(decide([allowWithoutPriority, { ...blockAll, priority: 2 }], "http://example.com/"), "block");
});

test("decide() - it matches without regard to case", () => {
    const blockAdmin = { ...blockAll, condition: { ...blockAll.condition, regexFilter: "^https?://example\\.org/admin" } };

    assert.equal(decide([blockAdmin], "http://example.org/ADMIN"), "block");
});

test("decide() - it counts every action except block as allow", () => {
    const allowAllRequests = { ...allowExample, action: { type: "allowAllRequests" } };

    assert.equal(decide([blockAll, allowAllRequests], "http://example.com/"), "allow");
});

test("decide() - it refuses a rule with no action", () => {
    const { action, ...withoutAction } = blockAll;

    assert.throws(() => decide([withoutAction], "http://example.org/"), /no action/);
});

test("decide() - it refuses a rule with no regexFilter", () => {
    const urlFilterRule = { ...blockAll, condition: { urlFilter: "example.org", resourceTypes: ["main_frame"] } };

    assert.throws(() => decide([urlFilterRule], "http://example.org/"), Error);
});

/**
 * Checks the rules that legacyRules() builds against values typed out a
 * second time here, so a typing mistake in legacyRules() is caught.
 */
test("legacyRules() - it builds the rules version 1.0.0 stored", () => {
    const rules = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] });

    /**
     * @param {number} id
     */
    const rule = (id) => rules.find((candidate) => candidate.id === id);

    /**
     * @param {number} id
     * @param {string} urlFilter
     */
    const privateRule = (id, urlFilter) => ({ id, priority: 2, action: { type: "allowAllRequests" }, condition: { urlFilter, resourceTypes: ["main_frame"] } });

    /**
     * @param {number} id
     * @param {string} urlFilter
     */
    const blockRule = (id, urlFilter) => ({ id, priority: 1, action: { type: "block" }, condition: { urlFilter, resourceTypes: ["main_frame"] } });

    assert.deepEqual(rules.map((candidate) => candidate.id), Array.from({ length: 29 }, (_, index) => index + 1));

    assert.deepEqual(rule(1), privateRule(1, "*://10.*.*.*"));
    assert.deepEqual(rule(2), privateRule(2, "*://192.168.*.*"));
    assert.deepEqual(rule(3), privateRule(3, "*://172.16.*.*"));
    assert.deepEqual(rule(18), privateRule(18, "*://172.31.*.*"));

    assert.deepEqual(rule(19), blockRule(19, "*://0*.*.*.*"));
    assert.deepEqual(rule(28), blockRule(28, "*://9*.*.*.*"));

    assert.deepEqual(rule(29), { id: 29, priority: 3, action: { type: "allowAllRequests" }, condition: { urlFilter: "8.8.8.8", resourceTypes: ["main_frame"] } });
});

test("legacyRules() - it leaves the private rules out unless asked, and lets a test choose a user rule's id", () => {
    const rules = legacyRules({ userRules: [{ id: 40, ip: "1.1.1.1" }] });

    assert.deepEqual(rules.map((candidate) => candidate.id), [19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 40]);
    assert.equal(rules.at(-1)?.condition?.urlFilter, "1.1.1.1");
});
