import type { Citation } from "../api";

/** Each page once: a page cited by two passages is one source, and the count says so. */
export function uniqueSources(citations: Citation[] | undefined): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const c of citations ?? []) {
    const key = [c.volume, c.issue, c.page, c.source_file].map((v) => String(v ?? "")).join("\0");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

/** The article title when there is one, else volume and page. Plain text only. */
export function sourceLabel(c: Citation): string {
  if (typeof c.article_title === "string" && c.article_title.trim()) return c.article_title.trim();
  return `vol.${c.volume ?? "?"} · p.${c.page ?? "?"}`;
}
