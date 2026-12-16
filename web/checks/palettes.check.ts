// Run: node --experimental-strip-types checks/palettes.check.ts
// A palette is one CSS file in src/palettes/. This lints the rules a file must follow and runs them
// over every real palette in the folder, so a new file that breaks the convention fails here, not on screen.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildPalette, CLAY_PICKS, picksFromCss, PICK_KEYS } from "../src/lib/paletteBuild.ts";
import { pickKept } from "../src/lib/paletteKeep.ts";
import { polishContrast } from "../src/lib/paletteContrast.ts";
import { fromShadcn } from "../src/lib/paletteConvert.ts";
import { repairPalette } from "../src/lib/paletteRepair.ts";
import { contrast, lintPalette, parsePalette, REQUIRED_TOKENS } from "../src/lib/paletteLint.ts";

const block = (sel: string, over: Record<string, string> = {}) => {
  const base: Record<string, string> = Object.fromEntries(REQUIRED_TOKENS.map((t) => [t, "#777777"]));
  Object.assign(base, {
    background: "#ffffff", foreground: "#111111", surface: "#ffffff", "surface-foreground": "#111111",
    overlay: "#ffffff", "overlay-foreground": "#111111", "field-background": "#ffffff", "field-foreground": "#111111",
    accent: "#224488", "accent-foreground": "#ffffff", muted: "#555555", sidebar: "#f0f0f0", "sidebar-foreground": "#111111",
    link: "#224488", success: "#2f6b3c", warning: "#8a5d00", danger: "#b91c1c",
  }, over);
  return `${sel} {\n${Object.entries(base).map(([k, v]) => `  --${k}: ${v};`).join("\n")}\n}\n`;
};
const good = (id: string) =>
  `/* @palette en="Test" ja="テスト" */\n${block(`html[data-palette="${id}"]`)}\n${block(`html[data-palette="${id}"].dark`, { background: "#111111", foreground: "#eeeeee", surface: "#111111", "surface-foreground": "#eeeeee", overlay: "#111111", "overlay-foreground": "#eeeeee", "field-background": "#111111", "field-foreground": "#eeeeee", sidebar: "#161616", "sidebar-foreground": "#eeeeee", muted: "#aaaaaa", accent: "#88aaee", "accent-foreground": "#001133", link: "#88aaee", success: "#86b58f", warning: "#d9a441", danger: "#ef4444" })}`;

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

// meaning checks (warnings): the shadcn mix-ups a model makes when it renames tokens
const warn = (raw: string) => lintPalette("test", raw).warnings.join("\n");
assert.match(warn(good("test").replace("--accent: #224488;", "--accent: #fefefe;")), /accent .*barely differs from background/);
assert.match(warn(good("test").replace(/--muted: #555555;/, "--muted: #eeeeee;")), /muted on background/);
assert.match(warn(good("test").replace("--field-placeholder: #777777;", "--field-placeholder: #fafafa;")), /field-placeholder on field-background/);
assert.match(warn(good("test").replace("--success: #2f6b3c;", "--success: #1e1e1e;")), /success .*should look green/);
assert.match(warn(good("test").replace("--danger: #b91c1c;", "--danger: #4488ff;")), /danger .*should look red/);
assert.match(warn(good("test").replace("--warning: #8a5d00;", "--warning: #2244aa;")), /warning .*should look amber/);
assert.equal(warn(good("test")).match(/should look|barely/g)?.length ?? 0, 0);

// every real palette in the folder
const dir = join(import.meta.dirname, "..", "src", "palettes");
const files = readdirSync(dir).filter((f) => f.endsWith(".css"));
assert.ok(files.includes("moss.css") && files.includes("_template.css") && !files.includes("slate.css"), "built-ins are Clay (styles.css) and Moss; every other palette is saved by the user");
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
assert.deepEqual(out, { css: good("test"), errors: [], warnings: [], tries: 0, fixed: false, converted: false, adjusted: [] });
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

// shadcn/ui token sets are converted by rules, not by the model: the model got muted/accent backwards
const shadcn = readFileSync(join(import.meta.dirname, "fixtures", "shadcn-graphite.css"), "utf8");
const conv = fromShadcn(shadcn, "test");
assert.ok(conv, "shadcn input is recognised");
const cres = lintPalette("test", conv!);
assert.deepEqual(cres.errors, []);
assert.deepEqual(cres.warnings, [], cres.warnings.join("; "));
const part = (mode: "light" | "dark") => conv!.split("\n\n")[mode === "light" ? 0 : 1];
const val = (mode: "light" | "dark", token: string) => new RegExp(`--${token}: (#[0-9a-f]+);`).exec(part(mode))?.[1];
assert.equal(val("light", "muted"), "#5e5a52");        // muted-foreground, because our --muted is text
assert.equal(val("light", "accent"), "#2e2e2e");       // primary, because our --accent is the button colour
assert.equal(val("light", "accent-foreground"), "#e6e4d7");
assert.equal(val("light", "surface"), "#f4efe4");      // card
assert.equal(val("dark", "muted"), "#8e8a83");
assert.equal(val("dark", "accent"), "#d1cfc0");
assert.equal(fromShadcn(good("test"), "test"), null, "our own format is not converted");
assert.equal(fromShadcn("a { b: c }", "test"), null);
assert.equal(fromShadcn(shadcn.replace(/\.dark \{/, ".night {"), "test"), null, "no dark block: leave it to the model");
let called = 0;
out = await repairPalette("test", shadcn, async () => (called++, ""));
assert.deepEqual([called, out.converted, out.errors, out.tries], [0, true, [], 0]);
assert.ok(!(await repairPalette("test", good("test"), async () => "")).converted);

// readability polish: contrast is maths, so low-contrast tokens are nudged by rule and every change is reported
const weak = good("test").replace(/--muted: #555555;/, "--muted: #eeeeee;").replace("--accent-foreground: #ffffff;", "--accent-foreground: #4466aa;");
const pol = polishContrast("test", weak);
assert.deepEqual(lintPalette("test", pol.css).warnings.filter((w) => /on background|on accent/.test(w)), []);
assert.ok(pol.changes.length >= 2 && pol.changes.some((c) => /muted/.test(c)) && pol.changes.some((c) => /accent-foreground/.test(c)), pol.changes.join("; "));
assert.equal(lintPalette("test", pol.css).errors.length, 0);
assert.deepEqual(polishContrast("test", pol.css).changes, [], "idempotent");
assert.deepEqual(polishContrast("test", good("test")), { css: good("test"), changes: [] }, "a readable palette is left alone");
out = await repairPalette("test", weak, async () => assert.fail("valid file: no model call"));
assert.ok(out.adjusted.length >= 2 && out.errors.length === 0 && out.css !== weak);

// builder: a handful of picked colours per theme becomes a full, lint-clean palette
const picks = {
  light: { background: "#f2efe6", foreground: "#222222", surface: "#fbf9f3", accent: "#3a5f4b", accentText: "#ffffff", muted: "#6b6b63", border: "#d9d5c8", danger: "#b3261e" },
  dark: { background: "#161816", foreground: "#e6e4dc", surface: "#1f221f", accent: "#8fc4a3", accentText: "#10241a", muted: "#9a9a90", border: "#2f332f", danger: "#f2877f" },
};
const built = buildPalette("moss2", { en: "Moss Two", ja: "モス2" }, picks);
assert.deepEqual(lintPalette("moss2", built), { errors: [], warnings: [] });
assert.deepEqual(parsePalette("moss2.css", built), { id: "moss2", label: { en: "Moss Two", ja: "モス2" }, dot: "#3a5f4b" });
assert.deepEqual(picksFromCss("moss2", built), picks);
// bad picks are repaired by rule (faint muted text, accent text that cannot be read) and the result is still valid
const faint = buildPalette("faint", { en: "F", ja: "F" }, { ...picks, light: { ...picks.light, muted: "#f0ede4", accentText: "#4a7560" } });
assert.equal(lintPalette("faint", faint).errors.length, 0);
assert.deepEqual(lintPalette("faint", faint).warnings.filter((w) => /on background|on accent/.test(w)), []);
// the label cannot break out of the header comment or the quotes
const evil = buildPalette("evil", { en: 'x" */ body{display:none} /*<b>', ja: "" }, picks);
assert.equal(lintPalette("evil", evil).errors.length, 0);
assert.ok(!/body\{/.test(evil) && parsePalette("evil.css", evil)!.label.en.length <= 30);
assert.deepEqual(Object.keys(picks.light).sort(), [...PICK_KEYS].sort());
assert.equal(lintPalette("t", buildPalette("t", { en: "T", ja: "T" }, CLAY_PICKS)).errors.length, 0, "clay's own picks build a valid palette");
assert.throws(() => buildPalette("t", { en: "T", ja: "T" }, { ...picks, light: { ...picks.light, accent: "red" } }), /hex/);

// "Delete all except one" keeps the palette in use, else the newest; nothing to keep when none are saved
const saved = [{ id: "a", modified: 100 }, { id: "b", modified: 300 }, { id: "c", modified: 200 }];
assert.equal(pickKept(saved, "a"), "a");
assert.equal(pickKept(saved, "clay"), "b");
assert.equal(pickKept([{ id: "x" }, { id: "y" }], "clay"), "x");
assert.equal(pickKept([], "clay"), undefined);

console.log("palette checks: ok");
