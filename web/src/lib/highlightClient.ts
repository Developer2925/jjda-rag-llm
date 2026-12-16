import type { Line } from "./tokenize";

type Reply = { data: { id: number; lines: Line[] } };
type WorkerLike = {
  onmessage: ((e: Reply) => void) | null;
  postMessage(m: { id: number; code: string; fence: string }): void;
  terminate(): void;
};
type Job = { code: string; fence: string; resolve: (lines: Line[] | null) => void; timer?: ReturnType<typeof setTimeout> };

/** Fence names a model commonly writes -> file extension for Download. Anything else: .txt. */
const EXT: Record<string, string> = {
  python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx", json: "json",
  jsonc: "json", bash: "sh", sh: "sh", shell: "sh", zsh: "sh", console: "sh", sql: "sql", css: "css", html: "html",
  yaml: "yaml", yml: "yaml", toml: "toml", markdown: "md", md: "md", diff: "diff", patch: "diff", go: "go", golang: "go",
  rust: "rs", rs: "rs", java: "java", kotlin: "kt", kt: "kt", swift: "swift", php: "php", ruby: "rb", rb: "rb",
  cpp: "cpp", "c++": "cpp", csharp: "cs", "c#": "cs", c: "c", env: "env",
};
const fileName = (fence: string) => (fence.toLowerCase() === "dockerfile" ? "Dockerfile" : `code.${EXT[fence.toLowerCase()] ?? "txt"}`);
const isDiff = (fence: string) => ["diff", "patch"].includes(fence.toLowerCase());

/** Tokenising happens in a worker with a time budget. One stuck input is answered "plain" (null),
 * its worker is killed, and everything queued behind it is retried on a fresh worker. */
export function createHighlightClient({ spawn, budgetMs, limit }: { spawn: () => WorkerLike; budgetMs: number; limit: number }) {
  let worker: WorkerLike | null = null;
  let seq = 0;
  const jobs = new Map<number, Job>();
  const stuckInputs = new Set<string>();
  const key = (code: string, fence: string) => `${fence}\0${code}`;

  function send(id: number) {
    const job = jobs.get(id);
    if (!job) return;
    if (!worker) {
      worker = spawn();
      worker.onmessage = (e) => {
        const done = jobs.get(e.data.id);
        if (!done) return;
        clearTimeout(done.timer);
        jobs.delete(e.data.id);
        done.resolve(e.data.lines);
      };
    }
    worker.postMessage({ id, code: job.code, fence: job.fence });
    job.timer = setTimeout(() => stuck(id), budgetMs);
  }

  function stuck(id: number) {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    stuckInputs.add(key(job.code, job.fence));
    job.resolve(null);
    worker?.terminate();
    worker = null;
    for (const other of jobs.keys()) {
      clearTimeout(jobs.get(other)?.timer);
      send(other);
    }
  }

  /** Coloured lines, or null (leave it plain): too big, or an input that got stuck. */
  function highlight(code: string, fence: string): Promise<Line[] | null> {
    if (code.length > limit || stuckInputs.has(key(code, fence))) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++seq;
      jobs.set(id, { code, fence, resolve });
      send(id);
    });
  }

  return { highlight, fileName, isDiff };
}

/** Over this many characters code stays one colour (it is re-tokenised on every streamed update). */
export const HIGHLIGHT_LIMIT = 30_000;
const BUDGET_MS = 1000;

export const { highlight, fileName: fileNameOf, isDiff: isDiffFence } = createHighlightClient({
  spawn: () => new Worker(new URL("./highlight.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike,
  budgetMs: BUDGET_MS,
  limit: HIGHLIGHT_LIMIT,
});
