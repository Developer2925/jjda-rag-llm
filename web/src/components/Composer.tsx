import type { ReactNode } from "react";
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

  const sendButton = (
    <div className="flex shrink-0 items-center gap-1">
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

  return (
    <div>
      <Surface
        variant="default"
        className="field-card w-full rounded-[20px] border-0 p-3"
      >
        <div className={compact ? "flex items-end gap-2" : undefined}>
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
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (canSend) onSend();
                }
              }}
            />
          </TextField>
          {compact ? sendButton : null}
        </div>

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
                    {models.map((name) => (
                      <ListBox.Item key={name} id={name}>
                        {name}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>
            {sendButton}
          </div>
        )}
      </Surface>
    </div>
  );
}
