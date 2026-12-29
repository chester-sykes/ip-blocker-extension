/**
 * @file Test helpers: an in-memory stand-in for chrome.declarativeNetRequest and a
 * small evaluator that decides what Chrome would do with a URL.
 */

import { ACTION, RESOURCE_TYPE } from "../extension/lib/rules.js";

/**
 * The given rules in id order.
 */
export const byId = (rules) => [...rules].sort((a, b) => a.id - b.id);

/**
 * The action types this extension has ever stored. Chrome knows others, but
 * they need extra fields, so a rule using one here would be a mistake.
 */
const KNOWN_ACTIONS = ["block", "allow", "allowAllRequests"];

/**
 * Throws for a rule Chrome would refuse to store. Chrome checks more than
 * this; these are the mistakes a change to the rule builders could make.
 */
function assertStorable(rule) {
    const { regexFilter, urlFilter, resourceTypes } = rule.condition ?? {};

    if (!Number.isInteger(rule.id) || rule.id < 1) {
        throw new Error(`invalid rule id ${rule.id}`);
    }

    if (rule.priority !== undefined && (!Number.isInteger(rule.priority) || rule.priority < 1)) {
        throw new Error(`rule ${rule.id} has an invalid priority`);
    }

    if (!KNOWN_ACTIONS.includes(rule.action?.type)) {
        throw new Error(`rule ${rule.id} has an unknown action type`);
    }

    if (resourceTypes !== undefined && (!Array.isArray(resourceTypes) || resourceTypes.length === 0)) {
        throw new Error(`rule ${rule.id} has an empty resourceTypes list`);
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
 * The rules that result from an update, applied the way Chrome applies it:
 * removals first, then additions, and one bad or repeated rule fails the lot.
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
 * Mimics the parts of chrome.declarativeNetRequest the extension uses.
 * Calls resolve asynchronously so that races between callers can show up.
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
 * Decides what Chrome would do with a request, as ACTION.ALLOW or
 * ACTION.BLOCK: the highest priority matching rule wins. The URL is
 * normalised first, as Chrome does, so other spellings of an address (hex,
 * octal, a single number) count. Only regexFilter rules are understood.
 */
export function decide(rules, rawUrl, resourceType = RESOURCE_TYPE.MAIN_FRAME) {
    const url = new URL(rawUrl).href;
    let winner = null;

    for (const rule of rules) {
        const { regexFilter, resourceTypes } = rule.condition;

        if (typeof regexFilter !== "string") {
            throw new Error(`rule ${rule.id} has no regexFilter`);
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
            rule.priority > winner.priority ||
            (rule.priority === winner.priority && isAllow && !winner.isAllow)
        ) {
            winner = { priority: rule.priority, isAllow };
        }
    }

    return winner === null || winner.isAllow ? ACTION.ALLOW : ACTION.BLOCK;
}

/**
 * The dynamic rules exactly as version 1.0.0 created them, written out by
 * hand as a record that does not depend on the current constants.
 * `allowedIps` get ids 29, 30, ... in order; `userRules` lets a test choose
 * the ids itself, as { id, ip } pairs.
 */
export function legacyRules({ privateEnabled = false, allowedIps = [], userRules = [] } = {}) {
    const privatePatterns = [
        "*://10.*.*.*",
        "*://192.168.*.*",
        ...Array.from({ length: 16 }, (_, i) => `*://172.${16 + i}.*.*`),
    ];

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
