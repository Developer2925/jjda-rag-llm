import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Chip, Popover, Skeleton, Spinner, toast } from "@heroui/react";
import { ChartBar, FilePdf, ListChecks, Sparkle, SidebarSimple } from "@phosphor-icons/react";
import { Composer } from "../components/Composer";
import { QueueList } from "../components/QueueList";
import { ContextRing } from "../components/ContextRing";
import { SourceDrawer } from "../components/SourceDrawer";
import { fmt, t, type Lang } from "../i18n";
import { getSessionDetails, putSessionInstructions, type Citation, type Rules } from "../api";
import { InstructionsEditor } from "../components/InstructionsEditor";
import type { ChatState } from "../useChat";
import { Scroll } from "../components/Scroll";
import { InsightsSheet, SessionPanel } from "../components/SessionPanel";
import { NARROW, useMedia } from "../useMedia";
import { AnswerActions, UserMessage } from "../components/MessageBubble";
import { Answer } from "../components/Answer";
import { useAttachments } from "../useAttachments";

type Props = {
  lang: Lang;
  chat: ChatState;
  title: string;
  skillName: string | null;
  onSend: (text: string, replaceLast?: boolean) => void;
  onSteer: (text: string) => void;
  onStop: () => void;
  onSteerQueued: (id: string) => void;
  onUnqueue: (id: string) => void;
  onResume: () => void;
  autoK: number;
  onAutoK: (k: number) => void;
  models: string[];
  onModel: (name: string) => void;
  onCompact: () => void;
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

/** The chat's own rules; the load and save callbacks follow the chat id. */
function ChatInstructions({ lang, sessionId }: { lang: Lang; sessionId: string }) {
  const load = useCallback(
    () => getSessionDetails(sessionId).then((d): Rules => d.instructions ?? { text: "", language: "auto" }),
    [sessionId],
  );
  const save = useCallback(
    (rules: Rules) =>
      putSessionInstructions(sessionId, rules).then(({ text, language }): Rules => ({ text, language })),
    [sessionId],
  );
  return <InstructionsEditor lang={lang} load={load} save={save} rows={4} />;
}

export function Chat({
  lang, chat, title, skillName, onSend, onSteer, onStop, onSteerQueued, onUnqueue, onResume, autoK, onAutoK, models, onModel, onCompact, onOpenLibrary, panelOpen, onPanel,
}: Props) {
  const [text, setText] = useState("");
  const [active, setActive] = useState<Citation | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const narrow = useMedia(NARROW);
  const endRef = useRef<HTMLDivElement>(null);
  const elapsed = useElapsed(chat.startedAt);
  const files = useAttachments(chat.sessionId);
  const addFile = async (file: File) => {
    const code = await files.add(file);
    if (code) toast(t(lang, `attachErr_${code}` as "attachErr_fail") ?? t(lang, "attachErr_fail"), { timeout: 6000 });
  };
  const lastUser = chat.messages.map((m) => m.role).lastIndexOf("user");

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.messages.length, chat.busy, chat.error, chat.queue.length]);

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed); // while a task runs the caller queues it
    setText("");
  };

  const steer = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSteer(trimmed);
    setText("");
  };

  return (
    <div className="flex h-full min-w-0 flex-1">
    <main className="flex h-full min-w-0 flex-1 flex-col bg-[var(--background)]">
      <header className="flex items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
        <h1 className="truncate text-[17px] font-semibold">{title}</h1>
        <div className="flex items-center gap-2">
          {skillName ? (
            <Chip variant="secondary" className="hidden sm:inline-flex">
              <Sparkle size={14} />
              <Chip.Label>{skillName}</Chip.Label>
            </Chip>
          ) : null}
          {chat.sessionId ? (
            <Popover>
              <Button isIconOnly size="sm" variant="ghost" aria-label={t(lang, "instrButton")}>
                <ListChecks size={18} />
              </Button>
              <Popover.Content placement="bottom end" className="w-[340px]">
                <Popover.Dialog className="flex flex-col gap-3 p-4">
                  <div>
                    <Popover.Heading>{t(lang, "instrChatLabel")}</Popover.Heading>
                    <p className="mt-1 text-[12px] leading-5 text-[var(--muted)]">
                      {t(lang, "instrChatHelp")}
                    </p>
                  </div>
                  <ChatInstructions lang={lang} sessionId={chat.sessionId} />
                </Popover.Dialog>
              </Popover.Content>
            </Popover>
          ) : null}
          {chat.sessionId ? (
            <Button
              isIconOnly
              variant="ghost"
              className="size-11 lg:hidden"
              aria-label={t(lang, "insights")}
              onPress={() => setSheetOpen(true)}
            >
              <ChartBar size={22} />
            </Button>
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

      <Scroll wrapperClassName="min-h-0 flex-1" className="px-6" toBottomLabel={t(lang, "toBottom")}>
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
                <Answer text={m.content} typing={m.typing}>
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
                </Answer>
              </section>
            ),
          )}

          {chat.busy ? (
            <section className="flex flex-col gap-3" aria-live="polite">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Sparkle size={16} className="text-[var(--accent)]" />
                {t(lang, "assistant")}
              </div>
              {chat.stage === "compacting" ? null : (
                <div className="flex flex-col gap-3">
                  <Skeleton className="h-3 w-full rounded-lg" />
                  <Skeleton className="h-3 w-[92%] rounded-lg" />
                  <Skeleton className="h-3 w-[60%] rounded-lg" />
                  <Skeleton className="h-3 w-[85%] rounded-lg" />
                </div>
              )}
              <p className="text-[12px] text-[var(--muted)]">
                {chat.stopping
                  ? t(lang, "stopping")
                  : chat.stage === "compacting"
                  ? fmt(t(lang, "compacting"), { model: chat.model, s: elapsed })
                  : chat.stage === "retrieving"
                  ? `${t(lang, "retrieving")} ${elapsed}s`
                  : fmt(t(lang, "generating"), { model: chat.model, s: elapsed })}
              </p>
            </section>
          ) : null}

          {chat.stopped && !chat.busy ? (
            <p className="text-[13px] text-[var(--muted)]">{t(lang, "stoppedNote")}</p>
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
          <QueueList
            lang={lang}
            items={chat.queue}
            paused={chat.paused}
            busy={chat.busy}
            onSteer={onSteerQueued}
            onRemove={onUnqueue}
            onResume={onResume}
          />
          <Composer
            lang={lang}
            value={text}
            onChange={setText}
            onSend={send}
            onSteer={steer}
            onStop={onStop}
            stopping={chat.stopping}
            busy={chat.busy}
            models={models}
            model={chat.model}
            onModel={onModel}
            attach={
              chat.sessionId
                ? {
                    items: files.items,
                    max: files.max,
                    reading: files.reading,
                    disabled: chat.busy,
                    onAdd: (file) => void addFile(file),
                    onRemove: (id) => void files.remove(id),
                  }
                : undefined
            }
            leading={
              chat.sessionId ? (
                <ContextRing
                  lang={lang}
                  context={chat.context}
                  busy={chat.busy}
                  compacting={chat.stage === "compacting"}
                  autoK={autoK}
                  onAutoK={onAutoK}
                  onCompact={onCompact}
                />
              ) : null
            }
            compact
          />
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
    {narrow && chat.sessionId ? (
      <InsightsSheet
        lang={lang}
        sessionId={chat.sessionId}
        version={`${chat.messages.length}:${chat.busy ? 1 : 0}`}
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
      />
    ) : null}
    {!narrow && panelOpen && chat.sessionId ? (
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
