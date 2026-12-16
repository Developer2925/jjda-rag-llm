import { Button, ProgressBar, Spinner } from "@heroui/react";
import { fmt, t, type Lang } from "../i18n";
import type { SummaryRun } from "../useChat";

type Props = { lang: Lang; run: SummaryRun; model: string; elapsed: number; stopping: boolean; onCancel: () => void };

/** Share of the work done: one step per part plus the last call. Unknown (null) until the file is cut into parts. */
function progressOf(run: SummaryRun): number | null {
  if (run.stage === "part") return ((run.i - 1) / (run.n + 1)) * 100;
  if (run.stage === "merge" || run.stage === "final") return run.parts > 0 ? (run.parts / (run.parts + 1)) * 100 : null;
  return null;
}

/** What the chat shows while a file is summarized: which part, with which model, how long. */
export function SummaryNotice({ lang, run, model, elapsed, stopping, onCancel }: Props) {
  const value = progressOf(run);
  const line =
    run.stage === "part"
      ? fmt(t(lang, "summaryPart"), { i: String(run.i), n: String(run.n), first: String(run.first ?? ""), last: String(run.last ?? ""), model, s: elapsed })
      : run.stage === "merge"
        ? fmt(t(lang, "summaryMerge"), { model, s: elapsed })
        : run.stage === "final"
          ? fmt(t(lang, "summaryFinal"), { model, s: elapsed })
          : fmt(t(lang, "summaryStarting"), { s: elapsed });
  const title = fmt(t(lang, "summaryTitle"), { name: run.name });
  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-2 rounded-[12px] border border-[var(--border)] px-4 py-3 text-[13px]"
    >
      <div className="flex items-center gap-2 font-medium">
        <Spinner size="sm" />
        <span className="min-w-0 break-words">{title}</span>
        <Button size="sm" variant="secondary" className="ml-auto shrink-0" isDisabled={stopping} onPress={onCancel}>
          {t(lang, stopping ? "stopping" : "summaryCancel")}
        </Button>
      </div>
      <ProgressBar size="sm" aria-label={title} isIndeterminate={value === null} value={value ?? 0}>
        <ProgressBar.Track>
          <ProgressBar.Fill />
        </ProgressBar.Track>
      </ProgressBar>
      <p className="text-[12px] text-[var(--muted)]">{line}</p>
    </section>
  );
}
