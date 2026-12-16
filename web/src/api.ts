/** Thin API client. Same origin, so the browser supplies Origin for us;
 *  every non-GET also carries the X-JJDA header the server requires. */

export type SystemStatus = {
  free_gb?: number;
  ram_used_gb?: number;
  ram_total_gb?: number;
  [key: string]: unknown;
};

export type Status = { system: SystemStatus; models: string[]; count: number; context_limit?: number; ocr_enabled?: boolean; ocr_forced?: boolean };

export type Skill = {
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

export type Session = { id: string; title: string; affected_party: string; updated_at?: string };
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
  /** Set on an answer that just arrived: the thread types it out once. Never stored. */
  typing?: boolean;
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
export const getStatus = () => request<Status>("GET", "/api/status");
export const listSkills = async () =>
  (await request<{ items: Skill[] }>("GET", "/api/skills")).items ?? [];
export const listAgents = async () =>
  (await request<{ items: Agent[] }>("GET", "/api/agents")).items ?? [];
export const listSessions = async () =>
  (await request<{ sessions: Session[] }>("GET", "/api/sessions")).sessions ?? [];
export const getMessages = async (id: string) =>
  (await request<{ messages: Message[] }>("GET", `/api/sessions/${id}/messages`)).messages ?? [];
export const getSessionDetails = (id: string) =>
  request<SessionDetails>("GET", `/api/sessions/${id}/details`);
export type ExportFormat = "md" | "json";
export const exportUrl = (id: string, format: ExportFormat) =>
  `/api/sessions/${id}/export?format=${format}`;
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
  session_id?: string | null;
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

export type Attachment = {
  id: number;
  name: string;
  kind: "pdf" | "png" | "jpeg";
  method: "text" | "ocr";
  pages: number;
  chars: number;
  truncated: boolean;
};
export const listAttachments = (id: string) =>
  request<{ attachments: Attachment[]; max: number }>("GET", `/api/sessions/${id}/attachments`);
export const deleteAttachment = (id: string, attachmentId: number) =>
  request<{ deleted: boolean }>("DELETE", `/api/sessions/${id}/attachments/${attachmentId}`);
/** Read one file to text on this Mac and attach it to the chat. Slow for scans (OCR). */
export async function uploadAttachment(id: string, file: File): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/sessions/${id}/attachments`, { method: "POST", headers: WRITE_HEADERS, body: form });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as Attachment;
}
