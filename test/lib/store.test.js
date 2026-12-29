/**
 * @file These tests check which rules the store reads and writes. What a rule
 * matches is owned by test/lib/rules.test.js, so expected rules are built with
 * the same builders the store uses.
 */

import { beforeEach, it, test } from "node:test";
import assert from "node:assert/strict";

import {
    FIRST_USER_RULE_ID,
    PRIORITY,
    blockRules,
    privateAllowRule,
    privateAllowRules,
    userAllowRule,
} from "../../extension/lib/rules.js";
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
} from "../../extension/lib/store.js";
import { byId, createFakeRulesApi, legacyRules } from "../helpers.js";

let rulesApi;

/**
 * The rules now stored, in id order.
 */
const stored = () => byId(rulesApi.snapshot());

beforeEach(async () => {
    rulesApi = createFakeRulesApi();
    await syncRules(rulesApi);
});

/**
 * The one place the error codes are written out by hand.
 */
it("keeps the error codes the popup has messages for", () => {
    assert.deepEqual({ ...ERROR }, { INVALID: "invalid", DUPLICATE: "duplicate", MISSING: "missing", FAILED: "failed" });
});

test("syncRules() - it installs the block rules on a fresh install", () => {
    assert.deepEqual(stored(), blockRules());
});

test("syncRules() - it does not rewrite rules that are already correct", async () => {
    const before = rulesApi.updateCount;

    await syncRules(rulesApi);

    assert.equal(rulesApi.updateCount, before);
});

test("syncRules() - it upgrades a version 1.0.0 install in place", async () => {
    rulesApi = createFakeRulesApi(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] }));

    await syncRules(rulesApi);

    assert.deepEqual(stored(), [...blockRules(), ...privateAllowRules(), userAllowRule(29, "8.8.8.8")]);
});

test("syncRules() - it rejects when the rules cannot be read or written", async () => {
    rulesApi = createFakeRulesApi();

    rulesApi.failNextRead = true;
    await assert.rejects(syncRules(rulesApi));

    rulesApi.failNextUpdate = true;
    await assert.rejects(syncRules(rulesApi));

    assert.deepEqual(stored(), []);
});

test("syncRules() - it takes its turn with other changes", async () => {
    rulesApi = createFakeRulesApi(legacyRules({ privateEnabled: true }));

    await Promise.all([syncRules(rulesApi), setPrivateAllowed(rulesApi, false)]);

    assert.deepEqual(stored(), blockRules());
});

test("isBlockingActive() - it is true once the rules are installed", async () => {
    assert.equal(await isBlockingActive(rulesApi), true);
});

test("isBlockingActive() - it is false when the rules could not be installed", async () => {
    rulesApi = createFakeRulesApi();

    rulesApi.failNextUpdate = true;
    await assert.rejects(syncRules(rulesApi));

    assert.equal(await isBlockingActive(rulesApi), false);
});

test("isBlockingActive() - it is false before a version 1.0.0 install has been upgraded", async () => {
    rulesApi = createFakeRulesApi(legacyRules());

    assert.equal(await isBlockingActive(rulesApi), false);

    await syncRules(rulesApi);
    assert.equal(await isBlockingActive(rulesApi), true);
});

test("isBlockingActive() - it is false when the rules cannot be read", async () => {
    rulesApi.failNextRead = true;
    assert.equal(await isBlockingActive(rulesApi), false);
});

test("ensureBlocking() - it installs the rules and reports that blocking is active", async () => {
    rulesApi = createFakeRulesApi();

    assert.equal(await ensureBlocking(rulesApi), true);

    assert.deepEqual(stored(), blockRules());
});

test("ensureBlocking() - it reports blocking as active when the sync fails but the block rules are already stored", async () => {
    rulesApi.failNextRead = true;

    assert.equal(await ensureBlocking(rulesApi), true);
});

test("ensureBlocking() - it reports that blocking is not active when the rules cannot be read", async () => {
    rulesApi = createFakeRulesApi();

    rulesApi.failNextRead = true;
    assert.equal(await ensureBlocking(rulesApi), false);
});

test("ensureBlocking() - it reports a failed write and recovers on the next attempt", async () => {
    rulesApi = createFakeRulesApi();

    rulesApi.failNextUpdate = true;
    assert.equal(await ensureBlocking(rulesApi), false);

    assert.equal(await ensureBlocking(rulesApi), true);
});

test("addAllowedIp(), updateAllowedIp() & removeAllowedIp() - they report a failure if the rules cannot be read", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");
    const before = stored();
    const failed = { ok: false, error: ERROR.FAILED };

    rulesApi.failNextRead = true;
    assert.deepEqual(await addAllowedIp(rulesApi, "9.9.9.9"), failed);

    rulesApi.failNextRead = true;
    assert.deepEqual(await updateAllowedIp(rulesApi, id, "9.9.9.9"), failed);

    rulesApi.failNextRead = true;
    assert.deepEqual(await removeAllowedIp(rulesApi, id), failed);

    assert.deepEqual(stored(), before);
});

it("keeps working after a change has failed", async () => {
    rulesApi.failNextRead = true;
    await assert.rejects(syncRules(rulesApi));

    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("listAllowedIps() - it lists addresses in rule id order", async () => {
    const first = await addAllowedIp(rulesApi, "8.8.8.8");
    const second = await addAllowedIp(rulesApi, "1.1.1.1");

    await removeAllowedIp(rulesApi, first.id);
    const reused = await addAllowedIp(rulesApi, "7.7.7.7");
    assert.equal(reused.id, first.id);

    // The lower id holds the higher address, so id order and address order differ.
    assert.deepEqual(await listAllowedIps(rulesApi), [
        { id: first.id, ip: "7.7.7.7" },
        { id: second.id, ip: "1.1.1.1" },
    ]);
});

test("listAllowedIps() - it lists only the user's allow rules", async () => {
    await setPrivateAllowed(rulesApi, true);

    assert.deepEqual(await listAllowedIps(rulesApi), []);
});

test("listAllowedIps() - it rejects when the rules cannot be read", async () => {
    rulesApi.failNextRead = true;

    await assert.rejects(listAllowedIps(rulesApi));
});

test("addAllowedIp() - it stores an allow rule for the address and lists it", async () => {
    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
    assert.deepEqual(await listAllowedIps(rulesApi), [{ id: FIRST_USER_RULE_ID, ip: "8.8.8.8" }]);
});

test("addAllowedIp() - it rejects an invalid address without touching the rules", async () => {
    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8"), { ok: false, error: ERROR.INVALID });
    assert.deepEqual(await addAllowedIp(rulesApi, ".*"), { ok: false, error: ERROR.INVALID });

    assert.deepEqual(stored(), blockRules());
});

test("addAllowedIp() - it rejects a duplicate", async () => {
    await addAllowedIp(rulesApi, "8.8.8.8");

    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: false, error: ERROR.DUPLICATE });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("addAllowedIp() - it keeps both addresses when two are added at the same moment", async () => {
    const results = await Promise.all([addAllowedIp(rulesApi, "8.8.8.8"), addAllowedIp(rulesApi, "9.9.9.9")]);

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
    const results = await Promise.all([addAllowedIp(rulesApi, "8.8.8.8"), addAllowedIp(rulesApi, "8.8.8.8")]);

    assert.deepEqual(results, [
        { ok: true, id: FIRST_USER_RULE_ID },
        { ok: false, error: ERROR.DUPLICATE },
    ]);

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")]);
});

test("addAllowedIp() - it skips an id that is taken by a rule of another kind", async () => {
    const stray = { ...blockRules()[0], id: FIRST_USER_RULE_ID };
    await rulesApi.updateDynamicRules({ addRules: [stray] });

    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID + 1 });
});

test("addAllowedIp() - it works even when no rules exist yet", async () => {
    rulesApi = createFakeRulesApi();

    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
});

test("addAllowedIp() - it reports a failure instead of pretending the address was stored", async () => {
    rulesApi.failNextUpdate = true;
    assert.deepEqual(await addAllowedIp(rulesApi, "8.8.8.8"), { ok: false, error: ERROR.FAILED });

    assert.deepEqual(stored(), blockRules());
});

test("updateAllowedIp() - it swaps the address and keeps the id", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    assert.deepEqual(await updateAllowedIp(rulesApi, id, "9.9.9.9"), { ok: true, id });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "9.9.9.9")]);
});

test("updateAllowedIp() - it accepts saving the same address unchanged", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    assert.deepEqual(await updateAllowedIp(rulesApi, id, "8.8.8.8"), { ok: true, id });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("updateAllowedIp() - it rejects invalid and duplicate addresses and keeps the old one", async () => {
    const first = await addAllowedIp(rulesApi, "8.8.8.8");
    const second = await addAllowedIp(rulesApi, "9.9.9.9");
    const before = stored();

    assert.deepEqual(await updateAllowedIp(rulesApi, second.id, "nope"), { ok: false, error: ERROR.INVALID });
    assert.deepEqual(await updateAllowedIp(rulesApi, second.id, "8.8.8.8"), { ok: false, error: ERROR.DUPLICATE });

    assert.deepEqual(stored(), before);
    assert.deepEqual(before, [...blockRules(), userAllowRule(first.id, "8.8.8.8"), userAllowRule(second.id, "9.9.9.9")]);
});

test("updateAllowedIp() - it refuses to overwrite a rule that is not a user allow rule", async () => {
    assert.deepEqual(await updateAllowedIp(rulesApi, 1, "8.8.8.8"), { ok: false, error: ERROR.MISSING });
    assert.deepEqual(await updateAllowedIp(rulesApi, 999, "8.8.8.8"), { ok: false, error: ERROR.MISSING });

    assert.deepEqual(stored(), blockRules());
});

test("updateAllowedIp() - it reports a missing entry whatever address was typed", async () => {
    const missingId = FIRST_USER_RULE_ID + 5;

    assert.deepEqual(await updateAllowedIp(rulesApi, missingId, "not an address"), { ok: false, error: ERROR.MISSING });

    assert.deepEqual(stored(), blockRules());
});

test("updateAllowedIp() - it reports a failure and keeps the old address", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    rulesApi.failNextUpdate = true;
    assert.deepEqual(await updateAllowedIp(rulesApi, id, "9.9.9.9"), { ok: false, error: ERROR.FAILED });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("removeAllowedIp() - it removes the allow rule", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    assert.deepEqual(await removeAllowedIp(rulesApi, id), { ok: true });

    assert.deepEqual(stored(), blockRules());
});

test("removeAllowedIp() - it leaves the other addresses on the list", async () => {
    const first = await addAllowedIp(rulesApi, "8.8.8.8");
    const second = await addAllowedIp(rulesApi, "9.9.9.9");

    await removeAllowedIp(rulesApi, first.id);

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(second.id, "9.9.9.9")]);
});

test("removeAllowedIp() - it removes the current address after it has been edited", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    await updateAllowedIp(rulesApi, id, "9.9.9.9");
    await removeAllowedIp(rulesApi, id);

    assert.deepEqual(stored(), blockRules());
});

test("removeAllowedIp() - it never removes a rule that is not on the allow list", async () => {
    await setPrivateAllowed(rulesApi, true);
    const before = stored();

    for (const rule of before) {
        assert.deepEqual(await removeAllowedIp(rulesApi, rule.id), { ok: true });
    }

    assert.deepEqual(stored(), before);
});

test("removeAllowedIp() - it reports a failure and leaves the address stored", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    rulesApi.failNextUpdate = true;
    assert.deepEqual(await removeAllowedIp(rulesApi, id), { ok: false, error: ERROR.FAILED });

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("isPrivateAllowed() - it is off by default", async () => {
    assert.equal(await isPrivateAllowed(rulesApi), false);
});

test("isPrivateAllowed() - it rejects when the rules cannot be read", async () => {
    rulesApi.failNextRead = true;

    await assert.rejects(isPrivateAllowed(rulesApi));
});

test("setPrivateAllowed() - it switches private IPs on and off again", async () => {
    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: true });
    assert.equal(await isPrivateAllowed(rulesApi), true);
    assert.deepEqual(stored(), [...blockRules(), ...privateAllowRules()]);

    assert.deepEqual(await setPrivateAllowed(rulesApi, false), { ok: true });
    assert.equal(await isPrivateAllowed(rulesApi), false);
    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it is harmless to switch on twice", async () => {
    await setPrivateAllowed(rulesApi, true);

    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: true });

    assert.deepEqual(stored(), [...blockRules(), ...privateAllowRules()]);
});

test("setPrivateAllowed() - it switches on or off from the single rule an earlier version stored", async () => {
    const earlier = [...blockRules(), privateAllowRule()];

    rulesApi = createFakeRulesApi(earlier);
    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: true });
    assert.deepEqual(stored(), [...blockRules(), ...privateAllowRules()]);

    rulesApi = createFakeRulesApi(earlier);
    assert.deepEqual(await setPrivateAllowed(rulesApi, false), { ok: true });
    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it also removes version 1.0.0 rules that have not been upgraded when switching off", async () => {
    const legacy = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] });
    rulesApi = createFakeRulesApi(legacy);

    assert.deepEqual(await setPrivateAllowed(rulesApi, false), { ok: true });

    // Only the private allow rules have gone: the rest is untouched.
    assert.deepEqual(stored(), legacy.filter((rule) => rule.priority !== PRIORITY.PRIVATE));
    assert.equal(await isPrivateAllowed(rulesApi), false);

    await syncRules(rulesApi);
    assert.deepEqual(stored(), [...blockRules(), userAllowRule(29, "8.8.8.8")]);
});

test("setPrivateAllowed() - it replaces version 1.0.0 rules with the current rules when switching on", async () => {
    const legacy = legacyRules({ privateEnabled: true });
    rulesApi = createFakeRulesApi(legacy);

    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: true });

    assert.deepEqual(stored(), [...privateAllowRules(), ...legacy.filter((rule) => rule.priority !== PRIORITY.PRIVATE)]);
});

test("setPrivateAllowed() - it replaces whatever rules hold the private rules' ids", async () => {
    const strays = privateAllowRules().map(({ id }) => ({ ...blockRules()[0], id }));
    await rulesApi.updateDynamicRules({ addRules: strays });

    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: true });
    assert.deepEqual(stored(), [...blockRules(), ...privateAllowRules()]);

    await rulesApi.updateDynamicRules({ removeRuleIds: strays.map(({ id }) => id), addRules: strays });

    assert.deepEqual(await setPrivateAllowed(rulesApi, false), { ok: true });
    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it leaves the user's allow list alone", async () => {
    const { id } = await addAllowedIp(rulesApi, "8.8.8.8");

    await setPrivateAllowed(rulesApi, true);
    await setPrivateAllowed(rulesApi, false);

    assert.deepEqual(stored(), [...blockRules(), userAllowRule(id, "8.8.8.8")]);
});

test("setPrivateAllowed() - it reports a failure if the rules cannot be read", async () => {
    rulesApi.failNextRead = true;
    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: false, error: ERROR.FAILED });

    assert.deepEqual(stored(), blockRules());
});

test("setPrivateAllowed() - it reports a failure if the rules cannot be written", async () => {
    rulesApi.failNextUpdate = true;
    assert.deepEqual(await setPrivateAllowed(rulesApi, true), { ok: false, error: ERROR.FAILED });

    assert.deepEqual(stored(), blockRules());
});
