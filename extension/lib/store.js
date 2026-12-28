/**
 * @file Reads and writes the extension's dynamic rules. The declarativeNetRequest
 * API is passed in (`dnr`) so the same code runs against the real
 * chrome.declarativeNetRequest and against a fake in the tests.
 *
 * Chrome's list of dynamic rules is the only thing the extension stores, so
 * "the rules" in this file means everything in that list, not only the rules
 * that block:
 * - two block rules, which are always there
 * - one rule that allows the private ranges, there only while "Enable
 *   private IPs" is ticked
 * - one allow rule for each address on the user's allow list
 *
 * There is no separate saved allow list or setting. Adding an address adds a
 * rule, and the popup shows the allow list by reading the rules back.
 *
 * The functions that change the allow list or the private IP setting resolve
 * to a result and do not reject, so the popup can always show what happened.
 * ensureBlocking and isBlockingActive never reject either. syncRules,
 * listAllowedIps and isPrivateAllowed reject if the browser call fails;
 * callers handle that.
 */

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

/** @typedef {import("./rules.js").Rule} Rule */
/** @typedef {import("./rules.js").RuleUpdate} RuleUpdate */

/**
 * The parts of chrome.declarativeNetRequest this file uses.
 *
 * @typedef {object} Dnr
 * @property {() => Promise<Rule[]>} getDynamicRules
 * @property {(update: RuleUpdate) => Promise<void>} updateDynamicRules
 */

/** @typedef {{ id: number, ip: string }} AllowedIp */
/** @typedef {{ ok: false, error: string }} Failure error is one of ERROR */
/** @typedef {{ ok: true } | Failure} Result */
/** @typedef {{ ok: true, id: number } | Failure} SavedResult */

export const ERROR = Object.freeze({ INVALID: "invalid", DUPLICATE: "duplicate", MISSING: "missing", FAILED: "failed" });

/**
 * The change that is being saved right now, or the last one that was.
 *
 * Saving a change takes two steps: read the stored rules, then write the new
 * ones. If two changes ran at the same time, both could read before either
 * had written. Two addresses added together would then both be given the
 * same rule id, and one would be lost. So each change waits for the one
 * before it to finish, and this variable is how it knows what to wait for.
 *
 * It is kept outside serial() because it has to last from one call to the
 * next.
 *
 * @type {Promise<unknown>}
 */
let queue = Promise.resolve();

/**
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function serial(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});

    return run;
}

/**
 * Runs a change in the queue and turns any browser error into a result.
 *
 * @template {Result | SavedResult} T
 * @param {() => Promise<T>} task
 * @returns {Promise<T | Failure>}
 */
function change(task) {
    return serial(async () => {
        try {
            return await task();
        } catch (error) {
            console.error("IP Blocker: could not update rules", error);
            return { ok: false, error: ERROR.FAILED };
        }
    });
}

/**
 * @param {Rule[]} rules
 * @returns {AllowedIp[]} the user's allow list, in rule id order
 */
function userEntries(rules) {
    return rules
        .flatMap((rule) => {
            const ip = ipFrom
            UserRule(rule);
            return ip === null ? [] : [{ id: rule.id, ip }];
        })
        .sort((a, b) => a.id - b.id);
}

/**
 * Brings the stored rules up to date. It reads what is stored, works out
 * what should be stored, and writes only if the two differ:
 * - on a fresh install, it adds the two block rules
 * - after an update from version 1.0.0, it replaces that version's rules with
 *   the current ones, keeping the allow list and the private IP setting
 * - if a block rule is missing or has been altered, it puts it back
 * - if everything is already as it should be, it does nothing
 *
 * It runs every time the extension starts and every time the popup opens, so
 * doing nothing is the usual case.
 *
 * The returned promise fails if Chrome could not read or write the rules.
 *
 * @param {Dnr} dnr
 * @returns {Promise<void>}
 */
export function syncRules(dnr) {
    return serial(async () => {
        const plan = planSync(await dnr.getDynamicRules());

        if (plan !== null) {
            await dnr.updateDynamicRules(plan);
        }
    });
}

/**
 * Whether the block rules are really in place. False if that cannot be checked.
 *
 * @param {Dnr} dnr
 * @returns {Promise<boolean>}
 */
export async function isBlockingActive(dnr) {
    try {
        return isBlockingInstalled(await dnr.getDynamicRules());
    } catch {
        return false;
    }
}

/**
 * Brings the rules up to date, then reports whether blocking is in place.
 * Never rejects: any failure simply means the answer is false.
 *
 * @param {Dnr} dnr
 * @returns {Promise<boolean>}
 */
export async function ensureBlocking(dnr) {
    try {
        await syncRules(dnr);
    } catch (error) {
        console.error("IP Blocker: could not install the blocking rules", error);
    }

    return isBlockingActive(dnr);
}

/**
 * @param {Dnr} dnr
 * @returns {Promise<AllowedIp[]>} the user's allow list, in rule id order
 */
export async function listAllowedIps(dnr) {
    return userEntries(await dnr.getDynamicRules());
}

/**
 * @param {Dnr} dnr
 * @param {string} ip
 * @returns {Promise<SavedResult>}
 */
export function addAllowedIp(dnr, ip) {
    return change(async () => {
        if (!isValidIpv4(ip)) {
            return { ok: false, error: ERROR.INVALID };
        }

        const rules = await dnr.getDynamicRules();

        if (userEntries(rules).some((entry) => entry.ip === ip)) {
            return { ok: false, error: ERROR.DUPLICATE };
        }

        const id = nextUserRuleId(rules.map((rule) => rule.id));
        await dnr.updateDynamicRules({ addRules: [userAllowRule(id, ip)] });

        return { ok: true, id };
    });
}

/**
 * Replaces the address of an existing allow list entry, keeping its id.
 *
 * @param {Dnr} dnr
 * @param {number} id
 * @param {string} ip
 * @returns {Promise<SavedResult>}
 */
export function updateAllowedIp(dnr, id, ip) {
    return change(async () => {
        if (!isValidIpv4(ip)) {
            return { ok: false, error: ERROR.INVALID };
        }

        const entries = userEntries(await dnr.getDynamicRules());

        if (!entries.some((entry) => entry.id === id)) {
            return { ok: false, error: ERROR.MISSING };
        }

        if (entries.some((entry) => entry.ip === ip && entry.id !== id)) {
            return { ok: false, error: ERROR.DUPLICATE };
        }

        await dnr.updateDynamicRules({ removeRuleIds: [id], addRules: [userAllowRule(id, ip)] });
        return { ok: true, id };
    });
}

/**
 * @param {Dnr} dnr
 * @param {number} id
 * @returns {Promise<Result>}
 */
export function removeAllowedIp(dnr, id) {
    return change(async () => {
        const entries = userEntries(await dnr.getDynamicRules());

        // Only ever remove the user's own allow rules, never a block rule.
        if (!entries.some((entry) => entry.id === id)) {
            return { ok: true };
        }

        await dnr.updateDynamicRules({ removeRuleIds: [id] });
        return { ok: true };
    });
}

/**
 * @param {Dnr} dnr
 * @returns {Promise<boolean>}
 */
export async function isPrivateAllowed(dnr) {
    return isPrivateEnabled(await dnr.getDynamicRules());
}

/**
 * @param {Dnr} dnr
 * @param {boolean} enabled
 * @returns {Promise<Result>}
 */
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
