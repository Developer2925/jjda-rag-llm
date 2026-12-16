import assert from "node:assert/strict";
import { formatRoute, parseRoute, SETTINGS_SECTIONS } from "../src/route.ts";

const ID = "76d31236-e56f-4c75-b3dc-b99edcde3fa2";

// Every settings section survives format -> parse.
for (const section of SETTINGS_SECTIONS) {
  const hash = formatRoute({ view: "settings", sessionId: null, section });
  assert.equal(parseRoute(hash).view, "settings");
  assert.equal(parseRoute(hash).section ?? "general", section);
}
// General keeps the short form, and the old plain hash still works.
assert.equal(formatRoute({ view: "settings", sessionId: null, section: "general" }), "#/settings");
assert.equal(formatRoute({ view: "settings", sessionId: null }), "#/settings");
assert.deepEqual(parseRoute("#/settings"), { view: "settings", sessionId: null });
assert.equal(formatRoute({ view: "settings", sessionId: null, section: "models" }), "#/settings/models");
// Unknown section -> general settings, not a different screen.
assert.equal(parseRoute("#/settings/nope").view, "settings");
assert.equal(parseRoute("#/settings/nope").section, "general");
assert.equal(parseRoute("#/settings/models/extra").section, "models");
// Other routes unchanged.
assert.deepEqual(parseRoute("#/chat/" + ID), { view: "chat", sessionId: ID });
assert.equal(parseRoute("#/skills").view, "skills");
assert.equal(parseRoute("#/skills/x").view, "chat");
assert.equal(formatRoute({ view: "chat", sessionId: null }), "#/");
console.log("route check ok");
