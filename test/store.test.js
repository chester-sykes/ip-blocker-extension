import { beforeEach, it, test } from "node:test";
import assert from "node:assert/strict";

import {
    ACTION,
    FIRST_USER_RULE_ID,
    PRIORITY,
    RESOURCE_TYPE,
    blockRules,
    privateAllowRule,
    userAllowRule,
} from "../lib/rules.js";
import {
    ERROR,
    syncRules,
    listAllowedIps,
    addAllowedIp,
    updateAllowedIp,
    removeAllowedIp,
    ensureBlocking,
    isBlockingActive,
    isPrivateAllowed,
    setPrivateAllowed,
} from "../lib/store.js";
import { createFakeDnr, legacyRules } from "./helpers.js";

// These tests check which rules the store reads and writes. What a rule
// matches is owned by test/rules.test.js, so expected rules are built with
// the same builders the store uses.

let dnr;

// The rules now stored, in id order.
const stored = () => dnr.snapshot().sort((a, b) => a.id - b.id);

beforeEach(async () => {
    dnr = createFakeDnr();
    await syncRules(dnr);
});

// The one place the error codes are written out by hand.
it("keeps the error codes the popup has messages for", () => {
    assert.deepEqual({ ...ERROR }, { INVALID: "invalid", DUPLICATE: "duplicate", MISSING: "missing", FAILED: "failed" });
});

test("syncRules() - it installs the block rules on a fresh install", () => {
    assert.deepEqual(stored(), blockRules());
});

test("syncRules() - it does not rewrite rules that are already correct", async () => {
    const before = dnr.updateCount;
    await syncRules(dnr);
    assert.equal(dnr.updateCount, before);
});

test("syncRules() - it upgrades a version 1.0.0 install in place", async () => {
    dnr = createFakeDnr(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] }));
    await syncRules(dnr);
    assert.deepEqual(stored(), [...blockRules(), privateAllowRule(), userAllowRule(29, "8.8.8.8")]);
});

test("syncRules() - it rejects when the rules cannot be read or written", async () => {
    dnr = createFakeDnr();
    dnr.failNextRead = true;
    await assert.rejects(syncRules(dnr));
    dnr.failNextUpdate = true;
    await assert.rejects(syncRules(dnr));
    assert.deepEqual(stored(), []);
});

test("syncRules() - it takes its turn with other changes", async () => {
    dnr = createFakeDnr(legacyRules({ privateEnabled: true }));
    await Promise.all([syncRules(dnr), setPrivateAllowed(dnr, false)]);
    assert.deepEqual(stored(), blockRules());
});

test("isBlockingActive() - it is true once the rules are installed", async () => {
    assert.equal(await isBlockingActive(dnr), true);
});

test("isBlockingActive() - it is false when the rules could not be installed", async () => {
    dnr = createFakeDnr();
    dnr.failNextUpdate = true;
    await assert.rejects(syncRules(dnr));
    assert.equal(await isBlockingActive(dnr), false);
});

test("isBlockingActive() - it is false before a version 1.0.0 install has been upgraded", async () => {
    dnr = createFakeDnr(legacyRules());
    assert.equal(await isBlockingActive(dnr), false);
    await syncRules(dnr);
    assert.equal(await isBlockingActive(dnr), true);
});

test("isBlockingActive() - it is false when the rules cannot be read", async () => {
    dnr.failNextRead = true;
    assert.equal(await isBlockingActive(dnr), false);
});

test("ensureBlocking() - it installs the rules and reports that blocking is active", async () => {
    dnr = createFakeDnr();
    assert.equal(await ensureBlocking(dnr), true);
    assert.deepEqual(stored(), blockRules());
});

test("ensureBlocking() - it reports that blocking is not active when the rules cannot be written", async () => {
    dnr = createFakeDnr();
    dnr.failNextUpdate = true;
    assert.equal(await ensureBlocking(dnr), false);
});

test("ensureBlocking() - it reports that blocking is not active when the rules cannot be read", async () => {
    dnr = createFakeDnr();
    dnr.failNextRead = true;
    assert.equal(await ensureBlocking(dnr), false);
});

test("ensureBlocking() - it recovers on the next attempt", async () => {
    dnr = createFakeDnr();
    dnr.failNextUpdate = true;
    assert.equal(await ensureBlocking(dnr), false);
    assert.equal(await ensureBlocking(dnr), true);
});

test("addAllowedIp(), updateAllowedIp() & removeAllowedIp() - they report a failure if the rules cannot be read", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    const before = stored();
    const failed = { ok: false, error: ERROR.FAILED };

    dnr.failNextRead = true;
    assert.deepEqual(await addAllowedIp(dnr, "9.9.9.9"), failed);
    dnr.failNextRead = true;
    assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), failed);
    dnr.failNextRead = true;
    assert.deepEqual(await removeAllowedIp(dnr, id), failed);

    assert.deepEqual(stored(), before);
});

it("keeps working after a change has failed", async () => {
    dnr.failNextRead = true;
    await assert.rejects(syncRules(dnr));
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("listAllowedIps() - it lists addresses in rule id order", async () => {
    const first = await addAllowedIp(dnr, "8.8.8.8");
    const second = await addAllowedIp(dnr, "9.9.9.9");
    await removeAllowedIp(dnr, first.id);
    const reused = await addAllowedIp(dnr, "7.7.7.7");
    assert.equal(reused.id, first.id);
    assert.deepEqual(await listAllowedIps(dnr), [
        { id: first.id, ip: "7.7.7.7" },
        { id: second.id, ip: "9.9.9.9" },
    ]);
});

test("listAllowedIps() - it lists only the user's allow rules", async () => {
    await setPrivateAllowed(dnr, true);
    assert.deepEqual(await listAllowedIps(dnr), []);
});

test("addAllowedIp() - it stores an allow rule for the address and lists it", async () => {
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
    assert.deepEqual(await listAllowedIps(dnr), [{ id: FIRST_USER_RULE_ID, ip: "8.8.8.8" }]);
});

test("addAllowedIp() - it rejects an invalid address without touching the rules", async () => {
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8"), { ok: false, error: ERROR.INVALID });
    assert.deepEqual(await addAllowedIp(dnr, ".*"), { ok: false, error: ERROR.INVALID });
    assert.deepEqual(stored(), blockRules());
});

test("addAllowedIp() - it rejects a duplicate", async () => {
    await addAllowedIp(dnr, "8.8.8.8");
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: false, error: ERROR.DUPLICATE });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("addAllowedIp() - it keeps both addresses when two are added at the same moment", async () => {
    const results = await Promise.all([addAllowedIp(dnr, "8.8.8.8"), addAllowedIp(dnr, "9.9.9.9")]);
    assert.deepEqual(results, [
        { ok: true, id: FIRST_USER_RULE_ID },
        { ok: true, id: FIRST_USER_RULE_ID + 1 },
    ]);
    assert.deepEqual(stored(), [
        ...blockRules(),
        userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8"),
        userAllowRule(FIRST_USER_RULE_ID + 1, "9.9.9.9"),
    ]);
});

test("addAllowedIp() - it does not add the same address twice when submitted twice at the same moment", async () => {
    const results = await Promise.all([addAllowedIp(dnr, "8.8.8.8"), addAllowedIp(dnr, "8.8.8.8")]);
    assert.deepEqual(results, [
        { ok: true, id: FIRST_USER_RULE_ID },
        { ok: false, error: ERROR.DUPLICATE },
    ]);
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("addAllowedIp() - it skips an id that is taken by a rule of another kind", async () => {
    const stray = {
        id: FIRST_USER_RULE_ID,
        priority: PRIORITY.BLOCK,
        action: { type: ACTION.BLOCK },
        condition: { regexFilter: "^https?://stray\\.example/", resourceTypes: [RESOURCE_TYPE.MAIN_FRAME] },
    };
    await dnr.updateDynamicRules({ addRules: [stray] });
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID + 1 });
});

test("addAllowedIp() - it works even when no rules exist yet", async () => {
    dnr = createFakeDnr();
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
});

test("addAllowedIp() - it reports a failure instead of pretending the address was stored", async () => {
    dnr.failNextUpdate = true;
    assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: false, error: ERROR.FAILED });
    assert.deepEqual(stored(), blockRules());
});

test("updateAllowedIp() - it swaps the address and keeps the id", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), { ok: true, id });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "9.9.9.9")]);
});

test("updateAllowedIp() - it accepts saving the same address unchanged", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    assert.deepEqual(await updateAllowedIp(dnr, id, "8.8.8.8"), { ok: true, id });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("updateAllowedIp() - it rejects invalid and duplicate addresses and keeps the old one", async () => {
    const first = await addAllowedIp(dnr, "8.8.8.8");
    const second = await addAllowedIp(dnr, "9.9.9.9");
    const before = stored();
    assert.deepEqual(await updateAllowedIp(dnr, second.id, "nope"), { ok: false, error: ERROR.INVALID });
    assert.deepEqual(await updateAllowedIp(dnr, second.id, "8.8.8.8"), { ok: false, error: ERROR.DUPLICATE });
    assert.deepEqual(stored(), before);
    assert.deepEqual(before, [...blockRules(), userAllowRule(first.id, "8.8.8.8"), userAllowRule(second.id, "9.9.9.9")]);
});

test("updateAllowedIp() - it refuses to overwrite a rule that is not a user allow rule", async () => {
    assert.deepEqual(await updateAllowedIp(dnr, 1, "8.8.8.8"), { ok: false, error: ERROR.MISSING });
    assert.deepEqual(await updateAllowedIp(dnr, 999, "8.8.8.8"), { ok: false, error: ERROR.MISSING });
    assert.deepEqual(stored(), blockRules());
});

test("updateAllowedIp() - it reports a failure and keeps the old address", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    dnr.failNextUpdate = true;
    assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), { ok: false, error: ERROR.FAILED });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("removeAllowedIp() - it removes the allow rule", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    assert.deepEqual(await removeAllowedIp(dnr, id), { ok: true });
    assert.deepEqual(stored(), blockRules());
});

test("removeAllowedIp() - it removes the current address after it has been edited", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    await updateAllowedIp(dnr, id, "9.9.9.9");
    await removeAllowedIp(dnr, id);
    assert.deepEqual(stored(), blockRules());
});

test("removeAllowedIp() - it never removes a rule that is not on the allow list", async () => {
    await setPrivateAllowed(dnr, true);
    const before = stored();
    for (const rule of before) assert.deepEqual(await removeAllowedIp(dnr, rule.id), { ok: true });
    assert.deepEqual(stored(), before);
});

test("removeAllowedIp() - it reports a failure and leaves the address stored", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    dnr.failNextUpdate = true;
    assert.deepEqual(await removeAllowedIp(dnr, id), { ok: false, error: ERROR.FAILED });
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("isPrivateAllowed() - it is off by default", async () => {
    assert.equal(await isPrivateAllowed(dnr), false);
});

test("isPrivateAllowed() - it reads an incomplete version 1.0.0 set as off", async () => {
    dnr = createFakeDnr(legacyRules({ privateEnabled: true }).filter((rule) => rule.id !== 1));
    assert.equal(await isPrivateAllowed(dnr), false);
});

test("setPrivateAllowed() - it switches private IPs on and off again", async () => {
    assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
    assert.equal(await isPrivateAllowed(dnr), true);
    assert.deepEqual(stored(), [...blockRules(), privateAllowRule()]);

    assert.deepEqual(await setPrivateAllowed(dnr, false), { ok: true });
    assert.equal(await isPrivateAllowed(dnr), false);
    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it is harmless to switch on twice", async () => {
    await setPrivateAllowed(dnr, true);
    assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
    assert.deepEqual(stored(), [...blockRules(), privateAllowRule()]);
});

test("setPrivateAllowed() - it also removes version 1.0.0 rules that have not been upgraded when switching off", async () => {
    const legacy = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] });
    dnr = createFakeDnr(legacy);
    assert.deepEqual(await setPrivateAllowed(dnr, false), { ok: true });
    // Only the private allow rules have gone: the rest is untouched.
    assert.deepEqual(stored(), legacy.filter((rule) => rule.priority !== PRIORITY.PRIVATE));
    assert.equal(await isPrivateAllowed(dnr), false);

    await syncRules(dnr);
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(29, "8.8.8.8")]);
});

test("setPrivateAllowed() - it replaces version 1.0.0 rules with the current rule when switching on", async () => {
    const legacy = legacyRules({ privateEnabled: true });
    dnr = createFakeDnr(legacy);
    assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
    assert.deepEqual(stored(), [privateAllowRule(), ...legacy.filter((rule) => rule.priority !== PRIORITY.PRIVATE)]);
});

test("setPrivateAllowed() - it leaves the user's allow list alone", async () => {
    const { id } = await addAllowedIp(dnr, "8.8.8.8");
    await setPrivateAllowed(dnr, true);
    await setPrivateAllowed(dnr, false);
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("setPrivateAllowed() - it reports a failure if the rules cannot be read", async () => {
    dnr.failNextRead = true;
    assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: false, error: ERROR.FAILED });
    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it reports a failure if the rules cannot be written", async () => {
    dnr.failNextUpdate = true;
    assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: false, error: ERROR.FAILED });
    assert.deepEqual(stored(), blockRules());
});
