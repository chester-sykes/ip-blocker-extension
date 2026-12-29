import { it, test } from "node:test";
import assert from "node:assert/strict";

import {
    ACTION,
    FIRST_USER_RULE_ID,
    PRIORITY,
    RESOURCE_TYPE,
    PRIVATE_RULE_IDS,
    RULE_ID,
    blockRules,
    privateRuleIds,
    privateAllowRules,
    userAllowRule,
    ipFromUserRule,
    isBlockingInstalled,
    isPrivateEnabled,
    isValidIpv4,
    nextUserRuleId,
    planSync,
} from "../../extension/lib/rules.js";
import { applyUpdate, byId, decide, legacyRules } from "../helpers.js";

/** @typedef {import("../../extension/lib/rules.js").Rule} Rule */
/** @typedef {import("../../extension/lib/rules.js").BuiltRule} BuiltRule */

/**
 * @param {Rule[]} rules
 * @param {string[]} urls
 */
const assertBlocked = (rules, urls) => {
    for (const url of urls) {
        assert.equal(decide(rules, url), ACTION.BLOCK, `expected BLOCK for ${url}`);
    }
};

/**
 * @param {Rule[]} rules
 * @param {string[]} urls
 */
const assertAllowed = (rules, urls) => {
    for (const url of urls) {
        assert.equal(decide(rules, url), ACTION.ALLOW, `expected ALLOW for ${url}`);
    }
};

/**
 * Returns a copy of a rule with its pattern swapped for another one. Tests
 * use it to make a rule that looks like one saved by a different version of
 * the extension, which wrote its patterns another way.
 *
 * @param {Rule} rule
 * @param {string} regexFilter
 */
const withPattern = (rule, regexFilter) => ({ ...rule, condition: { ...rule.condition, regexFilter } });

/**
 * Runs planSync on a list of stored rules and returns what Chrome would hold
 * afterwards, sorted by id. If planSync finds nothing to change, the list
 * comes back as it was.
 *
 * @param {Rule[]} rules
 */
const afterSync = (rules) => {
    const plan = planSync(rules);
    return byId(plan === null ? rules : applyUpdate(rules, plan));
};

/**
 * Checks ACTION and RESOURCE_TYPE against values typed out by hand. Every
 * other test uses the constants, so this is the test that fails if one of
 * the values is changed by mistake.
 */
it("keeps the action and resource type values that Chrome expects", () => {
    assert.deepEqual({ ...ACTION }, { BLOCK: "block", ALLOW: "allow" });
    assert.deepEqual({ ...RESOURCE_TYPE }, { MAIN_FRAME: "main_frame" });
});

const blocking = blockRules();

test("blockRules() - it blocks IPv4 addresses, with or without port, path and query", () => {
    assertBlocked(blocking, [
        "http://1.2.3.4/",
        "https://8.8.8.8/some/path?x=1",
        "http://1.2.3.4:8080/",
        "http://127.0.0.1/",
        "http://10.0.0.1/",
        "http://192.168.1.1/admin",
        "http://255.255.255.255/",
        "http://0.0.0.0/",
        "http://1.2.3.4",
    ]);
});

test("blockRules() - it blocks IPv6 literals", () => {
    assertBlocked(blocking, [
        "http://[2606:4700:4700::1111]/",
        "https://[::1]:8080/",
        "http://[::ffff:102:304]/",
    ]);
});

test("blockRules() - it blocks IP addresses that follow a username", () => {
    assertBlocked(blocking, [
        "http://a@6.6.6.6/",
        "http://user:pass@6.6.6.6/",
        "http://example.com@6.6.6.6/",
        "http://10.0.0.1@6.6.6.6/",
        "http://a@[::1]/",
    ]);
});

test("blockRules() - it leaves ordinary sites alone, even ones that look a bit like IPs", () => {
    assertAllowed(blocking, [
        "https://example.com/",
        "https://9to5mac.com/a.b.c",
        "https://1.envato.market/x.y.z",
        "https://123movies.example.co.uk/",
        "https://1.2.3.4.example.com/",
        "https://example.com/1.2.3.4",
        "https://example.com/?u=http://1.2.3.4/",
        "https://example.com/#http://1.2.3.4/",
        "https://example.com/?u=http://[::1]/",
        "https://example.com/a@6.6.6.6/",
        "http://1-2-3-4/",
        "http://1a2b3c4/",
        "file:///1.2.3.4",
    ]);
});

test("blockRules() - it blocks other ways of writing an IPv4 or IPv6 address", () => {
    assertBlocked(blocking, [
        "http://16909060/",
        "http://0x1020304/",
        "http://0x1.0x2.0x3.0x4/",
        "http://01.02.03.04/",
        "http://1.2.3/",
        "http://1.2.3.4./",
        "http://%31.2.3.4/",
        "HTTP://1.2.3.4/",
        "http:\\\\1.2.3.4\\x",
        "http://[::FFFF:1.2.3.4]/",
        "http://[0:0:0:0:0:0:0:1]/",
        "http://u:p@[::1]:99/",
    ]);
});

test("blockRules() - it blocks IP addresses on any scheme", () => {
    assertBlocked(blocking, ["ftp://1.2.3.4/", "ws://1.2.3.4/", "wss://[::1]/"]);
});

test("blockRules() - it only applies to top-level navigations", () => {
    assert.equal(decide(blocking, "http://1.2.3.4/", RESOURCE_TYPE.MAIN_FRAME), ACTION.BLOCK);
    assert.equal(decide(blocking, "http://1.2.3.4/", "image"), ACTION.ALLOW);
});

const withPrivate = [...blockRules(), ...privateAllowRules()];

/**
 * The RFC 1918 rule: the first private allow rule, and the only one that
 * versions before the loopback and link-local rules stored.
 */
const [rfc1918Rule] = privateAllowRules();

/**
 * True if the pattern of any of the rules matches the URL. Unlike decide(),
 * it tells "an allow rule matched" apart from "nothing matched". The "i"
 * makes each pattern ignore upper and lower case, because Chrome does.
 *
 * @param {BuiltRule[]} rules
 * @param {string} url
 */
const matchesAny = (rules, url) => rules.some((rule) => new RegExp(rule.condition.regexFilter, "i").test(url));

test("privateAllowRules() - it allows the RFC 1918 ranges", () => {
    assertAllowed(withPrivate, [
        "http://10.0.0.1/",
        "http://10.255.255.255:8080/x",
        "http://172.16.0.1/",
        "http://172.19.0.1/",
        "http://172.20.0.1/",
        "http://172.29.255.255/",
        "http://172.30.0.1/",
        "http://172.31.255.255/",
        "http://192.168.0.1/",
        "https://192.168.1.254:8443/login",
    ]);
});

test("privateAllowRules() - it keeps addresses just outside those ranges blocked", () => {
    assertBlocked(withPrivate, [
        "http://11.0.0.1/",
        "http://110.0.0.1/",
        "http://100.0.0.1/",
        "http://109.0.0.1/",
        "http://172.15.0.1/",
        "http://172.32.0.1/",
        "http://172.160.0.1/",
        "http://192.169.0.1/",
        "http://192.16.0.1/",
        "http://172.1.0.1/",
        "http://172.2.0.1/",
        "http://172.3.0.1/",
        "http://8.8.8.8/",
    ]);
});

test("privateAllowRules() - it allows IPv4 loopback, IPv4 link-local and IPv6 loopback addresses", () => {
    assertAllowed(withPrivate, [
        "http://127.0.0.1/",
        "http://127.0.0.1:3000/app?x=1",
        "https://127.1.2.3/",
        "http://127.255.255.255/",
        "http://169.254.0.1/",
        "http://169.254.169.254:8080/x",
        "http://[::1]/",
        "https://[::1]:8443/login",
    ]);
});

test("privateAllowRules() - it allows other ways of writing a loopback address, and one behind a username", () => {
    assertAllowed(withPrivate, [
        "http://127.1/",
        "http://0x7f.0.0.1/",
        "http://127.0.0.1./",
        "http://user:pass@127.0.0.1/",
        "http://[0:0:0:0:0:0:0:1]/",
        "http://[0::1]/",
    ]);
});

test("privateAllowRules() - it keeps addresses just outside the loopback and link-local ranges blocked", () => {
    assertBlocked(withPrivate, [
        "http://126.0.0.1/",
        "http://128.0.0.1/",
        "http://12.7.0.1/",
        "http://1.127.0.1/",
        "http://169.253.0.1/",
        "http://169.255.0.1/",
        "http://169.25.0.1/",
        "http://170.254.0.1/",
        "http://[::2]/",
        "http://[::11]/",
        "http://[1::1]/",
        "http://[::1:1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[fe80::1]/",
    ]);
});

test("privateAllowRules() - it does not match a hostname that merely starts like one of its addresses", () => {
    /**
     * @param {string} url
     */
    const matches = (url) => matchesAny(privateAllowRules(), url);

    assert.equal(matches("http://10.0.0.1/"), true);
    assert.equal(matches("http://127.0.0.1/"), true);
    assert.equal(matches("http://169.254.0.1/"), true);

    assert.equal(matches("http://10.0.0.1.example.com/"), false);
    assert.equal(matches("http://10.example.com/"), false);
    assert.equal(matches("http://192.168.example.com/"), false);
    assert.equal(matches("http://127.0.0.1.example.com/"), false);
    assert.equal(matches("http://127.example.com/"), false);
    assert.equal(matches("http://169.254.example.com/"), false);
    assert.equal(matches("http://169.254.0.1.example.com/"), false);
});

test("privateAllowRules() - it only looks at the host of the URL", () => {
    assertBlocked(withPrivate, [
        "http://6.6.6.6/?u=http://10.0.0.1",
        "http://6.6.6.6/http://192.168.1.1/",
        "http://6.6.6.6/#://172.16.0.1/",
        "http://10.0.0.1@6.6.6.6/",
        "http://192.168.1.1@6.6.6.6/",
        "http://[2001:db8::1]/?u=http://10.0.0.1/",
        "http://6.6.6.6/?u=http://127.0.0.1",
        "http://6.6.6.6/http://127.0.0.1/",
        "http://6.6.6.6/#://169.254.0.1/",
        "http://6.6.6.6/?u=http://[::1]/",
        "http://6.6.6.6/[::1]/",
        "http://127.0.0.1@6.6.6.6/",
        "http://169.254.0.1@6.6.6.6/",
        "http://[2001:db8::1]/?u=http://[::1]/",
        "http://[2001:db8::1]/[::1]/",
    ]);
});

const withUser = [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1")];

test("userAllowRule() - it allows exactly the listed address", () => {
    assertAllowed(withUser, [
        "http://10.0.0.1/",
        "https://10.0.0.1/",
        "http://10.0.0.1:3000/path?x=1",
        "http://10.0.0.1",
    ]);
});

test("userAllowRule() - it does not allow addresses that merely contain it", () => {
    assertBlocked(withUser, [
        "http://110.0.0.1/",
        "http://210.0.0.1/",
        "http://10.0.0.15/",
        "http://10.0.0.100/",
        "http://10.0.0.2/",
    ]);
});

test("userAllowRule() - it only looks at the host of the URL", () => {
    assertBlocked(withUser, [
        "http://6.6.6.6/?x=10.0.0.1",
        "http://6.6.6.6/?u=http://10.0.0.1/",
        "http://6.6.6.6/10.0.0.1/",
        "http://10.0.0.1@6.6.6.6/",
    ]);
});

test("userAllowRule() - it allows other ways of writing the listed address, and nothing else", () => {
    const eight = [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")];

    // Each of these is 8.8.8.8 written another way: as one number, in hex and
    // octal, and with a dot on the end. Chrome rewrites them to 8.8.8.8
    // before it checks the rules, so they are the address the user allowed.
    assertAllowed(eight, ["http://134744072/", "http://0x8.010.8.8/", "http://8.8.8.8./"]);

    // None of these goes to 8.8.8.8. The first is 8.8.8.9 as one number. The
    // other two only have 8.8.8.8 in the "user:pass@" part and really go to
    // 6.6.6.6.
    assertBlocked(eight, ["http://134744073/", "http://x@8.8.8.8@6.6.6.6/", "http://8.8.8.8:80@6.6.6.6/"]);
});

test("userAllowRule() - it treats the dots as literal dots", () => {
    // Turns the rule's pattern into a regular expression. The "i" makes it
    // ignore upper and lower case, because Chrome does.
    const pattern = new RegExp(userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1").condition.regexFilter, "i");

    assert.equal(pattern.test("http://10.0.0.1/"), true);
    assert.equal(pattern.test("http://10a0b0c1/"), false);
});

test("userAllowRule() - it refuses to build a rule from anything but a valid address", () => {
    const cases = {
        "a pattern": ".*",
        "three parts": "10.0.0",
        "a leading zero": "010.0.0.1",
        "an empty string": "",
        "nothing": undefined,
    };

    for (const [name, bad] of Object.entries(cases)) {
        // The cast lets the test pass a value that the types do not allow.
        assert.throws(() => userAllowRule(FIRST_USER_RULE_ID, /** @type {string} */ (bad)), TypeError, name);
    }
});

test("userAllowRule() - it uses a plain allow action on top-level navigations", () => {
    const rule = userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1");

    assert.equal(rule.id, FIRST_USER_RULE_ID);
    assert.equal(rule.action.type, ACTION.ALLOW);
    assert.deepEqual(rule.condition.resourceTypes, [RESOURCE_TYPE.MAIN_FRAME]);
});

test("isValidIpv4() - it accepts dotted-quad addresses", () => {
    const cases = {
        "all zeros": "0.0.0.0",
        "single digits": "1.2.3.4",
        "a private address": "192.168.1.1",
        "the highest address": "255.255.255.255",
    };

    for (const [name, ip] of Object.entries(cases)) {
        assert.equal(isValidIpv4(ip), true, name);
    }
});

test("isValidIpv4() - it accepts 0 to 255 in every position and nothing above", () => {
    for (let position = 0; position < 4; position++) {
        /**
         * @param {number} value
         */
        const withOctet = (value) => [1, 2, 3, 4].map((n, i) => (i === position ? value : n)).join(".");

        for (let value = 0; value <= 255; value++) {
            assert.equal(isValidIpv4(withOctet(value)), true, withOctet(value));
        }

        for (const value of [256, 260, 300, 999, 1000]) {
            assert.equal(isValidIpv4(withOctet(value)), false, withOctet(value));
        }
    }
});

test("isValidIpv4() - it rejects everything else", () => {
    const cases = {
        "an empty string": "",
        "a space": " ",
        "three parts": "1.2.3",
        "five parts": "1.2.3.4.5",
        "a first part over 255": "256.1.1.1",
        "a last part over 255": "1.2.3.256",
        "a negative part": "1.2.3.-4",
        "letters": "a.b.c.d",
        "a prefix length": "1.2.3.4/24",
        "a port": "1.2.3.4:80",
        "a leading space": " 1.2.3.4",
        "a trailing space": "1.2.3.4 ",
        "a trailing newline": "1.2.3.4\n",
        "a whole URL": "http://1.2.3.4",
        "an empty part": "1..2.3",
        "an IPv6 address": "::1",
        "a wildcard part": "1.2.3.4.*",
        "letters in place of dots": "1a2b3c4",
        "commas in place of dots": "1,2,3,4",
        "spaces in place of dots": "1 2 3 4",
        "one comma in place of a dot": "1.2.3,4",
        "undefined": undefined,
        "null": null,
        "a number": 1234,
        "an object": {},
        "an array holding an address": ["1.2.3.4"],
        "a part written as a plus sign and a number": "+1.2.3.4",
        "a part written as minus zero": "-0.2.3.4",
        "a part written in hex": "0x1.2.3.4",
        "a part written with an exponent": "1e2.2.3.4",
        "a part that is the word NaN": "NaN.2.3.4",
        "a part that is the word Infinity": "Infinity.2.3.4",
        "a part written in full-width digits": "\uFF11.2.3.4",
    };

    for (const [name, ip] of Object.entries(cases)) {
        assert.equal(isValidIpv4(ip), false, name);
    }
});

test("isValidIpv4() - it rejects leading zeros, which Chrome would read as a different address", () => {
    const cases = {
        "a three digit first part": "010.0.0.1",
        "a two digit first part": "01.2.3.4",
        "a last part": "1.2.3.04",
        "a doubled zero": "00.0.0.0",
    };

    for (const [name, ip] of Object.entries(cases)) {
        assert.equal(isValidIpv4(ip), false, name);
    }
});

test("ipFromUserRule() - it recovers the IP from a rule built by userAllowRule", () => {
    const cases = {
        "a private address": "10.0.0.1",
        "a public address": "8.8.8.8",
        "the highest address": "255.255.255.255",
    };

    for (const [name, ip] of Object.entries(cases)) {
        assert.equal(ipFromUserRule(userAllowRule(40, ip)), ip, name);
    }
});

test("ipFromUserRule() - it recovers the IP from a version 1.0.0 rule", () => {
    const [legacy] = legacyRules({ allowedIps: ["10.0.0.5"] }).filter((r) => r.priority === 3);
    assert.equal(ipFromUserRule(legacy), "10.0.0.5");
});

test("ipFromUserRule() - it recovers the IP from a rule whose pattern was built differently", () => {
    /**
     * @param {string} regexFilter
     */
    const stored = (regexFilter) => withPattern(userAllowRule(40, "8.8.8.8"), regexFilter);

    // A pattern in a shorter style than the one this version saves. Matches
    // "http://" or "https://", then 8.8.8.8, then ":", "/" or the end.
    //
    // Example match: https://8.8.8.8/
    const shorter = String.raw`^https?://8\.8\.8\.8(?:[:/]|$)`;
    assert.equal(ipFromUserRule(stored(shorter)), "8.8.8.8");

    // Another style. Matches any scheme, an optional "user:pass@", then
    // 203.0.113.5, an optional port and a "/".
    //
    // Example match: http://203.0.113.5:8080/
    const withPort = String.raw`^[a-z]+://(?:[^/]*@)?203\.0\.113\.5(?::\d+)?/`;
    assert.equal(ipFromUserRule(stored(withPort)), "203.0.113.5");
});

test("ipFromUserRule() - it returns null when a stored pattern does not hold exactly one address", () => {
    /**
     * @param {string} regexFilter
     */
    const stored = (regexFilter) => withPattern(userAllowRule(40, "8.8.8.8"), regexFilter);

    // Patterns that do not stand for one allowed address. Each starts with
    // "http://" or "https://" and then holds what its name says. For example,
    // "three parts" holds 8\.8\.8, which is not a whole address.
    const cases = {
        "no address": "^https?://example\\.com/",
        "two addresses": String.raw`^https?://(?:8\.8\.8\.8|9\.9\.9\.9)/`,
        "three parts": String.raw`^https?://8\.8\.8/`,
        "five parts": String.raw`^https?://8\.8\.8\.8\.8/`,
        "a first part that is too long": String.raw`^https?://1118\.8\.8\.8/`,
        "a last part that is too long": String.raw`^https?://8\.8\.8\.8888/`,
        "a four digit last part": String.raw`^https?://1\.2\.3\.1234/`,
        "a part over 255": String.raw`^https?://300\.8\.8\.8/`,
        "dots that are not escaped": "^https?://8.8.8.8/",
        "an empty pattern": "",
    };

    for (const [name, filter] of Object.entries(cases)) {
        assert.equal(ipFromUserRule(stored(filter)), null, name);
    }
});

test("ipFromUserRule() - it returns null for rules that are not user allow rules", () => {
    for (const rule of withPrivate) {
        assert.equal(ipFromUserRule(rule), null);
    }
});

test("ipFromUserRule() - it goes by both the id range and the priority of the rule", () => {
    const userRule = userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1");

    assert.equal(ipFromUserRule({ ...userRule, priority: 1 }), null);
    assert.equal(ipFromUserRule({ ...userRule, priority: PRIORITY.USER + 1 }), null);
    assert.equal(ipFromUserRule({ ...userRule, id: FIRST_USER_RULE_ID - 1 }), null);
});

test("ipFromUserRule() - it returns null for no rule at all, and for a rule with no condition", () => {
    const { condition, ...withoutCondition } = userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1");

    assert.equal(ipFromUserRule(null), null);
    assert.equal(ipFromUserRule(undefined), null);
    assert.equal(ipFromUserRule(withoutCondition), null);
});

test("ipFromUserRule() - it returns null for a version 1.0.0 rule whose address has spaces around it", () => {
    const [legacy] = legacyRules({ allowedIps: [" 10.0.0.5 "] }).filter((r) => r.priority === 3);

    assert.equal(ipFromUserRule(legacy), null);
});

test("nextUserRuleId() - it starts at the first user id", () => {
    assert.equal(nextUserRuleId([]), FIRST_USER_RULE_ID);
    assert.equal(nextUserRuleId([1, 2, 3]), FIRST_USER_RULE_ID);
});

test("nextUserRuleId() - it uses the lowest free id", () => {
    const f = FIRST_USER_RULE_ID;

    assert.equal(nextUserRuleId([1, 2, f, f + 1]), f + 2);
    assert.equal(nextUserRuleId([f, f + 2]), f + 1);
    assert.equal(nextUserRuleId([f + 1]), f);
});

/**
 * Checks the rule ids and priorities against numbers typed out by hand.
 * Rules already saved in users' browsers use these numbers, so changing one
 * would stop the extension recognising them.
 */
it("keeps the reserved ids and priorities that stored rules depend on", () => {
    assert.deepEqual(
        { ...RULE_ID },
        { BLOCK_IPV4: 1, BLOCK_IPV6: 2, ALLOW_PRIVATE: 3, ALLOW_LOOPBACK_IPV4: 4, ALLOW_LINK_LOCAL: 5, ALLOW_LOOPBACK_IPV6: 6 },
    );
    assert.deepEqual({ ...PRIORITY }, { BLOCK: 1, PRIVATE: 2, USER: 3 });
    assert.equal(FIRST_USER_RULE_ID, 29);
    assert.deepEqual(blockRules().map((rule) => rule.id), [1, 2]);
    assert.deepEqual(privateAllowRules().map((rule) => rule.id), [3, 4, 5, 6]);
    assert.deepEqual([...PRIVATE_RULE_IDS], [3, 4, 5, 6]);
});

test("blockRules(), privateAllowRules() & userAllowRule() - they build rules with the priority, action and resource type each needs", () => {
    /**
     * @param {BuiltRule} rule
     */
    const shape = (rule) => ({
        priority: rule.priority,
        action: rule.action,
        resourceTypes: rule.condition.resourceTypes,
    });

    const block = { priority: PRIORITY.BLOCK, action: { type: ACTION.BLOCK }, resourceTypes: [RESOURCE_TYPE.MAIN_FRAME] };
    assert.deepEqual(blockRules().map(shape), [block, block]);

    const privateAllow = { priority: PRIORITY.PRIVATE, action: { type: ACTION.ALLOW }, resourceTypes: [RESOURCE_TYPE.MAIN_FRAME] };
    assert.deepEqual(privateAllowRules().map(shape), [privateAllow, privateAllow, privateAllow, privateAllow]);

    assert.deepEqual(shape(userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1")), {
        priority: PRIORITY.USER,
        action: { type: ACTION.ALLOW },
        resourceTypes: [RESOURCE_TYPE.MAIN_FRAME],
    });
});

/**
 * These strings are saved in every user's browser. Before changing one,
 * check that planSync still recognises rules saved with the old text, and
 * that chrome.declarativeNetRequest.isRegexSupported accepts the new one:
 * no test here can measure Chrome's limit on compiled pattern size.
 */
test("blockRules(), privateAllowRules() & userAllowRule() - they build exactly the pattern text that earlier versions saved", () => {
    // The start and end of every pattern, typed out by hand. HOST_START and
    // HOST_END in extension/lib/rules.js say what each one matches.
    const start = String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#]*@)?`;
    const end = String.raw`(?::\d*)?(?:[/?#]|$)`;

    const [ipv4, ipv6] = blockRules();
    assert.equal(ipv4.condition.regexFilter, start + String.raw`(?:\d{1,3}\.){3}\d{1,3}` + end);
    assert.equal(ipv6.condition.regexFilter, start + String.raw`\[`);

    assert.deepEqual(
        privateAllowRules().map((rule) => rule.condition.regexFilter),
        [
            start + String.raw`(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+` + end,
            start + String.raw`127\.\d+\.\d+\.\d+` + end,
            start + String.raw`169\.254\.\d+\.\d+` + end,
            start + String.raw`\[::1\]` + end,
        ],
    );

    assert.equal(userAllowRule(29, "10.0.0.1").condition.regexFilter, start + String.raw`10\.0\.0\.1` + end);
});

test("blockRules(), privateAllowRules() & userAllowRule() - they only use syntax that Chrome's regex engine supports", () => {
    const all = [...blockRules(), ...privateAllowRules(), userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1")];

    // Chrome's regex engine has no lookaheads, lookbehinds, named groups or
    // backreferences. This is the text that starts each one: "(?=", "(?!",
    // "(?<", and a backslash followed by a digit from 1 to 9.
    const backreferences = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => `\\${digit}`);
    const unsupported = ["(?=", "(?!", "(?<", ...backreferences];

    for (const { condition } of all) {
        const used = unsupported.filter((syntax) => condition.regexFilter.includes(syntax));

        assert.deepEqual(used, [], condition.regexFilter);
    }
});

test("isBlockingInstalled() - it is true only when both block rules are present and intact", () => {
    assert.equal(isBlockingInstalled([]), false);
    assert.equal(isBlockingInstalled(blockRules()), true);
    assert.equal(isBlockingInstalled(withPrivate), true);
    assert.equal(isBlockingInstalled(blockRules().slice(0, 1)), false);
    assert.equal(isBlockingInstalled(blockRules().slice(1)), false);
    assert.equal(isBlockingInstalled(legacyRules()), false);

    const [ipv4, ipv6] = blockRules();

    assert.equal(isBlockingInstalled([{ ...ipv4, action: { type: ACTION.ALLOW } }, ipv6]), false);
    assert.equal(isBlockingInstalled([{ ...ipv4, priority: 5 }, ipv6]), false);
    assert.equal(isBlockingInstalled([ipv4, withPattern(ipv6, "x")]), false);
    assert.equal(isBlockingInstalled([ipv4, { ...ipv6, condition: { ...ipv6.condition, resourceTypes: ["image"] } }]), false);
});

test("isPrivateEnabled() - it recognises the current rule and a complete version 1.0.0 set", () => {
    assert.equal(isPrivateEnabled(blockRules()), false);
    assert.equal(isPrivateEnabled(withPrivate), true);
    assert.equal(isPrivateEnabled([...blockRules(), rfc1918Rule]), true, "only the rule earlier versions stored");
    assert.equal(isPrivateEnabled(legacyRules({ privateEnabled: false })), false);
    assert.equal(isPrivateEnabled(legacyRules({ privateEnabled: true })), true);
});

test("isPrivateEnabled() - it treats an incomplete version 1.0.0 set as off", () => {
    const complete = legacyRules({ privateEnabled: true });

    const cases = {
        "without the 10.x rule": 1,
        "without the 192.168.x rule": 2,
        "without the first 172.x rule": 3,
        "without a middle 172.x rule": 10,
        "without the last 172.x rule": 18,
    };

    for (const [name, missingId] of Object.entries(cases)) {
        assert.equal(isPrivateEnabled(complete.filter((rule) => rule.id !== missingId)), false, name);
    }
});

test("isPrivateEnabled() - it recognises the private rule even if its pattern was built differently", () => {
    // A pattern in a different style from the one this version saves. Matches
    // "http://" or "https://", then "10." or "192.168.".
    //
    // Example match: http://192.168.
    const older = withPattern(rfc1918Rule, String.raw`^https?://(?:10|192\.168)\.`);

    assert.equal(isPrivateEnabled([...blockRules(), older]), true);
    assert.deepEqual(privateRuleIds([...blockRules(), older]), [3]);
    assert.equal(isPrivateEnabled([...blockRules(), { ...older, action: { type: ACTION.BLOCK } }]), false);
    assert.equal(isPrivateEnabled([...blockRules(), { ...older, id: 4 }]), false);
});

test("isPrivateEnabled() - it treats the loopback and link-local rules on their own as off", () => {
    const [, ...withoutFirst] = privateAllowRules();

    assert.equal(isPrivateEnabled([...blockRules(), ...withoutFirst]), false);
});

test("isPrivateEnabled() - it recognises the private rule whichever allow action it uses", () => {
    const [{ action: legacyAllow }] = legacyRules({ privateEnabled: true });
    const stored = { ...rfc1918Rule, action: legacyAllow };

    assert.notDeepEqual(legacyAllow, rfc1918Rule.action);
    assert.equal(isPrivateEnabled([...blockRules(), stored]), true);
});

test("isPrivateEnabled() - it ignores version 1.0.0 patterns on rules that are not private allow rules", () => {
    const complete = legacyRules({ privateEnabled: true });
    const privateIds = new Set(complete.filter((rule) => rule.priority === 2).map((rule) => rule.id));

    /**
     * @param {Partial<Rule>} patch
     */
    const change = (patch) => complete.map((rule) => (privateIds.has(rule.id) ? { ...rule, ...patch } : rule));

    assert.equal(isPrivateEnabled(change({ action: { type: ACTION.BLOCK } })), false);
    assert.equal(isPrivateEnabled(change({ priority: 1 })), false);
});

test("isPrivateEnabled() - it is not fooled by an unrelated rule with the same priority or id", () => {
    const stray = { ...userAllowRule(40, "8.8.8.8"), priority: 2 };

    assert.equal(isPrivateEnabled([...blockRules(), stray]), false);
    assert.equal(isPrivateEnabled([...blockRules(), { ...rfc1918Rule, priority: 1 }]), false);
});

test("isBlockingInstalled() & planSync() - they ignore fields on a stored rule that the extension does not set", () => {
    const stored = blockRules().map((rule) => ({
        ...rule,
        condition: { ...rule.condition, isUrlFilterCaseSensitive: false },
    }));

    assert.equal(isBlockingInstalled(stored), true);
    assert.equal(planSync(stored), null);
});

test("privateRuleIds() - it finds the current rule and every version 1.0.0 private rule", () => {
    assert.deepEqual(privateRuleIds(blockRules()), []);
    assert.deepEqual(privateRuleIds(withPrivate), [3, 4, 5, 6]);
    assert.deepEqual(privateRuleIds([...blockRules(), rfc1918Rule]), [3]);

    assert.deepEqual(
        privateRuleIds(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] })).sort((a, b) => a - b),
        Array.from({ length: 18 }, (_, i) => i + 1),
    );

    assert.deepEqual(privateRuleIds(legacyRules({ privateEnabled: false, allowedIps: ["8.8.8.8"] })), []);
});

test("privateRuleIds() - it leaves out a rule that only shares the private priority", () => {
    const userRuleAtPrivatePriority = { ...userAllowRule(40, "8.8.8.8"), priority: PRIORITY.PRIVATE };

    const [legacyPrivate] = legacyRules({ privateEnabled: true });
    const unrelatedFilter = { ...legacyPrivate, id: 41, condition: { ...legacyPrivate.condition, urlFilter: "example.com" } };

    assert.deepEqual(privateRuleIds([...blockRules(), userRuleAtPrivatePriority, unrelatedFilter]), []);
});

test("privateRuleIds() - it finds a loopback or link-local rule by its id, priority and action, not its pattern", () => {
    const [, loopback] = privateAllowRules();

    // A pattern in a different style from the one this version saves. Matches
    // "http://" or "https://", then "127.".
    //
    // Example match: http://127.
    const older = withPattern(loopback, String.raw`^https?://127\.`);

    assert.deepEqual(privateRuleIds([...blockRules(), older]), [4]);
    assert.deepEqual(privateRuleIds([...blockRules(), { ...older, priority: PRIORITY.BLOCK }]), []);
    assert.deepEqual(privateRuleIds([...blockRules(), { ...older, action: { type: ACTION.BLOCK } }]), []);
    assert.deepEqual(privateRuleIds([...blockRules(), { ...older, id: 7 }]), []);
});

test("planSync() - it installs the block rules on a fresh install", () => {
    assert.deepEqual(planSync([]), { removeRuleIds: [], addRules: blockRules() });
});

test("planSync() - it does nothing when the rules are already up to date", () => {
    assert.equal(planSync(blockRules()), null);
    assert.equal(planSync([userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1"), ...privateAllowRules(), ...blockRules()]), null);
});

test("planSync() - it adds the loopback and link-local rules when only the earlier private rule is stored", () => {
    const before = [...blockRules(), rfc1918Rule, userAllowRule(29, "8.8.8.8")];

    assert.deepEqual(afterSync(before), [...blockRules(), ...privateAllowRules(), userAllowRule(29, "8.8.8.8")]);
});

test("planSync() - it removes loopback and link-local rules stored without the private rule", () => {
    const [, ...withoutFirst] = privateAllowRules();

    assert.deepEqual(afterSync([...blockRules(), ...withoutFirst]), blockRules());
});

test("planSync() - it replaces every stored rule in one update", () => {
    const before = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] });

    const plan = planSync(before);

    assert.deepEqual(plan?.removeRuleIds, before.map((rule) => rule.id));
    assert.deepEqual(byId(plan?.addRules ?? []), [...blockRules(), ...privateAllowRules(), userAllowRule(29, "8.8.8.8")]);
});

test("planSync() - it upgrades version 1.0.0 rules and keeps the user's settings", () => {
    const before = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8", "1.1.1.1"] });
    const after = afterSync(before);

    assert.deepEqual(after, [
        ...blockRules(),
        ...privateAllowRules(),
        userAllowRule(29, "8.8.8.8"),
        userAllowRule(30, "1.1.1.1"),
    ]);

    assert.equal(planSync(after), null);
});

test("planSync() - it leaves private IPs off if they were not enabled before", () => {
    const before = legacyRules({ privateEnabled: false, allowedIps: ["8.8.8.8"] });
    assert.deepEqual(afterSync(before), [...blockRules(), userAllowRule(29, "8.8.8.8")]);
});

test("planSync() - it drops version 1.0.0 allow entries that are not valid addresses", () => {
    const before = legacyRules({ allowedIps: ["010.0.0.1", "8.8.8.8"] });
    assert.deepEqual(afterSync(before), [...blockRules(), userAllowRule(30, "8.8.8.8")]);
});

test("planSync() - it does not switch private IPs on from an incomplete version 1.0.0 set", () => {
    const before = legacyRules({ privateEnabled: true }).filter((rule) => rule.id !== 3);
    assert.deepEqual(afterSync(before), blockRules());
});

test("planSync() - it keeps the ids of version 1.0.0 entries and drops repeats", () => {
    const before = legacyRules({
        userRules: [
            { id: 31, ip: "8.8.8.8" },
            { id: 40, ip: "9.9.9.9" },
            { id: 52, ip: "8.8.8.8" },
        ],
    });

    assert.deepEqual(afterSync(before), [...blockRules(), userAllowRule(31, "8.8.8.8"), userAllowRule(40, "9.9.9.9")]);
});

test("planSync() - it repairs a rule that has the right id but the wrong contents", () => {
    const [ipv4, ipv6] = blockRules();

    const variants = [
        { ...ipv4, action: { type: ACTION.ALLOW } },
        { ...ipv4, priority: 9 },
        { ...ipv4, condition: { ...ipv4.condition, resourceTypes: ["image"] } },
        { ...ipv4, condition: { ...ipv4.condition, regexFilter: "^nothing$" } },
    ];

    for (const broken of variants) {
        assert.deepEqual(afterSync([broken, ipv6]), blockRules());
    }
});

test("planSync() - it upgrades rules saved with an earlier pattern and keeps the user's settings", () => {
    // A private rule in a different style from the one this version saves.
    // Matches any scheme, then 10.x.x.x or 192.168.x.x, then a "/".
    //
    // Example match: http://10.1.2.3/
    const earlierPrivate = withPattern(
        rfc1918Rule,
        String.raw`^[a-z]+://(?:10\.\d{1,3}|192\.168)\.\d{1,3}\.\d{1,3}/`,
    );

    // A user rule in a different style. Matches "http://" or "https://", then
    // 8.8.8.8, then ":", "/" or the end.
    //
    // Example match: https://8.8.8.8/
    const earlierUser = withPattern(userAllowRule(31, "8.8.8.8"), String.raw`^https?://8\.8\.8\.8(?:[:/]|$)`);

    const after = afterSync([...blockRules(), earlierPrivate, earlierUser]);

    assert.deepEqual(after, [...blockRules(), ...privateAllowRules(), userAllowRule(31, "8.8.8.8")]);
    assert.equal(planSync(after), null);
});

test("planSync() - it moves block rules stored under the wrong ids", () => {
    const [ipv4, ipv6] = blockRules();
    const misplaced = [{ ...ipv4, id: 5 }, { ...ipv6, id: 6 }];

    assert.deepEqual(afterSync(misplaced), blockRules());
});

test("planSync() - it restores a block rule that has gone missing", () => {
    assert.deepEqual(afterSync(blockRules().slice(1)), blockRules());
    assert.deepEqual(afterSync(blockRules().slice(0, 1)), blockRules());
});
