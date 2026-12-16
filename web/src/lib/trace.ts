// The steps of one run, built only from events the server really sent. Nothing here is invented:
// no guessed step, and the thinking text is exactly what the model streamed. Pure functions so a check can pin them.
import type { Citation } from "../api";

export type TraceStep = {
  id: string;
  kind: "search" | "sources" | "write" | "agent" | "think";
  state: "running" | "done" | "error";
  startedAt: number;
  endedAt?: number;
  /** sources: how many passages the search returned. */
  count?: number;
  citations?: Citation[];
  /** write: the model asked. */
  model?: string;
  /** agent: the server's progress message. think: the model's thinking so far. Always shown as plain text. */
  text?: string;
};

export const MAX_STEPS = 50;
const MAX_TEXT = 200;
/** Same bound as the server's THINK_STREAM_CAP: the screen never holds more thinking than this. */
export const MAX_THINK = 20_000;

function close(steps: TraceStep[], state: "done" | "error", now: number): TraceStep[] {
  if (!steps.some((s) => s.state === "running")) return steps;
  return steps.map((s) => (s.state === "running" ? { ...s, state, endedAt: now } : s));
}

function push(steps: TraceStep[], step: Omit<TraceStep, "id">): TraceStep[] {
  if (steps.length >= MAX_STEPS) return steps;
  return [...steps, { ...step, id: `${step.kind}-${steps.length}` }];
}

/** Closes every step still running. A step that already failed stays failed. */
export function finishSteps(steps: TraceStep[], state: "done" | "error", now: number): TraceStep[] {
  return close(steps, state, now);
}

export function totalMs(steps: TraceStep[]): number {
  if (!steps.length) return 0;
  const end = Math.max(...steps.map((s) => s.endedAt ?? s.startedAt));
  return Math.max(0, end - steps[0].startedAt);
}

export function applyEvent(
  steps: TraceStep[],
  event: string,
  data: Record<string, unknown>,
  now: number,
  model: string,
): TraceStep[] {
  if (event === "start") return push([], { kind: "search", state: "running", startedAt: now });

  if (event === "citations") {
    const list = Array.isArray(data.citations) ? (data.citations as Citation[]) : [];
    const closed = close(steps, "done", now);
    return push(closed, {
      kind: "sources",
      state: "done",
      startedAt: now,
      endedAt: now,
      count: list.length,
      citations: list.length ? list : undefined,
    });
  }

  if (event === "thinking") {
    if (typeof data.text !== "string" || !data.text) return steps;
    const last = steps[steps.length - 1];
    if (last && last.kind === "think" && last.state === "running") {
      const text = ((last.text ?? "") + data.text).slice(0, MAX_THINK);
      return text === last.text ? steps : [...steps.slice(0, -1), { ...last, text }];
    }
    return push(steps, { kind: "think", state: "running", startedAt: now, text: data.text.slice(0, MAX_THINK) });
  }

  if (event === "status") {
    const stage = String(data.stage ?? "");
    if (stage === "answering") {
      // The model stopped thinking and began the answer. The write step keeps running until it arrives.
      return steps.map((x) => (x.kind === "think" && x.state === "running" ? { ...x, state: "done", endedAt: now } : x));
    }
    if (stage === "retrieving") {
      return steps.some((s) => s.kind === "search") ? steps : push(steps, { kind: "search", state: "running", startedAt: now });
    }
    if (stage === "generating") {
      return push(close(steps, "done", now), { kind: "write", state: "running", startedAt: now, model });
    }
    if (stage === "agent") {
      const text = String(data.detail ?? "").slice(0, MAX_TEXT);
      return push(close(steps, "done", now), { kind: "agent", state: "running", startedAt: now, text });
    }
    return close(steps, "done", now);
  }

  return steps;
}
