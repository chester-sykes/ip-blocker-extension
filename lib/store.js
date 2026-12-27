// Reads and writes the extension's dynamic rules. The declarativeNetRequest
// API is passed in (`dnr`) so the same code runs against the real
// chrome.declarativeNetRequest and against a fake in the tests.
//
// The functions that change the allow list or the private IP setting return
// { ok: true, ... } on success or { ok: false, error }, where error is
// "invalid", "duplicate", "missing" or "failed". They do not throw, so the
// popup can always show what happened. ensureBlocking and isBlockingActive
// never reject either. syncRules, listAllowedIps and isPrivateAllowed reject
// if the browser call fails; callers handle that.

import {
    ipFromUserRule,
    isBlockingInstalled,
    isPrivateEnabled,
    isValidIpv4,
    nextUserRuleId,
    planSync,
    privateAllowRule,
    privateRuleIds,
    userAllowRule,
} from "./rules.js";

const FAILED = Object.freeze({ ok: false, error: "failed" });

// Changes are run one at a time. Each one reads the rules and then writes, so
// two overlapping changes could otherwise pick the same rule id.
let queue = Promise.resolve();
function serial(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
}

// Runs a change in the queue and turns any browser error into a result.
function change(task) {
    return serial(async () => {
        try {
            return await task();
        } catch (error) {
            console.error("IP Blocker: could not update rules", error);
            return { ...FAILED };
        }
    });
}

function userEntries(rules) {
    return rules
        .map((rule) => ({ id: rule.id, ip: ipFromUserRule(rule) }))
        .filter((entry) => entry.ip !== null)
        .sort((a, b) => a.id - b.id);
}

// Makes sure the block rules exist and upgrades rules left by older versions.
// Safe to call as often as you like: it only writes when something is out of
// date. Rejects if the rules could not be read or written.
export function syncRules(dnr) {
    return serial(async () => {
        const plan = planSync(await dnr.getDynamicRules());
        if (plan !== null) await dnr.updateDynamicRules(plan);
    });
}

// Whether the block rules are really in place. False if that cannot be checked.
export async function isBlockingActive(dnr) {
    try {
        return isBlockingInstalled(await dnr.getDynamicRules());
    } catch {
        return false;
    }
}

// Brings the rules up to date, then reports whether blocking is in place.
// Never rejects: any failure simply means the answer is false.
export async function ensureBlocking(dnr) {
    try {
        await syncRules(dnr);
    } catch (error) {
        console.error("IP Blocker: could not install the blocking rules", error);
    }
    return isBlockingActive(dnr);
}

export async function listAllowedIps(dnr) {
    return userEntries(await dnr.getDynamicRules());
}

export function addAllowedIp(dnr, ip) {
    return change(async () => {
        if (!isValidIpv4(ip)) return { ok: false, error: "invalid" };

        const rules = await dnr.getDynamicRules();
        if (userEntries(rules).some((entry) => entry.ip === ip)) {
            return { ok: false, error: "duplicate" };
        }

        const id = nextUserRuleId(rules.map((rule) => rule.id));
        await dnr.updateDynamicRules({ addRules: [userAllowRule(id, ip)] });
        return { ok: true, id };
    });
}

export function updateAllowedIp(dnr, id, ip) {
    return change(async () => {
        if (!isValidIpv4(ip)) return { ok: false, error: "invalid" };

        const entries = userEntries(await dnr.getDynamicRules());
        if (!entries.some((entry) => entry.id === id)) return { ok: false, error: "missing" };
        if (entries.some((entry) => entry.ip === ip && entry.id !== id)) {
            return { ok: false, error: "duplicate" };
        }

        await dnr.updateDynamicRules({ removeRuleIds: [id], addRules: [userAllowRule(id, ip)] });
        return { ok: true, id };
    });
}

export function removeAllowedIp(dnr, id) {
    return change(async () => {
        const entries = userEntries(await dnr.getDynamicRules());
        // Only ever remove the user's own allow rules, never a block rule.
        if (!entries.some((entry) => entry.id === id)) return { ok: true };

        await dnr.updateDynamicRules({ removeRuleIds: [id] });
        return { ok: true };
    });
}

export async function isPrivateAllowed(dnr) {
    return isPrivateEnabled(await dnr.getDynamicRules());
}

export function setPrivateAllowed(dnr, enabled) {
    return change(async () => {
        // Remove every private allow rule that is stored, including any left
        // by version 1.0.0, so that "off" always means off.
        const rules = await dnr.getDynamicRules();
        const rule = privateAllowRule();
        await dnr.updateDynamicRules({
            removeRuleIds: [...new Set([rule.id, ...privateRuleIds(rules)])],
            addRules: enabled ? [rule] : [],
        });
        return { ok: true };
    });
}
