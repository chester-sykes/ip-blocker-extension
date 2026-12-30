# Changelog

Notable changes to IP Blocker, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow [Semantic Versioning](https://semver.org/). The version is the one in `extension/manifest.json`.

## [2.0.0] - 2026-12-30

### Added
- IPv6 literals such as `http://[2001:db8::1]/` are blocked. There is no IPv6 allow list.
- The private address option also allows loopback addresses (`127.x.x.x` and `[::1]`) and link-local addresses (`169.254.x.x`), so `http://127.0.0.1/` works when it is on.
- Addresses behind a username, such as `http://name@1.2.3.4/`, are blocked.
- A red `!` on the toolbar icon, and a message in the popup, if the blocking rules could not be set up.
- Error messages in the popup when a change could not be saved or the allow list could not be loaded.
- Unit tests (`npm test`) and a GitHub Actions workflow that runs them.
- A type check of the JSDoc types (`npm run typecheck`), run by the same workflow.

### Changed
- Rules match on the host of the URL only. An allow list entry allows exactly that address, and the private IP option allows only whole addresses in its ranges. Before, an address appearing elsewhere in a URL, or inside a longer address, could also match.
- Ordinary sites whose name starts with a digit are no longer blocked by mistake.
- The allow list accepts only IPv4 addresses written without leading zeros. An entry such as `010.0.0.1` never matched the address it appeared to.
- The blocking rules are checked each time the browser starts the extension, and repaired if one is missing.
- The description says what is blocked: top-level navigation to an IP address, not every request.
- The popup has a new design, with a light and a dark theme that follow the system setting. It shows whether blocking is on, counts the allowed addresses and says when the list is empty.
- A new icon: a shield with a slash through it, to match the shield in the popup header.
- In the popup, "Enable Private IPs?" is now the "Allow private addresses" switch, "Delete" is "Remove" and "Submit" is "Add".
- The files Chrome is given now live in `extension/`. Use that folder with "Load unpacked".

### Fixed
- Deleting an allow list entry after editing it now removes the edited address.
- Two changes made at the same moment can no longer be given the same rule id.

### Upgrading from 1.0.0
- The allow list and the private IP setting are kept.
- Allow list entries written with leading zeros are removed. Add them again without the zeros.

## [1.0.0]

First release.

- Blocks top-level navigation to IPv4 addresses.
- An option to allow private IP addresses.
- An allow list of IP addresses that can be added to, edited and deleted from the popup.
