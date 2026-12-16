import { createHighlighter } from "@tanstack/highlight/core";
import { cpp } from "@tanstack/highlight/languages/cpp";
import { csharp } from "@tanstack/highlight/languages/csharp";
import { css } from "@tanstack/highlight/languages/css";
import { diff } from "@tanstack/highlight/languages/diff";
import { dockerfile } from "@tanstack/highlight/languages/dockerfile";
import { env } from "@tanstack/highlight/languages/env";
import { go } from "@tanstack/highlight/languages/go";
import { html } from "@tanstack/highlight/languages/html";
import { java } from "@tanstack/highlight/languages/java";
import { js } from "@tanstack/highlight/languages/js";
import { json } from "@tanstack/highlight/languages/json";
import { jsx } from "@tanstack/highlight/languages/jsx";
import { kotlin } from "@tanstack/highlight/languages/kotlin";
import { markdown } from "@tanstack/highlight/languages/markdown";
import { php } from "@tanstack/highlight/languages/php";
import { python } from "@tanstack/highlight/languages/python";
import { ruby } from "@tanstack/highlight/languages/ruby";
import { rust } from "@tanstack/highlight/languages/rust";
import { shell } from "@tanstack/highlight/languages/shell";
import { sql } from "@tanstack/highlight/languages/sql";
import { swift } from "@tanstack/highlight/languages/swift";
import { toml } from "@tanstack/highlight/languages/toml";
import { ts } from "@tanstack/highlight/languages/ts";
import { tsx } from "@tanstack/highlight/languages/tsx";
import { yaml } from "@tanstack/highlight/languages/yaml";

/** One run of text inside a line. `cls` is a token class from the highlighter, never markup. */
export type Span = { cls?: string; text: string };
export type Line = Span[];

const highlighter = createHighlighter({
  languages: [
    cpp, csharp, css, diff, dockerfile, env, go, html, java, js, json, jsx, kotlin, markdown, php,
    python, ruby, rust, shell, sql, swift, toml, ts, tsx, yaml,
  ],
});

const EXT: Record<string, string> = {
  cpp: "cpp", csharp: "cs", css: "css", diff: "diff", dockerfile: "Dockerfile", env: "env", go: "go",
  html: "html", java: "java", js: "js", json: "json", jsx: "jsx", kotlin: "kt", markdown: "md",
  php: "php", python: "py", ruby: "rb", rust: "rs", shell: "sh", sql: "sql", swift: "swift",
  toml: "toml", ts: "ts", tsx: "tsx", yaml: "yaml",
};

/** The highlighter's name for a fence language ("py" -> "python", "bash" -> "shell"), or "" when unknown. */
export function languageOf(fence: string): string {
  if (!fence) return "";
  const name = highlighter.normalizeLanguage(fence.toLowerCase());
  return name in EXT ? name : "";
}

/** Code split into lines of coloured spans. Unknown language or any error: plain lines.
 * Runs in the highlight worker only: some inputs are very slow (see highlightClient). */
export function toLines(code: string, fence: string): Line[] {
  const lang = languageOf(fence);
  let tokens: { className?: string; value: string }[] = [{ value: code }];
  if (lang) {
    try {
      tokens = highlighter.tokenize(code, { lang }).tokens;
    } catch {
      tokens = [{ value: code }];
    }
  }
  const lines: Line[] = [[]];
  for (const token of tokens) {
    token.value.split("\n").forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ cls: token.className, text: part });
    });
  }
  return lines;
}
