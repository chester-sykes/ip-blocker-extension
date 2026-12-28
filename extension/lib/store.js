/**
 * @file Reads and writes the extension's rules through `dnr`, which is
 * chrome.declarativeNetRequest in the extension and a fake in the tests.
 *
 * Chrome's rule list is the only thing the extension stores, so "the rules"
 * here means all of it: the two block rules, the private IP rule and one
 * allow rule for each address on the allow list.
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
 * The change being saved right now, or the last one that was. Each new
 * change waits for it, because two changes saved at once could both pick
 * the same rule id. It is kept outside serial() so that it lasts from one
 * call to the next.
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
            const ip = ipFromUserRule(rule);
            return ip === null ? [] : [{ id: rule.id, ip }];
        })
        .sort((a, b) => a.id - b.id);
}

/**
 * Brings the stored rules up to date: adds the block rules if they are
 * missing and upgrades rules left by version 1.0.0. It writes nothing when
 * the rules are already right, which is the usual case.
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
 * The reason an address cannot be saved to the allow list, or null if it can.
 * When an entry is being edited, `ownId` is its id, so that saving it with
 * the address it already has is not counted as a duplicate.
 *
 * @param {AllowedIp[]} entries
 * @param {string} ip
 * @param {number} [ownId]
 * @returns {string | null} one of ERROR, or null
 */
function validateAllowListEntry(entries, ip, ownId) {
    if (!isValidIpv4(ip)) {
        return ERROR.INVALID;
    }

    if (entries.some((entry) => entry.ip === ip && entry.id !== ownId)) {
        return ERROR.DUPLICATE;
    }

    return null;
}

/**
 * @param {Dnr} dnr
 * @param {string} ip
 * @returns {Promise<SavedResult>}
 */
export function addAllowedIp(dnr, ip) {
    return change(async () => {
        const rules = await dnr.getDynamicRules();
        const error = validateAllowListEntry(userEntries(rules), ip);

        if (error !== null) {
            return { ok: false, error };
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
        const entries = userEntries(await dnr.getDynamicRules());

        if (!entries.some((entry) => entry.id === id)) {
            return { ok: false, error: ERROR.MISSING };
        }

        const error = validateAllowListEntry(entries, ip, id);

        if (error !== null) {
            return { ok: false, error };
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

        // Not on the allow list, so there is nothing to remove and the user has
        // what they asked for. This also means a block rule can never be removed.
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
        // On or off, first clear out any private rule already stored. This version
        // stores one rule whose pattern covers all the private ranges, but a browser
        // that has just updated may still hold the 18 that version 1.0.0 used, and
        // those would keep private addresses allowed with the box unticked.
        const rules = await dnr.getDynamicRules();
        const rule = privateAllowRule();

        await dnr.updateDynamicRules({
            removeRuleIds: [...new Set([rule.id, ...privateRuleIds(rules)])],
            addRules: enabled ? [rule] : [],
        });

        return { ok: true };
    });
}
