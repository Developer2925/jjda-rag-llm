// Rules for a drop-in palette file (src/palettes/<id>.css) and what the picker reads from it.
// Pure functions: the app uses parsePalette; checks/palettes.check.ts uses lintPalette on every file.

/** Every token a palette sets, in light and in dark. A missing one would show the default palette's colour. */
export const REQUIRED_TOKENS = [
  "background", "foreground", "surface", "surface-foreground", "surface-secondary", "surface-tertiary",
  "overlay", "overlay-foreground", "accent", "accent-foreground", "default", "default-foreground", "muted",
  "field-background", "field-foreground", "field-placeholder", "field-border", "border", "separator",
  "focus", "link", "success", "warning", "danger", "sidebar", "sidebar-foreground", "accent-soft",
] as const;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;

export type PaletteMeta = { id: string; label: { en: string; ja: string }; dot: string };

type Block = { selector: string; decls: Map<string, string>; bad: string[] };

function parseBlocks(raw: string): { blocks: Block[]; clean: string } {
  const clean = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: Block[] = [];
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    const bad: string[] = [];
    for (const part of m[2].split(";")) {
      const d = part.trim();
      if (!d) continue;
      const i = d.indexOf(":");
      const name = i < 0 ? d : d.slice(0, i).trim();
      if (i < 0 || !name.startsWith("--")) bad.push(d);
      else decls.set(name.slice(2), d.slice(i + 1).trim());
    }
    blocks.push({ selector: m[1].trim().replace(/\s+/g, " "), decls, bad });
  }
  return { blocks, clean };
}

export const light = (id: string) => `html[data-palette="${id}"]`;
export const dark = (id: string) => `html[data-palette="${id}"].dark`;

function lum(hex: string): number {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const ch = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** WCAG contrast ratio of two hex colours (alpha ignored). */
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export const PAIRS: [string, string, number][] = [
  ["foreground", "background", 4.5],
  ["surface-foreground", "surface", 4.5],
  ["overlay-foreground", "overlay", 4.5],
  ["field-foreground", "field-background", 4.5],
  ["accent-foreground", "accent", 4.5],
  ["sidebar-foreground", "sidebar", 4.5],
  ["link", "background", 4.5],
  ["muted", "background", 3],
  ["field-placeholder", "field-background", 3],
  ["success", "background", 3],
  ["warning", "background", 3],
  ["danger", "background", 3],
];

/** [hue 0-360, saturation 0-1] of a hex colour. */
function hueSat(hex: string): [number, number] {
  let h = hex.slice(1, 7);
  if (hex.length === 4) h = [...hex.slice(1)].map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return [0, 0];
  const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, d / (1 - Math.abs(max + min - 1))];
}
// Status colours must look like their name; a neutral or wrong-hue one (a model renaming shadcn tokens) is a meaning error.
const LOOKS: [string, string, (h: number) => boolean][] = [
  ["success", "green", (h) => h >= 70 && h <= 175],
  ["warning", "amber", (h) => h >= 20 && h <= 65],
  ["danger", "red", (h) => h <= 20 || h >= 335],
];

/** errors: the file will not work as a palette. warnings: it works but some text is hard to read. */
export function lintPalette(id: string, raw: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!ID.test(id) || id === "clay") errors.push(`bad palette id "${id.slice(0, 30)}"`);
  const { blocks, clean } = parseBlocks(raw);
  for (const at of new Set(clean.match(/@[a-z-]+/gi) ?? [])) errors.push(`at-rule ${at} is not allowed in a palette`);

  const want = new Map([[light(id), "light"], [dark(id), "dark"]]);
  const seen = new Map<string, Block>();
  for (const b of blocks) {
    if (!want.has(b.selector)) {
      errors.push(`selector "${b.selector}" is not scoped to this palette (use ${light(id)} and ${dark(id)})`);
      continue;
    }
    seen.set(want.get(b.selector)!, b);
  }
  for (const mode of ["light", "dark"]) {
    const b = seen.get(mode);
    if (!b) {
      errors.push(`missing ${mode} block (${mode === "dark" ? dark(id) : light(id)})`);
      continue;
    }
    for (const d of b.bad) errors.push(`${mode}: only --tokens are allowed, found "${d}"`);
    for (const [name, value] of b.decls) {
      const known = (REQUIRED_TOKENS as readonly string[]).includes(name);
      // Hex only, for every token: nothing else can carry url(), an escape or a script into the page.
      if (!known) errors.push(`${mode}: unknown token --${name}`);
      else if (!HEX.test(value)) errors.push(`${mode}: --${name} is not a hex colour ("${value}"); write it as #rrggbb`);
    }
    for (const t of REQUIRED_TOKENS) if (!b.decls.has(t)) errors.push(`${mode}: missing --${t}`);
    for (const [fg, bg, min] of PAIRS) {
      const [a, c] = [b.decls.get(fg), b.decls.get(bg)];
      if (a && c && HEX.test(a) && HEX.test(c)) {
        const ratio = contrast(a, c);
        if (ratio < min) warnings.push(`${mode}: ${fg} on ${bg} is ${ratio.toFixed(1)}:1 (aim for ${min}:1)`);
      }
    }
    const [acc, bgc] = [b.decls.get("accent"), b.decls.get("background")];
    if (acc && bgc && HEX.test(acc) && HEX.test(bgc) && contrast(acc, bgc) < 1.5)
      warnings.push(`${mode}: accent barely differs from background, so buttons and highlights would disappear`);
    for (const [name, word, ok] of LOOKS) {
      const v = b.decls.get(name);
      if (!v || !HEX.test(v)) continue;
      const [hue, sat] = hueSat(v);
      if (sat < 0.2 || !ok(hue)) warnings.push(`${mode}: ${name} should look ${word} (it is ${v})`);
    }
  }
  return { errors, warnings };
}

/** What the picker needs from a palette file, or null if the file is not a usable palette. */
export function parsePalette(file: string, raw: string): PaletteMeta | null {
  const id = file.replace(/^.*\//, "").replace(/\.css$/, "");
  if (!ID.test(id) || id === "clay") return null;
  const { blocks } = parseBlocks(raw);
  const accent = blocks.find((b) => b.selector === light(id))?.decls.get("accent");
  if (!accent || !HEX.test(accent)) return null;
  const head = raw.match(/@palette\s+en="([^"<>]{1,30})"(?:\s+ja="([^"<>]{1,30})")?/);
  const en = head?.[1].trim() || id.charAt(0).toUpperCase() + id.slice(1);
  return { id, label: { en, ja: head?.[2]?.trim() || en }, dot: accent };
}
