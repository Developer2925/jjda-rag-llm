import type { CSSProperties } from "react";
import { Button, ListBox, Select, Surface, TextArea, TextField, Tooltip } from "@heroui/react";
import { ArrowUp } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import type { Skill } from "../api";

const COMPOSER_SHADOW = "0 6px 24px rgba(20,20,19,0.06)";

type Props = {
  lang: Lang;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy?: boolean;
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
  compact,
  skills = [],
  skillId = "none",
  onSkill,
  models = [],
  model,
  onModel,
}: Props) {
  const label = compact ? t(lang, "followUp") : t(lang, "placeholder");
  const canSend = !busy && value.trim().length > 0;

  const sendButton = (
    <Tooltip delay={300}>
      <Button
        isIconOnly
        variant="primary"
        className="rounded-[10px]"
        aria-label={t(lang, "send")}
        isDisabled={!canSend}
        onPress={onSend}
      >
        <ArrowUp size={18} weight="bold" />
      </Button>
      <Tooltip.Content>{t(lang, "send")}</Tooltip.Content>
    </Tooltip>
  );

  return (
    <div style={{ "--surface-shadow": COMPOSER_SHADOW } as CSSProperties}>
      <Surface variant="default" className="w-full rounded-[20px] border border-[var(--border)] p-3 transition-colors duration-150 focus-within:border-[var(--field-border-focus)]">
        <div className={compact ? "flex items-end gap-2" : undefined}>
          <TextField value={value} onChange={onChange} aria-label={label} className="w-full">
            <TextArea
              variant="secondary"
              className="resize-none border-0 bg-transparent shadow-none"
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
                <Select.Trigger className="border-0 bg-transparent shadow-none data-[focus-visible=true]:bg-default">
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
                <Select.Trigger className="border-0 bg-transparent shadow-none data-[focus-visible=true]:bg-default">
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
