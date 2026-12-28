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

## Development
The rule logic lives in `lib/` and has no dependency on the browser, so it is covered by unit tests that run with Node's built-in test runner (Node 22 or later, nothing to install):

```
npm test
```

- `lib/rules.js` builds the blocking and allow rules and validates addresses.
- `lib/store.js` reads and writes the rules through `chrome.declarativeNetRequest`.
- `lib/badge.js` shows the warning on the toolbar icon.
- `popup.js` and `background.js` are thin wrappers around those files.

Conventions, checked by `test/arch.test.js`:

- Tests are named `functionName() - it ...` after the function under test, with no `describe` blocks, and each file in `lib/` has a test file of the same name.
- Each behaviour is tested once, where it lives: `test/rules.test.js` owns what a rule matches, and `test/store.test.js` only checks which rules are stored.
- Fixed values such as action types and error codes are spelled once, in a frozen constant, and used through it everywhere else.
- `lib/` never touches `chrome.*` or the DOM, and nothing builds HTML from strings.
