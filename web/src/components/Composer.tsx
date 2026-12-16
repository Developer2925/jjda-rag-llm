import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Button,
  ListBox,
  Select,
  Surface,
  TextArea,
  TextField,
  Tooltip,
} from "@heroui/react";
import {
  ArrowBendDownRight,
  ArrowUp,
  ListPlus,
  Stop,
} from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import type { Skill } from "../api";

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
}: Props) {
  const label = compact ? t(lang, "followUp") : t(lang, "placeholder");
  const queueing = Boolean(busy && onStop);
  const canSend = value.trim().length > 0 && (!busy || queueing);
  const sendLabel = queueing ? t(lang, "queue") : t(lang, "send");

  // Docked variant: the buttons sit beside a one-line field. While you type or the field has
  // focus they glide down into a footer row under it, and glide back when you leave.
  const buttonsRef = useRef<HTMLDivElement>(null);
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

  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;
  const modelSelect = (
    <Select
      variant="secondary"
      aria-label={t(lang, "modelLabel")}
      selectedKey={model}
      onSelectionChange={(key) => {
        if (key != null) onModel?.(String(key));
      }}
    >
      <Select.Trigger className="field-bare">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {modelOptions.map((name) => (
            <ListBox.Item key={name} id={name}>
              {name}
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );

  return (
    <div>
      <Surface
        variant="default"
        className="field-card relative w-full rounded-[20px] border-0 p-3"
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
        {compact && models.length > 0 ? (
          <div
            className={`absolute bottom-3 left-3 transition-[opacity,visibility] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
              footer ? "visible opacity-100" : "invisible opacity-0"
            }`}
          >
            {modelSelect}
          </div>
        ) : null}
        {compact ? sendButton : null}

        {compact ? null : (
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Select
                variant="secondary"
                aria-label={t(lang, "skillLabel")}
                selectedKey={skillId}
                onSelectionChange={(key) => {
                  if (key != null) onSkill?.(String(key));
                }}
              >
                <Select.Trigger className="field-bare">
                  <Select.Value />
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
            </div>
            {sendButton}
          </div>
        )}
      </Surface>
    </div>
  );
}
