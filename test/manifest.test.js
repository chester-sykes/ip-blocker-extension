import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));

test("the description fits Chrome's 132 character limit", () => {
    assert.ok(manifest.description.length <= 132, `${manifest.description.length} characters`);
});

test("only the declarativeNetRequest permission is requested", () => {
    assert.deepEqual(manifest.permissions, ["declarativeNetRequest"]);
    assert.equal("host_permissions" in manifest, false);
});

test("every file the manifest points to exists", () => {
    const files = [
        manifest.background.service_worker,
        manifest.action.default_popup,
        ...Object.values(manifest.icons),
        ...Object.values(manifest.action.default_icon),
    ];
    for (const file of files) assert.ok(existsSync(new URL(file, root)), file);
});

test("the service worker is loaded as a module", () => {
    assert.equal(manifest.background.type, "module");
});
