// Convert a shadcn/ui token set (:root + .dark) into this app's palette, by rules. The names look alike but the meaning
// differs (shadcn --muted is a background, ours is text; shadcn --accent is a hover tint, ours is the button colour),
// and a small model gets that backwards, so this is not left to the model.
import { contrast } from "./paletteLint.ts";

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function decls(css: string, selector: RegExp): Map<string, string> | null {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test(m[1].trim())) continue;
    const out = new Map<string, string>();
    for (const d of m[2].split(";")) {
      const i = d.indexOf(":");
      if (i > 0 && d.trim().startsWith("--")) out.set(d.slice(0, i).trim().slice(2), d.slice(i + 1).trim());
    }
    return out;
  }
  return null;
}

export const full = (h: string) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h).toLowerCase();
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [full(a), full(b)];
  const ch = [1, 3, 5].map((i) => Math.round(parseInt(x.slice(i, i + 2), 16) * (1 - t) + parseInt(y.slice(i, i + 2), 16) * t));
  return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("");
}
/** Move `fg` away from `bg` (toward black on a light page, white on a dark one) until it reads at `min`:1. */
export function ensure(fg: string, bg: string, min: number): string {
  const dark = contrast(bg, "#000000") < contrast(bg, "#ffffff");
  let out = full(fg);
  for (let i = 1; i <= 10 && contrast(out, bg) < min; i++) out = mix(fg, dark ? "#ffffff" : "#000000", i / 10);
  return out;
}

const STATUS = {
  light: { success: "#2f6b3c", warning: "#8a5d00" },
  dark: { success: "#86b58f", warning: "#d9a441" },
};

export function block(sel: string, mode: "light" | "dark", t: Map<string, string>): string | null {
  const need = ["background", "foreground", "card", "primary", "primary-foreground", "muted-foreground"];
  const get = (k: string) => {
    const v = t.get(k);
    return v && HEX.test(v) ? full(v) : null;
  };
  if (need.some((k) => !get(k))) return null;
  const bg = get("background")!, fg = get("foreground")!, card = get("card")!, primary = get("primary")!;
  const muted = ensure(get("muted-foreground")!, bg, 3);
  const border = get("border") ?? mix(bg, fg, 0.15);
  const tokens: [string, string][] = [
    ["background", bg], ["foreground", fg],
    ["surface", card], ["surface-foreground", get("card-foreground") ?? fg],
    ["surface-secondary", mix(bg, card, 0.5)], ["surface-tertiary", get("muted") ?? mix(bg, fg, 0.1)],
    ["overlay", get("popover") ?? card], ["overlay-foreground", get("popover-foreground") ?? fg],
    ["accent", primary], ["accent-foreground", get("primary-foreground")!],
    ["default", get("secondary") ?? mix(bg, fg, 0.08)], ["default-foreground", get("secondary-foreground") ?? fg],
    ["muted", muted],
    ["field-background", card], ["field-foreground", fg], ["field-placeholder", muted],
    ["field-border", mix(border, fg, 0.35)],
    ["border", border], ["separator", border],
    ["focus", get("ring") ?? primary], ["link", primary],
    ["success", STATUS[mode].success], ["warning", STATUS[mode].warning],
    ["danger", ensure(get("destructive") ?? (mode === "light" ? "#b91c1c" : "#ef4444"), bg, 3)],
    ["sidebar", get("sidebar") ?? card], ["sidebar-foreground", get("sidebar-foreground") ?? fg],
    ["accent-soft", get("accent") ?? mix(bg, primary, 0.12)],
  ];
  return `${sel} {\n${tokens.map(([k, v]) => `  --${k}: ${v};`).join("\n")}\n}`;
}

/** The palette CSS for `id`, or null when the input is not a complete shadcn token set (then the model is asked). */
export function fromShadcn(css: string, id: string): string | null {
  const light = decls(css, /^:root$/), dark = decls(css, /^\.dark$/);
  if (!light || !dark || !light.has("primary") || !light.has("card")) return null;
  const l = block(`html[data-palette="${id}"]`, "light", light);
  const d = block(`html[data-palette="${id}"].dark`, "dark", dark);
  return l && d ? `/* Converted from shadcn/ui tokens. Check the colours, then add an @palette name line. */\n${l}\n\n${d}\n` : null;
}
