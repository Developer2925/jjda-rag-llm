/**
 * Colour palettes. "clay" is the default and lives in styles.css. Every other palette is one CSS file in
 * src/palettes/ (copy _template.css): it is found at build time, listed in Settings, and fetched only when
 * chosen, so choosing one really waits for it to load. Rules and checks are in lib/paletteLint.ts.
 */
import { lintPalette, parsePalette, type PaletteMeta } from "./lib/paletteLint";

export type PaletteId = string;
export type Palette = PaletteMeta;

const CLAY: Palette = { id: "clay", dot: "#c96442", label: { en: "Clay", ja: "クレイ" } };
const OWN = "!./palettes/_*.css"; // "_template.css" and any other file starting with "_" are not palettes

// Read as text for the picker (name and dot), loaded as a stylesheet only when chosen.
const sources = import.meta.glob(["./palettes/*.css", OWN], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sheets = import.meta.glob(["./palettes/*.css", OWN]) as Record<string, () => Promise<unknown>>;

/** Accent in light mode is the picker dot. A file that does not parse is left out rather than half-working. */
export const PALETTES: Palette[] = [
  CLAY,
  ...Object.entries(sources)
    .flatMap(([file, css]) => parsePalette(file, css) ?? [])
    .sort((a, b) => a.id.localeCompare(b.id)),
];

const KEY = "jjda.palette";
const PREVIEW = "jjda-palette-preview";

export function readPalette(): PaletteId {
  const saved = localStorage.getItem(KEY);
  return PALETTES.some((p) => p.id === saved) ? (saved as PaletteId) : "clay";
}

/** Load the palette's stylesheet, then switch to it. Rejects (and changes nothing) if it cannot load. */
export async function applyPalette(id: PaletteId): Promise<void> {
  if (!PALETTES.some((p) => p.id === id)) throw new Error("unknown palette");
  if (id !== "clay") await sheets[`./palettes/${id}.css`]();
  endPreview();
  if (id === "clay") delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = id;
  localStorage.setItem(KEY, id);
}

/** Try CSS that is not a file yet. Only CSS that passes the lint is injected; nothing is saved. */
export function previewPalette(id: string, css: string): void {
  if (lintPalette(id, css).errors.length) throw new Error("palette has errors");
  let el = document.getElementById(PREVIEW);
  if (!el) {
    el = document.createElement("style");
    el.id = PREVIEW;
    document.head.append(el);
  }
  el.textContent = css;
  document.documentElement.dataset.palette = id;
}

/** Remove a preview and go back to the saved palette. */
export function endPreview(): void {
  document.getElementById(PREVIEW)?.remove();
  const saved = localStorage.getItem(KEY);
  if (saved && saved !== "clay" && PALETTES.some((p) => p.id === saved)) document.documentElement.dataset.palette = saved;
  else delete document.documentElement.dataset.palette;
}
