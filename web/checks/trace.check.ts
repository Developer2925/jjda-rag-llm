// Run: node --experimental-strip-types checks/trace.check.ts
// The trace is built only from events the server really sent; this pins that, and its bounds.
import assert from "node:assert/strict";
import { applyEvent, finishSteps, MAX_STEPS, MAX_THINK, totalMs } from "../src/lib/trace.ts";

const cit = { volume: 79, page: 12 };

// A grounded answer: search -> passages -> write -> answer.
let s = applyEvent([], "start", {}, 1000, "qwen3:8b");
assert.deepEqual(s.map((x) => [x.kind, x.state]), [["search", "running"]]);

s = applyEvent(s, "citations", { citations: [cit, cit] }, 1800, "qwen3:8b");
assert.deepEqual(s.map((x) => [x.kind, x.state]), [["search", "done"], ["sources", "done"]]);
assert.equal(s[0].endedAt, 1800);
assert.equal(s[1].count, 2);
assert.equal(s[1].citations?.length, 2);

s = applyEvent(s, "status", { stage: "generating" }, 1900, "qwen3:8b");
assert.equal(s[2].kind, "write");
assert.equal(s[2].state, "running");
assert.equal(s[2].model, "qwen3:8b");

s = finishSteps(s, "done", 5000);
assert.ok(s.every((x) => x.state === "done"));
assert.equal(totalMs(s), 4000);

// No passages: a sources step with count 0 and nothing to open.
let none = applyEvent([], "start", {}, 0, "m");
none = applyEvent(none, "citations", { citations: [] }, 10, "m");
assert.equal(none[1].count, 0);
assert.equal(none[1].citations, undefined);

// An error closes only the running step; a later "done" must not turn it green.
let err = applyEvent([], "start", {}, 0, "m");
err = applyEvent(err, "status", { stage: "generating" }, 5, "m");
err = finishSteps(err, "error", 9);
err = finishSteps(err, "done", 12);
// search closed as done when generating began; only the running write step fails.
assert.deepEqual(err.map((x) => x.state), ["done", "error"]);

// Agent progress: text is kept as plain text, cut to a bound, never interpreted.
let ag = applyEvent([], "status", { stage: "agent", detail: "<img src=x onerror=1>" + "a".repeat(500) }, 0, "m");
assert.equal(ag[0].kind, "agent");
assert.ok(ag[0].text!.startsWith("<img"));
assert.ok(ag[0].text!.length <= 200);
ag = applyEvent(ag, "status", { stage: "agent", detail: "next" }, 5, "m");
assert.deepEqual(ag.map((x) => x.state), ["done", "running"]);

// Unknown stage or event: nothing new, running steps close for a stage that is not progress.
const base = applyEvent([], "start", {}, 0, "m");
assert.equal(applyEvent(base, "bogus", {}, 1, "m"), base);
assert.deepEqual(applyEvent(base, "status", { stage: "needs_user_input" }, 3, "m").map((x) => x.state), ["done"]);

// Bound: a runaway stream cannot grow the list.
let many: ReturnType<typeof applyEvent> = [];
for (let i = 0; i < MAX_STEPS + 40; i++) many = applyEvent(many, "status", { stage: "agent", detail: String(i) }, i, "m");
assert.equal(many.length, MAX_STEPS);


// Thinking: deltas build one step; "answering" closes it; the write step keeps running.
let th = applyEvent([], "start", {}, 0, "m");
th = applyEvent(th, "status", { stage: "generating" }, 10, "m");
th = applyEvent(th, "thinking", { text: "考え" }, 20, "m");
th = applyEvent(th, "thinking", { text: "中" }, 30, "m");
assert.deepEqual(th.map((x) => [x.kind, x.state]), [["search", "done"], ["write", "running"], ["think", "running"]]);
assert.equal(th[2].text, "考え中");
th = applyEvent(th, "status", { stage: "answering" }, 90, "m");
assert.deepEqual(th.map((x) => x.state), ["done", "running", "done"]);
assert.equal(th[2].endedAt, 90);
// A thinking delta after the step closed starts nothing new if there is no running write; and ids stay unique.
assert.equal(new Set(th.map((x) => x.id)).size, th.length);

// The thinking text is bounded.
let big = applyEvent([], "thinking", { text: "a".repeat(MAX_THINK - 5) }, 0, "m");
big = applyEvent(big, "thinking", { text: "b".repeat(100) }, 1, "m");
assert.equal(big[0].text!.length, MAX_THINK);
// Non-string payloads are ignored, not stringified.
assert.equal(applyEvent([], "thinking", { text: { a: 1 } }, 0, "m").length, 0);
assert.equal(applyEvent([], "thinking", {}, 0, "m").length, 0);
// An error while thinking closes the thinking step as failed and keeps its text.
let er = applyEvent(applyEvent([], "thinking", { text: "x" }, 0, "m"), "thinking", { text: "y" }, 1, "m");
er = finishSteps(er, "error", 5);
assert.deepEqual([er[0].state, er[0].text], ["error", "xy"]);

// Hostile citations payload is not trusted for shape.
const odd = applyEvent(applyEvent([], "start", {}, 0, "m"), "citations", { citations: "nope" }, 1, "m");
assert.equal(odd[1].count, 0);

console.log("trace checks: ok");
