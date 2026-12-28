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
 * @property {number} priority
 * @property {{ type: string }} [action]
 * @property {{ regexFilter?: string, urlFilter?: string, resourceTypes?: string[] }} [condition]
 */

/**
 * The argument for chrome.declarativeNetRequest.updateDynamicRules.
 *
 * @typedef {{ removeRuleIds?: number[], addRules?: Rule[] }} RuleUpdate
 */

export const ACTION = Object.freeze({ BLOCK: "block", ALLOW: "allow" });
export const RESOURCE_TYPE = Object.freeze({ MAIN_FRAME: "main_frame" });

export const PRIORITY = Object.freeze({ BLOCK: 1, PRIVATE: 2, USER: 3 });

/**
 * Ids 1-28 are reserved for the extension's own rules: version 1.0.0 used all
 * of them, and its stored rules are still upgraded in place. Addresses added
 * by the user start at 29.
 */
export const RULE_ID = Object.freeze({ BLOCK_IPV4: 1, BLOCK_IPV6: 2, ALLOW_PRIVATE: 3 });
export const FIRST_USER_RULE_ID = 29;

/**
 * The pattern text below is saved in each user's browser. Stored rules are
 * recognised by their id, priority and action, not by this exact text (see
 * ipFromUserRule and isCurrentPrivateRule), so the text can change between
 * versions without anyone losing their settings.
 */

/**
 * "scheme://" followed by optional userinfo ("user:pass@"). Userinfo cannot
 * contain "/", "?" or "#", so this never reaches past the host.
 *
 * Piece by piece:
 * - `^` the start of the URL
 * - `[a-z][a-z0-9+.-]*` the scheme: a letter, then letters, digits, "+", "." or "-"
 * - `://` those three characters
 * - `(?:[^/?#]*@)?` optionally, any run of characters other than "/", "?" and
 *   "#" that ends in "@": the userinfo
 */
const HOST_START = String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#]*@)?`;

/**
 * After the host: an optional port, then the path, query, fragment or the end.
 *
 * Piece by piece:
 * - `(?::\d*)?` optionally, ":" and any number of digits: the port
 * - `(?:[/?#]|$)` then "/", "?" or "#", or the end of the URL
 */
const HOST_END = String.raw`(?::\d*)?(?:[/?#]|$)`;

/**
 * One part of an IPv4 address: `\d{1,3}` is one to three digits.
 */
const OCTET = String.raw`\d{1,3}`;

/**
 * Anything shaped like an IPv4 address, such as "1.2.3.4": `(?:OCTET\.){3}` is
 * a part followed by a literal dot, three times, and then one more part. It
 * does not check that each part is 255 or less.
 */
const ANY_IPV4 = String.raw`(?:${OCTET}\.){3}${OCTET}`;

/**
 * The RFC 1918 ranges: 10/8, 172.16/12 and 192.168/16.
 *
 * Chrome refuses any regexFilter whose compiled form is larger than 2KB, and
 * a refused rule would stop every rule from being installed. Repetition
 * counts such as \d{1,3} are costly, so this pattern uses \d+ and shares the
 * last two octets between the ranges. Measured with RE2 it needs about 70%
 * of the limit, which leaves headroom. Measure again before adding a range.
 *
 * Piece by piece:
 * - `10\.\d+` "10." and one or more digits: 10.x
 * - `172\.(?:1[6-9]|2\d|3[01])` "172." and 16 to 19, 20 to 29, or 30 to 31
 * - `192\.168` exactly that
 * - `\.\d+\.\d+` whichever of those matched, then two more dotted numbers
 */
const PRIVATE_IPV4 = String.raw`(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+`;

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
 * @param {string} type one of ACTION
 * @param {string} regexFilter
 * @returns {Rule}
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
 * @returns {Rule[]}
 */
export function blockRules() {
    return [
        rule(RULE_ID.BLOCK_IPV4, PRIORITY.BLOCK, ACTION.BLOCK, HOST_START + ANY_IPV4 + HOST_END),
        // `\[` is a literal "[", which is how every IPv6 host starts.
        rule(RULE_ID.BLOCK_IPV6, PRIORITY.BLOCK, ACTION.BLOCK, HOST_START + String.raw`\[`),
    ];
}

/**
 * Allows the RFC 1918 private ranges: 10/8, 172.16/12 and 192.168/16.
 *
 * @returns {Rule}
 */
export function privateAllowRule() {
    return rule(RULE_ID.ALLOW_PRIVATE, PRIORITY.PRIVATE, ACTION.ALLOW, HOST_START + PRIVATE_IPV4 + HOST_END);
}

/**
 * Allows exactly one IPv4 address.
 *
 * @param {number} id
 * @param {string} ip
 * @returns {Rule}
 * @throws {TypeError} if ip is not a valid IPv4 address
 */
export function userAllowRule(id, ip) {
    if (!isValidIpv4(ip)) {
        throw new TypeError(`not a valid IPv4 address: ${ip}`);
    }

    // Each "." becomes `\.` so that it matches a real dot and not any character.
    return rule(id, PRIORITY.USER, ACTION.ALLOW, HOST_START + ip.replaceAll(".", String.raw`\.`) + HOST_END);
}

/**
 * One dotted-quad address written the way a pattern writes it ("8\.8\.8\.8"),
 * not part of a longer run of digits or dots.
 *
 * Piece by piece:
 * - `(?<![\d.])` not straight after a digit or a dot
 * - `(?:\d{1,3}\\\.){3}` one to three digits, a backslash and a dot, three times
 * - `\d{1,3}` the last part: one to three digits
 * - `(?![\d\\])` not followed by a digit or a backslash
 * - the `g` flag finds every address in the text, not only the first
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
        const found = regexFilter.match(ESCAPED_IPV4) ?? [];

        if (found.length === 1) {
            ip = found[0].replaceAll(String.raw`\.`, ".");
        }
    } else if (typeof urlFilter === "string") {
        ip = urlFilter;
    }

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
 * A string that is equal for two lists of rules exactly when they hold the
 * same rules, in any order, ignoring fields this extension does not set.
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
 * The private allow rule, whichever version of this file built its pattern.
 *
 * @param {Rule} r
 * @returns {boolean}
 */
function isCurrentPrivateRule(r) {
    return (
        r.id === RULE_ID.ALLOW_PRIVATE &&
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
 * True when private IPs are switched on: either the current rule is stored,
 * or the complete set that version 1.0.0 used. An incomplete version 1.0.0
 * set counts as off.
 *
 * @param {Rule[]} rules
 * @returns {boolean}
 */
export function isPrivateEnabled(rules) {
    if (rules.some(isCurrentPrivateRule)) {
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
    return rules.filter((r) => isCurrentPrivateRule(r) || isLegacyPrivateRule(r)).map((r) => r.id);
}

/**
 * Works out how to bring the stored rules up to date: the block rules are
 * always present, and the user's settings (private IPs on or off, allow list)
 * are carried over, including from version 1.0.0.
 *
 * @param {Rule[]} existingRules
 * @returns {{ removeRuleIds: number[], addRules: Rule[] } | null} null if there is nothing to change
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

    const desired = [...blockRules(), ...(privateEnabled ? [privateAllowRule()] : []), ...userRules];

    if (fingerprint(desired) === fingerprint(existingRules)) {
        return null;
    }

    return { removeRuleIds: existingRules.map((r) => r.id), addRules: desired };
}
