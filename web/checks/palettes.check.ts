// Run: node --experimental-strip-types checks/palettes.check.ts
// A palette is one CSS file in src/palettes/. This lints the rules a file must follow and runs them
// over every real palette in the folder, so a new file that breaks the convention fails here, not on screen.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repairPalette } from "../src/lib/paletteRepair.ts";
import { contrast, lintPalette, parsePalette, REQUIRED_TOKENS } from "../src/lib/paletteLint.ts";

const block = (sel: string, over: Record<string, string> = {}) => {
  const base: Record<string, string> = Object.fromEntries(REQUIRED_TOKENS.map((t) => [t, "#777777"]));
  Object.assign(base, {
    background: "#ffffff", foreground: "#111111", surface: "#ffffff", "surface-foreground": "#111111",
    overlay: "#ffffff", "overlay-foreground": "#111111", "field-background": "#ffffff", "field-foreground": "#111111",
    accent: "#224488", "accent-foreground": "#ffffff", muted: "#555555", sidebar: "#f0f0f0", "sidebar-foreground": "#111111",
    link: "#224488",
  }, over);
  return `${sel} {\n${Object.entries(base).map(([k, v]) => `  --${k}: ${v};`).join("\n")}\n}\n`;
};
const good = (id: string) =>
  `/* @palette en="Test" ja="テスト" */\n${block(`html[data-palette="${id}"]`)}\n${block(`html[data-palette="${id}"].dark`, { background: "#111111", foreground: "#eeeeee", surface: "#111111", "surface-foreground": "#eeeeee", overlay: "#111111", "overlay-foreground": "#eeeeee", "field-background": "#111111", "field-foreground": "#eeeeee", sidebar: "#161616", "sidebar-foreground": "#eeeeee", muted: "#aaaaaa", accent: "#88aaee", "accent-foreground": "#001133", link: "#88aaee" })}`;

// contrast maths
assert.equal(Math.round(contrast("#000000", "#ffffff") * 10) / 10, 21);
assert.equal(contrast("#ffffff", "#ffffff"), 1);
assert.ok(contrast("#777", "#fff") < 4.5 && contrast("#767676", "#fff") >= 4.5);

// a good file: no errors, no warnings
let r = lintPalette("test", good("test"));
assert.deepEqual(r, { errors: [], warnings: [] });

// meta
const meta = parsePalette("test.css", good("test"));
assert.deepEqual(meta, { id: "test", label: { en: "Test", ja: "テスト" }, dot: "#224488" });
assert.equal(parsePalette("Test.css", good("test")), null, "id must be lower case");
assert.equal(parsePalette("clay.css", good("clay")), null, "clay is built in");
assert.equal(parsePalette("_template.css", good("_template")), null, "underscore files are templates");
assert.equal(parsePalette("a b.css", good("a b")), null);
assert.equal(parsePalette("x".repeat(30) + ".css", good("x".repeat(30))), null, "id is at most 24 characters");
// No header: the label falls back to the id.
assert.equal(parsePalette("sea.css", good("sea").replace(/\/\*.*?\*\/\n/, ""))?.label.en, "Sea");
// A label cannot carry markup.
assert.equal(parsePalette("sea.css", good("sea").replace('en="Test"', 'en="<b>x</b>"'))?.label.en, "Sea");

// errors
const bad = (raw: string) => lintPalette("test", raw).errors.join("\n");
assert.match(bad(good("test").replace(/--accent: #224488;/, "")), /missing --accent/);
assert.match(bad(good("test").replace("--link: #224488;", "--link: red;")), /not a hex colour/);
assert.match(bad(good("test").replace(/--muted:/, "--mutd:")), /unknown token --mutd/);
assert.match(bad(good("other")), /not scoped to this palette/);
assert.match(bad(good("test") + "\n:root { --accent: #fff; }"), /not scoped to this palette/);
assert.match(bad(good("test") + "\nbody { color: red; }"), /not scoped to this palette/);
assert.match(bad(good("test") + '\n@import url("x.css");'), /@import|at-rule/);
assert.match(bad(good("test").replace(/html\[data-palette="test"\]\.dark \{[\s\S]*$/, "")), /dark/);
assert.match(bad(good("test").replace('html[data-palette="test"] {', 'html[data-palette="test"] {\n  background: url(x);')), /only --/);

// security: only hex colours may reach the page. No free-form values (css escapes can hide url()), and a bad id is refused
assert.match(bad(good("test").replace("--link: #224488;", "--link: #224488;\n  --radius: u\\72l(https://x.example/a);")), /unknown token --radius/);
assert.match(bad(good("test").replace("--link: #224488;", "--link: #224488;\n  --surface-shadow: 0 0 1px red;")), /unknown token --surface-shadow/);
assert.match(lintPalette('a"] body{x', good('a"] body{x')).errors.join("\n"), /bad palette id/);
assert.match(lintPalette("Clay", good("Clay")).errors.join("\n"), /bad palette id/);

// contrast is a warning, not an error
r = lintPalette("test", good("test").replace("--foreground: #111111;", "--foreground: #eeeeee;"));
assert.deepEqual(r.errors, []);
assert.ok(r.warnings.some((w) => /foreground on background/.test(w)), r.warnings.join("\n"));

// every real palette in the folder
const dir = join(import.meta.dirname, "..", "src", "palettes");
const files = readdirSync(dir).filter((f) => f.endsWith(".css"));
assert.ok(files.includes("slate.css") && files.includes("moss.css") && files.includes("_template.css"));
for (const f of files) {
  const id = f.slice(0, -4);
  const raw = readFileSync(join(dir, f), "utf8");
  const res = lintPalette(id.replace(/^_/, ""), raw.replaceAll("YOUR-ID", id.replace(/^_/, "")));
  assert.deepEqual(res.errors, [], `${f}: ${res.errors.join("; ")}`);
  if (res.warnings.length) console.log(`note ${f}: ${res.warnings.join("; ")}`);
  if (!f.startsWith("_")) assert.ok(parsePalette(f, raw), `${f} is not a usable palette`);
}

// AI repair loop: the lint is the judge; the model is asked only while there are errors, at most 3 times
const broken = good("test").replace(/--accent: #224488;/, "").replace("--link: #224488;", "--link: red;");
let asked: string[][] = [];
let out = await repairPalette("test", good("test"), async () => assert.fail("must not ask for a clean file"));
assert.deepEqual(out, { css: good("test"), errors: [], warnings: [], tries: 0, fixed: false });
out = await repairPalette("test", broken, async (_css, errors) => (asked.push(errors), good("test")));
assert.equal(out.fixed, true);
assert.deepEqual([out.errors, out.tries], [[], 1]);
assert.ok(asked[0].some((e) => /missing --accent/.test(e)) && asked[0].some((e) => /not a hex colour/.test(e)));
let n = 0;
out = await repairPalette("test", broken, async () => (n++, broken));
assert.deepEqual([n, out.tries, out.fixed], [3, 3, false]);
assert.ok(out.errors.length > 0, "still reports what is wrong");
n = 0;
out = await repairPalette("test", broken, async () => (n++, n === 1 ? broken.replace("red", "#abcdef") : good("test")));
assert.deepEqual([n, out.fixed, out.errors], [2, true, []]);
await assert.rejects(repairPalette("test", broken, async () => { throw new Error("offline"); }), /offline/);
// a reply that fixes the colours but scopes to another id is still an error: the lint rejects it, never the model
out = await repairPalette("test", broken, async () => good("other"), 1);
assert.ok(!out.fixed && out.errors.some((e) => /not scoped/.test(e)));

console.log("palette checks: ok");
