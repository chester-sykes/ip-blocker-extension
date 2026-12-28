# IP-Blocker-Extension
This extension is designed for people who deal with possibly malicious IP addresses. It stops you from accidentally navigating to an IP address, for example by pasting one from your clipboard into the address bar. The navigation is blocked in the browser before the page request is sent.

The extension allows you to enable private IP addresses and to add IPv4 addresses to an allow list, so if you regularly go to a certain IP address you don't have to disable the extension to reach it.

## What is and isn't blocked
- Blocked: top-level navigation (typing, pasting or clicking a link) to any IPv4 address or IPv6 literal, including URLs that put the address behind a username such as `http://name@1.2.3.4/`.
- "Private" means the three RFC 1918 ranges: `10.x.x.x`, `172.16.x.x` to `172.31.x.x` and `192.168.x.x`. Other local addresses, such as `127.0.0.1`, stay blocked unless you add them to the allow list.
- If the extension cannot set up its blocking rules, the toolbar icon shows a red `!` and the popup explains what happened.
- Not blocked: requests a page makes in the background (images, scripts, iframes, fetches) to an IP address. The extension only guards the page you navigate to.
- The extension cannot control what Chrome does before a navigation starts, such as address bar suggestions or preloading. If that matters to you, turn off "Preload pages" in Chrome's settings.

## Upgrading from 1.0.0
Your allow list and private IP setting are kept. Allow list entries written with leading zeros (such as `010.0.0.1`) are removed, because they never matched the address they appeared to; add them again without the zeros.

The full list of changes in each version is in [CHANGELOG.md](CHANGELOG.md).

## Development
Everything Chrome is given lives in `extension/`: that folder is what you choose with "Load unpacked" on `chrome://extensions`, and what goes into the Web Store zip. The tests, this README and the workflow stay outside it. There is no build step, so the files in `extension/` are exactly the files Chrome runs.

The rule logic lives in `extension/lib/` and has no dependency on the browser, so it is covered by unit tests that run with Node's built-in test runner (Node 22 or later, nothing to install):

```
npm test
```

- `extension/lib/rules.js` builds the blocking and allow rules and validates addresses.
- `extension/lib/store.js` reads and writes the rules through `chrome.declarativeNetRequest`.
- `extension/lib/badge.js` shows the warning on the toolbar icon.
- `extension/popup.js` and `extension/background.js` are thin wrappers around those files.

Conventions (`test/arch.test.js` checks the ones that can be checked mechanically):

- A test of one function is written with `test(...)` and named `functionName() - it ...`. A test that is not about one function uses `it(...)` with a plain title. There are no `describe` blocks, and each file in `extension/lib/` has a test file of the same name in `test/lib/` that names every function it exports. When one test runs over a list of inputs, each case has a name.
- Each behaviour is tested once, where it lives: `test/lib/rules.test.js` owns what a rule matches, and `test/lib/store.test.js` only checks which rules are stored. This one is a habit, not something a test can enforce.
- Fixed values such as action types and error codes are spelled once in the shipped code, in a frozen constant, and used through it everywhere else.
- `extension/lib/` never touches `chrome.*` or the DOM, and nothing builds HTML from strings.
