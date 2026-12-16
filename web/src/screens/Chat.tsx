import { useEffect, useRef, useState } from "react";
import { Alert, Button, Chip, Skeleton, Spinner } from "@heroui/react";
import { FilePdf, Sparkle, SidebarSimple } from "@phosphor-icons/react";
import ReactMarkdown from "react-markdown";
import { Composer } from "../components/Composer";
import { SourceDrawer } from "../components/SourceDrawer";
import { fmt, t, type Lang } from "../i18n";
import type { Citation } from "../api";
import type { ChatState } from "../useChat";
import { Scroll } from "../components/Scroll";
import { SessionPanel } from "../components/SessionPanel";
import { AnswerActions, UserMessage } from "../components/MessageBubble";

type Props = {
  lang: Lang;
  chat: ChatState;
  title: string;
  skillName: string | null;
  onSend: (text: string, replaceLast?: boolean) => void;
  onOpenLibrary: () => void;
  panelOpen: boolean;
  onPanel: (open: boolean) => void;
};

function chipLabel(c: Citation) {
  return `vol.${c.volume ?? "?"} · p.${c.page ?? "?"}`;
}

function useElapsed(startedAt: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}

export function Chat({ lang, chat, title, skillName, onSend, onOpenLibrary, panelOpen, onPanel }: Props) {
  const [text, setText] = useState("");
  const [active, setActive] = useState<Citation | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const elapsed = useElapsed(chat.startedAt);
  const lastUser = chat.messages.map((m) => m.role).lastIndexOf("user");

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.messages.length, chat.busy, chat.error]);

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed || chat.busy) return;
    onSend(trimmed);
    setText("");
  };

  return (
    <div className="flex h-full min-w-0 flex-1">
    <main className="flex h-full min-w-0 flex-1 flex-col bg-[var(--background)]">
      <header className="flex items-center justify-between gap-4 px-6 py-4">
        <h1 className="truncate text-[17px] font-semibold">{title}</h1>
        <div className="flex items-center gap-2">
          {skillName ? (
            <Chip variant="secondary">
              <Sparkle size={14} />
              <Chip.Label>{skillName}</Chip.Label>
            </Chip>
          ) : null}
          {!panelOpen && chat.sessionId ? (
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              className="hidden lg:inline-flex"
              aria-label={t(lang, "panelOpen")}
              onPress={() => onPanel(true)}
            >
              <SidebarSimple size={18} />
            </Button>
          ) : null}
        </div>
      </header>

      <Scroll wrapperClassName="min-h-0 flex-1" className="px-6">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-8 pb-6 pt-2">
          {chat.messages.map((m, index) =>
            m.role === "user" ? (
              <UserMessage
                key={index}
                lang={lang}
                text={m.content}
                isLast={index === lastUser}
                busy={chat.busy}
                onResend={(text) => onSend(text, true)}
              />
            ) : (
              <section key={index} className="group flex flex-col gap-3">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <Sparkle size={16} className="text-[var(--accent)]" />
                  {t(lang, "assistant")}
                </div>
                <div className="answer">
                  {/* Model output is untrusted (PDF text can steer it): no links, no images. */}
                  <ReactMarkdown disallowedElements={["a", "img"]} unwrapDisallowed>
                    {m.content}
                  </ReactMarkdown>
                </div>
                {m.citations?.length ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] text-[var(--muted)]">{t(lang, "sources")}</span>
                    {m.citations.map((c, i) => (
                      <Button
                        key={i}
                        size="sm"
                        variant="outline"
                        className="rounded-xl"
                        onPress={() => setActive(c)}
                      >
                        <FilePdf size={16} />
                        {chipLabel(c)}
                      </Button>
                    ))}
                  </div>
                ) : null}
                <AnswerActions lang={lang} text={m.content} />
              </section>
            ),
          )}

          {chat.busy ? (
            <section className="flex flex-col gap-3" aria-live="polite">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Sparkle size={16} className="text-[var(--accent)]" />
                {t(lang, "assistant")}
              </div>
              <div className="flex flex-col gap-3">
                <Skeleton className="h-3 w-full rounded-lg" />
                <Skeleton className="h-3 w-[92%] rounded-lg" />
                <Skeleton className="h-3 w-[60%] rounded-lg" />
                <Skeleton className="h-3 w-[85%] rounded-lg" />
              </div>
              <p className="text-[12px] text-[var(--muted)]">
                {chat.stage === "retrieving"
                  ? `${t(lang, "retrieving")} ${elapsed}s`
                  : fmt(t(lang, "generating"), { model: chat.model, s: elapsed })}
              </p>
            </section>
          ) : null}

          {chat.error === "offline" ? (
            <Alert status="warning">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>{t(lang, "offlineTitle")}</Alert.Title>
                <Alert.Description>{t(lang, "offlineBody")}</Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}
          {chat.error === "busy" ? (
            <Alert>
              <Alert.Indicator>
                <Spinner size="sm" />
              </Alert.Indicator>
              <Alert.Content>
                <Alert.Title>{t(lang, "busyTitle")}</Alert.Title>
                <Alert.Description>{t(lang, "busyBody")}</Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}
          {chat.error === "too_long" || chat.error === "fail" ? (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>{t(lang, "failTitle")}</Alert.Title>
                <Alert.Description>
                  {chat.error === "too_long" ? t(lang, "tooLong") : t(lang, "failBody")}
                </Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}
          <div ref={endRef} />
        </div>
      </Scroll>

      <div className="px-6 pb-4 pt-2">
        <div className="mx-auto w-full max-w-[720px]">
          <Composer lang={lang} value={text} onChange={setText} onSend={send} busy={chat.busy} compact />
          <p className="mt-2 text-center text-[12px] text-[var(--muted)]">{t(lang, "disclaimer")}</p>
        </div>
      </div>

      <SourceDrawer
        lang={lang}
        citation={active}
        onClose={() => setActive(null)}
        onOpenLibrary={onOpenLibrary}
      />
    </main>
    {panelOpen && chat.sessionId ? (
      <SessionPanel
        lang={lang}
        sessionId={chat.sessionId}
        version={`${chat.messages.length}:${chat.busy ? 1 : 0}`}
        onClose={() => onPanel(false)}
      />
    ) : null}
    </div>
  );
}
