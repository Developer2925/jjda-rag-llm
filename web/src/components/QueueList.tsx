import { Button, Surface, Tooltip } from "@heroui/react";
import { ArrowBendDownRight, Play, X } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import type { QueueItem } from "../useChat";

type Props = {
  lang: Lang;
  items: QueueItem[];
  paused: boolean;
  busy: boolean;
  onSteer: (id: string) => void;
  onRemove: (id: string) => void;
  onResume: () => void;
};

/** Requests waiting for the running task. Steer runs one now; the rest keep their order. */
export function QueueList({
  lang,
  items,
  paused,
  busy,
  onSteer,
  onRemove,
  onResume,
}: Props) {
  if (items.length === 0) return null;
  return (
    <Surface
      variant="default"
      className="field-card mb-2 w-full rounded-[16px] border-0 p-2"
    >
      <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-0.5">
        <p className="text-[12px] font-medium text-[var(--muted)]">
          {paused ? t(lang, "queuePaused") : t(lang, "queued")} · {items.length}
        </p>
        {paused && !busy ? (
          <Button size="sm" variant="ghost" onPress={onResume}>
            <Play size={14} weight="fill" />
            {t(lang, "resume")}
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-1 rounded-[10px] px-2 py-1"
          >
            <p className="min-w-0 flex-1 truncate text-[14px]">{item.text}</p>
            <Tooltip delay={300}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={t(lang, "steer")}
                onPress={() => onSteer(item.id)}
              >
                <ArrowBendDownRight size={16} />
              </Button>
              <Tooltip.Content>{t(lang, "steerHelp")}</Tooltip.Content>
            </Tooltip>
            <Tooltip delay={300}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={t(lang, "removeQueued")}
                onPress={() => onRemove(item.id)}
              >
                <X size={16} />
              </Button>
              <Tooltip.Content>{t(lang, "removeQueued")}</Tooltip.Content>
            </Tooltip>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
