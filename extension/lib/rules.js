/**
 * @file Pure rule-building logic for IP Blocker. Nothing in here touches the
 * chrome.* APIs or the DOM, so it can be unit tested with plain Node.
 *
 * Every rule uses a regexFilter that is anchored to the start of the URL and
 * only ever looks at the host. That is what stops an address in the path,
 * query, fragment or userinfo from matching a rule by accident.
 */

/**
 * A declarativeNetRequest rule, with the parts this extension reads and writes.
 * Rules stored by version 1.0.0 have a urlFilter; current ones a regexFilter.
 *
 * @typedef {object} Rule
 * @property {number} id
 * @property {number} [priority] Chrome treats a rule without one as priority 1
 * @property {{ type: string }} [action]
 * @property {{ regexFilter?: string, urlFilter?: string, resourceTypes?: string[] }} [condition]
 */

/**
 * A rule as this file builds one. Every part is present, and the pattern is
 * always a regexFilter.
 *
 * @typedef {object} BuiltRule
 * @property {number} id
 * @property {number} priority
 * @property {{ type: ActionType }} action
 * @property {{ regexFilter: string, resourceTypes: ResourceType[] }} condition
 */

/**
 * The argument for chrome.declarativeNetRequest.updateDynamicRules.
 *
 * @typedef {{ removeRuleIds?: number[], addRules?: BuiltRule[] }} RuleUpdate
 */

/** @typedef {(typeof ACTION)[keyof typeof ACTION]} ActionType one of the values of ACTION */
/** @typedef {(typeof RESOURCE_TYPE)[keyof typeof RESOURCE_TYPE]} ResourceType one of the values of RESOURCE_TYPE */

export const ACTION = Object.freeze({ BLOCK: "block", ALLOW: "allow" });
export const RESOURCE_TYPE = Object.freeze({ MAIN_FRAME: "main_frame" });

export const PRIORITY = Object.freeze({ BLOCK: 1, PRIVATE: 2, USER: 3 });

/**
 * Ids 1-28 are reserved for the extension's own rules: version 1.0.0 used all
 * of them, and its stored rules are still upgraded in place. Addresses added
 * by the user start at 29. The ALLOW ids belong to the private IPs option.
 */
export const RULE_ID = Object.freeze({
    BLOCK_IPV4: 1,
    BLOCK_IPV6: 2,
    ALLOW_PRIVATE: 3,
    ALLOW_LOOPBACK_IPV4: 4,
    ALLOW_LINK_LOCAL: 5,
    ALLOW_LOOPBACK_IPV6: 6,
});
export const FIRST_USER_RULE_ID = 29;

/**
 * The pattern text below is saved in each user's browser. Stored rules are
 * recognised by their id, priority and action, not by this exact text (see
 * ipFromUserRule and isPrivateAllow), so the text can change between
 * versions without anyone losing their settings.
 */

/**
 * Matches the start of a URL up to its host: the scheme and "://", then an
 * optional "user:pass@". That optional part may not contain "/", "?" or "#",
 * so the match can never reach past the host.
 *
 * Example match: https://user:pass@
 */
const HOST_START = String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#]*@)?`;

/**
 * Matches what may come straight after the host: an optional port, then the
 * start of the path, query or fragment, or the end of the URL.
 *
 * Example match: :8080/
 */
const HOST_END = String.raw`(?::\d*)?(?:[/?#]|$)`;

/**
 * Matches one part of an IPv4 address: one to three digits.
 *
 * Example match: 192
 */
const OCTET = String.raw`\d{1,3}`;

/**
 * Matches anything shaped like an IPv4 address: four parts separated by dots.
 * It does not check that each part is 255 or less.
 *
 * Example match: 203.0.113.7
 */
const ANY_IPV4 = String.raw`(?:${OCTET}\.){3}${OCTET}`;

/**
 * Matches an address in one of the RFC 1918 ranges: 10.x.x.x, 172.16.x.x to
 * 172.31.x.x and 192.168.x.x.
 *
 * Example match: 192.168.1.20
 *
 * Chrome refuses any regexFilter whose compiled form is larger than 2KB, and
 * a refused rule would stop every rule from being installed. Repetition
 * counts such as \d{1,3} are costly, so this pattern uses \d+ and shares the
 * last two octets between the ranges. Before changing it, check the new
 * pattern with chrome.declarativeNetRequest.isRegexSupported in Chrome.
 */
const PRIVATE_IPV4 = String.raw`(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+`;

/**
 * Matches an IPv4 loopback address: 127.x.x.x.
 *
 * Example match: 127.0.0.1
 */
const LOOPBACK_IPV4 = String.raw`127\.\d+\.\d+\.\d+`;

/**
 * Matches an IPv4 link-local address: 169.254.x.x.
 *
 * Example match: 169.254.10.20
 */
const LINK_LOCAL_IPV4 = String.raw`169\.254\.\d+\.\d+`;

/**
 * Matches the IPv6 loopback address, in the one spelling Chrome gives it
 * before it looks at the rules.
 *
 * Example match: [::1]
 */
const LOOPBACK_IPV6 = String.raw`\[::1\]`;

/**
 * True for one part of an address: a whole number from 0 to 255, written the
 * way that number is normally written. Turning the text into a number and
 * back must give the same text, which rules out leading zeros, signs, spaces,
 * hex and anything that is not a number at all.
 *
 * @param {string} part
 * @returns {boolean}
 */
function isOctet(part) {
    const value = Number(part);

    return String(value) === part && value >= 0 && value <= 255;
}

/**
 * True only for a canonical dotted-quad IPv4 address: four parts separated by
 * dots, each from 0 to 255. Leading zeros are rejected because Chrome reads
 * them as octal, i.e. as a different address.
 *
 * @param {unknown} ip
 * @returns {boolean}
 */
export function isValidIpv4(ip) {
    if (typeof ip !== "string") {
        return false;
    }

    const parts = ip.split(".");

    return parts.length === 4 && parts.every(isOctet);
}

/**
 * @param {number} id
 * @param {number} priority
 * @param {ActionType} type
 * @param {string} regexFilter
 * @returns {BuiltRule}
 */
function rule(id, priority, type, regexFilter) {
    return {
        id,
        priority,
        action: { type },
        condition: { regexFilter, resourceTypes: [RESOURCE_TYPE.MAIN_FRAME] },
    };
}

/**
 * Blocks navigation to any IPv4 address or bracketed IPv6 literal.
 *
 * @returns {BuiltRule[]}
 */
export function blockRules() {
    return [
        rule(RULE_ID.BLOCK_IPV4, PRIORITY.BLOCK, ACTION.BLOCK, HOST_START + ANY_IPV4 + HOST_END),
        // The pattern ends by matching the "[" that every IPv6 host starts with.
        rule(RULE_ID.BLOCK_IPV6, PRIORITY.BLOCK, ACTION.BLOCK, HOST_START + String.raw`\[`),
    ];
}

/**
 * Every rule the private IPs option stores: one for the RFC 1918 ranges
 * (10/8, 172.16/12 and 192.168/16), then one each for IPv4 loopback (127/8),
 * IPv4 link-local (169.254/16) and IPv6 loopback (::1). They are separate
 * rules because Chrome limits the size of each pattern, and PRIVATE_IPV4 is
 * already close to that limit.
 *
 * @returns {BuiltRule[]}
 */
export function privateAllowRules() {
    /**
     * @param {number} id
     * @param {string} host
     */
    const allow = (id, host) => rule(id, PRIORITY.PRIVATE, ACTION.ALLOW, HOST_START + host + HOST_END);

    return [
        allow(RULE_ID.ALLOW_PRIVATE, PRIVATE_IPV4),
        allow(RULE_ID.ALLOW_LOOPBACK_IPV4, LOOPBACK_IPV4),
        allow(RULE_ID.ALLOW_LINK_LOCAL, LINK_LOCAL_IPV4),
        allow(RULE_ID.ALLOW_LOOPBACK_IPV6, LOOPBACK_IPV6),
    ];
}

/**
 * Allows exactly one IPv4 address.
 *
 * @param {number} id
 * @param {string} ip
 * @returns {BuiltRule}
 * @throws {TypeError} if ip is not a valid IPv4 address
 */
export function userAllowRule(id, ip) {
    if (!isValidIpv4(ip)) {
        throw new TypeError(`not a valid IPv4 address: ${ip}`);
    }

    // Each dot is escaped, so it only matches a dot and not any character.
    return rule(id, PRIORITY.USER, ACTION.ALLOW, HOST_START + ip.replaceAll(".", String.raw`\.`) + HOST_END);
}

/**
 * Matches an IPv4 address written the way a stored rule's pattern holds it,
 * with a backslash before each dot. It has to be a whole address, not a piece
 * of a longer run of digits and dots.
 *
 * Example match: 203\.0\.113\.7
 */
const ESCAPED_IPV4 = /(?<![\d.])(?:\d{1,3}\\\.){3}\d{1,3}(?![\d\\])/g;

/**
 * Returns the address a user allow rule stands for, or null if the rule is
 * not one. Understands version 1.0.0 rules, and rules whose pattern was built
 * by another version of this file: the address is read out of the pattern,
 * which must contain exactly one.
 *
 * @param {Rule | null | undefined} candidate
 * @returns {string | null}
 */
export function ipFromUserRule(candidate) {
    if (!candidate || candidate.priority !== PRIORITY.USER || candidate.id < FIRST_USER_RULE_ID) {
        return null;
    }

    const { regexFilter, urlFilter } = candidate.condition ?? {};
    let ip = null;

    if (typeof regexFilter === "string") {
        // A rule saved by this version. Its pattern is a whole URL pattern
        // with the address in the middle, so find every address in it.
        const found = regexFilter.match(ESCAPED_IPV4) ?? [];

        // Exactly one address means it is a user rule. The pattern holds it
        // as 1\.2\.3\.4, so take the backslashes out to get 1.2.3.4.
        if (found.length === 1) {
            ip = found[0].replaceAll(String.raw`\.`, ".");
        }
    } else if (typeof urlFilter === "string") {
        // A rule saved by version 1.0.0, which stored the address as it is.
        ip = urlFilter;
    }

    // Anything that is not a real address by now is not a user rule.
    return isValidIpv4(ip) ? ip : null;
}

/**
 * The lowest free rule id in the user range.
 *
 * @param {Iterable<number>} existingIds
 * @returns {number}
 */
export function nextUserRuleId(existingIds) {
    const taken = new Set(existingIds);
    let id = FIRST_USER_RULE_ID;

    while (taken.has(id)) {
        id++;
    }

    return id;
}

/**
 * Turns a list of rules into one string, so two lists can be compared with
 * ===. Two lists give the same string only if they hold the same rules. The
 * order of the rules does not matter, and neither do fields that Chrome adds
 * to a stored rule but this extension never sets.
 *
 * @param {Rule[]} rules
 * @returns {string}
 */
function fingerprint(rules) {
    return JSON.stringify(
        [...rules]
            .sort((a, b) => a.id - b.id)
            .map((r) => [
                r.id,
                r.priority,
                r.action?.type,
                r.condition?.regexFilter,
                r.condition?.urlFilter,
                (r.condition?.resourceTypes ?? []).join(","),
            ]),
    );
}

/**
 * The private-range patterns that version 1.0.0 stored, one rule each.
 */
const LEGACY_PRIVATE_FILTERS = Object.freeze([
    "*://10.*.*.*",
    "*://192.168.*.*",
    ...Array.from({ length: 16 }, (_, i) => `*://172.${16 + i}.*.*`),
]);

/**
 * The ids of the rules the private IPs option stores.
 */
export const PRIVATE_RULE_IDS = Object.freeze(privateAllowRules().map((r) => r.id));

/**
 * True for a rule built the way privateAllowRules() builds one, whichever
 * version of this file wrote its pattern. It does not look at the id.
 *
 * @param {Rule} r
 * @returns {boolean}
 */
function isPrivateAllow(r) {
    return (
        r.priority === PRIORITY.PRIVATE &&
        r.action?.type !== ACTION.BLOCK &&
        typeof r.condition?.regexFilter === "string"
    );
}

/**
 * @param {Rule} r
 * @returns {boolean}
 */
function isLegacyPrivateRule(r) {
    return (
        r.priority === PRIORITY.PRIVATE &&
        r.action?.type !== ACTION.BLOCK &&
        LEGACY_PRIVATE_FILTERS.includes(r.condition?.urlFilter ?? "")
    );
}

/**
 * True when both block rules are stored exactly as blockRules() builds them.
 *
 * @param {Rule[]} rules
 * @returns {boolean}
 */
export function isBlockingInstalled(rules) {
    const wanted = blockRules();
    const ids = new Set(wanted.map((r) => r.id));

    return fingerprint(rules.filter((r) => ids.has(r.id))) === fingerprint(wanted);
}

/**
 * True when private IPs are switched on: the RFC 1918 rule is stored (the
 * other private allow rules do not count on their own), or the complete set
 * that version 1.0.0 used. An incomplete version 1.0.0 set counts as off.
 *
 * @param {Rule[]} rules
 * @returns {boolean}
 */
export function isPrivateEnabled(rules) {
    if (rules.some((r) => r.id === RULE_ID.ALLOW_PRIVATE && isPrivateAllow(r))) {
        return true;
    }

    const legacy = new Set(rules.filter(isLegacyPrivateRule).map((r) => r.condition?.urlFilter));
    return LEGACY_PRIVATE_FILTERS.every((filter) => legacy.has(filter));
}

/**
 * The ids of every stored rule that allows private IPs, from any version.
 *
 * @param {Rule[]} rules
 * @returns {number[]}
 */
export function privateRuleIds(rules) {
    return rules
        .filter((r) => (PRIVATE_RULE_IDS.includes(r.id) && isPrivateAllow(r)) || isLegacyPrivateRule(r))
        .map((r) => r.id);
}

/**
 * Works out how to bring the stored rules up to date: the block rules are
 * always present, and the user's settings (private IPs on or off, allow list)
 * are carried over, including from version 1.0.0.
 *
 * @param {Rule[]} existingRules
 * @returns {Required<RuleUpdate> | null} null if there is nothing to change
 */
export function planSync(existingRules) {
    const privateEnabled = isPrivateEnabled(existingRules);

    const seen = new Set();
    const userRules = [];

    for (const existing of existingRules) {
        const ip = ipFromUserRule(existing);

        if (ip === null || seen.has(ip)) {
            continue;
        }

        seen.add(ip);
        userRules.push(userAllowRule(existing.id, ip));
    }

    const desired = [...blockRules(), ...(privateEnabled ? privateAllowRules() : []), ...userRules];

    if (fingerprint(desired) === fingerprint(existingRules)) {
        return null;
    }

    return { removeRuleIds: existingRules.map((r) => r.id), addRules: desired };
}
