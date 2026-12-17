/** Thin API client. Same origin, so the browser supplies Origin for us;
 *  every non-GET also carries the X-JJDA header the server requires. */

export type SystemStatus = {
  free_gb?: number;
  ram_used_gb?: number;
  ram_total_gb?: number;
  [key: string]: unknown;
};

/** How hard a thinking-capable model reasons: fast = off, deep = on (slower). */
export type Effort = "fast" | "deep";
export type Status = { system: SystemStatus; models: string[]; chat_models?: string[]; recommended?: string; thinking?: string[]; count: number; context_limit?: number; model_ctx?: Record<string, number>; model_ctx_choices?: Record<string, number[]>; model_autocompact?: Record<string, number>; autocompact_range?: { min: number; max: number; step: number }; ocr_enabled?: boolean; ocr_forced?: boolean };

export type Skill = {
  /** Where an installed skill came from (text), e.g. github:owner/repo. */
  source?: string;
  skill_id: string;
  name: string;
  description?: string;
  affected_party_filter?: string;
  recency_boost?: number;
  system_instructions?: string;
  output_template?: string;
};

export type AgentStep = { type: string; skill_id?: string; label?: string };
export type Agent = {
  agent_id: string;
  name: string;
  description: string;
  max_retrieval_loops: number;
  steps: AgentStep[];
};

import type { TraceStep } from "./lib/trace";

export type Citation = {
  volume?: string | number | null;
  issue?: string | number | null;
  page?: string | number | null;
  article_title?: string | null;
  source_file?: string | null;
  affected_party?: string | null;
  snippet?: string;
  score?: number | null;
};

export type SessionKind = "rag" | "chat";
export type Session = { id: string; title: string; affected_party: string; updated_at?: string; kind?: SessionKind; /** 1 when pinned (listed first). */ pinned?: number };
export type SearchHit = { id: string; title: string; updated_at?: string; kind: SessionKind; snippet: string };
export type TurnMetrics = {
  total_ms: number | null;
  retrieval_ms: number | null;
  generation_ms: number | null;
  load_ms: number | null;
  gen_tps: number | null;
  prompt_tps: number | null;
  hits: number;
  top_score: number | null;
  ungrounded: boolean;
  outcome: "ok" | "no_sources" | "fallback" | "agent_input" | "error";
  steps: number | null;
  calls: number;
};

export type Turn = {
  index: number;
  id: number;
  model: string | null;
  mode: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  metrics: TurnMetrics | null;
};

export type ModelRow = {
  model: string | null;
  turns: number;
  avg_total_ms: number | null;
  avg_gen_tps: number | null;
  ungrounded_turns: number;
};

export type PerfSummary = {
  turns_measured: number;
  avg_total_ms: number | null;
  max_total_ms: number | null;
  avg_gen_tps: number | null;
  peak_context: number | null;
  grounded_rate: number | null;
  ungrounded_turns: number;
  no_source_turns: number;
  fallback_turns: number;
  by_model: ModelRow[];
};

export type SessionDetails = {
  instructions?: Rules;
  session: Session & { created_at?: string };
  messages_total: number;
  user_messages: number;
  assistant_messages: number;
  provider: string;
  model: string | null;
  skill_id: string | null;
  agent_id: string | null;
  context_limit: number;
  context_used: number | null;
  /** True right after a compaction: the number is an estimate until the next answer. */
  context_estimated: boolean;
  tokens: { input: number | null; output: number | null; total: number | null };
  /** Summary that replaces older messages in the prompt; null until the chat is compacted. */
  compaction: { text: string; at: string | null; covered: number } | null;
  network: string;
  sources: (Citation & { count: number })[];
  turns: Turn[];
  summary: PerfSummary;
  messages: {
    id: number;
    role: "user" | "assistant";
    created_at: string;
    model_used: string | null;
    mode_used: string | null;
    prompt_tokens: number | null;
    completion_tokens: number | null;
  }[];
};

export type Message = {
  id?: number;
  role: "user" | "assistant";
  content: string;
  mode_used?: string | null;
  model_used?: string | null;
  citations?: Citation[];
  created_at?: string;
  /** Files sent with a request (user messages only). */
  attachments?: MsgFile[];
  /** Set on an answer that just arrived: the thread types it out once. Never stored. */
  typing?: boolean;
  /** The steps of the run that produced this answer. Kept for this visit only, never stored. */
  trace?: TraceStep[];
};

export type Volume = {
  volume: string;
  issue: string;
  filename: string;
  chunks: number;
  indexed_at?: string;
  file_hash?: string;
};

export class ApiError extends Error {
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.status = status;
  }
}

const WRITE_HEADERS = { "X-JJDA": "1" };
const JSON_HEADERS = { ...WRITE_HEADERS, "Content-Type": "application/json" };

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return new ApiError(body.error ?? `http_${res.status}`, res.status);
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: method === "GET" ? undefined : JSON_HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

export type AnswerLanguage = "auto" | "en" | "ja";
export type InstructionsDoc = { text: string; language: AnswerLanguage; max: number };
export type Rules = { text: string; language: AnswerLanguage };
export const getInstructions = () => request<InstructionsDoc>("GET", "/api/instructions");
export const putInstructions = (rules: Rules) =>
  request<InstructionsDoc>("PUT", "/api/instructions", rules);
export const putSessionInstructions = (id: string, rules: Rules) =>
  request<InstructionsDoc>("PUT", `/api/sessions/${id}/instructions`, rules);
/** Turning OCR on needs the licence acknowledgement; the server refuses without it. */
export const setOcr = (enabled: boolean, acknowledge = false) =>
  request<{ ocr_enabled: boolean; ocr_forced: boolean }>("PUT", "/api/settings/ocr", {
    enabled,
    acknowledge,
  });
/** One model's context window. null puts it back to the default. The server accepts only its own choices (16k at most). */
export const setModelCtx = (model: string, numCtx: number | null) =>
  request<{ model_ctx: Record<string, number> }>("PUT", "/api/settings/model-ctx", { model, num_ctx: numCtx });
/** When one model's chats compact on their own: a percentage of its window, 0 is off. The server checks the range. */
export const setModelAutoCompact = (model: string, percent: number) =>
  request<{ model_autocompact: Record<string, number> }>("PUT", "/api/settings/model-autocompact", { model, percent });
/** Ask the local model to correct a palette file. The reply is untrusted: the caller lints it before use. */
export const repairPaletteCss = async (id: string, css: string, errors: string[], tokens: readonly string[]) =>
  (await request<{ css: string }>("POST", "/api/palette/repair", { id, css, errors, tokens })).css;
export type CustomPalette = { id: string; css: string; modified?: number };
export const listCustomPalettes = async () => (await request<{ items: CustomPalette[] }>("GET", "/api/palettes")).items ?? [];
export const saveCustomPalette = (id: string, css: string) => request<{ id: string }>("PUT", `/api/palettes/${id}`, { css });
export const deleteCustomPalette = (id: string) => request<{ deleted: string }>("DELETE", `/api/palettes/${id}`);
export const getStatus = () => request<Status>("GET", "/api/status");
export const listSkills = async () =>
  (await request<{ items: Skill[] }>("GET", "/api/skills")).items ?? [];
export const listAgents = async () =>
  (await request<{ items: Agent[] }>("GET", "/api/agents")).items ?? [];
export const listSessions = async (kind?: SessionKind) =>
  (await request<{ sessions: Session[] }>("GET", kind ? `/api/sessions?kind=${kind}` : "/api/sessions")).sessions ?? [];
export const searchSessions = async (q: string, kind: SessionKind) =>
  (
    await request<{ results: SearchHit[] }>(
      "GET",
      `/api/sessions/search?kind=${kind}&q=${encodeURIComponent(q)}`,
    )
  ).results ?? [];
export const getMessages = async (id: string) =>
  (await request<{ messages: Message[] }>("GET", `/api/sessions/${id}/messages`)).messages ?? [];
export const getSessionDetails = (id: string) =>
  request<SessionDetails>("GET", `/api/sessions/${id}/details`);
export type ExportFormat = "md" | "json";
export const exportUrl = (id: string, format: ExportFormat) =>
  `/api/sessions/${id}/export?format=${format}`;
export const createSession = (kind: SessionKind) =>
  request<{ id: string }>("POST", "/api/sessions", { title: "New chat", kind });
export const pinSession = (id: string, pinned: boolean) => request<{ ok: boolean }>("PATCH", `/api/sessions/${id}`, { pinned });
export const deleteSession = (id: string) => request<{ ok: boolean }>("DELETE", `/api/sessions/${id}`);
export const getLibrary = () =>
  request<{ volumes: Volume[]; chunks: number }>("GET", "/api/library");
export const deleteVolume = (volume: string) =>
  request<unknown>("DELETE", `/api/library/${encodeURIComponent(volume)}`);

type Kind = "skills" | "agents";
export const saveItem = <T,>(kind: Kind, id: string | null, data: T) =>
  id
    ? request<{ item: T }>("PUT", `/api/${kind}/${id}`, data)
    : request<{ item: T }>("POST", `/api/${kind}`, data);
/** A skill found in a GitHub repo, not saved yet. */
export type SkillDraft = Skill & { chars: number; cut: boolean; warn: boolean };
export const fetchSkills = async (url: string) =>
  (await request<{ items: SkillDraft[] }>("POST", "/api/skills/fetch", { url })).items;
export const deleteItem = (kind: Kind, id: string) => request<unknown>("DELETE", `/api/${kind}/${id}`);
export const duplicateItem = <T,>(kind: Kind, id: string) =>
  request<{ item: T }>("POST", `/api/${kind}/${id}/duplicate`, {});

export type SseEvent = { event: string; data: Record<string, unknown> };

/** POST and read a text/event-stream body. Rejects with ApiError on non-2xx. */
async function stream(
  path: string,
  init: { headers: Record<string, string>; body: BodyInit },
  onEvent: (e: SseEvent) => void,
): Promise<void> {
  const res = await fetch(path, { method: "POST", ...init });
  if (!res.ok) throw await failure(res);
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n\n");
    while (cut !== -1) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) onEvent({ event, data: JSON.parse(data) as Record<string, unknown> });
      cut = buffer.indexOf("\n\n");
    }
  }
}

export type ChatPayload = {
  text: string;
  model: string;
  skill_id?: string | null;
  agent_id?: string | null;
  effort?: Effort;
  session_id?: string | null;
  /** Kind of a new session; an existing session keeps its own. */
  mode?: SessionKind;
  /** Replace the latest request and its answer (edit or resend). */
  replace_last?: boolean;
  /** Names this run so a Stop cannot hit the run that follows it. */
  run_id?: string;
};

export const chat = (payload: ChatPayload, onEvent: (e: SseEvent) => void) =>
  stream("/api/chat", { headers: JSON_HEADERS, body: JSON.stringify(payload) }, onEvent);

export type CompactResult = {
  compacted: boolean;
  stopped?: boolean;
  reason?: "too_short";
  covered?: number;
  summary_chars?: number;
};
/** Summarize the older part of a chat. Slow: one model call. */
export const compactSession = (id: string, model: string, runId: string) =>
  request<CompactResult>("POST", `/api/sessions/${id}/compact`, { model, run_id: runId });

/** Stop the chat run in flight. `stopped` is false when nothing was running. */
export const stopChat = (runId?: string) =>
  request<{ stopped: boolean }>("POST", "/api/chat/stop", runId ? { run_id: runId } : {});

export function upload(file: File, onEvent: (e: SseEvent) => void) {
  const form = new FormData();
  form.append("file", file);
  return stream("/api/upload", { headers: WRITE_HEADERS, body: form }, onEvent);
}

/** What an attached file is, decided by the server from its content. */
export type FileKind = "pdf" | "png" | "jpeg" | "txt" | "md" | "json" | "csv" | "docx";
/** Kinds with no page pictures: their pages are plain text. */
export const TEXT_KINDS: readonly string[] = ["txt", "md", "json", "csv", "docx"];
export type Attachment = {
  id: number;
  name: string;
  kind: FileKind;
  method: "text" | "ocr";
  pages: number;
  chars: number;
  truncated: boolean;
  /** The user message it was sent with; null while it waits in the input. */
  message_id?: number | null;
};
/** A file shown on the message it was sent with. */
export type MsgFile = { id: number; name: string; kind: FileKind; images: number };
export const listAttachments = (id: string) =>
  request<{ attachments: Attachment[]; max: number }>("GET", `/api/sessions/${id}/attachments`);
export type AttachmentText = Attachment & { pages_text: { page: number; text: string }[]; images: number[] };
/** URL of the preview picture (JPEG) of one page. Served by this app only (CSP img-src 'self'). */
export const attachmentPageUrl = (id: string, attachmentId: number, page: number) =>
  `/api/sessions/${id}/attachments/${attachmentId}/page/${page}`;
/** The text the model sees for one attached file (originals are never stored). */
export async function getAttachment(id: string, attachmentId: number): Promise<AttachmentText> {
  const r = await request<Attachment & { pages: { page: number; text: string }[]; images?: number[] }>(
    "GET",
    `/api/sessions/${id}/attachments/${attachmentId}`,
  );
  const { pages, ...rest } = r;
  return { ...rest, pages: Array.isArray(pages) ? pages.length : 0, pages_text: Array.isArray(pages) ? pages : [], images: Array.isArray(r.images) ? r.images : [] };
}
/** Summarize a kept file in parts; the summary is stored as a chat turn. Slow: a model call per part. Streams progress. */
export const summarizeAttachment = (
  id: string,
  attachmentId: number,
  model: string,
  lang: string,
  runId: string,
  onEvent: (e: SseEvent) => void,
) =>
  stream(
    `/api/sessions/${id}/attachments/${attachmentId}/summary`,
    { headers: JSON_HEADERS, body: JSON.stringify({ model, lang, run_id: runId }) },
    onEvent,
  );

/** The summary or compaction the server is running, so a reloaded page can pick it up. */
export type RunInfo =
  | { active: false }
  | { active: true; kind: "summary" | "compact"; session_id: string; run_id: string | null; name: string; elapsed_s: number; progress: Record<string, unknown> | null };
export const getRun = () => request<RunInfo>("GET", "/api/run");

export type ReocrResult = { attachment: Attachment; before_chars: number; after_chars: number; changed: boolean };
/** Read a kept file again with OCR (over its stored page pictures). Slow: one OCR run. */
export const reocrAttachment = (id: string, attachmentId: number) =>
  request<ReocrResult>("POST", `/api/sessions/${id}/attachments/${attachmentId}/ocr`);
export type StorageItem = Attachment & {
  session_id: string;
  chat_title: string;
  chat_kind: SessionKind;
  created_at: string;
  images: number;
  bytes: number;
};
export const getStorage = () =>
  request<{ items: StorageItem[]; count: number; total_bytes: number }>("GET", "/api/storage");
export const deleteStorage = (ids: number[]) => request<{ deleted: number }>("POST", "/api/storage/delete", { ids });
/** A zip of the page pictures and extracted text of these files (the upload itself is not kept). */
export const storageDownloadUrl = (ids: number[]) => `/api/storage/download?ids=${ids.join(",")}`;
export const STORAGE_DOWNLOAD_MAX = 50;
export const STORAGE_DELETE_BATCH = 200;
export const deleteAttachment = (id: string, attachmentId: number) =>
  request<{ deleted: boolean }>("DELETE", `/api/sessions/${id}/attachments/${attachmentId}`);
/** Read one file to text on this Mac and attach it to the chat. Slow for scans (OCR). */
/** What a picked file looks like before it is sent: page pictures (PDF, data: URLs) or page texts. Nothing is kept. */
export type FilePreview = { kind: FileKind; images: string[]; texts: { page: number; text: string }[] };
export async function previewFile(file: File): Promise<FilePreview> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/preview", { method: "POST", headers: WRITE_HEADERS, body: form });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as FilePreview;
}

export async function uploadAttachment(id: string, file: File): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/sessions/${id}/attachments`, { method: "POST", headers: WRITE_HEADERS, body: form });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as Attachment;
}
