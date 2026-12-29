/**
 * @file Reads and writes the extension's rules through `rulesApi`, which is
 * chrome.declarativeNetRequest in the extension and a fake in the tests.
 *
 * Chrome's rule list is the only thing the extension stores, so "the rules"
 * here means all of it: the two block rules, the private IP rules and one
 * allow rule for each address on the allow list.
 */

import {
    PRIVATE_RULE_IDS,
    ipFromUserRule,
    isBlockingInstalled,
    isPrivateEnabled,
    isValidIpv4,
    nextUserRuleId,
    planSync,
    privateAllowRules,
    privateRuleIds,
    userAllowRule,
} from "./rules.js";

/** @typedef {import("./rules.js").Rule} Rule */
/** @typedef {import("./rules.js").RuleUpdate} RuleUpdate */

/**
 * The parts of chrome.declarativeNetRequest this file uses.
 *
 * @typedef {object} RulesApi
 * @property {() => Promise<Rule[]>} getDynamicRules
 * @property {(update: RuleUpdate) => Promise<void>} updateDynamicRules
 */

/** @typedef {{ id: number, ip: string }} AllowedIp */
/** @typedef {(typeof ERROR)[keyof typeof ERROR]} ErrorCode one of the values of ERROR */
/** @typedef {{ ok: false, error: ErrorCode }} Failure */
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
 * @param {RulesApi} rulesApi
 * @returns {Promise<void>}
 */
export function syncRules(rulesApi) {
    return serial(async () => {
        const plan = planSync(await rulesApi.getDynamicRules());

        if (plan !== null) {
            await rulesApi.updateDynamicRules(plan);
        }
    });
}

/**
 * Whether the block rules are really in place. False if that cannot be checked.
 *
 * @param {RulesApi} rulesApi
 * @returns {Promise<boolean>}
 */
export async function isBlockingActive(rulesApi) {
    try {
        return isBlockingInstalled(await rulesApi.getDynamicRules());
    } catch {
        return false;
    }
}

/**
 * Brings the rules up to date, then reports whether blocking is in place.
 * Never rejects: any failure simply means the answer is false.
 *
 * @param {RulesApi} rulesApi
 * @returns {Promise<boolean>}
 */
export async function ensureBlocking(rulesApi) {
    try {
        await syncRules(rulesApi);
    } catch (error) {
        console.error("IP Blocker: could not install the blocking rules", error);
    }

    return isBlockingActive(rulesApi);
}

/**
 * @param {RulesApi} rulesApi
 * @returns {Promise<AllowedIp[]>} the user's allow list, in rule id order
 */
export async function listAllowedIps(rulesApi) {
    return userEntries(await rulesApi.getDynamicRules());
}

/**
 * The reason an address cannot be saved to the allow list, or null if it can.
 * When an entry is being edited, `ownId` is its id, so that saving it with
 * the address it already has is not counted as a duplicate.
 *
 * @param {AllowedIp[]} entries
 * @param {string} ip
 * @param {number} [ownId]
 * @returns {ErrorCode | null}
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
 * @param {RulesApi} rulesApi
 * @param {string} ip
 * @returns {Promise<SavedResult>}
 */
export function addAllowedIp(rulesApi, ip) {
    return change(async () => {
        const rules = await rulesApi.getDynamicRules();
        const error = validateAllowListEntry(userEntries(rules), ip);

        if (error !== null) {
            return { ok: false, error };
        }

        const id = nextUserRuleId(rules.map((rule) => rule.id));
        await rulesApi.updateDynamicRules({ addRules: [userAllowRule(id, ip)] });

        return { ok: true, id };
    });
}

/**
 * Replaces the address of an existing allow list entry, keeping its id.
 *
 * @param {RulesApi} rulesApi
 * @param {number} id
 * @param {string} ip
 * @returns {Promise<SavedResult>}
 */
export function updateAllowedIp(rulesApi, id, ip) {
    return change(async () => {
        const entries = userEntries(await rulesApi.getDynamicRules());

        if (!entries.some((entry) => entry.id === id)) {
            return { ok: false, error: ERROR.MISSING };
        }

        const error = validateAllowListEntry(entries, ip, id);

        if (error !== null) {
            return { ok: false, error };
        }

        await rulesApi.updateDynamicRules({ removeRuleIds: [id], addRules: [userAllowRule(id, ip)] });

        return { ok: true, id };
    });
}

/**
 * @param {RulesApi} rulesApi
 * @param {number} id
 * @returns {Promise<Result>}
 */
export function removeAllowedIp(rulesApi, id) {
    return change(async () => {
        const entries = userEntries(await rulesApi.getDynamicRules());

        // Not on the allow list, so there is nothing to remove and the user has
        // what they asked for. This also means a block rule can never be removed.
        if (!entries.some((entry) => entry.id === id)) {
            return { ok: true };
        }

        await rulesApi.updateDynamicRules({ removeRuleIds: [id] });
        return { ok: true };
    });
}

/**
 * @param {RulesApi} rulesApi
 * @returns {Promise<boolean>}
 */
export async function isPrivateAllowed(rulesApi) {
    return isPrivateEnabled(await rulesApi.getDynamicRules());
}

/**
 * @param {RulesApi} rulesApi
 * @param {boolean} enabled
 * @returns {Promise<Result>}
 */
export function setPrivateAllowed(rulesApi, enabled) {
    return change(async () => {
        // On or off, first clear out any private rule already stored. This version
        // stores a few rules that cover the private ranges between them, but a
        // browser that has just updated may still hold the 18 that version 1.0.0
        // used, and those would keep private addresses allowed with the box unticked.
        const stored = await rulesApi.getDynamicRules();

        await rulesApi.updateDynamicRules({
            removeRuleIds: [...new Set([...PRIVATE_RULE_IDS, ...privateRuleIds(stored)])],
            addRules: enabled ? privateAllowRules() : [],
        });

        return { ok: true };
    });
}
