// Run: node --experimental-strip-types checks/tokenize.check.ts  (no test runner in web/, plain asserts)
import assert from "node:assert/strict";
import { languageOf, toLines } from "../src/lib/tokenize.ts";

const text = (lines: ReturnType<typeof toLines>) => lines.map((l) => l.map((s) => s.text).join("")).join("\n");

// Round trip: tokens never lose or add a character, across a multi-line token (a block comment).
const ts = "/**\n * doc\n */\nconst a = 1;\n\nreturn a;";
assert.equal(text(toLines(ts, "typescript")), ts);
assert.equal(toLines(ts, "typescript").length, 6);
assert.ok(toLines(ts, "ts")[3].some((s) => s.cls === "keyword"));
assert.deepEqual(toLines("a\n\nb", "")[1], []); // blank line keeps its row

// Aliases and unknown languages.
assert.equal(languageOf("py"), "python");
assert.equal(languageOf("bash"), "shell");
assert.equal(languageOf("brainfuck"), "");
assert.equal(languageOf("powershell"), ""); // normalises to plaintext: not highlighted
assert.deepEqual(toLines("x = 1", "brainfuck"), [[{ cls: undefined, text: "x = 1" }]]);

// Hostile text stays text: it is returned as strings, never parsed.
assert.equal(text(toLines("<img src=x onerror=alert(1)>", "html")), "<img src=x onerror=alert(1)>");

console.log("highlight checks: ok");
