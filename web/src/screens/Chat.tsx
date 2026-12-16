import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Chip, Popover, Spinner, toast } from "@heroui/react";
import { ChartBar, ListChecks, Sparkle, SidebarSimple } from "@phosphor-icons/react";
import { Composer, type AttachProps } from "../components/Composer";
import { DropOverlay } from "../components/DropOverlay";
import { useScreenDrop } from "../useScreenDrop";
import { QueueList } from "../components/QueueList";
import { ContextRing } from "../components/ContextRing";
import type { AutoRange } from "../components/AutoCompact";
import { SourceDrawer } from "../components/SourceDrawer";
import { fmt, t, type Lang } from "../i18n";
import { ApiError, getAttachment, getSessionDetails, reocrAttachment, putSessionInstructions, type Citation, type Effort, type MsgFile, type Rules } from "../api";
import { AttachmentPreview, type PreviewTarget } from "../components/AttachmentPreview";
import { InstructionsEditor } from "../components/InstructionsEditor";
import type { ChatState } from "../useChat";
import { Scroll } from "../components/Scroll";
import { InsightsSheet, SessionPanel } from "../components/SessionPanel";
import { NARROW, useMedia } from "../useMedia";
import { AnswerActions, UserMessage } from "../components/MessageBubble";
import { Answer } from "../components/Answer";
import { TraceList, TraceSummary } from "../components/Trace";
import { Sources } from "../components/Sources";
import { Checkpoint } from "../components/Checkpoint";
import { CompactionNotice } from "../components/CompactionNotice";
import { SummaryNotice } from "../components/SummaryNotice";
import { useAttachments } from "../useAttachments";

type Props = {
  lang: Lang;
  chat: ChatState;
  title: string;
  skillName: string | null;
  onSend: (text: string, replaceLast?: boolean, files?: MsgFile[]) => void;
  onSteer: (text: string) => void;
  onStop: () => void;
  onSteerQueued: (id: string) => void;
  onUnqueue: (id: string) => void;
  onResume: () => void;
  autoPct: number;
  autoRange?: AutoRange;
  onAutoPct: (percent: number) => void;
  models: string[];
  recommended?: string;
  thinking?: string[];
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  onModel: (name: string) => void;
  onCompact: () => void;
  onSummarize: (attachmentId: number, name: string) => void;
  onOpenLibrary: () => void;
  panelOpen: boolean;
  onPanel: (open: boolean) => void;
};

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
  lang, chat, title, skillName, onSend, onSteer, onStop, onSteerQueued, onUnqueue, onResume, autoPct, autoRange, onAutoPct, models, recommended, thinking, effort, onEffort, onModel, onCompact, onSummarize, onOpenLibrary, panelOpen, onPanel,
}: Props) {
  const [text, setText] = useState("");
  const [active, setActive] = useState<Citation | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const narrow = useMedia(NARROW);
  const endRef = useRef<HTMLDivElement>(null);
  const elapsed = useElapsed(chat.startedAt);
  const files = useAttachments(chat.sessionId);
  // Files already sent with a message are shown on it; only the ones still waiting stay in the input.
  const sentIds = new Set(chat.messages.flatMap((m) => (m.attachments ?? []).map((a) => a.id)));
  const waiting = files.items.filter((a) => a.message_id == null && !sentIds.has(a.id));
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const previewSeq = useRef(0);
  // A different chat must not keep showing the old chat's file.
  useEffect(() => {
    previewSeq.current += 1;
    setPreview(null);
  }, [chat.sessionId]);
  const openFile = async (id: number, page?: number) => {
    const sid = chat.sessionId;
    const item = files.items.find((a) => a.id === id) ?? chat.messages.flatMap((m) => m.attachments ?? []).find((a) => a.id === id);
    if (!sid || !item) return;
    const seq = ++previewSeq.current;
    setPreview({ name: item.name, method: "method" in item ? item.method : undefined, loading: true });
    try {
      const full = await getAttachment(sid, id);
      if (seq === previewSeq.current)
        setPreview({
          name: full.name,
          kind: full.kind,
          method: full.method,
          truncated: full.truncated,
          pages: full.pages_text,
          images: full.images,
          sessionId: sid,
          attachmentId: id,
          page,
        });
    } catch {
      if (seq === previewSeq.current) setPreview({ name: item.name, failed: true });
    }
  };
  const summarizeFile = () => {
    const aid = preview?.attachmentId;
    if (aid === undefined || chat.busy) return;
    const name = preview?.name ?? "";
    previewSeq.current += 1;
    setPreview(null); // the progress shows in the chat; on a narrow screen the panel would cover it
    onSummarize(aid, name);
  };
  const [rerunning, setRerunning] = useState(false);
  const rerunOcr = async () => {
    const sid = chat.sessionId;
    const aid = preview?.attachmentId;
    if (!sid || aid === undefined || rerunning) return;
    setRerunning(true);
    try {
      const r = await reocrAttachment(sid, aid);
      toast(
        r.changed
          ? fmt(t(lang, "attachRerunChanged"), { before: String(r.before_chars), after: String(r.after_chars) })
          : t(lang, "attachRerunSame"),
        { timeout: 5000 },
      );
      await openFile(aid);
    } catch (err) {
      const code = err instanceof ApiError ? err.message : "fail";
      toast(t(lang, `attachErr_${code}` as "attachErr_fail") ?? t(lang, "attachErr_fail"), { variant: "danger", timeout: 6000 });
    } finally {
      setRerunning(false);
    }
  };
  const addFile = async (file: File) => {
    const code = await files.add(file);
    if (code) toast(t(lang, `attachErr_${code}` as "attachErr_fail") ?? t(lang, "attachErr_fail"), { timeout: 6000 });
  };
  const attach: AttachProps | undefined = chat.sessionId
    ? {
        items: waiting,
        max: files.max - (files.items.length - waiting.length), // sent files still count toward the chat's limit
        reading: files.reading,
        disabled: chat.busy,
        onAdd: (file) => addFile(file),
        onRemove: (id) => void files.remove(id),
        onOpen: (id) => void openFile(id),
      }
    : undefined;
  const dropping = useScreenDrop(attach);
  const lastUser = chat.messages.map((m) => m.role).lastIndexOf("user");

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.messages.length, chat.busy, chat.error, chat.queue.length]);

  const send = () => {
    const trimmed = text.trim();
    // Files go with the request only when it starts now; a queued request takes whatever waits when it runs.
    const going = chat.busy ? [] : waiting;
    if (!trimmed && going.length === 0) return;
    onSend(
      trimmed, // while a task runs the caller queues it
      false,
      going.map((a) => ({ id: a.id, name: a.name, kind: a.kind, images: 1 })),
    );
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
    <DropOverlay lang={lang} show={dropping} />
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
          {chat.messages.map((m, index) => (
            <Fragment key={index}>
            {m.role === "user" ? (
              <UserMessage
                lang={lang}
                text={m.content}
                isLast={index === lastUser}
                busy={chat.busy}
                onResend={(text) => onSend(text, true)}
                files={m.attachments}
                stamp={m.created_at}
                sessionId={chat.sessionId}
                onOpenFile={(id) => void openFile(id)}
              />
            ) : (
              <section className="group flex flex-col gap-3">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <Sparkle size={16} className="text-[var(--accent)]" />
                  {t(lang, "assistant")}
                </div>
                {m.trace?.length ? <TraceSummary steps={m.trace} lang={lang} onOpen={setActive} /> : null}
                <Answer
                  lang={lang}
                  text={m.content}
                  typing={m.typing}
                  refs={files.items.map((a) => ({ id: a.id, name: a.name }))}
                  onOpenRef={(id, page) => void openFile(id, page)}
                >
                  <Sources citations={m.citations} lang={lang} onOpen={setActive} />
                  {m.mode_used === "general" && !m.citations?.length ? (
                    <Chip size="sm" variant="soft">
                      <Chip.Label>{t(lang, "notFromSources")}</Chip.Label>
                    </Chip>
                  ) : null}
                  <AnswerActions lang={lang} text={m.content} stamp={m.created_at} />
                </Answer>
              </section>
            )}
            {chat.checkpoint && index === chat.checkpoint.covered - 1 ? (
              <Checkpoint lang={lang} point={chat.checkpoint} />
            ) : null}
            </Fragment>
          ))}

          {chat.compaction && (chat.stage === "compacting" || !chat.busy) ? (
            <CompactionNotice lang={lang} run={chat.compaction} model={chat.model} elapsed={elapsed} />
          ) : null}

          {chat.summary ? (
            <SummaryNotice lang={lang} run={chat.summary} model={chat.model} elapsed={elapsed} stopping={chat.stopping} onCancel={onStop} />
          ) : null}

          {chat.stage === "compacting" && chat.stopping ? (
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "stopping")}</p>
          ) : null}

          {chat.busy && chat.stage !== "compacting" && chat.stage !== "summarizing" ? (
            <section className="flex flex-col gap-3" aria-live="polite">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Sparkle size={16} className="text-[var(--accent)]" />
                {t(lang, "assistant")}
              </div>
              <TraceList steps={chat.trace} lang={lang} onOpen={setActive} />
              {chat.stopping ? <p className="text-[12px] text-[var(--muted)]">{t(lang, "stopping")}</p> : null}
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
            recommended={recommended}
            thinking={thinking}
            effort={effort}
            onEffort={onEffort}
            attach={attach}
            leading={
              chat.sessionId ? (
                <ContextRing
                  lang={lang}
                  context={chat.context}
                  busy={chat.busy}
                  compacting={chat.stage === "compacting"}
                  autoPct={autoPct}
                  autoRange={autoRange}
                  onAutoPct={onAutoPct}
                  model={chat.model}
                  onCompact={onCompact}
                />
              ) : null
            }
            compact
          />
          <p className="mt-2 text-center text-[12px] text-[var(--muted)]">{t(lang, "disclaimer")}</p>
        </div>
      </div>

      <AttachmentPreview
        lang={lang}
        target={preview}
        onRerun={() => void rerunOcr()}
        rerunning={rerunning}
        onSummarize={summarizeFile}
        summarizeBusy={chat.busy}
        onClose={() => {
          previewSeq.current += 1;
          setPreview(null);
        }}
      />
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
