// Run: node --experimental-strip-types checks/autocompact.check.ts
// When a chat compacts itself: at pct percent of the model's window, never when off or unmeasured.
import assert from "node:assert/strict";
import { autoCompactDue } from "../src/lib/autoCompact.ts";

assert.equal(autoCompactDue(4096, 8192, 50), true, "exactly 50% counts");
assert.equal(autoCompactDue(4095, 8192, 50), false, "one token under does not");
assert.equal(autoCompactDue(6554, 8192, 80), true);
assert.equal(autoCompactDue(6553, 8192, 80), false);
assert.equal(autoCompactDue(100, 8192, 0), false, "0 is off");
assert.equal(autoCompactDue(8000, 8192, -5), false);
assert.equal(autoCompactDue(null, 8192, 50), false, "not measured yet");
assert.equal(autoCompactDue(5000, 0, 50), false, "no window known");
assert.equal(autoCompactDue(16384, 32768, 50), true, "the window is the model's own");
assert.equal(autoCompactDue(16383, 32768, 50), false);
assert.equal(autoCompactDue(8192, 16384, 50), true);
assert.equal(autoCompactDue(8192, 8192, 95), true, "a full window is over any threshold");
console.log("autocompact checks: ok");
