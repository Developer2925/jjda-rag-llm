// Repair loop for a palette file. The model proposes, the lint decides: a reply is used only when lintPalette
// reports no errors, so nothing the model writes reaches the page unchecked.
import { fromShadcn } from "./paletteConvert.ts";
import { polishContrast } from "./paletteContrast.ts";
import { lintPalette } from "./paletteLint.ts";

export type Ask = (css: string, errors: string[]) => Promise<string>;
export type Repair = { css: string; errors: string[]; warnings: string[]; tries: number; fixed: boolean; converted: boolean; adjusted: string[] };

/** Lint, and while there are errors ask the model for a corrected file (at most `maxTries` times). */
export async function repairPalette(id: string, css: string, ask: Ask, maxTries = 3): Promise<Repair> {
  // A shadcn/ui token set is converted by rules first; the model only sees what is still wrong.
  const conv = fromShadcn(css, id);
  let cur = conv ?? css;
  let res = lintPalette(id, cur);
  let tries = 0;
  while (res.errors.length && tries < maxTries) {
    cur = await ask(cur, res.errors);
    tries++;
    res = lintPalette(id, cur);
  }
  // A valid file then gets its faint text colours nudged by rule; the changes are listed for the user.
  let adjusted: string[] = [];
  if (!res.errors.length) {
    const p = polishContrast(id, cur);
    if (p.changes.length) {
      cur = p.css;
      adjusted = p.changes;
      res = lintPalette(id, cur);
    }
  }
  return { css: cur, ...res, adjusted, tries, fixed: tries > 0 && res.errors.length === 0, converted: conv !== null };
}
