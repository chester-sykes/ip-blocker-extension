/**
 * @file House rules for this repository, checked mechanically.
 */

import { it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * The kinds of file the house rules cover.
 */
const TEXT_EXTENSIONS = [".js", ".json", ".md", ".html", ".css", ".yml", ".yaml"];

/**
 * Every text file in the repository, as a path relative to its root with
 * forward slashes. Dot-folders other than .github are skipped, so editor
 * and git folders are left alone.
 *
 * @param {string} [folder]
 * @returns {string[]}
 */
function textFilesUnder(folder = "") {
    return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory()) {
            const skipped = entry.name === "node_modules" || (entry.name.startsWith(".") && entry.name !== ".github");
            return skipped ? [] : textFilesUnder(`${folder}${entry.name}/`);
        }

        const isText = TEXT_EXTENSIONS.some((extension) => entry.name.endsWith(extension));

        return isText ? [folder + entry.name] : [];
    });
}

const read = (path) => readFileSync(join(root, path), "utf8");

/**
 * The lines of a file, whichever kind of line ending it uses.
 */
const linesOf = (source) => source.replaceAll("\r\n", "\n").split("\n");

/**
 * True for a line that is nothing but a comment: after any indentation it
 * starts with "//", or it is the opening or a middle line of a block comment.
 */
const isCommentLine = (line) => ["//", "/*", "*"].some((marker) => line.trimStart().startsWith(marker));

/**
 * The line without a comment at its end. The comment must be written
 * " // " with a space on each side, so the "//" in a URL does not count.
 */
const withoutTrailingComment = (line) => {
    const at = line.indexOf(" // ");

    return at === -1 ? line : line.slice(0, at);
};

/**
 * Drops comment lines and trailing comments. It works line by line, so that
 * a "/*" inside a string cannot hide the code that follows it.
 */
const withoutComments = (source) =>
    linesOf(source)
        .filter((line) => !isCommentLine(line))
        .map(withoutTrailingComment)
        .join("\n");

const everyFile = textFilesUnder();

const LIB_FOLDER = "extension/lib/";
const TEST_FOLDER = "test/";
const TEST_SUFFIX = ".test.js";

/**
 * Everything Chrome is given lives in extension/, and nothing else does.
 */
const shippedFiles = everyFile.filter((path) => path.startsWith("extension/") && path.endsWith(".js"));

/**
 * The scripts directly inside extension/lib/, not in a folder below it.
 */
const libFiles = shippedFiles.filter(
    (path) => path.startsWith(LIB_FOLDER) && !path.slice(LIB_FOLDER.length).includes("/"),
);

const testFiles = everyFile.filter((path) => path.startsWith(TEST_FOLDER) && path.endsWith(TEST_SUFFIX));

/**
 * test/ mirrors extension/: test/lib/rules.test.js is the test for
 * extension/lib/rules.js. The middle of the path ("lib/rules") is kept.
 */
const libFor = (testFile) => `extension/${testFile.slice(TEST_FOLDER.length, -TEST_SUFFIX.length)}.js`;

/**
 * The start of a test(...) call, up to the end of its title.
 *
 * Piece by piece:
 * - `^\s*test` "test" at the start of a line, after any indentation
 * - `(?:\.\w+)?` optionally a dot and a word, as in test.skip
 * - `\(\s*` the opening bracket and any spaces
 * - `(["'`])` the opening quote of the title, whichever kind, remembered as group 1
 * - `((?:\\.|(?!\1)[^\\])*)` the title, as group 2: any run of escaped
 *   characters, or characters that are not that same quote
 * - `\1` the same quote again, closing the title
 * - the `g` flag finds every call and `m` lets `^` match at each line
 */
const TEST_CALL = /^\s*test(?:\.\w+)?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gm;

/**
 * A function name followed by "()": `[A-Za-z_$]` a letter, "_" or "$", then
 * `[\w$]*` any letters, digits, "_" or "$", then `\(\)` the two brackets. The
 * name is captured without the brackets, and `g` finds every one.
 */
const NAMED_FUNCTION = /([A-Za-z_$][\w$]*)\(\)/g;

/**
 * The title of every test(...) call, however it is quoted or indented, and
 * including variants such as test.skip(...).
 */
const testTitles = (source) => [...source.matchAll(TEST_CALL)].map((match) => match[2]);

/**
 * The functions a test title names before its " - ", without their brackets.
 */
const functionsNamedIn = (title) => [...title.split(" - ")[0].matchAll(NAMED_FUNCTION)].map((match) => match[1]);

/**
 * The constants that own the fixed values, and the file each one lives in.
 */
const OWNERS = { "extension/lib/rules.js": ["ACTION", "RESOURCE_TYPE"], "extension/lib/store.js": ["ERROR"] };

it("uses no em dashes in any file", () => {
    const emDash = String.fromCodePoint(0x2014);
    assert.notEqual(everyFile.length, 0);
    assert.deepEqual(everyFile.filter((path) => read(path).includes(emDash)), []);
});

it("keeps lib/ free of browser globals, so it can be tested without a browser", () => {
    assert.notEqual(libFiles.length, 0);

    // One of these names as a whole word: `\b` on each side is a word boundary,
    // so "windowed" would not count.
    const browserGlobal = /\b(?:chrome|document|window|navigator)\b/;

    for (const path of libFiles) {
        assert.doesNotMatch(withoutComments(read(path)), browserGlobal, path);
    }
});

it("never builds HTML from strings or evaluates code", () => {
    assert.notEqual(shippedFiles.length, 0);

    // Any of these, anywhere in the code. `\beval\(` is a call to eval as a
    // whole word, and `new Function\b` is that exact constructor.
    const unsafe = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\b/;

    for (const path of shippedFiles) {
        assert.doesNotMatch(withoutComments(read(path)), unsafe, path);
    }
});

it("spells each fixed value once, in the constant that owns it", () => {
    // One of the listed values with a quote of any kind on each side.
    const fixedValue = /["'`](?:block|allow|allowAllRequests|main_frame|invalid|duplicate|missing|failed)["'`]/;

    const strays = shippedFiles.flatMap((path) => {
        let source = withoutComments(read(path));

        for (const name of OWNERS[path] ?? []) {
            // A line that starts "export const NAME = Object.freeze({", then
            // `[^}]*` anything that is not a closing brace, then "});".
            const definition = new RegExp(String.raw`^export const ${name} = Object\.freeze\(\{[^}]*\}\);`, "gm");
            assert.equal((source.match(definition) ?? []).length, 1, `${path} should define ${name} exactly once`);
            source = source.replace(definition, "");
        }

        return source
            .split("\n")
            .filter((line) => fixedValue.test(line))
            .map((line) => `${path}: ${line.trim()}`);
    });

    assert.deepEqual(strays, []);
});

it("puts braces around the body of every if, else, for and while", () => {
    const scripts = everyFile.filter((path) => path.endsWith(".js"));
    // A control statement with its body on the same line, or with no braces:
    // - `^\s*(?:\} )?` indentation, and optionally the "} " before an else
    // - then "if (", "else if (", "for (", "while (" or "else"
    // - `.*[;)]$` the rest of the line, ending in ";" or ")" and not in "{"
    const unbraced = /^\s*(?:\} )?(?:(?:else )?if \(|for \(|while \(|else\b).*[;)]$/;

    const found = scripts.flatMap((path) =>
        linesOf(withoutComments(read(path)))
            .filter((line) => unbraced.test(line))
            .map((line) => `${path}: ${line.trim()}`),
    );

    assert.notEqual(scripts.length, 0);
    assert.deepEqual(found, []);
});

it("writes a comment above top-level code as a doc block, not as // lines", () => {
    const scripts = everyFile.filter((path) => path.endsWith(".js"));

    const found = scripts.flatMap((path) =>
        linesOf(read(path))
            .filter((line) => line.startsWith("//"))
            .map((line) => `${path}: ${line}`),
    );

    assert.notEqual(scripts.length, 0);
    assert.deepEqual(found, []);
});

it("has a test file for every file in lib/", () => {
    assert.deepEqual(libFiles.filter((path) => !testFiles.some((testFile) => libFor(testFile) === path)), []);
});

it("uses no describe or suite blocks in tests", () => {
    // "describe" or "suite" as a whole word, optionally followed by a dot and
    // a word as in describe.skip, then an opening bracket: a call to one.
    const grouping = /\b(?:describe|suite)(?:\.\w+)?\(/;
    assert.deepEqual(testFiles.filter((path) => grouping.test(withoutComments(read(path)))), []);
});

it("names each test() after the function under test: functionName() - it ...", () => {
    // A title such as "addAllowedIp() - it ..." or "a(), b() & c() - they ...":
    // - `^[A-Za-z_$][\w$]*\(\)` a function name and "()" at the start
    // - `(?:(?:, | & )name\(\))*` any number of further names, each after ", " or " & "
    // - ` - (?:it|they) \S` then " - it " or " - they " and at least one more character
    const pattern = /^[A-Za-z_$][\w$]*\(\)(?:(?:, | & )[A-Za-z_$][\w$]*\(\))* - (?:it|they) \S/;

    const badlyNamed = testFiles.flatMap((path) =>
        testTitles(read(path))
            .filter((title) => !pattern.test(title))
            .map((title) => `${path}: ${title}`),
    );

    assert.deepEqual(badlyNamed, []);
});

it("tests every exported function of a lib file in the test file named after it", async () => {
    for (const testFile of testFiles.filter((path) => libFiles.includes(libFor(path)))) {
        const module = await import(new URL(`../${libFor(testFile)}`, import.meta.url).href);
        const exported = Object.keys(module).filter((name) => typeof module[name] === "function");
        const named = new Set(testTitles(read(testFile)).flatMap(functionsNamedIn));

        assert.deepEqual(
            [...named].filter((name) => !exported.includes(name)),
            [],
            `${testFile} names functions that ${libFor(testFile)} does not export`,
        );

        assert.deepEqual(
            exported.filter((name) => !named.has(name)),
            [],
            `${libFor(testFile)} exports functions that ${testFile} does not test`,
        );
    }
});
