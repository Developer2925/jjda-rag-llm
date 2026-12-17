import { autoCompactDue } from "./lib/autoCompact";
import { useCallback, useRef, useState } from "react";
import { applyEvent, finishSteps, type TraceStep } from "./lib/trace";
import {
  ApiError,
  chat,
  compactSession,
  getMessages,
  getRun,
  getSessionDetails,
  stopChat,
  summarizeAttachment,
  type Citation,
  type CompactResult,
  type Effort,
  type Message,
  type SessionKind,
  type MsgFile,
} from "./api";

export type ChatError = "offline" | "busy" | "too_long" | "fail";

/** A request waiting for the running task to end. Skill and model are fixed when it is queued. */
export type QueueItem = {
  id: string;
  text: string;
  skillId: string | null;
  model: string;
};

/** What the context ring shows. `estimated` is true right after a compaction, before the next answer measures it. */
export type ContextUsage = {
  used: number | null;
  limit: number;
  estimated: boolean;
  compacted: boolean;
  /** A request older than the newest one exists, so there is something to summarize. */
  canCompact: boolean;
};

/** The chat's rolling summary: older messages up to `covered` are summarized. `fromPct`/`toPct` only exist for a compaction made this visit. */
export type Checkpoint = {
  covered: number;
  at: string | null;
  text: string;
  fromPct?: number | null;
  toPct?: number | null;
  auto?: boolean;
};

/** A compaction in progress, or one that just finished (shown for a few seconds). */
export type CompactionRun = {
  phase: "running" | "done";
  auto: boolean;
  /** Context use when it started, and the share that triggers auto-compact. */
  fromPct: number | null;
  limitPct: number;
  /** Estimated use after it finished. */
  toPct: number | null;
};

/** A file being summarized: which step the server is on. `parts` is how many parts the file was cut into (0 for a short file). */
export type SummaryRun = {
  name: string;
  stage: "starting" | "part" | "merge" | "final";
  i: number;
  n: number;
  first: number | null;
  last: number | null;
  parts: number;
};

/** The fields that belong to the run in flight, not to the chat on screen. */
type RunSlice = Pick<ChatState, "busy" | "stage" | "trace" | "startedAt" | "stopping" | "summary" | "compaction" | "model">;

/** The one run in flight (the server allows only one). It survives opening another chat, so its timer and progress are not lost. */
type LiveRun = {
  /** Null until the server names the chat (a first message); then the id. */
  sessionId: string | null;
  /** The chat it belongs to was left before the server named it: never shown as the open chat. */
  detached: boolean;
  slice: RunSlice;
};

/** The block's state out of a progress event (live from the stream, or the latest one from GET /api/run). */
function summaryOf(name: string, d: Record<string, unknown> | null, parts: number): SummaryRun {
  if (!d) return { name, stage: "starting", i: 0, n: 0, first: null, last: null, parts };
  return {
    name,
    stage: String(d.stage) as SummaryRun["stage"],
    i: Number(d.i) || 0,
    n: Number(d.n) || 0,
    first: typeof d.first === "number" ? d.first : null,
    last: typeof d.last === "number" ? d.last : null,
    parts,
  };
}

const pctOf = (c: ContextUsage | null): number | null =>
  c && c.used !== null ? Math.min(100, Math.round((c.used / c.limit) * 100)) : null;

export type ChatState = {
  sessionId: string | null;
  messages: Message[];
  busy: boolean;
  stage: string | null;
  /** Steps of the run in progress; moves onto the answer when it arrives. */
  trace: TraceStep[];
  startedAt: number | null;
  error: ChatError | null;
  skillId: string | null;
  model: string;
  queue: QueueItem[];
  /** Stop was pressed; waiting for the server to end the run. */
  stopping: boolean;
  /** The last run was stopped: its request has no answer. */
  stopped: boolean;
  /** Queued requests do not start by themselves (after a stop or an error). */
  paused: boolean;
  context: ContextUsage | null;
  checkpoint: Checkpoint | null;
  compaction: CompactionRun | null;
  summary: SummaryRun | null;
};

const EMPTY: ChatState = {
  sessionId: null,
  messages: [],
  busy: false,
  stage: null,
  trace: [],
  startedAt: null,
  error: null,
  skillId: null,
  model: "qwen3:8b",
  queue: [],
  stopping: false,
  stopped: false,
  paused: false,
  context: null,
  checkpoint: null,
  compaction: null,
  summary: null,
};

/** Skill id out of a stored mode_used value such as "skill:fall_response". */
function skillFromMessages(messages: Message[]): string | null {
  const mode =
    [...messages].reverse().find((m) => m.mode_used)?.mode_used ?? "";
  return mode.startsWith("skill:") ? mode.slice(6) : null;
}

/** The model a stored chat last answered with; the default for a chat with no answer yet. */
function modelFromMessages(messages: Message[]): string {
  return [...messages].reverse().find((m) => m.model_used)?.model_used ?? EMPTY.model;
}

const NO_AUTO: Record<string, number> = {};
localStorage.removeItem("jjda.autocompact"); // the old browser-only, token-count setting; it is now a percentage per model, kept on the server

/** `autoCompact`: per model, the share of its context window (percent) at which a chat compacts itself; 0 or missing is off. */
export function useChat(
  onSessionsChanged: () => void,
  mode: SessionKind = "rag",
  effort: Effort = "fast",
  autoCompact: Record<string, number> = NO_AUTO,
) {
  const [state, setState] = useState<ChatState>(EMPTY);
  /** Chat the running task belongs to; drives the light in the session list. */
  const [runningId, setRunningId] = useState<string | null>(null);
  const liveRef = useRef<LiveRun | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const effortRef = useRef(effort);
  effortRef.current = effort; // read when a request goes out, so a queued request uses the effort of that moment
  const sessionRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const queueRef = useRef<QueueItem[]>([]);
  const pausedRef = useRef(false);
  const steerRef = useRef(false);
  const runRef = useRef<string | undefined>(undefined);
  const nextId = useRef(0);
  const modelRef = useRef(EMPTY.model);
  const autoRef = useRef(autoCompact);
  autoRef.current = autoCompact; // read when a turn ends, so a change in Settings applies to the next answer

  const setQueue = (queue: QueueItem[]) => {
    queueRef.current = queue;
    setState((prev) => ({ ...prev, queue }));
  };
  const setPaused = (paused: boolean) => {
    pausedRef.current = paused;
    setState((prev) => ({ ...prev, paused }));
  };

  const patch = (next: Partial<ChatState>) =>
    setState((prev) => ({ ...prev, ...next }));
  /** Is the chat on screen the one the running task belongs to? */
  const viewing = () => {
    const live = liveRef.current;
    return !!live && !live.detached && sessionRef.current === live.sessionId;
  };
  /** Patch the screen only while the run's own chat is open. */
  const viewPatch = (next: Partial<ChatState>) => {
    if (viewing()) patch(next);
  };
  /** Change the run's own fields: always kept on the run, shown only while its chat is open. */
  const runSet = (next: Partial<RunSlice>) => {
    const live = liveRef.current;
    if (!live) return;
    live.slice = { ...live.slice, ...next };
    if (viewing()) patch(next);
  };
  const beginRun = (sessionId: string | null, slice: RunSlice) => {
    liveRef.current = { sessionId, detached: false, slice };
    setRunningId(sessionId);
  };
  const sendRef = useRef<
    ((text: string, skillId: string | null, model: string) => Promise<void>) | null
  >(null);
  const compactRef = useRef<((model: string, auto?: boolean) => Promise<CompactResult | null>) | null>(null);
  const contextRef = useRef<ContextUsage | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Re-read the chat's context use for the ring. Never throws: the ring just keeps its last value. */
  const refreshContext = useCallback(async (extra?: { fromPct: number | null; auto: boolean }) => {
    const id = sessionRef.current;
    if (!id) return null;
    try {
      const d = await getSessionDetails(id);
      if (sessionRef.current !== id) return null;
      const context: ContextUsage = {
        used: d.context_used,
        limit: d.context_limit,
        estimated: d.context_estimated,
        compacted: d.compaction !== null,
        canCompact: d.user_messages >= 2,
      };
      contextRef.current = context;
      const c = d.compaction;
      setState((prev) => {
        const same = c && prev.checkpoint && prev.checkpoint.covered === c.covered && prev.checkpoint.at === c.at;
        const checkpoint: Checkpoint | null = c
          ? {
              covered: c.covered,
              at: c.at,
              text: c.text,
              ...(extra
                ? { fromPct: extra.fromPct, toPct: pctOf(context), auto: extra.auto }
                : same
                  ? { fromPct: prev.checkpoint!.fromPct, toPct: prev.checkpoint!.toPct, auto: prev.checkpoint!.auto }
                  : {}),
            }
          : null;
        return { ...prev, context, checkpoint };
      });
      return context;
    } catch {
      return null;
    }
  }, []);

  /** Start the next queued request, if one may start now. */
  const drain = (outcome: "ok" | "stopped" | "error") => {
    const next = queueRef.current[0];
    if (
      next &&
      !busyRef.current &&
      (steerRef.current || (outcome === "ok" && !pausedRef.current))
    ) {
      steerRef.current = false;
      setQueue(queueRef.current.slice(1));
      void sendRef.current?.(next.text, next.skillId, next.model);
    }
  };

  /** End of any run: free the busy flag, refresh the ring, auto-compact if due, then run the queue. */
  /** Take the files of each request from the server, which is what a reload would show. */
  const syncFiles = useCallback(async () => {
    const id = sessionRef.current;
    if (!id) return;
    const server = await getMessages(id).catch(() => null);
    if (!server) return;
    const files = server.filter((m) => m.role === "user").map((m) => m.attachments ?? []);
    const same = (a: MsgFile[], b: MsgFile[]) =>
      a.length === b.length && a.every((f, i) => f.id === b[i].id && f.images === b[i].images);
    setState((prev) => {
      if (prev.messages.filter((m) => m.role === "user").length !== files.length) return prev;
      let i = 0;
      let changed = false;
      const messages = prev.messages.map((m) => {
        if (m.role !== "user") return m;
        const mine = files[i++];
        if (same(mine, m.attachments ?? [])) return m;
        changed = true;
        return { ...m, attachments: mine };
      });
      return changed ? { ...prev, messages } : prev;
    });
  }, []);

  const settle = useCallback(
    (outcome: "ok" | "stopped" | "error", canAuto = true) => {
      busyRef.current = false;
      liveRef.current = null;
      setRunningId(null);
      patch({ busy: false, stage: null, trace: [], startedAt: null, stopping: false, summary: null });
      onSessionsChanged();
      void syncFiles();
      // A failed run pauses the queue so one error does not fire the rest blindly.
      if (outcome === "error") setPaused(true);
      void (async () => {
        const ctx = await refreshContext();
        // The share of the window this model may fill before the chat is compacted (0 = never).
        const pct = autoRef.current[modelRef.current] ?? 0;
        // Only after a turn: a compaction must not trigger another one.
        const due =
          canAuto &&
          outcome === "ok" &&
          !steerRef.current &&
          ctx !== null &&
          ctx.canCompact &&
          autoCompactDue(ctx.used, ctx.limit, pct);
        // compact() settles on its own and then runs the queue.
        if (due && !busyRef.current && (await compactRef.current?.(modelRef.current, true)) !== null) return;
        drain(outcome);
      })();
    },
    [onSessionsChanged, refreshContext, syncFiles],
  );

  const send = useCallback(
    async (
      text: string,
      skillId: string | null,
      model: string,
      replaceLast = false,
      files?: MsgFile[],
    ) => {
      if (busyRef.current) return;
      busyRef.current = true;
      modelRef.current = model;
      let citations: Citation[] = [];
      let outcome: "ok" | "stopped" | "error" = "ok";
      const runId = crypto.randomUUID();
      runRef.current = runId;
      steerRef.current = false;
      setPaused(false); // a request sent on purpose resumes a paused queue
      const slice: RunSlice = {
        busy: true,
        stage: "retrieving",
        trace: applyEvent([], "start", {}, Date.now(), model),
        startedAt: Date.now(),
        stopping: false,
        summary: null,
        compaction: null,
        model,
      };
      beginRun(sessionRef.current, slice);
      setState((prev) => {
        // The server drops the last request and what followed it; mirror that on screen.
        const lastUser = prev.messages.map((m) => m.role).lastIndexOf("user");
        const kept =
          replaceLast && lastUser >= 0
            ? prev.messages.slice(0, lastUser)
            : prev.messages;
        // A resend keeps the files of the request it replaces (the server hands them back to it).
        const sent = files ?? (replaceLast && lastUser >= 0 ? prev.messages[lastUser].attachments : undefined);
        return {
          ...prev,
          messages: [...kept, { role: "user", content: text, attachments: sent ?? [], created_at: new Date().toISOString() }],
          ...slice,
          error: null,
          stopped: false,
          skillId,
        };
      });
      try {
        await chat(
          {
            text,
            model,
            skill_id: skillId,
            effort: effortRef.current === "deep" ? "deep" : undefined,
            session_id: sessionRef.current,
            mode: sessionRef.current ? undefined : modeRef.current,
            replace_last: replaceLast || undefined,
            run_id: runId,
          },
          ({ event, data }) => {
            const trace = liveRef.current?.slice.trace ?? [];
            if (event === "status")
              runSet({ stage: String(data.stage ?? ""), trace: applyEvent(trace, event, data, Date.now(), model) });
            else if (event === "thinking") runSet({ trace: applyEvent(trace, event, data, Date.now(), model) });
            else if (event === "citations") {
              citations = (data.citations as Citation[]) ?? [];
              runSet({ trace: applyEvent(trace, event, data, Date.now(), model) });
            } else if (event === "answer") {
              runSet({ trace: [] });
              // Another chat is open: its list is not touched; this answer is read from the server when the chat is opened.
              if (viewing())
                setState((prev) => ({
                  ...prev,
                  messages: [
                    ...prev.messages,
                    {
                      role: "assistant",
                      content: String(data.text ?? ""),
                      citations,
                      mode_used: data.general === true && !skillId ? "general" : undefined,
                      created_at: new Date().toISOString(),
                      typing: true,
                      trace: trace.length ? finishSteps(trace, "done", Date.now()) : undefined,
                    },
                  ],
                }));
            } else if (event === "error") {
              outcome = "error";
              runSet({ trace: finishSteps(trace, "error", Date.now()) });
              viewPatch({ error: data.code === "model_unavailable" ? "offline" : "fail" });
            } else if (event === "stopped") {
              outcome = "stopped";
              viewPatch({ stopped: true });
            } else if (event === "done") {
              const named = String(data.session_id ?? sessionRef.current ?? "");
              const live = liveRef.current;
              const shown = viewing();
              if (live) live.sessionId = named;
              setRunningId(named || null);
              if (shown) {
                sessionRef.current = named;
                patch({ sessionId: named });
              }
            }
          },
        );
      } catch (err) {
        outcome = "error";
        const code = err instanceof ApiError ? err.message : "";
        viewPatch({
          compaction: null,
          error:
            code === "busy"
              ? "busy"
              : code === "too_long"
                ? "too_long"
                : "fail",
        });
      } finally {
        settle(outcome);
      }
    },
    [settle],
  );
  sendRef.current = send;

  /** Summarize older messages of the open chat. Same busy, stop and queue rules as a turn. */
  const compact = useCallback(
    async (model: string, auto = false): Promise<CompactResult | null> => {
      const id = sessionRef.current;
      if (!id || busyRef.current) return null;
      if (doneTimer.current) clearTimeout(doneTimer.current);
      const fromPct = pctOf(contextRef.current);
      const limitPct = autoRef.current[model] ?? 0;
      busyRef.current = true;
      steerRef.current = false;
      modelRef.current = model;
      const runId = crypto.randomUUID();
      runRef.current = runId;
      const slice: RunSlice = {
        busy: true,
        stage: "compacting",
        trace: [],
        compaction: { phase: "running", auto, fromPct, limitPct, toPct: null },
        summary: null,
        startedAt: Date.now(),
        stopping: false,
        model,
      };
      beginRun(id, slice);
      patch({ ...slice, error: null, stopped: false });
      let outcome: "ok" | "stopped" | "error" = "ok";
      let result: CompactResult | null = null;
      try {
        result = await compactSession(id, model, runId);
        if (result.stopped) outcome = "stopped";
        if (result.compacted) {
          // The checkpoint and the new (estimated) use come from the server, which is what a reload shows.
          const ctx = await refreshContext({ fromPct, auto });
          if (sessionRef.current === id) {
            patch({ compaction: { phase: "done", auto, fromPct, limitPct, toPct: pctOf(ctx) } });
            doneTimer.current = setTimeout(() => patch({ compaction: null }), 8000);
          }
        } else if (sessionRef.current === id) {
          patch({ compaction: null });
        }
      } catch (err) {
        outcome = "error";
        const code = err instanceof ApiError ? err.message : "";
        viewPatch({
          error:
            code === "busy" ? "busy" : code === "model_unavailable" ? "offline" : "fail",
        });
      } finally {
        settle(outcome, false);
      }
      return result;
    },
    [settle, refreshContext],
  );
  compactRef.current = compact;

  /** Summarize a kept file. Same busy, stop and queue rules as a turn; the result is a new turn in the chat. */
  const summarize = useCallback(
    async (attachmentId: number, name: string, model: string, lang: string): Promise<"ok" | "stopped" | "error" | null> => {
      const id = sessionRef.current;
      if (!id || busyRef.current) return null;
      if (doneTimer.current) clearTimeout(doneTimer.current);
      busyRef.current = true;
      steerRef.current = false;
      modelRef.current = model;
      const runId = crypto.randomUUID();
      runRef.current = runId;
      const slice: RunSlice = {
        busy: true,
        stage: "summarizing",
        trace: [],
        summary: { name, stage: "starting", i: 0, n: 0, first: null, last: null, parts: 0 },
        compaction: null,
        startedAt: Date.now(),
        stopping: false,
        model,
      };
      beginRun(id, slice);
      // A chat started from Home has no id in the screen state yet; this opens it.
      patch({ ...slice, sessionId: id, error: null, stopped: false });
      let outcome: "ok" | "stopped" | "error" = "ok";
      let code = "";
      let parts = 0;
      try {
        await summarizeAttachment(id, attachmentId, model, lang, runId, (e) => {
          const d = e.data;
          if (e.event === "progress") {
            if (String(d.stage) === "part") parts = Number(d.n) || 0;
            runSet({ summary: summaryOf(name, d, parts) });
          } else if (e.event === "stopped") outcome = "stopped";
          else if (e.event === "error") {
            outcome = "error";
            code = String(d.code ?? "");
          }
        });
        // The new turn comes from the server, which is what a reload would show.
        if (outcome === "ok") {
          const messages = await getMessages(id);
          if (sessionRef.current === id) patch({ messages });
        }
      } catch (err) {
        outcome = "error";
        code = err instanceof ApiError ? err.message : "";
      } finally {
        if (outcome === "error") viewPatch({ error: code === "busy" ? "busy" : code === "model_unavailable" ? "offline" : "fail" });
        settle(outcome, false);
      }
      return outcome;
    },
    [settle],
  );

  /** After a reload: pick up the summary or compaction the server is still running, and follow it until it ends. */
  const attach = useCallback(async (): Promise<"ok" | "stopped" | "error" | null> => {
    if (busyRef.current) return null;
    const run = await getRun().catch(() => null);
    if (!run || !run.active || busyRef.current) return null;
    const id = run.session_id;
    const kind = run.kind;
    busyRef.current = true;
    steerRef.current = false;
    runRef.current = run.run_id ?? undefined;
    let parts = 0;
    const view = (d: Record<string, unknown> | null) => {
      if (d && String(d.stage) === "part") parts = Number(d.n) || 0;
      return kind === "summary" ? summaryOf(run.name, d, parts) : null;
    };
    const before = kind === "summary" ? await getMessages(id).then((m) => m.length).catch(() => -1) : 0;
    const slice: RunSlice = {
      busy: true,
      stage: kind === "summary" ? "summarizing" : "compacting",
      trace: [],
      summary: view(run.progress),
      compaction: kind === "compact" ? { phase: "running", auto: false, fromPct: null, limitPct: 0, toPct: null } : null,
      startedAt: Date.now() - run.elapsed_s * 1000, // the server's clock decides how long it has run
      stopping: false,
      model: modelRef.current,
    };
    beginRun(id, slice);
    if (viewing()) patch({ ...slice, error: null, stopped: false });
    let failures = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const now = await getRun().catch(() => null);
      if (!now) {
        if (++failures >= 5) break; // the server is gone
        continue;
      }
      failures = 0;
      if (!now.active || now.run_id !== (run.run_id ?? null)) break;
      if (kind === "summary") runSet({ summary: view(now.progress) });
    }
    const stoppedByUser = !!liveRef.current?.slice.stopping;
    let outcome: "ok" | "stopped" | "error" = "ok";
    if (kind === "summary") {
      const after = await getMessages(id).catch(() => null);
      if (after && sessionRef.current === id) patch({ messages: after });
      if (stoppedByUser) outcome = "stopped";
      else if (!after || after.length <= before) outcome = "error";
    }
    settle(outcome, false);
    return outcome;
  }, [settle]);

  /** Send now when idle. While a task runs, queue it, or with `steer` stop the task and run this next. */
  const submit = useCallback(
    (text: string, skillId: string | null, model: string, steer = false, files?: MsgFile[]) => {
      if (!busyRef.current) {
        void send(text, skillId, model, false, files);
        return;
      }
      nextId.current += 1;
      const item: QueueItem = {
        id: `q${nextId.current}`,
        text,
        skillId,
        model,
      };
      if (!steer) {
        setQueue([...queueRef.current, item]);
        return;
      }
      setQueue([item, ...queueRef.current]);
      requestSteer();
    },
    [send],
  );

  const requestSteer = () => {
    steerRef.current = true;
    setPaused(false);
    runSet({ stopping: true });
    void stopChat(runRef.current).catch(() => undefined);
  };

  /** Stop the running task. Queued requests stay but wait (paused). */
  const stop = useCallback(() => {
    if (!busyRef.current) return;
    steerRef.current = false;
    setPaused(true);
    runSet({ stopping: true });
    void stopChat(runRef.current).catch(() => undefined);
  }, []);

  /** Run a queued request now: stop the task, then this one goes first. */
  const steerQueued = useCallback(
    (id: string) => {
      const item = queueRef.current.find((q) => q.id === id);
      if (!item) return;
      setQueue([item, ...queueRef.current.filter((q) => q.id !== id)]);
      if (busyRef.current) requestSteer();
      else {
        setQueue(queueRef.current.slice(1));
        void send(item.text, item.skillId, item.model);
      }
    },
    [send],
  );

  const unqueue = useCallback((id: string) => {
    setQueue(queueRef.current.filter((q) => q.id !== id));
  }, []);

  const resume = useCallback(() => {
    setPaused(false);
    const next = queueRef.current[0];
    if (next && !busyRef.current) {
      setQueue(queueRef.current.slice(1));
      void send(next.text, next.skillId, next.model);
    }
  }, [send]);

  const open = useCallback(async (id: string) => {
    queueRef.current = [];
    pausedRef.current = false;
    sessionRef.current = id;
    // A run that belongs to a chat left before the server named it stays hidden.
    if (liveRef.current && liveRef.current.sessionId === null) liveRef.current.detached = true;
    const messages = await getMessages(id);
    // Coming back to the chat a task is running in: its timer and progress come back with it.
    const live = liveRef.current && liveRef.current.sessionId === id ? liveRef.current : null;
    if (live) live.detached = false;
    setState({
      ...EMPTY,
      sessionId: id,
      messages,
      skillId: skillFromMessages(messages),
      model: modelFromMessages(messages),
      ...(live ? live.slice : {}),
    });
    modelRef.current = live ? live.slice.model : modelFromMessages(messages);
    void refreshContext();
    return messages.length;
  }, [refreshContext]);

  /** Pick the model for the next requests (and compactions) of this chat. */
  const setModel = useCallback((model: string) => {
    modelRef.current = model;
    setState((prev) => ({ ...prev, model }));
  }, []);

  /** Use a session made ahead of the first message (it already holds the attachments). */
  const adopt = useCallback((id: string) => {
    sessionRef.current = id;
  }, []);

  const reset = useCallback(() => {
    queueRef.current = [];
    pausedRef.current = false;
    sessionRef.current = null;
    if (liveRef.current && liveRef.current.sessionId === null) liveRef.current.detached = true;
    setState(EMPTY);
  }, []);

  return {
    state,
    runningId,
    attach,
    send,
    compact,
    summarize,
    setModel,
    submit,
    stop,
    steerQueued,
    unqueue,
    resume,
    open,
    adopt,
    reset,
  };
}
