/**
 * Colour palettes. "clay" is the default and lives in styles.css. The others are separate CSS
 * files, fetched only when chosen, so choosing one really waits for it to load.
 */
export type PaletteId = "clay" | "slate" | "moss";

/** Accent in light mode, shown as the dot in the picker. */
export const PALETTES: { id: PaletteId; dot: string }[] = [
  { id: "clay", dot: "#c96442" },
  { id: "slate", dot: "#3b6ea5" },
  { id: "moss", dot: "#3f7a5a" },
];

const KEY = "jjda.palette";
const files: Record<Exclude<PaletteId, "clay">, () => Promise<unknown>> = {
  slate: () => import("./palettes/slate.css"),
  moss: () => import("./palettes/moss.css"),
};

export function readPalette(): PaletteId {
  const saved = localStorage.getItem(KEY);
  return saved === "slate" || saved === "moss" ? saved : "clay";
}

/** Load the palette's stylesheet, then switch to it. Rejects (and changes nothing) if it cannot load. */
export async function applyPalette(id: PaletteId): Promise<void> {
  if (id !== "clay") await files[id]();
  if (id === "clay") delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = id;
  localStorage.setItem(KEY, id);
}
