import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { FIRST_USER_RULE_ID, isPrivateEnabled, privateRuleIds } from "../lib/rules.js";
import {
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
import { createFakeDnr, decide, legacyRules } from "./helpers.js";

let dnr;
const outcome = (url) => decide(dnr.snapshot(), url);

beforeEach(async () => {
    dnr = createFakeDnr();
    await syncRules(dnr);
});

describe("syncRules", () => {
    test("installs blocking on a fresh install", () => {
        assert.equal(outcome("http://1.2.3.4/"), "block");
        assert.equal(outcome("http://[::1]/"), "block");
        assert.equal(outcome("https://example.com/"), "allow");
    });

    test("does not rewrite rules that are already correct", async () => {
        const before = dnr.updateCount;
        await syncRules(dnr);
        assert.equal(dnr.updateCount, before);
    });

    test("upgrades a version 1.0.0 install in place", async () => {
        dnr = createFakeDnr(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] }));
        await syncRules(dnr);
        assert.deepEqual(await listAllowedIps(dnr), [{ id: 29, ip: "8.8.8.8" }]);
        assert.equal(await isPrivateAllowed(dnr), true);
        assert.equal(outcome("http://6.6.6.6/?x=8.8.8.8"), "block");
    });
});

describe("isBlockingActive", () => {
    test("is true once the rules are installed", async () => {
        assert.equal(await isBlockingActive(dnr), true);
    });

    test("is false when the rules could not be installed", async () => {
        dnr = createFakeDnr();
        dnr.failNextUpdate = true;
        await assert.rejects(syncRules(dnr));
        assert.equal(await isBlockingActive(dnr), false);
        assert.equal(outcome("http://1.2.3.4/"), "allow");
    });

    test("is false before a version 1.0.0 install has been upgraded", async () => {
        dnr = createFakeDnr(legacyRules());
        assert.equal(await isBlockingActive(dnr), false);
        await syncRules(dnr);
        assert.equal(await isBlockingActive(dnr), true);
    });

    test("is false when the rules cannot be read", async () => {
        dnr.failNextRead = true;
        assert.equal(await isBlockingActive(dnr), false);
    });
});

describe("ensureBlocking", () => {
    test("installs the rules and reports that blocking is active", async () => {
        dnr = createFakeDnr();
        assert.equal(await ensureBlocking(dnr), true);
        assert.equal(outcome("http://1.2.3.4/"), "block");
    });

    test("reports that blocking is not active when the rules cannot be written", async () => {
        dnr = createFakeDnr();
        dnr.failNextUpdate = true;
        assert.equal(await ensureBlocking(dnr), false);
    });

    test("reports that blocking is not active when the rules cannot be read", async () => {
        dnr = createFakeDnr();
        dnr.failNextRead = true;
        assert.equal(await ensureBlocking(dnr), false);
    });

    test("recovers on the next attempt", async () => {
        dnr = createFakeDnr();
        dnr.failNextUpdate = true;
        assert.equal(await ensureBlocking(dnr), false);
        assert.equal(await ensureBlocking(dnr), true);
    });
});

describe("when something goes wrong", () => {
    test("changes report a failure if the rules cannot be read", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        const before = dnr.snapshot();
        const failed = { ok: false, error: "failed" };

        dnr.failNextRead = true;
        assert.deepEqual(await addAllowedIp(dnr, "9.9.9.9"), failed);
        dnr.failNextRead = true;
        assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), failed);
        dnr.failNextRead = true;
        assert.deepEqual(await removeAllowedIp(dnr, id), failed);

        assert.deepEqual(dnr.snapshot(), before);
    });

    test("later changes still work after one has failed", async () => {
        dnr.failNextRead = true;
        await assert.rejects(syncRules(dnr));
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
        assert.equal(outcome("http://8.8.8.8/"), "allow");
    });
});

describe("listAllowedIps", () => {
    test("lists addresses in rule id order", async () => {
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
});

describe("addAllowedIp", () => {
    test("allows the address and lists it", async () => {
        const result = await addAllowedIp(dnr, "8.8.8.8");
        assert.deepEqual(result, { ok: true, id: FIRST_USER_RULE_ID });
        assert.deepEqual(await listAllowedIps(dnr), [{ id: FIRST_USER_RULE_ID, ip: "8.8.8.8" }]);
        assert.equal(outcome("http://8.8.8.8/"), "allow");
        assert.equal(outcome("http://8.8.8.88/"), "block");
    });

    test("rejects an invalid address without touching the rules", async () => {
        const before = dnr.snapshot();
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8"), { ok: false, error: "invalid" });
        assert.deepEqual(await addAllowedIp(dnr, ".*"), { ok: false, error: "invalid" });
        assert.deepEqual(dnr.snapshot(), before);
    });

    test("rejects a duplicate", async () => {
        await addAllowedIp(dnr, "8.8.8.8");
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: false, error: "duplicate" });
        assert.equal((await listAllowedIps(dnr)).length, 1);
    });

    test("keeps both addresses when two are added at the same moment", async () => {
        const results = await Promise.all([addAllowedIp(dnr, "8.8.8.8"), addAllowedIp(dnr, "9.9.9.9")]);
        assert.equal(results.every((result) => result.ok), true);
        assert.notEqual(results[0].id, results[1].id);
        assert.equal(outcome("http://8.8.8.8/"), "allow");
        assert.equal(outcome("http://9.9.9.9/"), "allow");
    });

    test("does not add the same address twice when submitted twice at the same moment", async () => {
        const results = await Promise.all([addAllowedIp(dnr, "8.8.8.8"), addAllowedIp(dnr, "8.8.8.8")]);
        assert.deepEqual(results.map((result) => result.ok).sort(), [false, true]);
        assert.equal((await listAllowedIps(dnr)).length, 1);
    });

    test("skips an id that is taken by a rule of another kind", async () => {
        const stray = {
            id: FIRST_USER_RULE_ID,
            priority: 1,
            action: { type: "block" },
            condition: { regexFilter: "^https?://stray\\.example/", resourceTypes: ["main_frame"] },
        };
        await dnr.updateDynamicRules({ addRules: [stray] });
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID + 1 });
    });

    test("works even when no rules exist yet", async () => {
        dnr = createFakeDnr();
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: true, id: FIRST_USER_RULE_ID });
    });

    test("reports a failure instead of pretending the address was allowed", async () => {
        dnr.failNextUpdate = true;
        assert.deepEqual(await addAllowedIp(dnr, "8.8.8.8"), { ok: false, error: "failed" });
        assert.deepEqual(await listAllowedIps(dnr), []);
        assert.equal(outcome("http://8.8.8.8/"), "block");
    });
});

describe("updateAllowedIp", () => {
    test("swaps the address, keeps the id and blocks the old address again", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), { ok: true, id });
        assert.deepEqual(await listAllowedIps(dnr), [{ id, ip: "9.9.9.9" }]);
        assert.equal(outcome("http://9.9.9.9/"), "allow");
        assert.equal(outcome("http://8.8.8.8/"), "block");
    });

    test("accepts saving the same address unchanged", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        assert.deepEqual(await updateAllowedIp(dnr, id, "8.8.8.8"), { ok: true, id });
        assert.equal(outcome("http://8.8.8.8/"), "allow");
    });

    test("rejects invalid and duplicate addresses and keeps the old one", async () => {
        const first = await addAllowedIp(dnr, "8.8.8.8");
        const second = await addAllowedIp(dnr, "9.9.9.9");
        assert.deepEqual(await updateAllowedIp(dnr, second.id, "nope"), { ok: false, error: "invalid" });
        assert.deepEqual(await updateAllowedIp(dnr, second.id, "8.8.8.8"), { ok: false, error: "duplicate" });
        assert.deepEqual(await listAllowedIps(dnr), [
            { id: first.id, ip: "8.8.8.8" },
            { id: second.id, ip: "9.9.9.9" },
        ]);
    });

    test("refuses to overwrite a rule that is not a user allow rule", async () => {
        const before = dnr.snapshot();
        assert.deepEqual(await updateAllowedIp(dnr, 1, "8.8.8.8"), { ok: false, error: "missing" });
        assert.deepEqual(await updateAllowedIp(dnr, 999, "8.8.8.8"), { ok: false, error: "missing" });
        assert.deepEqual(dnr.snapshot(), before);
    });

    test("reports a failure and keeps the old address allowed", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        dnr.failNextUpdate = true;
        assert.deepEqual(await updateAllowedIp(dnr, id, "9.9.9.9"), { ok: false, error: "failed" });
        assert.deepEqual(await listAllowedIps(dnr), [{ id, ip: "8.8.8.8" }]);
    });
});

describe("removeAllowedIp", () => {
    test("blocks the address again", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        assert.deepEqual(await removeAllowedIp(dnr, id), { ok: true });
        assert.deepEqual(await listAllowedIps(dnr), []);
        assert.equal(outcome("http://8.8.8.8/"), "block");
    });

    test("removes the current address after it has been edited", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        await updateAllowedIp(dnr, id, "9.9.9.9");
        await removeAllowedIp(dnr, id);
        assert.deepEqual(await listAllowedIps(dnr), []);
        assert.equal(outcome("http://9.9.9.9/"), "block");
        assert.equal(outcome("http://8.8.8.8/"), "block");
    });

    test("never removes a block rule", async () => {
        const before = dnr.snapshot();
        for (const rule of before) await removeAllowedIp(dnr, rule.id);
        assert.deepEqual(dnr.snapshot(), before);
        assert.equal(outcome("http://1.2.3.4/"), "block");
    });

    test("reports a failure and leaves the address listed", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        dnr.failNextUpdate = true;
        assert.deepEqual(await removeAllowedIp(dnr, id), { ok: false, error: "failed" });
        assert.deepEqual(await listAllowedIps(dnr), [{ id, ip: "8.8.8.8" }]);
    });
});

describe("private IP toggle", () => {
    test("is off by default", async () => {
        assert.equal(await isPrivateAllowed(dnr), false);
        assert.equal(outcome("http://192.168.1.1/"), "block");
    });

    test("can be switched on and off again", async () => {
        assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
        assert.equal(await isPrivateAllowed(dnr), true);
        assert.equal(outcome("http://192.168.1.1/"), "allow");
        assert.equal(outcome("http://8.8.8.8/"), "block");

        assert.deepEqual(await setPrivateAllowed(dnr, false), { ok: true });
        assert.equal(await isPrivateAllowed(dnr), false);
        assert.equal(outcome("http://192.168.1.1/"), "block");
    });

    test("switching it on twice is harmless", async () => {
        await setPrivateAllowed(dnr, true);
        assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
        assert.equal(await isPrivateAllowed(dnr), true);
    });

    test("reads an incomplete version 1.0.0 set as off", async () => {
        dnr = createFakeDnr(legacyRules({ privateEnabled: true }).filter((rule) => rule.id !== 1));
        assert.equal(await isPrivateAllowed(dnr), false);
    });

    test("switching it off also removes version 1.0.0 rules that have not been upgraded", async () => {
        dnr = createFakeDnr(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] }));
        assert.deepEqual(await setPrivateAllowed(dnr, false), { ok: true });
        assert.deepEqual(privateRuleIds(dnr.snapshot()), []);
        assert.equal(await isPrivateAllowed(dnr), false);
        // The block rules and the allow list are untouched.
        assert.equal(dnr.snapshot().filter((rule) => rule.priority === 1).length, 10);
        assert.equal(dnr.snapshot().filter((rule) => rule.priority === 3).length, 1);

        await syncRules(dnr);
        assert.equal(await isPrivateAllowed(dnr), false);
        assert.equal(outcome("http://192.168.1.1/"), "block");
        assert.equal(outcome("http://8.8.8.8/"), "allow");
    });

    test("switching it on replaces version 1.0.0 rules with the current rule", async () => {
        dnr = createFakeDnr(legacyRules({ privateEnabled: true }));
        assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: true });
        assert.deepEqual(privateRuleIds(dnr.snapshot()), [3]);
        assert.equal(isPrivateEnabled(dnr.snapshot()), true);
    });

    test("reports a failure if the rules cannot be read", async () => {
        dnr.failNextRead = true;
        assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: false, error: "failed" });
        assert.equal(await isPrivateAllowed(dnr), false);
    });

    test("leaves the user's allow list alone", async () => {
        const { id } = await addAllowedIp(dnr, "8.8.8.8");
        await setPrivateAllowed(dnr, true);
        await setPrivateAllowed(dnr, false);
        assert.deepEqual(await listAllowedIps(dnr), [{ id, ip: "8.8.8.8" }]);
    });

    test("reports a failure", async () => {
        dnr.failNextUpdate = true;
        assert.deepEqual(await setPrivateAllowed(dnr, true), { ok: false, error: "failed" });
        assert.equal(await isPrivateAllowed(dnr), false);
    });
});
