// Pure rule-building logic for IP Blocker. Nothing in here touches the
// chrome.* APIs or the DOM, so it can be unit tested with plain Node.
//
// Every rule uses a regexFilter that is anchored to the start of the URL and
// only ever looks at the host. That is what stops an address in the path,
// query, fragment or userinfo from matching a rule by accident.

export const PRIORITY = Object.freeze({ BLOCK: 1, PRIVATE: 2, USER: 3 });

// Ids 1-28 are reserved for the extension's own rules (version 1.0.0 used all
// of them). Addresses added by the user start at 29, as they always have.
export const RULE_ID = Object.freeze({ BLOCK_IPV4: 1, BLOCK_IPV6: 2, ALLOW_PRIVATE: 3 });
export const FIRST_USER_RULE_ID = 29;

const RESOURCE_TYPES = Object.freeze(["main_frame"]);

// The pattern text below is saved in each user's browser. Rules saved by an
// earlier version are recognised by their id, priority and action, not by
// this exact text (see ipFromUserRule and isCurrentPrivateRule), so the text
// can change between versions without anyone losing their settings.
// test/rules.test.js pins the current strings as a reminder to check that.

// "scheme://" followed by optional userinfo ("user:pass@"). Userinfo cannot
// contain "/", "?" or "#", so this never reaches past the host.
const HOST_START = String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#]*@)?`;
// After the host: an optional port, then the path, query, fragment or the end.
const HOST_END = String.raw`(?::\d*)?(?:[/?#]|$)`;

const OCTET = String.raw`\d{1,3}`;
const ANY_IPV4 = String.raw`(?:${OCTET}\.){3}${OCTET}`;
// The RFC 1918 ranges: 10/8, 172.16/12 and 192.168/16.
//
// Chrome refuses any regexFilter whose compiled form is larger than 2KB, and
// a refused rule would stop every rule from being installed. Repetition
// counts such as \d{1,3} are costly, so this pattern uses \d+ and shares the
// last two octets between the ranges. Measured with RE2 it needs about 70%
// of the limit, which leaves headroom. Measure again before adding a range.
const PRIVATE_IPV4 = String.raw`(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+`;

const STRICT_IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)$/;

// True only for a canonical dotted-quad IPv4 address. Leading zeros are
// rejected because Chrome reads them as octal, i.e. as a different address.
export function isValidIpv4(ip) {
    return typeof ip === "string" && STRICT_IPV4.test(ip);
}

function rule(id, priority, type, regexFilter) {
    return {
        id,
        priority,
        action: { type },
        condition: { regexFilter, resourceTypes: [...RESOURCE_TYPES] },
    };
}

// Blocks navigation to any IPv4 address or bracketed IPv6 literal.
export function blockRules() {
    return [
        rule(RULE_ID.BLOCK_IPV4, PRIORITY.BLOCK, "block", HOST_START + ANY_IPV4 + HOST_END),
        rule(RULE_ID.BLOCK_IPV6, PRIORITY.BLOCK, "block", HOST_START + String.raw`\[`),
    ];
}

// Allows the RFC 1918 private ranges: 10/8, 172.16/12 and 192.168/16.
export function privateAllowRule() {
    return rule(RULE_ID.ALLOW_PRIVATE, PRIORITY.PRIVATE, "allow", HOST_START + PRIVATE_IPV4 + HOST_END);
}

// Allows exactly one IPv4 address.
export function userAllowRule(id, ip) {
    if (!isValidIpv4(ip)) throw new TypeError(`not a valid IPv4 address: ${ip}`);
    return rule(id, PRIORITY.USER, "allow", HOST_START + ip.replaceAll(".", String.raw`\.`) + HOST_END);
}

// One dotted-quad address written the way a pattern writes it ("8\.8\.8\.8"),
// not part of a longer run of digits or dots.
const ESCAPED_IPV4 = /(?<![\d.])(?:\d{1,3}\\\.){3}\d{1,3}(?![\d\\])/g;

// Returns the address a user allow rule stands for, or null if the rule is
// not one. Understands version 1.0.0 rules, and rules whose pattern was built
// by another version of this file: the address is read out of the pattern,
// which must contain exactly one.
export function ipFromUserRule(candidate) {
    if (!candidate || candidate.priority !== PRIORITY.USER || candidate.id < FIRST_USER_RULE_ID) {
        return null;
    }
    const { regexFilter, urlFilter } = candidate.condition ?? {};
    let ip = null;
    if (typeof regexFilter === "string") {
        const found = regexFilter.match(ESCAPED_IPV4) ?? [];
        if (found.length === 1) ip = found[0].replaceAll(String.raw`\.`, ".");
    } else if (typeof urlFilter === "string") {
        ip = urlFilter;
    }
    return isValidIpv4(ip) ? ip : null;
}

// The lowest free rule id in the user range.
export function nextUserRuleId(existingIds) {
    const taken = new Set(existingIds);
    let id = FIRST_USER_RULE_ID;
    while (taken.has(id)) id++;
    return id;
}

function fingerprint(rules) {
    return JSON.stringify(
        rules
            .map((r) => [
                r.id,
                r.priority,
                r.action?.type,
                r.condition?.regexFilter ?? null,
                r.condition?.urlFilter ?? null,
                (r.condition?.resourceTypes ?? []).join(","),
            ])
            .sort((a, b) => a[0] - b[0]),
    );
}

// The private-range patterns that version 1.0.0 stored, one rule each.
const LEGACY_PRIVATE_FILTERS = Object.freeze([
    "*://10.*.*.*",
    "*://192.168.*.*",
    ...Array.from({ length: 16 }, (_, i) => `*://172.${16 + i}.*.*`),
]);

// The private allow rule, whichever version of this file built its pattern.
function isCurrentPrivateRule(r) {
    return (
        r.id === RULE_ID.ALLOW_PRIVATE &&
        r.priority === PRIORITY.PRIVATE &&
        r.action?.type !== "block" &&
        typeof r.condition?.regexFilter === "string"
    );
}

function isLegacyPrivateRule(r) {
    return (
        r.priority === PRIORITY.PRIVATE &&
        r.action?.type !== "block" &&
        LEGACY_PRIVATE_FILTERS.includes(r.condition?.urlFilter)
    );
}

// True when both block rules are stored exactly as blockRules() builds them.
export function isBlockingInstalled(rules) {
    const ids = new Set(blockRules().map((r) => r.id));
    return fingerprint(rules.filter((r) => ids.has(r.id))) === fingerprint(blockRules());
}

// True when private IPs are switched on: either the current rule is stored,
// or the complete set that version 1.0.0 used. An incomplete old set counts
// as off, which is also how the old popup showed it.
export function isPrivateEnabled(rules) {
    if (rules.some(isCurrentPrivateRule)) return true;

    const legacy = new Set(rules.filter(isLegacyPrivateRule).map((r) => r.condition.urlFilter));
    return LEGACY_PRIVATE_FILTERS.every((filter) => legacy.has(filter));
}

// The ids of every stored rule that allows private IPs, old or current.
export function privateRuleIds(rules) {
    return rules.filter((r) => isCurrentPrivateRule(r) || isLegacyPrivateRule(r)).map((r) => r.id);
}

// Works out how to bring the stored rules up to date: the block rules are
// always present, and the user's settings (private IPs on or off, allow list)
// are carried over, including from version 1.0.0. Returns null if there is
// nothing to change, otherwise the arguments for updateDynamicRules.
export function planSync(existingRules) {
    const privateEnabled = isPrivateEnabled(existingRules);

    const seen = new Set();
    const userRules = [];
    for (const existing of existingRules) {
        const ip = ipFromUserRule(existing);
        if (ip === null || seen.has(ip)) continue;
        seen.add(ip);
        userRules.push(userAllowRule(existing.id, ip));
    }

    const desired = [...blockRules(), ...(privateEnabled ? [privateAllowRule()] : []), ...userRules];
    if (fingerprint(desired) === fingerprint(existingRules)) return null;

    return { removeRuleIds: existingRules.map((r) => r.id), addRules: desired };
}
