import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Surface, TextArea, TextField, Tooltip, toast } from "@heroui/react";
import { ArrowClockwise, Check, Copy, PencilSimple } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import type { MsgFile } from "../api";
import { MessageFiles } from "./MessageFiles";
import { jst } from "../time";

// Actions show on hover or keyboard focus; on touch screens (no hover) they are always visible.
const REVEAL =
  "flex gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100";

// The time shows only while the message is hovered or focused; on touch screens it is always visible.
const REVEAL_TEXT =
  "opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100";

function Action({
  label,
  onPress,
  isDisabled,
  children,
}: {
  label: string;
  onPress: () => void;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip delay={300}>
      <Button isIconOnly size="sm" variant="ghost" aria-label={label} isDisabled={isDisabled} onPress={onPress}>
        {children}
      </Button>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

function CopyAction({ lang, text }: { lang: Lang; text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1500);
      toast(t(lang, "copied"), { timeout: 2000 });
    } catch {
      toast(t(lang, "copyFailed"), { variant: "danger", timeout: 4000 });
    }
  };
  return (
    <Action label={t(lang, "msgCopy")} onPress={() => void copy()}>
      {done ? <Check size={16} /> : <Copy size={16} />}
    </Action>
  );
}

/** Copy for an assistant answer. */
export function AnswerActions({ lang, text, stamp }: { lang: Lang; text: string; stamp?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Stamp lang={lang} stamp={stamp} />
      <div className={REVEAL}>
        <CopyAction lang={lang} text={text} />
      </div>
    </div>
  );
}

/** When a message was sent or answered, in Japan time, shown under the bubble on hover. */
function Stamp({ lang, stamp }: { lang: Lang; stamp?: string }) {
  if (!stamp) return null;
  return (
    <time dateTime={stamp} className={`text-[12px] text-[var(--muted)] ${REVEAL_TEXT}`}>
      {jst(stamp, lang)}
    </time>
  );
}

type UserProps = {
  lang: Lang;
  text: string;
  /** Only the latest request can be edited or resent: doing so replaces that turn. */
  isLast: boolean;
  busy: boolean;
  onResend: (text: string) => void;
  /** Files sent with this request, shown above it. */
  files?: MsgFile[];
  sessionId?: string | null;
  onOpenFile?: (id: number) => void;
  stamp?: string;
};

export function UserMessage({ lang, text, isLast, busy, onResend, files = [], sessionId = null, onOpenFile, stamp }: UserProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const canSend = draft.trim().length > 0 && !busy;

  const submit = () => {
    if (!canSend) return;
    setEditing(false);
    onResend(draft.trim());
  };

  if (editing) {
    return (
      <div className="flex justify-end">
        <Surface variant="default" className="field-card w-full max-w-[85%] rounded-[14px] border-0 p-3">
          <TextField value={draft} onChange={setDraft} aria-label={t(lang, "msgEdit")} autoFocus className="w-full">
            <TextArea
              variant="secondary"
              className="field-bare resize-none"
              rows={Math.min(8, Math.max(2, draft.split("\n").length))}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return; // Japanese input: Enter confirms the text
                if (event.key === "Escape") setEditing(false);
                else if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </TextField>
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "msgEditHelp")}</p>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="ghost" onPress={() => setEditing(false)}>
                {t(lang, "cancel")}
              </Button>
              <Button size="sm" variant="primary" isDisabled={!canSend} onPress={submit}>
                {t(lang, "send")}
              </Button>
            </div>
          </div>
        </Surface>
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <MessageFiles
        lang={lang}
        sessionId={sessionId}
        files={files}
        onOpen={(id) => onOpenFile?.(id)}
        bubble={!text}
      />
      {text ? (
        <Surface
          variant="tertiary"
          className="max-w-[85%] whitespace-pre-wrap rounded-[14px] px-4 py-3 text-[15px] leading-[26px]"
        >
          {text}
        </Surface>
      ) : null}
      {/* A message of files alone has no text to copy, edit or resend. */}
      <div className="flex items-center gap-1.5">
      <div className={text ? REVEAL : "hidden"}>
        <CopyAction lang={lang} text={text} />
        {isLast ? (
          <>
            <Action
              label={t(lang, "msgEdit")}
              isDisabled={busy}
              onPress={() => {
                setDraft(text);
                setEditing(true);
              }}
            >
              <PencilSimple size={16} />
            </Action>
            <Action label={t(lang, "msgResend")} isDisabled={busy} onPress={() => onResend(text)}>
              <ArrowClockwise size={16} />
            </Action>
          </>
        ) : null}
      </div>
      <Stamp lang={lang} stamp={stamp} />
      </div>
    </div>
  );
}
