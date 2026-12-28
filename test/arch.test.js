// House rules for this repository, checked mechanically.

import { it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const SKIPPED_FOLDERS = new Set([".git", ".idea", "node_modules", "images"]);

/** @returns {string[]} every file in the repository, as a path relative to its root */
function filesUnder(folder = "") {
    return readdirSync(new URL(folder, root), { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory()) {
            return SKIPPED_FOLDERS.has(entry.name) ? [] : filesUnder(`${folder}${entry.name}/`);
        }
        return [folder + entry.name];
    });
}

const read = (path) => readFileSync(new URL(path, root), "utf8");
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const everyFile = filesUnder();
const libFiles = everyFile.filter((path) => /^lib\/[^/]+\.js$/.test(path));
const shippedFiles = [...everyFile.filter((path) => /^[^/]+\.js$/.test(path)), ...libFiles];
const testFiles = everyFile.filter((path) => /^test\/[^/]+\.test\.js$/.test(path));

const libFor = (testFile) => testFile.replace(/^test\/(.+)\.test\.js$/, "lib/$1.js");
const titles = (source, call) =>
    [...source.matchAll(new RegExp(String.raw`^${call}\(\s*"((?:[^"\\]|\\.)*)"`, "gm"))].map((match) => match[1]);
const functionsNamedIn = (title) => [...title.split(" - ")[0].matchAll(/([A-Za-z_$][\w$]*)\(\)/g)].map((m) => m[1]);

it("uses no em dashes in any file", () => {
    const emDash = String.fromCodePoint(0x2014);
    assert.deepEqual(everyFile.filter((path) => read(path).includes(emDash)), []);
});

it("keeps lib/ free of browser globals, so it can be tested without a browser", () => {
    assert.notEqual(libFiles.length, 0);
    for (const path of libFiles) {
        assert.doesNotMatch(withoutComments(read(path)), /\b(?:chrome|document|window|navigator)\./, path);
    }
});

it("never builds HTML from strings or evaluates code", () => {
    assert.notEqual(shippedFiles.length, 0);
    for (const path of shippedFiles) {
        assert.doesNotMatch(
            withoutComments(read(path)),
            /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\b/,
            path,
        );
    }
});

it("spells each fixed value once, in the constant that owns it", () => {
    const fixedValue = /["'`](?:block|allow|allowAllRequests|main_frame|invalid|duplicate|missing|failed)["'`]/;
    const owner = /^export const (?:ACTION|RESOURCE_TYPE|ERROR) = Object\.freeze\(/;
    const strays = shippedFiles.flatMap((path) =>
        withoutComments(read(path))
            .split("\n")
            .filter((line) => fixedValue.test(line) && !owner.test(line))
            .map((line) => `${path}: ${line.trim()}`),
    );
    assert.deepEqual(strays, []);
});

it("has a test file for every file in lib/", () => {
    assert.deepEqual(libFiles.filter((path) => !testFiles.some((testFile) => libFor(testFile) === path)), []);
});

it("uses no describe blocks in tests", () => {
    assert.deepEqual(testFiles.filter((path) => /\bdescribe\(/.test(withoutComments(read(path)))), []);
});

it("names each test() after the function under test: functionName() - it ...", () => {
    const pattern = /^[A-Za-z_$][\w$]*\(\)(?:(?:, | & )[A-Za-z_$][\w$]*\(\))* - (?:it|they) \S/;
    const badlyNamed = testFiles.flatMap((path) =>
        titles(read(path), "test")
            .filter((title) => !pattern.test(title))
            .map((title) => `${path}: ${title}`),
    );
    assert.deepEqual(badlyNamed, []);
});

it("tests every exported function of a lib file in the test file named after it", async () => {
    for (const testFile of testFiles.filter((path) => libFiles.includes(libFor(path)))) {
        const module = await import(new URL(libFor(testFile), root).href);
        const exported = Object.keys(module).filter((name) => typeof module[name] === "function");
        const named = new Set(titles(read(testFile), "test").flatMap(functionsNamedIn));

        assert.deepEqual([...named].filter((name) => !exported.includes(name)), [], `${testFile} names functions that ${libFor(testFile)} does not export`);
        assert.deepEqual(exported.filter((name) => !named.has(name)), [], `${libFor(testFile)} exports functions that ${testFile} does not test`);
    }
});
