/**
 * @file Tests that check the repository follows its own house rules, such as
 * no em dashes anywhere and braces around the body of every if.
 */

import { it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * The file extensions these tests read. A file of any other kind is skipped.
 */
const TEXT_EXTENSIONS = [".js", ".ts", ".json", ".md", ".html", ".css", ".yml", ".yaml"];

/**
 * Lists every text file in the repository. Each path starts at the
 * repository's root and uses forward slashes. Folders whose name starts with
 * a dot are skipped, apart from .github, so editor and git folders are left
 * alone.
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

/**
 * Returns the text of a file, given its path from the repository's root.
 *
 * @param {string} path
 */
const read = (path) => readFileSync(join(root, path), "utf8");

/**
 * Splits a file's text into lines. Works for Windows and Unix line endings.
 *
 * @param {string} source
 */
const linesOf = (source) => source.replaceAll("\r\n", "\n").split("\n");

/**
 * True for a line that is nothing but a comment: after any indentation it
 * starts with "//", or it is the opening or a middle line of a block comment.
 *
 * @param {string} line
 */
const isCommentLine = (line) => ["//", "/*", "*"].some((marker) => line.trimStart().startsWith(marker));

/**
 * Removes a comment from the end of a line of code. Only " // " with a space
 * on each side counts as the start of one, so the "//" in a URL is left alone.
 *
 * @param {string} line
 */
const withoutTrailingComment = (line) => {
    const at = line.indexOf(" // ");

    return at === -1 ? line : line.slice(0, at);
};

/**
 * Drops comment lines and trailing comments. It works line by line, so that
 * a "/*" inside a string cannot hide the code that follows it.
 *
 * @param {string} source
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
 * The scripts that ship in the extension: every .js file under extension/.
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
 * Works out which file in extension/ a test file is for. The test folder is
 * laid out the same way as extension/, so test/lib/rules.test.js gives
 * extension/lib/rules.js.
 *
 * @param {string} testFile
 */
const libFor = (testFile) => `extension/${testFile.slice(TEST_FOLDER.length, -TEST_SUFFIX.length)}.js`;

/**
 * Matches the start of a test(...) call up to the end of its title, and
 * captures the title. Variants such as test.skip(...) count, and so does any
 * kind of quote.
 *
 * Example match: test("isValidIpv4() - it rejects leading zeros"
 */
const TEST_CALL = /^\s*test(?:\.\w+)?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gm;

/**
 * Matches a function name followed by "()", and captures the name.
 *
 * Example match: isValidIpv4()
 */
const NAMED_FUNCTION = /([A-Za-z_$][\w$]*)\(\)/g;

/**
 * Returns the title of every test(...) call in a file's source.
 *
 * @param {string} source
 */
const testTitles = (source) => [...source.matchAll(TEST_CALL)].map((match) => match[2]);

/**
 * Returns the function names at the start of a test title, before its " - ".
 * For "addAllowedIp() & updateAllowedIp() - they ..." it returns addAllowedIp
 * and updateAllowedIp.
 *
 * @param {string} title
 */
const functionsNamedIn = (title) => [...title.split(" - ")[0].matchAll(NAMED_FUNCTION)].map((match) => match[1]);

/**
 * Which file defines each constant that holds a set of values, such as
 * ACTION with "block" and "allow". A test below checks shipped code uses the
 * constant and never types one of those values out again.
 *
 * @type {Record<string, string[]>}
 */
const OWNERS = { "extension/lib/rules.js": ["ACTION", "RESOURCE_TYPE"], "extension/lib/store.js": ["ERROR"] };

it("uses no em dashes in any file", () => {
    const emDash = String.fromCodePoint(0x2014);

    assert.notEqual(everyFile.length, 0);
    assert.deepEqual(everyFile.filter((path) => read(path).includes(emDash)), []);
});

it("keeps lib/ free of browser globals, so it can be tested without a browser", () => {
    assert.notEqual(libFiles.length, 0);

    // Matches chrome, document, window or navigator as a whole word, not as
    // part of a longer name.
    //
    // Example match: window
    const browserGlobal = /\b(?:chrome|document|window|navigator)\b/;

    for (const path of libFiles) {
        assert.doesNotMatch(withoutComments(read(path)), browserGlobal, path);
    }
});

it("never builds HTML from strings or evaluates code", () => {
    assert.notEqual(shippedFiles.length, 0);

    // Matches any way of building HTML from a string or running a string as
    // code: the innerHTML family, document.write, eval and new Function.
    //
    // Example match: innerHTML
    const unsafe = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\b/;

    for (const path of shippedFiles) {
        assert.doesNotMatch(withoutComments(read(path)), unsafe, path);
    }
});

it("uses ACTION, RESOURCE_TYPE and ERROR in shipped code instead of typing their values out", () => {
    // Matches one of the fixed values as a whole string, with a quote of any
    // kind on each side.
    //
    // Example match: "block"
    const fixedValue = /["'`](?:block|allow|allowAllRequests|main_frame|invalid|duplicate|missing|failed)["'`]/;

    // Collects every line of shipped code that types one of the values out.
    const strays = shippedFiles.flatMap((path) => {
        let source = withoutComments(read(path));

        for (const name of OWNERS[path] ?? []) {
            // Matches the whole statement that defines the constant, from
            // "export const" to the end of its Object.freeze({ ... }) call.
            //
            // Example match: export const ACTION = Object.freeze({ ... });
            const definition = new RegExp(String.raw`^export const ${name} = Object\.freeze\(\{[^}]*\}\);`, "gm");
            assert.equal((source.match(definition) ?? []).length, 1, `${path} should define ${name} exactly once`);

            // The definition is the one place the values may be typed out,
            // so take it out before looking for them.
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

    // Matches an if, else, for or while line whose body is not in braces: the
    // line ends with a statement or a closing bracket, not an opening brace.
    //
    // Example match: if (ready) return;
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
    // Matches a call to describe or suite, including variants such as
    // describe.skip.
    //
    // Example match: describe.skip(
    const grouping = /\b(?:describe|suite)(?:\.\w+)?\(/;

    assert.deepEqual(testFiles.filter((path) => grouping.test(withoutComments(read(path)))), []);
});

it("names each test() after the function under test: functionName() - it ...", () => {
    // Matches a title that starts with one or more function names, each with
    // "()", then " - it " or " - they " and the rest of the sentence.
    //
    // Example match: isValidIpv4() - it rejects leading zeros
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
