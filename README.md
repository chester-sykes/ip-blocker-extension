# IP Blocker
A Chrome extension for people who deal with possibly malicious IP addresses. It stops you from accidentally navigating to an IP address, for example by pasting one from your clipboard into the address bar. The navigation is blocked in the browser before the page request is sent.

<img src="design/readme/popup-states-light.png" alt="The IP Blocker popup in its light theme, in four states: normal with three allowed addresses, showing errors for an invalid and a duplicate address, warning that blocking could not be set up, and with an empty allow list.">

<img src="design/readme/popup-states-dark.png" alt="The same four states of the popup in its dark theme.">

## What is blocked
- Top-level navigation (typing, pasting or clicking a link) to any IPv4 or IPv6 address.
- That includes an address behind a username, such as `http://name@1.2.3.4/`, and other ways of writing an IPv4 address, such as a single number or hex.

## What is not blocked
- Requests a page makes in the background (images, scripts, iframes, fetches) to an IP address. The extension only guards the page you navigate to.
- Ordinary sites, including ones whose name starts with a digit or that have an IP address somewhere in the path or query.
- What Chrome does before a navigation starts, such as address bar suggestions or preloading. If that matters to you, turn off "Preload pages" in Chrome's settings.

## Options
Both are in the popup, so you don't have to disable the extension to reach an address you trust.

- **Allow private addresses** allows these addresses, none of which can be reached from the internet: the three RFC 1918 ranges (`10.x.x.x`, `172.16.x.x` to `172.31.x.x` and `192.168.x.x`), loopback (`127.x.x.x` and `[::1]`) and link-local (`169.254.x.x`). Other IPv6 addresses stay blocked, including private ones such as `[fd00::1]` and `[fe80::1]`.
- **The allow list** holds individual IPv4 addresses, written without leading zeros. An entry allows exactly that address. IPv6 addresses cannot be added.

If the extension cannot set up its blocking rules, the toolbar icon shows a red `!` and the popup explains what happened.

## Installing
Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/ip-blocker/ofjjgidcleppjggfabdloemoidoponmp).

To run it from source instead, open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick the `extension/` folder.

## Changes
The changes in each version, and anything to know when upgrading, are in [CHANGELOG.md](CHANGELOG.md).

## Development
Everything Chrome is given lives in `extension/`: that folder is what goes into the Web Store zip. The tests, the design files in `design/`, this README and the workflow stay outside it. There is no build step, so the files in `extension/` are exactly the files Chrome runs.

The rule logic lives in `extension/lib/` and has no dependency on the browser, so it is covered by unit tests that run with Node's built-in test runner (Node 22 or later, nothing to install):

```
npm test
```

- `extension/lib/rules.js` builds the blocking and allow rules and validates addresses.
- `extension/lib/store.js` reads and writes the rules through `chrome.declarativeNetRequest`.
- `extension/lib/badge.js` shows the warning on the toolbar icon.
- `extension/popup.js` and `extension/background.js` are thin wrappers around those files.

The types are written as JSDoc comments (`@typedef`, `@param`, `@returns`) and checked by TypeScript in strict mode, so they cannot drift from the code. Nothing is compiled: the check only reads the files. TypeScript and the types for Node and Chrome are the only dependencies, they are development-only, and none of it ends up in `extension/`:

```
npm ci
npm run typecheck
```

The check runs twice. `jsconfig.json` checks `extension/` with the browser's globals and none of Node's, and `test/jsconfig.json` checks the tests, and the files they import, with Node's globals and none of the browser's. The `chrome` global is typed by `@types/chrome`, so a rule or a call that Chrome's own types refuse fails the check.

Conventions (`test/arch.test.js` checks the ones that can be checked mechanically):

- A test of one function is written with `test(...)` and named `functionName() - it ...`. A test that is not about one function uses `it(...)` with a plain title. There are no `describe` blocks, and each file in `extension/lib/` has a test file of the same name in `test/lib/` that names every function it exports. When one test runs over a list of inputs, each case has a name unless the value itself says why it is there (a URL, for example).
- Each behaviour is tested once, where it lives: `test/lib/rules.test.js` owns what a rule matches, and `test/lib/store.test.js` only checks which rules are stored. This one is a habit, not something a test can enforce.
- The body of every `if`, `else`, `for` and `while` goes in braces on its own lines, even when it is a single statement.
- Code is spaced out for reading, not packed to save lines. Lines that belong to one step stay together, with a blank line between steps. A statement that spans several lines (an `if`, a loop, a `try`, a multi-line call) has a blank line before and after it, and so does a closing `return` that follows two or more lines.
- A comment above a function, constant, test or any other top-level code is a doc block (`/** ... */`). `//` is kept for a comment inside a body, on the line above a statement or at the end of one.
- A regular expression is used only when plain string code cannot do the job clearly, or when it is much faster.
- Every regular expression has a comment saying in plain words what it matches. It does not walk through the syntax. A pattern used inline gets a name first.
- A comment is about four lines of prose at most. Only a warning that stops someone breaking something may run longer.
- Fixed values such as action types and error codes are spelled once in the shipped code, in a frozen constant, and used through it everywhere else.
- `extension/lib/` never touches `chrome.*` or the DOM, and nothing builds HTML from strings.
