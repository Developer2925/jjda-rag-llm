// Run: node --experimental-strip-types checks/sources.check.ts
// "Used N sources" counts each page once: the same page cited twice is one source.
import assert from "node:assert/strict";
import { uniqueSources, sourceLabel } from "../src/lib/sources.ts";

const a = { volume: 79, issue: 6, page: 14, source_file: "JJDA_2026_09_079.pdf", article_title: "転倒対応" };
const list = uniqueSources([a, { ...a, snippet: "other passage, same page" }, { ...a, page: 12 }, { volume: 79 }]);
assert.equal(list.length, 3);
assert.deepEqual(list.map((c) => c.page), [14, 12, undefined]);
assert.deepEqual(uniqueSources([]), []);
assert.deepEqual(uniqueSources(undefined), []);

assert.equal(sourceLabel(a), "転倒対応");
assert.equal(sourceLabel({ volume: 79, page: 2 }), "vol.79 · p.2");
assert.equal(sourceLabel({}), "vol.? · p.?");
// Not a string title: ignored, never stringified into the label.
assert.equal(sourceLabel({ article_title: { x: 1 } as unknown as string, volume: 1, page: 1 }), "vol.1 · p.1");

console.log("sources checks: ok");
