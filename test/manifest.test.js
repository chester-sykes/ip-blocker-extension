import { it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));

it("uses manifest version 3", () => {
    assert.equal(manifest.manifest_version, 3);
});

it("has a description within Chrome's 132 character limit", () => {
    assert.ok(manifest.description.length <= 132, `${manifest.description.length} characters`);
});

it("requests only the declarativeNetRequest permission", () => {
    assert.deepEqual(manifest.permissions, ["declarativeNetRequest"]);
    assert.equal("host_permissions" in manifest, false);
});

it("points only to files that exist", () => {
    const files = [
        manifest.background.service_worker,
        manifest.action.default_popup,
        ...Object.values(manifest.icons),
        ...Object.values(manifest.action.default_icon),
    ];

    for (const file of files) {
        assert.ok(existsSync(new URL(file, root)), file);
    }
});

it("runs background.js in the background and opens popup.html from the toolbar", () => {
    assert.equal(manifest.background.service_worker, "background.js");
    assert.equal(manifest.action.default_popup, "popup.html");
});

it("loads the service worker as a module", () => {
    assert.equal(manifest.background.type, "module");
});

it("has the manifest's version as the newest entry in the changelog", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");

    // Each version in the changelog has a heading line such as "## [2.0.0] - ...".
    const heading = `## [${manifest.version}]`;
    const lines = changelog.split("\n");

    const newest = lines.find((line) => line.startsWith("## ["));

    assert.ok(newest?.startsWith(heading), `the newest entry is "${newest}", not one starting with "${heading}"`);
});
