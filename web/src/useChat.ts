import { useCallback, useRef, useState } from "react";
import {
  ApiError,
  chat,
  getMessages,
  type Citation,
  type Message,
} from "./api";

export type ChatError = "offline" | "busy" | "too_long" | "fail";

export type ChatState = {
  sessionId: string | null;
  messages: Message[];
  busy: boolean;
  stage: string | null;
  startedAt: number | null;
  error: ChatError | null;
  skillId: string | null;
  model: string;
};

const EMPTY: ChatState = {
  sessionId: null,
  messages: [],
  busy: false,
  stage: null,
  startedAt: null,
  error: null,
  skillId: null,
  model: "qwen3:8b",
};

/** Skill id out of a stored mode_used value such as "skill:fall_response". */
function skillFromMessages(messages: Message[]): string | null {
  const mode =
    [...messages].reverse().find((m) => m.mode_used)?.mode_used ?? "";
  return mode.startsWith("skill:") ? mode.slice(6) : null;
}

export function useChat(onSessionsChanged: () => void) {
  const [state, setState] = useState<ChatState>(EMPTY);
  const sessionRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  const patch = (next: Partial<ChatState>) =>
    setState((prev) => ({ ...prev, ...next }));

  const send = useCallback(
    async (
      text: string,
      skillId: string | null,
      model: string,
      replaceLast = false,
    ) => {
      if (busyRef.current) return;
      busyRef.current = true;
      let citations: Citation[] = [];
      setState((prev) => {
        // The server drops the last request and what followed it; mirror that on screen.
        const lastUser = prev.messages.map((m) => m.role).lastIndexOf("user");
        const kept =
          replaceLast && lastUser >= 0
            ? prev.messages.slice(0, lastUser)
            : prev.messages;
        return {
          ...prev,
          messages: [...kept, { role: "user", content: text }],
          busy: true,
          stage: "retrieving",
          startedAt: Date.now(),
          error: null,
          skillId,
          model,
        };
      });
      try {
        await chat(
          {
            text,
            model,
            skill_id: skillId,
            session_id: sessionRef.current,
            replace_last: replaceLast || undefined,
          },
          ({ event, data }) => {
            if (event === "status") patch({ stage: String(data.stage ?? "") });
            else if (event === "citations")
              citations = (data.citations as Citation[]) ?? [];
            else if (event === "answer")
              setState((prev) => ({
                ...prev,
                messages: [
                  ...prev.messages,
                  {
                    role: "assistant",
                    content: String(data.text ?? ""),
                    citations,
                  },
                ],
              }));
            else if (event === "error")
              patch({
                error: data.code === "model_unavailable" ? "offline" : "fail",
              });
            else if (event === "done") {
              sessionRef.current = String(
                data.session_id ?? sessionRef.current ?? "",
              );
              patch({ sessionId: sessionRef.current });
            }
          },
        );
      } catch (err) {
        const code = err instanceof ApiError ? err.message : "";
        patch({
          error:
            code === "busy"
              ? "busy"
              : code === "too_long"
                ? "too_long"
                : "fail",
        });
      } finally {
        busyRef.current = false;
        patch({ busy: false, stage: null, startedAt: null });
        onSessionsChanged();
      }
    },
    [onSessionsChanged],
  );

  const open = useCallback(async (id: string) => {
    sessionRef.current = id;
    const messages = await getMessages(id);
    setState({
      ...EMPTY,
      sessionId: id,
      messages,
      skillId: skillFromMessages(messages),
    });
    return messages.length;
  }, []);

  const reset = useCallback(() => {
    sessionRef.current = null;
    setState(EMPTY);
  }, []);

  return { state, send, open, reset };
}
