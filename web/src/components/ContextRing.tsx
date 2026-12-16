import { Button, ListBox, Popover, ProgressCircle, Select, Switch } from "@heroui/react";
import { ArrowsInLineVertical } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import { AUTO_COMPACT_OPTIONS, type ContextUsage } from "../useChat";

type Props = {
  lang: Lang;
  context: ContextUsage | null;
  /** A turn or a compaction is running. */
  busy: boolean;
  compacting: boolean;
  /** Auto-compact threshold in thousands of tokens; 0 is off. */
  autoK: number;
  onAutoK: (k: number) => void;
  onCompact: () => void;
};

const DEFAULT_AUTO_K = 4;

/** Ring that fills with the context the chat carries. Click: compact now, or set auto-compact. */
export function ContextRing({ lang, context, busy, compacting, autoK, onAutoK, onCompact }: Props) {
  const used = context?.used ?? null;
  const limit = context?.limit ?? 8192;
  const pct = used === null ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const color = pct >= 90 ? "danger" : pct >= 75 ? "warning" : "accent";
  const k = (n: number) => `${(n / 1000).toFixed(1)}k`;

  return (
    <Popover>
      <Button
        variant="ghost"
        className="h-9 shrink-0 gap-1.5 rounded-[10px] px-2 text-[12px] tabular-nums text-[var(--muted)]"
        aria-label={`${t(lang, "ctxWindow")}: ${used === null ? t(lang, "notRecorded") : `${pct}%`}`}
      >
        <ProgressCircle
          aria-label={t(lang, "ctxWindow")}
          size="md"
          color={color}
          value={pct}
          isIndeterminate={compacting}
        >
          <ProgressCircle.Track>
            <ProgressCircle.TrackCircle className="stroke-[color-mix(in_oklab,var(--foreground)_18%,transparent)]" />
            <ProgressCircle.FillCircle />
          </ProgressCircle.Track>
        </ProgressCircle>
        {used === null ? null : <span>{pct}%</span>}
      </Button>
      <Popover.Content placement="top end" className="w-[300px]">
        <Popover.Dialog className="flex flex-col gap-4 p-4">
          <div>
            <Popover.Heading>{t(lang, "ctxWindow")}</Popover.Heading>
            <p className="mt-1 text-[13px] text-[var(--muted)]">
              {used === null
                ? t(lang, "notRecorded")
                : `${fmt(t(lang, "ctxOf"), { used: k(used), limit: k(limit) })} · ${pct}%`}
            </p>
            {context?.estimated ? (
              <p className="mt-1 text-[12px] text-[var(--muted)]">{t(lang, "ctxEstimated")}</p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              isDisabled={busy || !context?.canCompact}
              onPress={onCompact}
            >
              <ArrowsInLineVertical size={16} />
              {t(lang, "compactNow")}
            </Button>
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "compactHelp")}</p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[14px] font-medium">{t(lang, "autoCompact")}</p>
              <Switch isSelected={autoK > 0} onChange={(on) => onAutoK(on ? DEFAULT_AUTO_K : 0)}>
                <Switch.Content aria-label={t(lang, "autoCompact")}>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>
            </div>
            {autoK > 0 ? (
              <Select
                variant="secondary"
                aria-label={t(lang, "autoCompact")}
                selectedKey={String(autoK)}
                onSelectionChange={(key) => {
                  if (key != null) onAutoK(Number(key));
                }}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {AUTO_COMPACT_OPTIONS.filter((n) => n > 0).map((n) => (
                      <ListBox.Item key={n} id={String(n)}>
                        {fmt(t(lang, "autoCompactAt"), { n })}
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            ) : null}
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "autoCompactHelp")}</p>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
