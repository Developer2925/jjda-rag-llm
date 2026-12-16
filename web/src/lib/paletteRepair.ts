// Repair loop for a palette file. The model proposes, the lint decides: a reply is used only when lintPalette
// reports no errors, so nothing the model writes reaches the page unchecked.
import { lintPalette } from "./paletteLint.ts";

export type Ask = (css: string, errors: string[]) => Promise<string>;
export type Repair = { css: string; errors: string[]; warnings: string[]; tries: number; fixed: boolean };

/** Lint, and while there are errors ask the model for a corrected file (at most `maxTries` times). */
export async function repairPalette(id: string, css: string, ask: Ask, maxTries = 3): Promise<Repair> {
  let cur = css;
  let res = lintPalette(id, cur);
  let tries = 0;
  while (res.errors.length && tries < maxTries) {
    cur = await ask(cur, res.errors);
    tries++;
    res = lintPalette(id, cur);
  }
  return { css: cur, ...res, tries, fixed: tries > 0 && res.errors.length === 0 };
}
