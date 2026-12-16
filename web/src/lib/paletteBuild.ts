// Build a full palette from a few picked colours per theme (what the colour-picker editor edits). The other tokens are
// derived by the same rules as the shadcn converter, and faint text is nudged until it passes the lint's contrast pairs.
import { block, full } from "./paletteConvert.ts";
import { polishContrast } from "./paletteContrast.ts";
import { dark, light } from "./paletteLint.ts";

export const PICK_KEYS = ["background", "foreground", "surface", "accent", "accentText", "muted", "border", "danger"] as const;
export type PickKey = (typeof PICK_KEYS)[number];
export type Picks = Record<PickKey, string>;
export type PaletteInput = { light: Picks; dark: Picks };

/** The default palette's own colours (styles.css), the starting point for a new palette. */
export const CLAY_PICKS: PaletteInput = {
  light: { background: "#faf9f5", foreground: "#3d3929", surface: "#ffffff", accent: "#c96442", accentText: "#ffffff", muted: "#83827d", border: "#dad9d4", danger: "#9f2f2d" },
  dark: { background: "#262624", foreground: "#c3c0b6", surface: "#30302e", accent: "#d97757", accentText: "#ffffff", muted: "#b7b5a9", border: "#3e3e38", danger: "#f0a19c" },
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
// our token for each pick (picksFromCss) and the shadcn name the converter's block() reads (buildPalette)
const TOKEN: Record<PickKey, string> = { background: "background", foreground: "foreground", surface: "surface", accent: "accent", accentText: "accent-foreground", muted: "muted", border: "border", danger: "danger" };
const SHADCN: Record<PickKey, string> = { background: "background", foreground: "foreground", surface: "card", accent: "primary", accentText: "primary-foreground", muted: "muted-foreground", border: "border", danger: "destructive" };

const cleanLabel = (s: string) => s.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 30);

function side(sel: string, mode: "light" | "dark", p: Picks): string {
  const m = new Map<string, string>();
  for (const k of PICK_KEYS) {
    if (!HEX.test(p[k])) throw new Error(`${mode} ${k} is not a hex colour`);
    m.set(SHADCN[k], full(p[k]));
  }
  return block(sel, mode, m)!;
}

export function buildPalette(id: string, label: { en: string; ja: string }, input: PaletteInput): string {
  const en = cleanLabel(label.en) || id.charAt(0).toUpperCase() + id.slice(1);
  const ja = cleanLabel(label.ja) || en;
  const css = `/* @palette en="${en}" ja="${ja}" */\n${side(light(id), "light", input.light)}\n\n${side(dark(id), "dark", input.dark)}\n`;
  return polishContrast(id, css).css;
}

/** The picked colours of a palette file (for the editor to start from), or null if a block is missing. */
export function picksFromCss(id: string, css: string): PaletteInput | null {
  const out: Partial<Record<"light" | "dark", Picks>> = {};
  for (const [mode, sel] of [["light", light(id)], ["dark", dark(id)]] as const) {
    const at = css.indexOf(sel + " {");
    if (at < 0) return null;
    const body = css.slice(at, css.indexOf("}", at));
    const p: Partial<Picks> = {};
    for (const k of PICK_KEYS) {
      const v = new RegExp(`--${TOKEN[k]}:\\s*(#[0-9a-fA-F]+)\\s*;`).exec(body)?.[1];
      if (!v || !HEX.test(v)) return null;
      p[k] = full(v);
    }
    out[mode] = p as Picks;
  }
  return { light: out.light!, dark: out.dark! };
}
