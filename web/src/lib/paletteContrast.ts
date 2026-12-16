// Nudge low-contrast text tokens until they pass the lint's contrast pairs. Contrast is maths, so this is done by
// rule rather than asked of the model; every change is returned so the user sees what moved.
import { ensure, full } from "./paletteConvert.ts";
import { dark, light, PAIRS } from "./paletteLint.ts";

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const re = (s: string) => s.replace(/[.*+?^${}()[\]|\\"]/g, "\\$&");

export function polishContrast(id: string, css: string): { css: string; changes: string[] } {
  const changes: string[] = [];
  let out = css;
  for (const [mode, sel] of [["light", light(id)], ["dark", dark(id)]] as const) {
    const m = new RegExp(`(${re(sel)}\\s*\\{)([^{}]*)(\\})`).exec(out);
    if (!m) continue;
    let body = m[2];
    const get = (t: string) => new RegExp(`--${t}:\\s*(#[0-9a-fA-F]+)\\s*;`).exec(body)?.[1];
    for (const [fg, bg, min] of PAIRS) {
      const [f, b] = [get(fg), get(bg)];
      if (!f || !b || !HEX.test(f) || !HEX.test(b)) continue;
      const fixed = ensure(f, b, min);
      if (full(fixed) === full(f)) continue;
      body = body.replace(new RegExp(`(--${fg}:\\s*)#[0-9a-fA-F]+(\\s*;)`), `$1${fixed}$2`);
      changes.push(`${mode}: ${fg} ${full(f)} -> ${fixed} (was too faint on ${bg})`);
    }
    out = out.slice(0, m.index) + m[1] + body + m[3] + out.slice(m.index + m[0].length);
  }
  return { css: out, changes };
}
