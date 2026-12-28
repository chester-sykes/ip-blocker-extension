/**
 * @file Test helpers: an in-memory stand-in for chrome.declarativeNetRequest and a
 * small evaluator that decides what Chrome would do with a URL.
 */

import { ACTION, RESOURCE_TYPE } from "../extension/lib/rules.js";

// The given rules in id order.
export const byId = (rules) => [...rules].sort((a, b) => a.id - b.id);

// The rules that result from an update, applied the way Chrome applies it:
// removals first, then additions, and a bad or repeated id fails the lot.
export function applyUpdate(rules, { removeRuleIds = [], addRules = [] } = {}) {
    const next = rules.filter((rule) => !removeRuleIds.includes(rule.id));

    for (const rule of addRules) {
        if (!Number.isInteger(rule.id) || rule.id < 1) {
            throw new Error(`invalid rule id ${rule.id}`);
        }

        if (next.some((existing) => existing.id === rule.id)) {
            throw new Error(`duplicate rule id ${rule.id}`);
        }

        next.push(structuredClone(rule));
    }

    return next;
}

// Mimics the parts of chrome.declarativeNetRequest the extension uses.
// Calls resolve asynchronously so that races between callers can show up.
export function createFakeDnr(initialRules = []) {
    let rules = structuredClone(initialRules);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    return {
        failNextUpdate: false,
        failNextRead: false,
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

        // Synchronous peek for assertions.
        snapshot() {
            return structuredClone(rules);
        },
    };
}

// Decides the outcome for a request the way declarativeNetRequest does:
// the highest priority matching rule wins, and allow beats block on a tie.
// Only regexFilter rules are understood; anything else is a test failure.
// The URL is normalised first, as Chrome does before it matches any rule, so
// alternative spellings of an address (hex, octal, a single number) count.
// Returns ACTION.ALLOW or ACTION.BLOCK.
export function decide(rules, rawUrl, resourceType = RESOURCE_TYPE.MAIN_FRAME) {
    const url = new URL(rawUrl).href;
    let winner = null;

    for (const rule of rules) {
        const { regexFilter, resourceTypes } = rule.condition;

        if (typeof regexFilter !== "string") {
            throw new Error(`rule ${rule.id} has no regexFilter`);
        }

        if (resourceTypes && !resourceTypes.includes(resourceType)) {
            continue;
        }

        if (!new RegExp(regexFilter, "i").test(url)) {
            continue;
        }

        const isAllow = rule.action.type !== ACTION.BLOCK;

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

// The dynamic rules exactly as version 1.0.0 of the extension created them.
// The values are written out by hand on purpose: this is the record of what
// that version stored, independent of the constants the current code uses.
// `allowedIps` are given ids 29, 30, ... in order; `userRules` lets a test
// choose the ids itself, as { id, ip } pairs.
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
