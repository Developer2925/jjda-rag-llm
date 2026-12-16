import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Button,
  Chip,
  ListBox,
  Select,
  Spinner,
  Surface,
  TextArea,
  TextField,
  Tooltip,
} from "@heroui/react";
import {
  ArrowBendDownRight,
  ArrowUp,
  FileText,
  ListPlus,
  Paperclip,
  Stop,
  X,
} from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Attachment, Effort, SessionKind, Skill } from "../api";

/** Files attached to this chat. Given only where a chat exists to hold them. */
export type AttachProps = {
  items: Attachment[];
  max: number;
  /** Name of the file being read right now. */
  reading: string | null;
  disabled?: boolean;
  onAdd: (file: File) => void;
  onRemove: (id: number) => void;
  /** Click on a file chip: show it in the right panel. */
  onOpen?: (id: number) => void;
};

type Props = {
  lang: Lang;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy?: boolean;
  /** Given: a task can be stopped, and sending while busy queues the request. */
  onStop?: () => void;
  /** Given: while busy, stop the task and run this text next. */
  onSteer?: () => void;
  stopping?: boolean;
  /** Docked variant: shown left of the buttons (the context ring). */
  leading?: ReactNode;
  /** Docked variant under a thread: one row, no pickers. */
  compact?: boolean;
  skills?: Skill[];
  skillId?: string;
  onSkill?: (id: string) => void;
  models?: string[];
  model?: string;
  onModel?: (name: string) => void;
  /** RAG picker: the model to flag with a Recommended chip. */
  recommended?: string;
  /** Models that have a thinking switch; the Effort picker shows for these only. */
  thinking?: string[];
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  attach?: AttachProps;
  /** Home composer only: Chat mode asks for anything, RAG mode for an incident. */
  mode?: SessionKind;
};

export function Composer({
  lang,
  value,
  onChange,
  onSend,
  busy,
  onStop,
  onSteer,
  stopping,
  leading,
  compact,
  skills = [],
  skillId = "none",
  onSkill,
  models = [],
  model,
  onModel,
  recommended,
  thinking = [],
  effort = "fast",
  onEffort,
  attach,
  mode,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const label = compact ? t(lang, "followUp") : t(lang, mode === "chat" ? "placeholderChat" : "placeholder");
  const queueing = Boolean(busy && onStop);
  // Files alone may be sent when nothing is running; while a task runs only text can be queued.
  const filesOnly = !busy && attach !== undefined && attach.items.length > 0 && attach.reading === null;
  const canSend = (value.trim().length > 0 || filesOnly) && (!busy || queueing);
  const sendLabel = queueing ? t(lang, "queue") : t(lang, "send");

  // Docked variant: the buttons sit beside a one-line field. While you type or the field has
  // focus they glide down into a footer row under it, and glide back when you leave.
  const buttonsRef = useRef<HTMLDivElement>(null);

  // The field grows with what is typed, up to 40% of the window, then scrolls. It also re-fits when its
  // width changes (the docked buttons glide in and out of its row, which re-wraps the text).
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fit = useCallback(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = Math.round(window.innerHeight * 0.4);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, []);
  useLayoutEffect(fit, [value, compact, fit]);
  useEffect(() => {
    const el = areaRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [fit]);
  const [focused, setFocused] = useState(false);
  const [buttonsW, setButtonsW] = useState(0);
  const footer = Boolean(compact) && (focused || value.length > 0 || Boolean(busy));
  useEffect(() => {
    const el = buttonsRef.current;
    if (!el || !compact) return;
    const ro = new ResizeObserver(() => setButtonsW(el.offsetWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  const sendButton = (
    <div
      ref={buttonsRef}
      className={
        compact
          ? "absolute right-3 bottom-3 flex items-center gap-1"
          : "flex shrink-0 items-center gap-1"
      }
    >
      {leading}
      {busy && onStop ? (
        <Tooltip delay={300}>
          <Button
            isIconOnly
            variant="secondary"
            className="rounded-[10px]"
            aria-label={t(lang, "stop")}
            isDisabled={stopping}
            onPress={onStop}
          >
            <Stop size={16} weight="fill" />
          </Button>
          <Tooltip.Content>
            {stopping ? t(lang, "stopping") : t(lang, "stopHelp")}
          </Tooltip.Content>
        </Tooltip>
      ) : null}
      {busy && onSteer ? (
        <Tooltip delay={300}>
          <Button
            isIconOnly
            variant="secondary"
            className="rounded-[10px]"
            aria-label={t(lang, "steer")}
            isDisabled={!canSend || stopping}
            onPress={onSteer}
          >
            <ArrowBendDownRight size={18} weight="bold" />
          </Button>
          <Tooltip.Content>{t(lang, "steerHelp")}</Tooltip.Content>
        </Tooltip>
      ) : null}
      <Tooltip delay={300}>
        <Button
          isIconOnly
          variant="primary"
          className="rounded-[10px]"
          aria-label={sendLabel}
          isDisabled={!canSend}
          onPress={onSend}
        >
          {queueing ? (
            <ListPlus size={18} weight="bold" />
          ) : (
            <ArrowUp size={18} weight="bold" />
          )}
        </Button>
        <Tooltip.Content>
          {queueing ? t(lang, "queueHelp") : sendLabel}
        </Tooltip.Content>
      </Tooltip>
    </div>
  );

  const attachButton = attach ? (
    <>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) attach.onAdd(file);
          event.target.value = "";
        }}
      />
      <Tooltip delay={300}>
        <Button
          isIconOnly
          variant="ghost"
          aria-label={t(lang, "attachLabel")}
          isDisabled={Boolean(attach.disabled) || attach.reading !== null || attach.items.length >= attach.max}
          onPress={() => fileRef.current?.click()}
        >
          <Paperclip size={18} />
        </Button>
        <Tooltip.Content>
          {attach.items.length >= attach.max ? t(lang, "attachFull") : t(lang, "attachHelp")}
        </Tooltip.Content>
      </Tooltip>
    </>
  ) : null;

  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;
  const modelSelect = (
    <Select
      variant="secondary"
      className="min-w-0 max-w-[9.5rem] sm:max-w-[15rem]"
      aria-label={t(lang, "modelLabel")}
      selectedKey={model}
      onSelectionChange={(key) => {
        if (key != null) onModel?.(String(key));
      }}
    >
      <Select.Trigger className="field-bare w-full min-w-0">
        <Select.Value className="truncate">{({ selectedText }) => selectedText}</Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {modelOptions.map((name) => (
            <ListBox.Item key={name} id={name} textValue={name}>
              <span className="flex items-center gap-2">
                {name}
                {name === recommended ? (
                  <Chip size="sm" color="success" variant="soft">
                    <Chip.Label>{t(lang, "recommendedChip")}</Chip.Label>
                  </Chip>
                ) : null}
              </span>
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );

  // Effort: only for a model with a thinking switch. Fast = off, Deep = on (slower, longer answers).
  const effortSelect =
    onEffort && model && thinking.includes(model) ? (
      <Select
        variant="secondary"
        className="min-w-0 max-w-[9.5rem] sm:max-w-[15rem]"
        aria-label={t(lang, "effortLabel")}
        selectedKey={effort}
        onSelectionChange={(key) => {
          if (key === "fast" || key === "deep") onEffort(key);
        }}
      >
        <Select.Trigger className="field-bare w-full min-w-0">
          <Select.Value className="truncate" />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            <ListBox.Item id="fast" textValue={t(lang, "effortFast")}>
              {t(lang, "effortFast")}
            </ListBox.Item>
            <ListBox.Item id="deep" textValue={t(lang, "effortDeep")}>
              {t(lang, "effortDeep")}
            </ListBox.Item>
          </ListBox>
        </Select.Popover>
      </Select>
    ) : null;

  return (
    <div>
      <Surface
        variant="default"
        className="field-card relative w-full rounded-[20px] border-0 p-3"
        onDragOver={attach ? (event) => event.preventDefault() : undefined}
        onDrop={
          attach
            ? (event) => {
                event.preventDefault();
                const file = event.dataTransfer.files?.[0];
                if (file && !attach.disabled && attach.reading === null && attach.items.length < attach.max) {
                  attach.onAdd(file);
                }
              }
            : undefined
        }
        onFocus={(event) => {
          if (event.target instanceof HTMLTextAreaElement) setFocused(true);
        }}
        onBlur={(event) => {
          const next = event.relatedTarget as Element | null;
          // Moving to a button here, or into the ring's popover, is still "inside".
          if (
            next &&
            (event.currentTarget.contains(next) || next.closest('[role="dialog"],[role="listbox"]'))
          ) {
            return;
          }
          setFocused(false);
        }}
      >
        {attach && (attach.items.length > 0 || attach.reading !== null) ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attach.items.map((a) => (
              <Chip key={a.id} variant="secondary" size="sm" className="max-w-full">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={fmt(t(lang, "attachOpen"), { name: a.name })}
                  className="h-auto min-w-0 gap-1.5 p-0 font-normal"
                  onPress={() => attach.onOpen?.(a.id)}
                >
                  <FileText size={14} />
                  <span className="max-w-[220px] truncate">{a.name}</span>
                  <span className="text-[var(--muted)]">
                    {a.pages > 0 ? fmt(t(lang, "attachMeta"), { n: a.pages }) : ""}
                    {a.method === "ocr" ? ` · ${t(lang, "attachOcr")}` : ""}
                  </span>
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="size-5 min-w-0"
                  aria-label={fmt(t(lang, "attachRemove"), { name: a.name })}
                  isDisabled={attach.disabled}
                  onPress={() => attach.onRemove(a.id)}
                >
                  <X size={12} />
                </Button>
              </Chip>
            ))}
            {attach.reading !== null ? (
              <Chip variant="secondary" size="sm" className="max-w-full">
                <Spinner size="sm" />
                <Chip.Label className="max-w-[260px] truncate">
                  {fmt(t(lang, "attachReading"), { name: attach.reading })}
                </Chip.Label>
              </Chip>
            ) : null}
          </div>
        ) : null}
        <div
          className={compact ? "transition-[padding] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]" : undefined}
          style={compact ? { paddingRight: footer ? 0 : buttonsW + 8 } : undefined}
        >
          <TextField
            value={value}
            onChange={onChange}
            aria-label={label}
            className="w-full min-w-0"
          >
            <TextArea
              ref={areaRef}
              variant="secondary"
              className="field-bare resize-none"
              placeholder={label}
              rows={compact ? 1 : 3}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return; // Japanese input: Enter confirms the text
                // Enter sends, Shift+Enter inserts a new line.
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (canSend) onSend();
                }
              }}
            />
          </TextField>
        </div>
        {compact ? (
          <div
            aria-hidden
            className="grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
            style={{ gridTemplateRows: footer ? "1fr" : "0fr" }}
          >
            <div className="overflow-hidden">
              <div className="h-10" />
            </div>
          </div>
        ) : null}
        {compact && (models.length > 0 || attach) ? (
          <div
            className={`absolute bottom-3 left-3 transition-[opacity,visibility] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
              footer ? "visible opacity-100" : "invisible opacity-0"
            }`}
          >
            <div className="flex min-w-0 items-center gap-1">
              {attachButton}
              {models.length > 0 ? modelSelect : null}
              {effortSelect}
            </div>
          </div>
        ) : null}
        {compact ? sendButton : null}

        {compact ? null : (
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {attachButton}
              <Select
                variant="secondary"
                className="min-w-0 max-w-[7.5rem] sm:max-w-[15rem]"
                aria-label={t(lang, "skillLabel")}
                selectedKey={skillId}
                onSelectionChange={(key) => {
                  if (key != null) onSkill?.(String(key));
                }}
              >
                <Select.Trigger className="field-bare w-full min-w-0">
                  <Select.Value className="truncate" />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    <ListBox.Item id="none">{t(lang, "noSkill")}</ListBox.Item>
                    {skills.map((skill) => (
                      <ListBox.Item key={skill.skill_id} id={skill.skill_id}>
                        {skill.name}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>

              {modelSelect}
              {effortSelect}
            </div>
            {sendButton}
          </div>
        )}
      </Surface>
    </div>
  );
}
