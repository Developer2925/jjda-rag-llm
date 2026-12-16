// Run (also: --convert prints the rule-based shadcn conversion, or nothing): node --experimental-strip-types checks/lint-palette-cli.ts <id> <file.css>  -> {"errors":[],"warnings":[]}
import { readFileSync } from "node:fs";
import { polishContrast } from "../src/lib/paletteContrast.ts";
import { fromShadcn } from "../src/lib/paletteConvert.ts";
import { lintPalette } from "../src/lib/paletteLint.ts";
const css = readFileSync(process.argv[3], "utf8");
if (process.argv[4] === "--convert") process.stdout.write(fromShadcn(css, process.argv[2]) ?? "");
else if (process.argv[4] === "--polish") process.stdout.write(polishContrast(process.argv[2], css).css);
else console.log(JSON.stringify(lintPalette(process.argv[2], css)));
