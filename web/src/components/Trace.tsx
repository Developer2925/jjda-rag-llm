import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Disclosure, Spinner } from "@heroui/react";
import {
  Brain,
  CheckCircle,
  Files,
  ListChecks,
  MagnifyingGlass,
  PencilSimpleLine,
  WarningCircle,
} from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Citation } from "../api";
import { totalMs, type TraceStep } from "../lib/trace";

function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => set((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [on]);
}

function chipLabel(c: Citation) {
  return `vol.${c.volume ?? "?"} · p.${c.page ?? "?"}`;
}

/** The title says the state in words (running or done, failed): colour and motion do not reach a screen reader. */
function title(step: TraceStep, lang: Lang): string {
  const running = step.state === "running";
  let text = "";
  if (step.kind === "search") text = t(lang, running ? "traceSearching" : "traceSearched");
  else if (step.kind === "sources")
    text = step.count ? fmt(t(lang, "traceFound"), { n: step.count }) : t(lang, "traceNone");
  else if (step.kind === "write")
    text = fmt(t(lang, running ? "traceWriting" : "traceWrote"), { model: step.model ?? "" });
  else if (step.kind === "think") text = t(lang, running ? "traceThinking" : "traceThought");
  else text = step.text ?? "";
  return step.state === "error" ? `${text} (${t(lang, "traceFailed")})` : text;
}

function StepIcon({ step }: { step: TraceStep }) {
  if (step.state === "running") return <Spinner size="sm" />;
  if (step.state === "error") return <WarningCircle size={16} className="text-[var(--danger)]" />;
  if (step.kind === "search") return <MagnifyingGlass size={16} />;
  if (step.kind === "sources") return <Files size={16} />;
  if (step.kind === "write") return <PencilSimpleLine size={16} />;
  if (step.kind === "think") return <Brain size={16} />;
  return <ListChecks size={16} />;
}

function duration(step: TraceStep): string {
  if (step.kind === "sources") return "";
  const ms = (step.endedAt ?? Date.now()) - step.startedAt;
  return step.state === "running" ? `${Math.floor(ms / 1000)}s` : `${(ms / 1000).toFixed(1)}s`;
}

function Line({ step, lang, children }: { step: TraceStep; lang: Lang; children?: ReactNode }) {
  const running = step.state === "running";
  return (
    <>
      <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
        <StepIcon step={step} />
      </span>
      <span className={`min-w-0 truncate ${running ? "trace-shimmer" : ""}`}>{title(step, lang)}</span>
      <span aria-hidden="true" className="shrink-0 text-[12px] tabular-nums opacity-70">
        {duration(step)}
      </span>
      {children}
    </>
  );
}

/** The model's thinking: open while it streams, folded once the answer starts, unless the reader chose. */
function ThinkRow({ step, lang }: { step: TraceStep; lang: Lang }) {
  const running = step.state === "running";
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  const expanded = chosen ?? running;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (running && expanded && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [step.text, running, expanded]);
  return (
    <li className="trace-row">
      <Disclosure isExpanded={expanded} onExpandedChange={setChosen}>
        <Disclosure.Heading>
          <Button slot="trigger" variant="ghost" size="sm" className="-ms-2 h-8 gap-2 px-2 text-[13px] font-normal text-[var(--muted)]">
            <Line step={step} lang={lang}>
              <Disclosure.Indicator />
            </Line>
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body className="ms-2 border-s border-[var(--border)] ps-4 pt-1">
            {/* Plain text node, never markdown or HTML. Not a live region: tokens must not be read out one by one. */}
            <div
              ref={box}
              tabIndex={0}
              role="region"
              aria-label={title(step, lang)}
              aria-live="off"
              className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-6 text-[var(--muted)]"
            >
              {step.text}
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)] opacity-80">{t(lang, "traceThinkNote")}</p>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </li>
  );
}

function Row({ step, lang, onOpen }: { step: TraceStep; lang: Lang; onOpen: (c: Citation) => void }) {
  if (step.kind === "think") return <ThinkRow step={step} lang={lang} />;
  if (step.kind === "sources" && step.citations?.length) {
    // Passages are worth a look: the line opens onto one button per source page.
    return (
      <li className="trace-row">
        <Disclosure>
          <Disclosure.Heading>
            <Button slot="trigger" variant="ghost" size="sm" className="-ms-2 h-8 gap-2 px-2 text-[13px] font-normal text-[var(--muted)]">
              <Line step={step} lang={lang}>
                <Disclosure.Indicator />
              </Line>
            </Button>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="flex flex-wrap gap-2 pb-1 ps-6 pt-1">
              {step.citations.map((c, i) => (
                <Button key={i} size="sm" variant="outline" className="rounded-xl" onPress={() => onOpen(c)}>
                  {chipLabel(c)}
                </Button>
              ))}
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      </li>
    );
  }
  return (
    <li className="trace-row flex h-8 items-center gap-2 text-[13px] text-[var(--muted)]">
      <Line step={step} lang={lang} />
    </li>
  );
}

/** The run so far: one line per step the server reported. */
export function TraceList({ steps, lang, onOpen }: { steps: TraceStep[]; lang: Lang; onOpen: (c: Citation) => void }) {
  useTick(steps.some((s) => s.state === "running"));
  return (
    <ol className="m-0 flex list-none flex-col p-0">
      {steps.map((s) => (
        <Row key={s.id} step={s} lang={lang} onOpen={onOpen} />
      ))}
    </ol>
  );
}

/** The finished run, folded under one line above its answer. */
export function TraceSummary({ steps, lang, onOpen }: { steps: TraceStep[]; lang: Lang; onOpen: (c: Citation) => void }) {
  const [open, setOpen] = useState(false);
  const failed = steps.some((s) => s.state === "error");
  const label = fmt(t(lang, failed ? "traceSummaryFailed" : "traceSummary"), {
    s: (totalMs(steps) / 1000).toFixed(1),
    n: steps.length,
  });
  return (
    <Disclosure isExpanded={open} onExpandedChange={setOpen}>
      <Disclosure.Heading>
        <Button slot="trigger" variant="ghost" size="sm" className="-ms-2 h-8 gap-2 px-2 text-[13px] font-normal text-[var(--muted)]">
          <span aria-hidden="true" className="grid size-4 place-items-center">
            {failed ? <WarningCircle size={16} className="text-[var(--danger)]" /> : <CheckCircle size={16} />}
          </span>
          {label}
          <Disclosure.Indicator />
        </Button>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="ms-2 border-s border-[var(--border)] ps-4 pt-1">
          <TraceList steps={steps} lang={lang} onOpen={onOpen} />
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
