/**
 * @file Test helpers: a fake chrome.declarativeNetRequest that keeps its rules
 * in memory, and a function that works out whether Chrome would block or
 * allow a URL.
 */

import { ACTION, RESOURCE_TYPE } from "../extension/lib/rules.js";

/** @typedef {import("../extension/lib/rules.js").Rule} Rule */
/** @typedef {import("../extension/lib/store.js").AllowedIp} AllowedIp */

/**
 * A rule that a test asks the fake to store. It can be wrong in ways a Rule
 * cannot, because refusing those mistakes is what the fake is for.
 *
 * @typedef {object} UncheckedRule
 * @property {number} id
 * @property {number} [priority]
 * @property {{ type: string }} [action]
 * @property {{ regexFilter?: string, urlFilter?: string, resourceTypes?: unknown }} [condition]
 */

/**
 * The argument for the fake's updateDynamicRules, and for applyUpdate.
 *
 * @typedef {{ removeRuleIds?: number[], addRules?: UncheckedRule[] }} UncheckedUpdate
 */

/**
 * Returns a copy of the rules sorted by id, lowest first.
 *
 * @param {Rule[]} rules
 */
export const byId = (rules) => [...rules].sort((a, b) => a.id - b.id);

/**
 * The action types this extension has ever saved in a rule. Chrome has
 * others, but the extension never uses them, so the fake below treats any
 * other type as a mistake.
 */
const KNOWN_ACTIONS = ["block", "allow", "allowAllRequests"];

/**
 * Throws an error if Chrome would refuse to save the rule. It does not check
 * everything Chrome checks, only the mistakes a change to
 * extension/lib/rules.js could make.
 *
 * @param {UncheckedRule} rule
 * @returns {asserts rule is Rule}
 */
function assertStorable(rule) {
    const { regexFilter, urlFilter, resourceTypes } = rule.condition ?? {};
    const type = rule.action?.type;

    if (!Number.isInteger(rule.id) || rule.id < 1) {
        throw new Error(`invalid rule id ${rule.id}`);
    }

    if (rule.priority !== undefined && (!Number.isInteger(rule.priority) || rule.priority < 1)) {
        throw new Error(`rule ${rule.id} has an invalid priority`);
    }

    if (type === undefined || !KNOWN_ACTIONS.includes(type)) {
        throw new Error(`rule ${rule.id} has an unknown action type`);
    }

    if (resourceTypes !== undefined && (!Array.isArray(resourceTypes) || resourceTypes.length === 0)) {
        throw new Error(`rule ${rule.id} has an empty resourceTypes list`);
    }

    if (resourceTypes !== undefined && !resourceTypes.every((resourceType) => typeof resourceType === "string")) {
        throw new Error(`rule ${rule.id} has a resource type that is not a string`);
    }

    if (regexFilter !== undefined && urlFilter !== undefined) {
        throw new Error(`rule ${rule.id} has both a regexFilter and a urlFilter`);
    }

    if (regexFilter !== undefined) {
        try {
            new RegExp(regexFilter);
        } catch {
            throw new Error(`rule ${rule.id} has a regexFilter that does not compile`);
        }
    }
}

/**
 * Returns the list of rules after an update, working in the order Chrome
 * does: remove first, then add. Like Chrome, it throws and changes nothing if
 * any rule being added is invalid or its id is already taken.
 *
 * @param {Rule[]} rules
 * @param {UncheckedUpdate} [update]
 * @returns {Rule[]}
 */
export function applyUpdate(rules, { removeRuleIds = [], addRules = [] } = {}) {
    const next = rules.filter((rule) => !removeRuleIds.includes(rule.id));

    for (const rule of addRules) {
        assertStorable(rule);

        if (next.some((existing) => existing.id === rule.id)) {
            throw new Error(`duplicate rule id ${rule.id}`);
        }

        next.push(structuredClone(rule));
    }

    return next;
}

/**
 * Creates a fake chrome.declarativeNetRequest with only the methods the
 * extension uses. Each call finishes a moment later, as it does in Chrome, so
 * a test can catch two changes that run at the same time.
 *
 * @param {Rule[]} [initialRules]
 */
export function createFakeRulesApi(initialRules = []) {
    let rules = structuredClone(initialRules);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    return {
        // Set one of these to true to make the next write, or the next read,
        // fail as if Chrome could not do it. Only that one call fails: the
        // switch turns itself off again.
        failNextUpdate: false,
        failNextRead: false,

        // How many writes have succeeded.
        updateCount: 0,

        async getDynamicRules() {
            await tick();

            if (this.failNextRead) {
                this.failNextRead = false;
                throw new Error("simulated getDynamicRules failure");
            }

            return structuredClone(rules);
        },

        /**
         * @param {UncheckedUpdate} update
         */
        async updateDynamicRules(update) {
            await tick();

            if (this.failNextUpdate) {
                this.failNextUpdate = false;
                throw new Error("simulated updateDynamicRules failure");
            }

            rules = applyUpdate(rules, update);
            this.updateCount++;
        },

        /**
         * Synchronous peek for assertions.
         */
        snapshot() {
            return structuredClone(rules);
        },
    };
}

/**
 * Works out whether Chrome would allow or block a URL under the given rules,
 * and returns ACTION.ALLOW or ACTION.BLOCK. The matching rule with the highest
 * priority wins. The URL is first rewritten the way Chrome rewrites it, so
 * http://0x7f.1/ is treated as http://127.0.0.1/. Every rule needs a
 * regexFilter: urlFilter rules are not supported.
 *
 * @param {Rule[]} rules
 * @param {string} rawUrl
 * @param {string} [resourceType]
 * @returns {string}
 */
export function decide(rules, rawUrl, resourceType = RESOURCE_TYPE.MAIN_FRAME) {
    const url = new URL(rawUrl).href;

    /** @type {{ priority: number, isAllow: boolean } | null} */
    let winner = null;

    for (const rule of rules) {
        const { regexFilter, resourceTypes } = rule.condition ?? {};

        // Chrome gives a rule that has no priority the priority 1.
        const priority = rule.priority ?? 1;

        if (typeof regexFilter !== "string") {
            throw new Error(`rule ${rule.id} has no regexFilter`);
        }

        if (rule.action === undefined) {
            throw new Error(`rule ${rule.id} has no action`);
        }

        // With no list, Chrome applies a rule to everything except a
        // top-level navigation.
        const applies = resourceTypes
            ? resourceTypes.includes(resourceType)
            : resourceType !== RESOURCE_TYPE.MAIN_FRAME;

        if (!applies) {
            continue;
        }

        if (!new RegExp(regexFilter, "i").test(url)) {
            continue;
        }

        const isAllow = rule.action.type !== ACTION.BLOCK;

        // Allow beats block when priorities tie.
        if (
            winner === null ||
            priority > winner.priority ||
            (priority === winner.priority && isAllow && !winner.isAllow)
        ) {
            winner = { priority, isAllow };
        }
    }

    return winner === null || winner.isAllow ? ACTION.ALLOW : ACTION.BLOCK;
}

/**
 * Builds the rules that version 1.0.0 saved in Chrome. Every value is typed
 * out by hand, so the result stays the same if today's constants change.
 * `allowedIps` are given the ids 29, 30 and so on. To choose the ids, pass
 * `userRules` as { id, ip } pairs instead.
 *
 * @param {{ privateEnabled?: boolean, allowedIps?: string[], userRules?: AllowedIp[] }} [options]
 * @returns {Rule[]}
 */
export function legacyRules({ privateEnabled = false, allowedIps = [], userRules = [] } = {}) {
    const privatePatterns = [
        "*://10.*.*.*",
        "*://192.168.*.*",
        ...Array.from({ length: 16 }, (_, i) => `*://172.${16 + i}.*.*`),
    ];

    /** @type {Rule[]} */
    const rules = [];

    if (privateEnabled) {
        privatePatterns.forEach((urlFilter, index) => {
            rules.push({
                id: index + 1,
                priority: 2,
                action: { type: "allowAllRequests" },
                condition: { urlFilter, resourceTypes: ["main_frame"] },
            });
        });
    }

    for (let digit = 0; digit <= 9; digit++) {
        rules.push({
            id: digit + 19,
            priority: 1,
            action: { type: "block" },
            condition: { urlFilter: `*://${digit}*.*.*.*`, resourceTypes: ["main_frame"] },
        });
    }

    const users = [...allowedIps.map((ip, index) => ({ id: index + 29, ip })), ...userRules];

    users.forEach(({ id, ip }) => {
        rules.push({
            id,
            priority: 3,
            action: { type: "allowAllRequests" },
            condition: { urlFilter: ip, resourceTypes: ["main_frame"] },
        });
    });

    return rules;
}
