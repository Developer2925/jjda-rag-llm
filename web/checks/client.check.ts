// Run: node --experimental-strip-types checks/client.check.ts
// The highlighter has a cubic case (css + a long run of spaces). The client must never wait on it.
import assert from "node:assert/strict";
import { createHighlightClient } from "../src/lib/highlightClient.ts";

type Msg = { id: number; code: string; fence: string };
/** A fake worker: answers "ok" requests at once, never answers "hang" ones, like the real stuck tokenizer. */
function fakeSpawn() {
  const made: { terminated: boolean; blocked: boolean; sent: Msg[] }[] = [];
  const spawn = () => {
    const rec = { terminated: false, blocked: false, sent: [] as Msg[] };
    made.push(rec);
    const w = {
      onmessage: null as null | ((e: { data: { id: number; lines: unknown } }) => void),
      postMessage(m: Msg) {
        rec.sent.push(m);
        if (m.code.startsWith("hang")) rec.blocked = true; // one thread: stuck on this, answers nothing after it
        if (!rec.blocked) queueMicrotask(() => !rec.terminated && w.onmessage?.({ data: { id: m.id, lines: [[{ text: m.code }]] } }));
      },
      terminate() { rec.terminated = true; },
    };
    return w;
  };
  return { spawn, made };
}

const f = fakeSpawn();
const c = createHighlightClient({ spawn: f.spawn, budgetMs: 40, limit: 100 });

// 1. normal request answered by the worker
assert.deepEqual(await c.highlight("ok", "py"), [[{ text: "ok" }]]);

// 2. a request over the size limit never reaches the worker
assert.equal(await c.highlight("x".repeat(101), "py"), null);
assert.equal(f.made[0].sent.length, 1);

// 3. a stuck request: answered null within the budget, the worker is killed, a fresh one is used next
const t = Date.now();
assert.equal(await c.highlight("hang", "css"), null);
assert.ok(Date.now() - t < 500);
assert.equal(f.made[0].terminated, true);
assert.equal(c.fileName("python"), "code.py");
assert.equal(c.fileName("nope"), "code.txt");
assert.equal(c.isDiff("patch"), true);
assert.deepEqual(await c.highlight("ok2", "py"), [[{ text: "ok2" }]]);
assert.equal(f.made.length, 2);

// 4. the same stuck input is not sent again
const before = f.made[1].sent.length;
assert.equal(await c.highlight("hang", "css"), null);
assert.equal(f.made[1].sent.length, before);

// 5. a request queued behind the stuck one is retried on the new worker, not dropped
const [a, b] = await Promise.all([c.highlight("hang2", "css"), c.highlight("ok3", "py")]);
assert.equal(a, null);
assert.deepEqual(b, [[{ text: "ok3" }]]);

console.log("client checks: ok");
