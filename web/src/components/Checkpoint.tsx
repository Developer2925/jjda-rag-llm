import { useState } from "react";
import { Button, Disclosure } from "@heroui/react";
import { BookmarkSimple } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Checkpoint as Point } from "../useChat";

/** Marks where the chat was compacted: everything above it reaches the model only as the summary. */
export function Checkpoint({ lang, point }: { lang: Lang; point: Point }) {
  const [open, setOpen] = useState(false);
  const parts = [
    t(lang, point.auto ? "checkpointAuto" : "checkpoint"),
    fmt(t(lang, "compactCovered"), { n: point.covered }),
    point.at,
    point.fromPct != null && point.toPct != null ? `${point.fromPct}% → ${point.toPct}%` : null,
  ].filter(Boolean);
  return (
    <div role="group" aria-label={t(lang, "checkpoint")} className="flex flex-col items-center gap-1">
      <div className="flex w-full items-center gap-3 text-[12px] text-[var(--muted)]">
        <span className="h-px flex-1 bg-[var(--separator)]" />
        <BookmarkSimple size={14} weight="fill" className="shrink-0 text-[var(--accent)]" />
        <span className="text-center">{parts.join(" · ")}</span>
        <span className="h-px flex-1 bg-[var(--separator)]" />
      </div>
      <Disclosure isExpanded={open} onExpandedChange={setOpen} className="w-full">
        <Disclosure.Heading className="flex justify-center">
          <Button slot="trigger" variant="ghost" size="sm" className="text-[12px] text-[var(--muted)]">
            {t(lang, "compactSummary")}
            <Disclosure.Indicator />
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>
            <p className="whitespace-pre-wrap rounded-[10px] bg-[var(--surface-secondary)] px-3 py-2 text-[13px]">
              {point.text}
            </p>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </div>
  );
}
