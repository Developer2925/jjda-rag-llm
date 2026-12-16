import { ProgressBar, Spinner } from "@heroui/react";
import { CheckCircle } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { CompactionRun } from "../useChat";

type Props = { lang: Lang; run: CompactionRun; model: string; elapsed: number };

/** What the chat shows while it compacts (why, with which model, how long), then the result for a few seconds. */
export function CompactionNotice({ lang, run, model, elapsed }: Props) {
  const running = run.phase === "running";
  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-2 rounded-[12px] border border-[var(--border)] px-4 py-3 text-[13px]"
    >
      <div className="flex items-center gap-2 font-medium">
        {running ? (
          <Spinner size="sm" />
        ) : (
          <CheckCircle size={16} weight="fill" className="text-[var(--success)]" />
        )}
        {t(lang, running ? (run.auto ? "compactTitleAuto" : "compactTitleManual") : "compactDone")}
      </div>
      {run.auto && run.fromPct !== null && run.limitPct > 0 ? (
        <p className="text-[12px] text-[var(--muted)]">
          {fmt(t(lang, "compactReached"), { used: String(run.fromPct), limit: String(run.limitPct) })}
        </p>
      ) : null}
      {running ? (
        <>
          <ProgressBar isIndeterminate size="sm" aria-label={t(lang, "compactTitleManual")}>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <p className="text-[12px] text-[var(--muted)]">{fmt(t(lang, "compacting"), { model, s: elapsed })}</p>
        </>
      ) : run.fromPct !== null && run.toPct !== null ? (
        <p className="text-[12px] text-[var(--muted)]">
          {fmt(t(lang, "compactShrank"), { from: String(run.fromPct), to: String(run.toPct) })}
        </p>
      ) : null}
    </section>
  );
}
