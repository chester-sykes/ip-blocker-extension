import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
    FIRST_USER_RULE_ID,
    PRIORITY,
    RULE_ID,
    blockRules,
    privateRuleIds,
    privateAllowRule,
    userAllowRule,
    ipFromUserRule,
    isBlockingInstalled,
    isPrivateEnabled,
    isValidIpv4,
    nextUserRuleId,
    planSync,
} from "../lib/rules.js";
import { decide, legacyRules } from "./helpers.js";

const assertBlocked = (rules, urls) => {
    for (const url of urls) assert.equal(decide(rules, url), "block", `expected BLOCK for ${url}`);
};
const assertAllowed = (rules, urls) => {
    for (const url of urls) assert.equal(decide(rules, url), "allow", `expected ALLOW for ${url}`);
};

// Applies a sync plan to a list of rules the way Chrome would.
const applyPlan = (rules, plan) =>
    plan === null
        ? rules
        : [...rules.filter((rule) => !plan.removeRuleIds.includes(rule.id)), ...plan.addRules];

describe("block rules", () => {
    const rules = blockRules();

    test("block IPv4 addresses, with or without port, path and query", () => {
        assertBlocked(rules, [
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

    test("block IPv6 literals", () => {
        assertBlocked(rules, [
            "http://[2606:4700:4700::1111]/",
            "https://[::1]:8080/",
            "http://[::ffff:102:304]/",
        ]);
    });

    test("block IP addresses that follow a username", () => {
        assertBlocked(rules, [
            "http://a@6.6.6.6/",
            "http://user:pass@6.6.6.6/",
            "http://example.com@6.6.6.6/",
            "http://10.0.0.1@6.6.6.6/",
            "http://a@[::1]/",
        ]);
    });

    test("leave ordinary sites alone, even ones that look a bit like IPs", () => {
        assertAllowed(rules, [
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

    test("block other ways of writing an IPv4 or IPv6 address", () => {
        assertBlocked(rules, [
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

    test("only apply to top-level navigations", () => {
        assert.equal(decide(rules, "http://1.2.3.4/", "main_frame"), "block");
        assert.equal(decide(rules, "http://1.2.3.4/", "image"), "allow");
    });
});

describe("private IP allow rule", () => {
    const rules = [...blockRules(), privateAllowRule()];

    test("allows the RFC 1918 ranges", () => {
        assertAllowed(rules, [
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

    test("keeps addresses just outside those ranges blocked", () => {
        assertBlocked(rules, [
            "http://11.0.0.1/",
            "http://110.0.0.1/",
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

    test("does not match a hostname that merely starts like a private address", () => {
        const pattern = new RegExp(privateAllowRule().condition.regexFilter, "i");
        assert.equal(pattern.test("http://10.0.0.1/"), true);
        assert.equal(pattern.test("http://10.0.0.1.example.com/"), false);
        assert.equal(pattern.test("http://10.example.com/"), false);
        assert.equal(pattern.test("http://192.168.example.com/"), false);
    });

    test("only looks at the host of the URL", () => {
        assertBlocked(rules, [
            "http://6.6.6.6/?u=http://10.0.0.1",
            "http://6.6.6.6/http://192.168.1.1/",
            "http://6.6.6.6/#://172.16.0.1/",
            "http://10.0.0.1@6.6.6.6/",
            "http://192.168.1.1@6.6.6.6/",
            "http://[::1]/?u=http://10.0.0.1/",
        ]);
    });
});

describe("user allow rule", () => {
    const rules = [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1")];

    test("allows exactly the listed address", () => {
        assertAllowed(rules, [
            "http://10.0.0.1/",
            "https://10.0.0.1/",
            "http://10.0.0.1:3000/path?x=1",
            "http://10.0.0.1",
        ]);
    });

    test("does not allow addresses that merely contain it", () => {
        assertBlocked(rules, [
            "http://110.0.0.1/",
            "http://210.0.0.1/",
            "http://10.0.0.15/",
            "http://10.0.0.100/",
            "http://10.0.0.2/",
        ]);
    });

    test("only looks at the host of the URL", () => {
        assertBlocked(rules, [
            "http://6.6.6.6/?x=10.0.0.1",
            "http://6.6.6.6/?u=http://10.0.0.1/",
            "http://6.6.6.6/10.0.0.1/",
            "http://10.0.0.1@6.6.6.6/",
        ]);
    });

    test("allows other ways of writing the listed address, and nothing else", () => {
        const eight = [...blockRules(), userAllowRule(FIRST_USER_RULE_ID, "8.8.8.8")];
        assertAllowed(eight, ["http://134744072/", "http://0x8.010.8.8/", "http://8.8.8.8./"]);
        assertBlocked(eight, ["http://134744073/", "http://x@8.8.8.8@6.6.6.6/", "http://8.8.8.8:80@6.6.6.6/"]);
    });

    test("treats the dots as literal dots", () => {
        const pattern = new RegExp(rules.at(-1).condition.regexFilter, "i");
        assert.equal(pattern.test("http://10.0.0.1/"), true);
        assert.equal(pattern.test("http://10a0b0c1/"), false);
    });

    test("refuses to build a rule from anything but a valid address", () => {
        for (const bad of [".*", "10.0.0", "010.0.0.1", "", undefined]) {
            assert.throws(() => userAllowRule(FIRST_USER_RULE_ID, bad), TypeError);
        }
    });

    test("uses a plain allow action on top-level navigations", () => {
        const rule = userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1");
        assert.equal(rule.id, FIRST_USER_RULE_ID);
        assert.equal(rule.action.type, "allow");
        assert.deepEqual(rule.condition.resourceTypes, ["main_frame"]);
    });
});

describe("isValidIpv4", () => {
    test("accepts dotted-quad addresses", () => {
        for (const ip of ["0.0.0.0", "1.2.3.4", "192.168.1.1", "255.255.255.255"]) {
            assert.equal(isValidIpv4(ip), true, ip);
        }
    });

    test("accepts 0 to 255 in every position and nothing above", () => {
        for (let position = 0; position < 4; position++) {
            const withOctet = (value) => [1, 2, 3, 4].map((n, i) => (i === position ? value : n)).join(".");
            for (let value = 0; value <= 255; value++) {
                assert.equal(isValidIpv4(withOctet(value)), true, withOctet(value));
            }
            for (const value of [256, 260, 300, 999, 1000]) {
                assert.equal(isValidIpv4(withOctet(value)), false, withOctet(value));
            }
        }
    });

    test("rejects everything else", () => {
        const bad = [
            "", " ", "1.2.3", "1.2.3.4.5", "256.1.1.1", "1.2.3.256", "1.2.3.-4",
            "a.b.c.d", "1.2.3.4/24", "1.2.3.4:80", " 1.2.3.4", "1.2.3.4 ", "1.2.3.4\n",
            "http://1.2.3.4", "1..2.3", "::1", "1.2.3.4.*",
        ];
        for (const ip of bad) assert.equal(isValidIpv4(ip), false, JSON.stringify(ip));
        for (const ip of [undefined, null, 1234, {}, ["1.2.3.4"]]) assert.equal(isValidIpv4(ip), false);
    });

    test("rejects leading zeros, which Chrome would read as a different address", () => {
        for (const ip of ["010.0.0.1", "01.2.3.4", "1.2.3.04", "00.0.0.0"]) {
            assert.equal(isValidIpv4(ip), false, ip);
        }
    });
});

describe("ipFromUserRule", () => {
    test("recovers the IP from a rule built by userAllowRule", () => {
        for (const ip of ["10.0.0.1", "8.8.8.8", "255.255.255.255"]) {
            assert.equal(ipFromUserRule(userAllowRule(40, ip)), ip);
        }
    });

    test("recovers the IP from a version 1.0.0 rule", () => {
        const [legacy] = legacyRules({ allowedIps: ["10.0.0.5"] }).filter((r) => r.priority === 3);
        assert.equal(ipFromUserRule(legacy), "10.0.0.5");
    });

    test("recovers the IP from a rule whose pattern was built differently", () => {
        const stored = (regexFilter) => ({ ...userAllowRule(40, "8.8.8.8"), condition: { regexFilter, resourceTypes: ["main_frame"] } });
        assert.equal(ipFromUserRule(stored(String.raw`^https?://8\.8\.8\.8(?:[:/]|$)`)), "8.8.8.8");
        assert.equal(ipFromUserRule(stored(String.raw`^[a-z]+://(?:[^/]*@)?203\.0\.113\.5(?::\d+)?/`)), "203.0.113.5");
    });

    test("returns null when a stored pattern does not hold exactly one address", () => {
        const stored = (regexFilter) => ({ ...userAllowRule(40, "8.8.8.8"), condition: { regexFilter, resourceTypes: ["main_frame"] } });
        for (const filter of [
            "^https?://example\\.com/",
            String.raw`^https?://(?:8\.8\.8\.8|9\.9\.9\.9)/`,
            String.raw`^https?://8\.8\.8/`,
            String.raw`^https?://8\.8\.8\.8\.8/`,
            String.raw`^https?://1118\.8\.8\.8/`,
            String.raw`^https?://8\.8\.8\.8888/`,
            String.raw`^https?://300\.8\.8\.8/`,
            "^https?://8.8.8.8/",
            "",
        ]) {
            assert.equal(ipFromUserRule(stored(filter)), null, filter);
        }
    });

    test("returns null for rules that are not user allow rules", () => {
        for (const rule of [...blockRules(), privateAllowRule()]) {
            assert.equal(ipFromUserRule(rule), null);
        }
    });

    test("goes by both the id range and the priority of the rule", () => {
        const userRule = userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1");
        assert.equal(ipFromUserRule({ ...userRule, priority: 1 }), null);
        assert.equal(ipFromUserRule({ ...userRule, id: FIRST_USER_RULE_ID - 1 }), null);
    });
});

describe("nextUserRuleId", () => {
    test("starts at the first user id", () => {
        assert.equal(nextUserRuleId([]), FIRST_USER_RULE_ID);
        assert.equal(nextUserRuleId([1, 2, 3]), FIRST_USER_RULE_ID);
    });

    test("uses the lowest free id", () => {
        const f = FIRST_USER_RULE_ID;
        assert.equal(nextUserRuleId([1, 2, f, f + 1]), f + 2);
        assert.equal(nextUserRuleId([f, f + 2]), f + 1);
        assert.equal(nextUserRuleId([f + 1]), f);
    });
});

describe("reserved ids and priorities", () => {
    // Stored rules from earlier versions depend on these exact numbers.
    test("do not change", () => {
        assert.deepEqual({ ...RULE_ID }, { BLOCK_IPV4: 1, BLOCK_IPV6: 2, ALLOW_PRIVATE: 3 });
        assert.deepEqual({ ...PRIORITY }, { BLOCK: 1, PRIVATE: 2, USER: 3 });
        assert.equal(FIRST_USER_RULE_ID, 29);
        assert.deepEqual(blockRules().map((rule) => rule.id), [1, 2]);
        assert.equal(privateAllowRule().id, 3);
    });
});

describe("stored pattern text", () => {
    // These strings are saved in every user's browser. If one has to change,
    // check that planSync still recognises rules saved with the old text
    // (see "upgrades rules saved with an earlier pattern") before updating it.
    test("is exactly what earlier versions saved", () => {
        const start = String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#]*@)?`;
        const end = String.raw`(?::\d*)?(?:[/?#]|$)`;
        const [ipv4, ipv6] = blockRules();
        assert.equal(ipv4.condition.regexFilter, start + String.raw`(?:\d{1,3}\.){3}\d{1,3}` + end);
        assert.equal(ipv6.condition.regexFilter, start + String.raw`\[`);
        assert.equal(
            privateAllowRule().condition.regexFilter,
            start + String.raw`(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+` + end,
        );
        assert.equal(userAllowRule(29, "10.0.0.1").condition.regexFilter, start + String.raw`10\.0\.0\.1` + end);
    });
});

describe("generated patterns", () => {
    test("only use syntax that Chrome's regex engine supports", () => {
        const all = [...blockRules(), privateAllowRule(), userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1")];
        for (const { condition } of all) {
            // No lookahead, lookbehind, named groups or backreferences.
            assert.doesNotMatch(condition.regexFilter, /\(\?[=!<]|\\[1-9]/);
        }
    });
});

describe("isBlockingInstalled", () => {
    test("is true only when both block rules are present and intact", () => {
        assert.equal(isBlockingInstalled([]), false);
        assert.equal(isBlockingInstalled(blockRules()), true);
        assert.equal(isBlockingInstalled([...blockRules(), privateAllowRule()]), true);
        assert.equal(isBlockingInstalled(blockRules().slice(0, 1)), false);
        assert.equal(isBlockingInstalled(blockRules().slice(1)), false);
        assert.equal(isBlockingInstalled(legacyRules()), false);

        const [ipv4, ipv6] = blockRules();
        assert.equal(isBlockingInstalled([{ ...ipv4, action: { type: "allow" } }, ipv6]), false);
        assert.equal(isBlockingInstalled([{ ...ipv4, priority: 5 }, ipv6]), false);
        assert.equal(isBlockingInstalled([ipv4, { ...ipv6, condition: { regexFilter: "x", resourceTypes: ["main_frame"] } }]), false);
        assert.equal(isBlockingInstalled([ipv4, { ...ipv6, condition: { ...ipv6.condition, resourceTypes: ["image"] } }]), false);
    });
});

describe("isPrivateEnabled", () => {
    test("recognises the current rule and a complete version 1.0.0 set", () => {
        assert.equal(isPrivateEnabled(blockRules()), false);
        assert.equal(isPrivateEnabled([...blockRules(), privateAllowRule()]), true);
        assert.equal(isPrivateEnabled(legacyRules({ privateEnabled: false })), false);
        assert.equal(isPrivateEnabled(legacyRules({ privateEnabled: true })), true);
    });

    test("treats an incomplete version 1.0.0 set as off", () => {
        const complete = legacyRules({ privateEnabled: true });
        for (const missingId of [1, 2, 3, 10, 18]) {
            assert.equal(isPrivateEnabled(complete.filter((rule) => rule.id !== missingId)), false, `without ${missingId}`);
        }
    });

    test("recognises the private rule even if its pattern was built differently", () => {
        const older = {
            ...privateAllowRule(),
            condition: { regexFilter: String.raw`^https?://(?:10|192\.168)\.`, resourceTypes: ["main_frame"] },
        };
        assert.equal(isPrivateEnabled([...blockRules(), older]), true);
        assert.deepEqual(privateRuleIds([...blockRules(), older]), [3]);
        assert.equal(isPrivateEnabled([...blockRules(), { ...older, action: { type: "block" } }]), false);
        assert.equal(isPrivateEnabled([...blockRules(), { ...older, id: 4 }]), false);
    });

    test("ignores version 1.0.0 patterns on rules that are not private allow rules", () => {
        const complete = legacyRules({ privateEnabled: true });
        const privateIds = new Set(complete.filter((rule) => rule.priority === 2).map((rule) => rule.id));
        const change = (patch) => complete.map((rule) => (privateIds.has(rule.id) ? { ...rule, ...patch } : rule));
        assert.equal(isPrivateEnabled(change({ action: { type: "block" } })), false);
        assert.equal(isPrivateEnabled(change({ priority: 1 })), false);
    });

    test("is not fooled by an unrelated rule with the same priority or id", () => {
        const stray = { ...userAllowRule(40, "8.8.8.8"), priority: 2 };
        assert.equal(isPrivateEnabled([...blockRules(), stray]), false);
        assert.equal(isPrivateEnabled([...blockRules(), { ...privateAllowRule(), priority: 1 }]), false);
    });
});

describe("privateRuleIds", () => {
    test("finds the current rule and every version 1.0.0 private rule", () => {
        assert.deepEqual(privateRuleIds(blockRules()), []);
        assert.deepEqual(privateRuleIds([...blockRules(), privateAllowRule()]), [3]);
        assert.deepEqual(
            privateRuleIds(legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8"] })).sort((a, b) => a - b),
            Array.from({ length: 18 }, (_, i) => i + 1),
        );
        assert.deepEqual(privateRuleIds(legacyRules({ privateEnabled: false, allowedIps: ["8.8.8.8"] })), []);
    });
});

describe("planSync", () => {
    test("installs the block rules on a fresh install", () => {
        const rules = applyPlan([], planSync([]));
        assertBlocked(rules, ["http://1.2.3.4/", "http://[::1]/", "http://10.0.0.1/"]);
        assertAllowed(rules, ["https://example.com/"]);
    });

    test("does nothing when the rules are already up to date", () => {
        const rules = applyPlan([], planSync([]));
        assert.equal(planSync(rules), null);

        const withUser = [...rules, userAllowRule(FIRST_USER_RULE_ID, "10.0.0.1"), privateAllowRule()];
        assert.equal(planSync(withUser), null);
    });

    test("upgrades version 1.0.0 rules and keeps the user's settings", () => {
        const before = legacyRules({ privateEnabled: true, allowedIps: ["8.8.8.8", "1.1.1.1"] });
        const after = applyPlan(before, planSync(before));

        assert.equal(after.every((rule) => typeof rule.condition.regexFilter === "string"), true);
        assert.equal(after.some((rule) => "urlFilter" in rule.condition), false);

        assertAllowed(after, ["http://8.8.8.8/", "http://1.1.1.1/", "http://192.168.1.1/"]);
        assertBlocked(after, ["http://8.8.8.88/", "http://6.6.6.6/?x=8.8.8.8", "http://9.9.9.9/"]);

        const users = after.filter((rule) => ipFromUserRule(rule) !== null);
        assert.deepEqual(
            users.map((rule) => [rule.id, ipFromUserRule(rule)]).sort(),
            [[29, "8.8.8.8"], [30, "1.1.1.1"]],
        );
        assert.equal(planSync(after), null);
    });

    test("leaves private IPs blocked if they were not enabled before", () => {
        const before = legacyRules({ privateEnabled: false, allowedIps: ["8.8.8.8"] });
        const after = applyPlan(before, planSync(before));
        assertBlocked(after, ["http://192.168.1.1/", "http://10.0.0.1/"]);
        assertAllowed(after, ["http://8.8.8.8/"]);
    });

    test("drops old allow entries that are not valid addresses", () => {
        const before = legacyRules({ allowedIps: ["010.0.0.1", "8.8.8.8"] });
        const after = applyPlan(before, planSync(before));
        assertBlocked(after, ["http://10.0.0.1/", "http://210.0.0.1/", "http://8.0.0.1/"]);
        assertAllowed(after, ["http://8.8.8.8/"]);
    });

    test("does not switch private IPs on from an incomplete version 1.0.0 set", () => {
        const before = legacyRules({ privateEnabled: true }).filter((rule) => rule.id !== 3);
        const after = applyPlan(before, planSync(before));
        assertBlocked(after, ["http://192.168.1.1/", "http://10.0.0.1/", "http://172.16.0.1/"]);
        assert.equal(isPrivateEnabled(after), false);
    });

    test("keeps the ids of version 1.0.0 entries and drops repeats", () => {
        const before = legacyRules({
            userRules: [
                { id: 31, ip: "8.8.8.8" },
                { id: 40, ip: "9.9.9.9" },
                { id: 52, ip: "8.8.8.8" },
            ],
        });
        const after = applyPlan(before, planSync(before));
        const users = after.filter((rule) => ipFromUserRule(rule) !== null);
        assert.deepEqual(users.map((rule) => [rule.id, ipFromUserRule(rule)]), [[31, "8.8.8.8"], [40, "9.9.9.9"]]);
    });

    test("repairs a rule that has the right id but the wrong contents", () => {
        const [ipv4, ipv6] = blockRules();
        const variants = [
            { ...ipv4, action: { type: "allow" } },
            { ...ipv4, priority: 9 },
            { ...ipv4, condition: { ...ipv4.condition, resourceTypes: ["image"] } },
            { ...ipv4, condition: { ...ipv4.condition, regexFilter: "^nothing$" } },
        ];
        for (const broken of variants) {
            const repaired = applyPlan([broken, ipv6], planSync([broken, ipv6]));
            assert.equal(isBlockingInstalled(repaired), true);
            assertBlocked(repaired, ["http://1.2.3.4/"]);
        }
    });

    test("upgrades rules saved with an earlier pattern and keeps the user's settings", () => {
        const earlierPrivate = {
            ...privateAllowRule(),
            condition: {
                regexFilter: String.raw`^[a-z]+://(?:10\.\d{1,3}|192\.168)\.\d{1,3}\.\d{1,3}/`,
                resourceTypes: ["main_frame"],
            },
        };
        const earlierUser = {
            ...userAllowRule(31, "8.8.8.8"),
            condition: { regexFilter: String.raw`^https?://8\.8\.8\.8(?:[:/]|$)`, resourceTypes: ["main_frame"] },
        };
        const before = [...blockRules(), earlierPrivate, earlierUser];
        const after = applyPlan(before, planSync(before));

        assert.equal(isPrivateEnabled(after), true);
        assert.deepEqual(after.find((rule) => rule.id === 3), privateAllowRule());
        assert.deepEqual(after.find((rule) => rule.id === 31), userAllowRule(31, "8.8.8.8"));
        assertAllowed(after, ["http://8.8.8.8/", "http://172.16.0.1/"]);
        assertBlocked(after, ["http://8.8.8.88/", "http://9.9.9.9/"]);
        assert.equal(planSync(after), null);
    });

    test("restores a block rule that has gone missing", () => {
        const complete = applyPlan([], planSync([]));
        const damaged = complete.slice(1);
        const repaired = applyPlan(damaged, planSync(damaged));
        assertBlocked(repaired, ["http://1.2.3.4/", "http://[::1]/"]);
    });
});
