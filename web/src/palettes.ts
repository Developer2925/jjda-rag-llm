/**
 * Colour palettes. "clay" is the default and lives in styles.css. Built-in palettes are CSS files in src/palettes/
 * (copy _template.css): found at build time, fetched only when chosen. Custom palettes are the user's own, saved by the
 * server (palettes/<id>.css) and listed after the built-in ones. Every custom file is linted before it is used, so a
 * stored file can never put anything but colours on the page. Rules are in lib/paletteLint.ts.
 */
import { listCustomPalettes } from "./api";
import { lintPalette, parsePalette, type PaletteMeta } from "./lib/paletteLint";

export type PaletteId = string;
export type Palette = PaletteMeta & { custom?: boolean; modified?: number };

const CLAY: Palette = { id: "clay", dot: "#c96442", label: { en: "Clay", ja: "クレイ" } };
const OWN = "!./palettes/_*.css"; // "_template.css" and any other file starting with "_" are not palettes

// Read as text for the picker (name and dot), loaded as a stylesheet only when chosen.
const sources = import.meta.glob(["./palettes/*.css", OWN], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sheets = import.meta.glob(["./palettes/*.css", OWN]) as Record<string, () => Promise<unknown>>;

/** Accent in light mode is the picker dot. A file that does not parse is left out rather than half-working. */
const BUILTIN: Palette[] = [
  CLAY,
  ...Object.entries(sources)
    .flatMap(([file, css]) => parsePalette(file, css) ?? [])
    .sort((a, b) => a.id.localeCompare(b.id)),
];
const isBuiltin = (id: string) => BUILTIN.some((p) => p.id === id);

const KEY = "jjda.palette";
const CACHE = "jjda.palette.css"; // {id, css} of the active custom palette, so the first paint has its colours
const PREVIEW = "jjda-palette-preview";
const CUSTOM = "jjda-palette-custom";

const custom = new Map<string, { meta: Palette; css: string }>();

/** The stored CSS of a saved palette, for showing and copying. */
export const customCss = (id: string): string | undefined => custom.get(id)?.css;

export const listPalettes = (): Palette[] => [
  ...BUILTIN,
  ...[...custom.values()].map((c) => c.meta).sort((a, b) => a.label.en.localeCompare(b.label.en)),
];

function style(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.append(el);
  }
  return el;
}

function cached(id: string): string | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? "null") as { id?: string; css?: string } | null;
    return c && c.id === id && typeof c.css === "string" ? c.css : null;
  } catch {
    return null;
  }
}

/** Put a custom palette's CSS on the page. Only CSS that passes the lint gets in. */
function installCustom(id: string, css: string): void {
  if (lintPalette(id, css).errors.length) throw new Error("palette has errors");
  style(CUSTOM).textContent = css;
  localStorage.setItem(CACHE, JSON.stringify({ id, css }));
}

const removeCustom = () => {
  document.getElementById(CUSTOM)?.remove();
  localStorage.removeItem(CACHE);
};

// The active custom palette is known from its cached copy, so it stays in the list and in use if the server cannot be reached.
(() => {
  const id = localStorage.getItem(KEY);
  const css = id && !isBuiltin(id) ? cached(id) : null;
  const meta = id && css && lintPalette(id, css).errors.length === 0 ? parsePalette(`${id}.css`, css) : null;
  if (id && css && meta) custom.set(id, { meta: { ...meta, custom: true }, css });
})();

export function readPalette(): PaletteId {
  const saved = localStorage.getItem(KEY);
  if (saved && isBuiltin(saved)) return saved;
  const css = saved ? cached(saved) : null;
  return saved && css && lintPalette(saved, css).errors.length === 0 ? saved : "clay";
}

/** The id last chosen, even if it is not usable yet (a saved palette whose list has not loaded). */
export const chosenPalette = (): string | null => localStorage.getItem(KEY);

/** Load the palette's stylesheet, then switch to it. Rejects (and changes nothing) if it cannot load. */
export async function applyPalette(id: PaletteId, persist = true): Promise<void> {
  if (isBuiltin(id)) {
    if (id !== "clay") await sheets[`./palettes/${id}.css`]();
    removeCustom();
  } else {
    const css = custom.get(id)?.css ?? cached(id);
    if (!css) throw new Error("unknown palette");
    installCustom(id, css);
  }
  endPreview(id);
  if (persist) localStorage.setItem(KEY, id); // not at boot: the stored choice may be a saved palette whose list has not loaded yet
}

/** Reload the user's saved palettes from the server. Keeps what it has if the server cannot be reached. */
export async function refreshCustom(): Promise<Palette[]> {
  try {
    const items = await listCustomPalettes();
    custom.clear();
    for (const { id, css, modified } of items) {
      if (isBuiltin(id) || lintPalette(id, css).errors.length) continue;
      const meta = parsePalette(`${id}.css`, css);
      if (meta) custom.set(id, { meta: { ...meta, custom: true, modified }, css });
    }
    const active = localStorage.getItem(KEY);
    const c = active ? custom.get(active) : undefined;
    if (c) installCustom(active!, c.css); // an edit saved elsewhere shows up
  } catch {
    /* offline or old server: the list stays as it was */
  }
  return listPalettes();
}

/** Try CSS that is not saved yet. Only CSS that passes the lint is injected; nothing is stored. */
export function previewPalette(id: string, css: string): void {
  if (lintPalette(id, css).errors.length) throw new Error("palette has errors");
  style(PREVIEW).textContent = css;
  document.documentElement.dataset.palette = id;
}

/** Remove a preview and go back to the saved palette (or to `to`). */
export function endPreview(to?: string): void {
  document.getElementById(PREVIEW)?.remove();
  const id = to ?? localStorage.getItem(KEY);
  if (id && id !== "clay" && (isBuiltin(id) || document.getElementById(CUSTOM))) document.documentElement.dataset.palette = id;
  else delete document.documentElement.dataset.palette;
}
