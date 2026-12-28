import { it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));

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

it("loads the service worker as a module", () => {
    assert.equal(manifest.background.type, "module");
});

it("has a changelog entry for the version in the manifest", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");

    // Each version in the changelog has a heading line such as "## [1.1.0] - ...".
    const heading = `## [${manifest.version}]`;
    const lines = changelog.split("\n");

    assert.ok(
        lines.some((line) => line.startsWith(heading)),
        `CHANGELOG.md has no line starting with "${heading}"`,
    );
});
