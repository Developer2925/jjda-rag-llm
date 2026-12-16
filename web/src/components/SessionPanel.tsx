import { useEffect, useState, type ReactNode } from "react";
import { Button, Chip, Drawer, Dropdown, Label, Meter, Tabs, toast } from "@heroui/react";
import { DownloadSimple, X } from "@phosphor-icons/react";
import {
  exportUrl,
  getSessionDetails,
  type Citation,
  type PerfSummary,
  type SessionDetails,
  type Turn,
} from "../api";
import { fmt, t, type Lang } from "../i18n";
import { Scroll } from "./Scroll";
import { CheckStrip, LineChart, ScoreDots, StackedBars, type Check } from "./charts";

type Props = {
  lang: Lang;
  sessionId: string;
  /** Changes when the chat changes (new message, answer finished), so the panel reloads. */
  version: string;
  onClose: () => void;
};

type Tab = "context" | "performance" | "sources";

const PROMPT_INTRO =
  "Below is a session from JJDA Assist, a local, offline assistant for dental incident reports in Japan. " +
  "Use it as context for the next question.\n\n";
const WINDOW = 10; // turns drawn in the charts

const num = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n.toLocaleString("en-US"));
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? "–" : (ms / 1000).toFixed(1));

function jst(stamp: string | undefined, lang: Lang) {
  if (!stamp) return "–";
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return stamp;
  const text = new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${text} JST`;
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-[var(--muted)]">{label}</p>
      <p className="mt-0.5 break-words font-mono text-[13px] leading-5 text-[var(--foreground)]">{children}</p>
    </div>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-3">
      <h3 className="text-[13px] font-medium">{title}</h3>
      {hint ? <span className="text-[12px] text-[var(--muted)]">{hint}</span> : null}
    </div>
  );
}

function Tile({ label, value, hint, ok = false }: { label: string; value: string; hint: string; ok?: boolean }) {
  return (
    <div className="rounded-xl bg-[var(--surface-secondary)] p-3.5">
      <p className="text-[12px] text-[var(--muted)]">{label}</p>
      <p className="mt-1 font-mono text-[22px] leading-7 text-[var(--surface-foreground)]">{value}</p>
      <p className={`mt-1 text-[11px] ${ok ? "text-[var(--success)]" : "text-[var(--muted)]"}`}>{hint}</p>
    </div>
  );
}

function ContextTab({ d, lang }: { d: SessionDetails; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const used = d.context_used;
  const pct = used === null ? null : Math.min(100, Math.round((used / d.context_limit) * 100));
  const mode = d.agent_id ? `agent: ${d.agent_id}` : d.skill_id ? `skill: ${d.skill_id}` : t(lang, "modeChat");
  const id = d.session.id;
  return (
    <div className="flex flex-col gap-6">
      <Meter
        aria-label={t(lang, "ctxWindow")}
        value={pct ?? 0}
        color={pct !== null && pct >= 90 ? "danger" : pct !== null && pct >= 75 ? "warning" : "accent"}
        size="sm"
      >
        <Label>{t(lang, "ctxWindow")}</Label>
        <Meter.Output>{pct === null ? t(lang, "notRecorded") : `${pct}%`}</Meter.Output>
        <Meter.Track>
          <Meter.Fill />
        </Meter.Track>
      </Meter>
      <p className="-mt-4 text-[12px] text-[var(--muted)]">
        {used === null
          ? t(lang, "notRecorded")
          : fmt(t(lang, "ctxOf"), { used: num(used), limit: num(d.context_limit) })}
        {d.context_estimated ? ` · ${t(lang, "ctxEstimated")}` : ""}
      </p>

      {d.compaction ? (
        <div>
          <SectionTitle title={t(lang, "compactSummary")} />
          <p className="mb-2 text-[12px] text-[var(--muted)]">
            {fmt(t(lang, "compactCovered"), { n: d.compaction.covered })}
            {d.compaction.at ? ` · ${d.compaction.at}` : ""}
          </p>
          <p className={`whitespace-pre-wrap text-[13px] ${open ? "" : "line-clamp-4"}`}>{d.compaction.text}</p>
          <Button size="sm" variant="ghost" className="mt-1 -ml-2" onPress={() => setOpen(!open)}>
            {t(lang, open ? "showLess" : "showMore")}
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Cell label={t(lang, "dSession")}>{`${id.slice(0, 8)}…${id.slice(-4)}`}</Cell>
        <Cell label={t(lang, "dMessages")}>{d.messages_total}</Cell>
        <Cell label={t(lang, "dProvider")}>{d.provider}</Cell>
        <Cell label={t(lang, "dModel")}>{d.model ?? "–"}</Cell>
        <Cell label={t(lang, "dMode")}>{mode}</Cell>
        <Cell label={t(lang, "dLimit")}>{num(d.context_limit)}</Cell>
        <Cell label={t(lang, "dUsage")}>{pct === null ? "–" : `${pct}%`}</Cell>
        <Cell label={t(lang, "dSources")}>{d.sources.length}</Cell>
        <Cell label={t(lang, "dInput")}>{num(d.tokens.input)}</Cell>
        <Cell label={t(lang, "dOutput")}>{num(d.tokens.output)}</Cell>
        <Cell label={t(lang, "dTotal")}>{num(d.tokens.total)}</Cell>
        <Cell label={t(lang, "dNetwork")}>{t(lang, "localOnly")}</Cell>
        <Cell label={t(lang, "dCreated")}>{jst(d.session.created_at, lang)}</Cell>
        <Cell label={t(lang, "dActivity")}>{jst(d.session.updated_at, lang)}</Cell>
      </div>

      <div>
        <SectionTitle title={t(lang, "msgsTitle")} />
        <ul className="divide-y divide-[var(--separator)] rounded-xl border border-[var(--separator)]">
          {d.messages.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[13px]">{m.role === "user" ? t(lang, "you") : t(lang, "assistant")}</p>
                <p className="truncate text-[11px] text-[var(--muted)]">{jst(m.created_at, lang)}</p>
              </div>
              <p className="shrink-0 font-mono text-[11px] text-[var(--muted)]">
                {m.prompt_tokens === null ? "" : `↑${num(m.prompt_tokens)} ↓${num(m.completion_tokens)}`}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function checkOf(turn: Turn): Check {
  const m = turn.metrics;
  if (!m) return null;
  if (m.outcome === "ok") return m.ungrounded ? "warn" : "ok";
  if (m.outcome === "fallback" || m.outcome === "error") return "fallback";
  return "none";
}

function Count({ label, n, tone }: { label: string; n: number; tone: "ok" | "warn" | "off" }) {
  const cls =
    tone === "ok"
      ? "bg-[color-mix(in_oklab,var(--success)_16%,transparent)] text-[var(--success)]"
      : tone === "warn"
        ? "bg-[color-mix(in_oklab,var(--warning)_18%,transparent)] text-[var(--warning)]"
        : "bg-[var(--default)] text-[var(--muted)]";
  return (
    <Chip className={cls}>
      <Chip.Label>
        {label} <span className="font-mono">{n}</span>
      </Chip.Label>
    </Chip>
  );
}

function PerformanceTab({ d, lang }: { d: SessionDetails; lang: Lang }) {
  const s: PerfSummary = d.summary;
  if (s.turns_measured === 0) {
    return <p className="text-[13px] text-[var(--muted)]">{t(lang, "noPerf")}</p>;
  }
  const turns = d.turns.slice(-WINDOW);
  const first = turns[0]?.index ?? 1;
  const name = (turn: Turn) => fmt(t(lang, "turnN"), { n: turn.index });
  const unitS = t(lang, "unitS");
  const answered = d.turns.filter((x) => x.metrics?.outcome === "ok");
  const slowest = answered.reduce<Turn | null>(
    (a, x) => (a === null || (x.metrics?.total_ms ?? 0) > (a.metrics?.total_ms ?? 0) ? x : a),
    null,
  );
  const grounded = answered.length - s.ungrounded_turns;
  const peakPct = s.peak_context === null ? 0 : Math.round((s.peak_context / d.context_limit) * 100);
  const maxTps = Math.max(40, Math.ceil(Math.max(0, ...turns.map((x) => x.metrics?.gen_tps ?? 0)) / 10) * 10);

  return (
    <div className="flex flex-col gap-7">
      <div className="grid grid-cols-2 gap-2">
        <Tile
          label={t(lang, "kpiAvg")}
          value={`${secs(s.avg_total_ms)} ${t(lang, "unitS")}`}
          hint={fmt(t(lang, "hintSlowest"), { s: secs(s.max_total_ms), n: slowest?.index ?? "–" })}
        />
        <Tile
          label={t(lang, "kpiSpeed")}
          value={s.avg_gen_tps === null ? "–" : `${Math.round(s.avg_gen_tps)} tok/s`}
          hint={fmt(t(lang, "hintAvgTurns"), { n: answered.length })}
        />
        <Tile
          label={t(lang, "kpiGrounded")}
          value={s.grounded_rate === null ? "–" : `${Math.round(s.grounded_rate * 100)}%`}
          hint={fmt(t(lang, "hintPassed"), { a: grounded, b: answered.length })}
          ok={s.grounded_rate !== null && s.grounded_rate >= 0.8}
        />
        <Tile
          label={t(lang, "kpiPeak")}
          value={num(s.peak_context)}
          hint={fmt(t(lang, "hintLimit"), { p: peakPct, limit: num(d.context_limit) })}
        />
      </div>

      <section>
        <SectionTitle title={t(lang, "chResponse")} hint={`${t(lang, "unitS")}`} />
        <StackedBars
          first={first}
          label={t(lang, "chResponse")}
          bars={turns.map((x) =>
            x.metrics
              ? {
                  retrieval: (x.metrics.retrieval_ms ?? 0) / 1000,
                  generation: (x.metrics.generation_ms ?? 0) / 1000,
                  tip: {
                    head: name(x),
                    sub: x.model ?? undefined,
                    rows: [
                      { label: t(lang, "tipTotal"), value: `${secs(x.metrics.total_ms)} ${unitS}` },
                      { label: t(lang, "legendGen"), value: `${secs(x.metrics.generation_ms)} ${unitS}`, swatch: "accent" },
                      { label: t(lang, "legendRetr"), value: `${secs(x.metrics.retrieval_ms)} ${unitS}`, swatch: "neutral" },
                    ],
                  },
                }
              : null,
          )}
        />
        <div className="mt-2 flex gap-4 text-[11px] text-[var(--muted)]">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-[2px] bg-[var(--accent)]" />
            {t(lang, "legendGen")}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-[2px] bg-[var(--field-border)]" />
            {t(lang, "legendRetr")}
          </span>
        </div>
      </section>

      <section>
        <SectionTitle title={t(lang, "chContext")} />
        <LineChart
          first={first}
          label={t(lang, "chContext")}
          max={d.context_limit}
          limit={d.context_limit}
          limitLabel={fmt(t(lang, "chLimit"), { n: num(d.context_limit) })}
          points={turns.map((x) => {
            const total = x.prompt_tokens === null ? null : x.prompt_tokens + (x.completion_tokens ?? 0);
            return {
              value: total,
              tip:
                total === null
                  ? null
                  : {
                      head: name(x),
                      sub: x.model ?? undefined,
                      rows: [
                        { label: t(lang, "tipPrompt"), value: num(x.prompt_tokens) },
                        { label: t(lang, "tipAnswer"), value: num(x.completion_tokens) },
                        { label: t(lang, "tipContext"), value: num(total) },
                        { label: t(lang, "tipOfLimit"), value: `${Math.round((total / d.context_limit) * 100)}%` },
                      ],
                    },
            };
          })}
        />
      </section>

      <section>
        <SectionTitle title={t(lang, "chSpeed")} hint={s.avg_gen_tps === null ? undefined : `avg ${Math.round(s.avg_gen_tps)}`} />
        <LineChart
          first={first}
          tone="neutral"
          valueLabels
          label={t(lang, "chSpeed")}
          max={maxTps}
          points={turns.map((x) => ({
            value: x.metrics?.gen_tps ?? null,
            tip:
              x.metrics?.gen_tps == null
                ? null
                : {
                    head: name(x),
                    sub: x.model ?? undefined,
                    rows: [
                      { label: t(lang, "tipSpeed"), value: `${Math.round(x.metrics.gen_tps)} tok/s` },
                      { label: t(lang, "tipAnswer"), value: num(x.completion_tokens) },
                      { label: t(lang, "legendGen"), value: `${secs(x.metrics.generation_ms)} ${unitS}` },
                    ],
                  },
          }))}
        />
      </section>

      <section>
        <SectionTitle title={t(lang, "chRetrieval")} hint={t(lang, "chRetrievalSub")} />
        <ScoreDots
          label={t(lang, "chRetrieval")}
          hitsLabel={(n) => fmt(t(lang, "hitsCount"), { n })}
          dots={turns.map((x) =>
            x.metrics
              ? {
                  score: x.metrics.top_score,
                  hits: x.metrics.hits,
                  tip: {
                    head: name(x),
                    sub: x.model ?? undefined,
                    rows: [
                      {
                        label: t(lang, "tipTopScore"),
                        value: x.metrics.top_score === null ? "–" : x.metrics.top_score.toFixed(2),
                        swatch: x.metrics.top_score !== null && x.metrics.top_score < 0.5 ? "warn" : "accent",
                      },
                      { label: t(lang, "tipHits"), value: num(x.metrics.hits) },
                      ...(x.metrics.top_score !== null && x.metrics.top_score < 0.5
                        ? [{ label: t(lang, "tipWeak"), value: "< 0.5" }]
                        : []),
                    ],
                  },
                }
              : null,
          )}
        />
      </section>

      <section>
        <SectionTitle title={t(lang, "chChecks")} hint={t(lang, "chChecksSub")} />
        <div className="mb-3 flex flex-wrap gap-1.5">
          <Count label={t(lang, "ckGrounded")} n={grounded} tone="ok" />
          <Count label={t(lang, "ckUnverified")} n={s.ungrounded_turns} tone={s.ungrounded_turns ? "warn" : "off"} />
          <Count label={t(lang, "ckNoSources")} n={s.no_source_turns} tone="off" />
          <Count label={t(lang, "ckFallback")} n={s.fallback_turns} tone="off" />
        </div>
        <CheckStrip
          first={first}
          label={t(lang, "chChecks")}
          checks={turns.map(checkOf)}
          tips={turns.map((x) => {
            const c = checkOf(x);
            if (!c || !x.metrics) return null;
            const verdict =
              c === "ok" ? "ckGrounded" : c === "warn" ? "ckUnverified" : c === "fallback" ? "ckFallback" : "ckNoSources";
            return {
              head: name(x),
              sub: x.model ?? undefined,
              rows: [
                { label: t(lang, "tipCheck"), value: t(lang, verdict) },
                { label: t(lang, "tipHits"), value: num(x.metrics.hits) },
              ],
            };
          })}
        />
      </section>

      <section>
        <SectionTitle title={t(lang, "chModels")} />
        <ul className="flex flex-col gap-2.5 lg:hidden">
          {s.by_model.map((m) => (
            <li key={m.model ?? "?"} className="rounded-xl border border-[var(--separator)] bg-[var(--surface)] px-3.5 py-3">
              <p className="truncate text-[15px] font-semibold">{m.model ?? "–"}</p>
              <dl className="mt-2.5 grid grid-cols-4 gap-2">
                {[
                  [t(lang, "colTurns"), String(m.turns)],
                  [t(lang, "colAvg"), `${secs(m.avg_total_ms)} ${t(lang, "unitS")}`],
                  [t(lang, "colSpeed"), m.avg_gen_tps === null ? "–" : `${m.avg_gen_tps} t/s`],
                  [t(lang, "colFlagged"), String(m.ungrounded_turns)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[12px] text-[var(--muted)]">{label}</dt>
                    <dd className="text-[14px] font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-hidden rounded-xl border border-[var(--separator)] text-[12px] lg:block">
          <div className="grid grid-cols-[1.6fr_0.6fr_0.9fr_1fr_0.9fr] gap-1 bg-[var(--surface-secondary)] px-3 py-2 text-[11px] text-[var(--muted)]">
            <span>{t(lang, "colModel")}</span>
            <span className="text-right">{t(lang, "colTurns")}</span>
            <span className="text-right">{t(lang, "colAvg")}</span>
            <span className="text-right">{t(lang, "colSpeed")}</span>
            <span className="text-right">{t(lang, "colFlagged")}</span>
          </div>
          {s.by_model.map((m) => (
            <div
              key={m.model ?? "?"}
              className="grid grid-cols-[1.6fr_0.6fr_0.9fr_1fr_0.9fr] gap-1 border-t border-[var(--separator)] px-3 py-2.5"
            >
              <span className="truncate">{m.model ?? "–"}</span>
              <span className="text-right font-mono">{m.turns}</span>
              <span className="text-right font-mono">{secs(m.avg_total_ms)} {t(lang, "unitS")}</span>
              <span className="text-right font-mono">{m.avg_gen_tps === null ? "–" : `${m.avg_gen_tps} t/s`}</span>
              <span className="text-right font-mono">{m.ungrounded_turns}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-4 text-[var(--muted)]">{t(lang, "perfNote")}</p>
      </section>
    </div>
  );
}

function SourcesTab({ d, lang }: { d: SessionDetails; lang: Lang }) {
  if (!d.sources.length) return <p className="text-[13px] text-[var(--muted)]">{t(lang, "srcEmpty")}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {d.sources.map((c: Citation & { count: number }, i) => {
        const score = Math.max(0, Math.min(1, c.score ?? 0));
        return (
          <li key={`${c.volume}-${c.page}-${i}`} className="rounded-xl border border-[var(--separator)] p-3.5">
            <p className="text-[13px] font-medium leading-5">{c.article_title || `p.${c.page ?? "?"}`}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
              <Chip size="sm" variant="secondary">
                <Chip.Label>{`vol.${c.volume ?? "?"} · p.${c.page ?? "?"}`}</Chip.Label>
              </Chip>
              <span>{fmt(t(lang, "srcCited"), { n: c.count })}</span>
            </div>
            <Meter aria-label={t(lang, "srcRelevance")} value={Math.round(score * 100)} size="sm" className="mt-3">
              <Label>{t(lang, "srcRelevance")}</Label>
              <Meter.Output>{score.toFixed(2)}</Meter.Output>
              <Meter.Track>
                <Meter.Fill />
              </Meter.Track>
            </Meter>
            {c.snippet ? (
              <p className="mt-3 line-clamp-4 text-[12px] leading-5 text-[var(--default-foreground)]">{c.snippet}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function PanelBody({ lang, sessionId, version, onClose, sheet }: Props & { sheet?: boolean }) {
  const [tab, setTab] = useState<Tab>("context");
  const [details, setDetails] = useState<SessionDetails | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getSessionDetails(sessionId)
      .then((d) => {
        if (!live) return;
        setDetails(d);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [sessionId, version]);

  const onExport = async (key: string | number) => {
    if (key === "md" || key === "json") {
      // The server answers with Content-Disposition: attachment, so the page stays where it is.
      window.location.assign(exportUrl(sessionId, key));
      return;
    }
    if (key !== "copy") return;
    try {
      const res = await fetch(exportUrl(sessionId, "md"));
      if (!res.ok) throw new Error("export");
      await navigator.clipboard.writeText(PROMPT_INTRO + (await res.text()));
      toast(t(lang, "copied"), { timeout: 3000 });
    } catch {
      toast(t(lang, "copyFailed"), { variant: "danger", timeout: 4000 });
    }
  };

  const exportMenu = (
    <Dropdown>
            <Button isIconOnly size="sm" variant="ghost" aria-label={t(lang, "exportTitle")}>
              <DownloadSimple size={18} />
            </Button>
            <Dropdown.Popover placement="bottom end">
              <Dropdown.Menu onAction={(key) => void onExport(key)}>
                <Dropdown.Item id="md" textValue={t(lang, "exportMd")}>
                  <Label>{t(lang, "exportMd")}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="json" textValue={t(lang, "exportJson")}>
                  <Label>{t(lang, "exportJson")}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="copy" textValue={t(lang, "exportCopy")}>
                  <Label>{t(lang, "exportCopy")}</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
              <p className="max-w-[260px] px-3 pb-3 pt-1 text-[11px] leading-4 text-[var(--warning)]">
                {t(lang, "exportWarn")}
              </p>
            </Dropdown.Popover>
          </Dropdown>
  );
  const closeBtn = (
    <Button isIconOnly size="sm" variant="ghost" aria-label={t(lang, "panelClose")} onPress={onClose}>
            <X size={18} />
          </Button>
  );

  return (
    <>
      <Tabs
        selectedKey={tab}
        onSelectionChange={(key) => setTab(String(key) as Tab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {sheet ? (
          <div className="flex items-center gap-1 px-5 pt-1">
            <h2 className="flex-1 font-serif text-[26px] font-medium leading-[1.15]">{t(lang, "insights")}</h2>
            {exportMenu}
            {closeBtn}
          </div>
        ) : null}
        <div className={sheet ? "px-5 py-2" : "flex items-center gap-2 px-4 py-3"}>
          <Tabs.ListContainer className={sheet ? "w-full" : undefined}>
            <Tabs.List aria-label={t(lang, "panelOpen")} className={sheet ? "w-full" : undefined}>
              <Tabs.Tab id="context" className={sheet ? "flex-1" : undefined}>
                {t(lang, "tabContext")}
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="performance" className={sheet ? "flex-1" : undefined}>
                {t(lang, "tabPerformance")}
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="sources" className={sheet ? "flex-1" : undefined}>
                {t(lang, "tabSources")}
                {details?.sources.length ? (
                  <span className="ml-1.5 text-[11px] text-[var(--muted)]">{details.sources.length}</span>
                ) : null}
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
          {!sheet ? <div className="flex-1" /> : null}
          {!sheet ? exportMenu : null}
          {!sheet ? closeBtn : null}
        </div>

        <Scroll wrapperClassName="min-h-0 flex-1" className="px-5 pb-8 pt-3">
          {failed && !details ? (
            <p className="text-[13px] text-[var(--danger)]">{t(lang, "panelLoadFailed")}</p>
          ) : details ? (
            <>
              <Tabs.Panel id="context">
                <ContextTab d={details} lang={lang} />
              </Tabs.Panel>
              <Tabs.Panel id="performance">
                <PerformanceTab d={details} lang={lang} />
              </Tabs.Panel>
              <Tabs.Panel id="sources">
                <SourcesTab d={details} lang={lang} />
              </Tabs.Panel>
            </>
          ) : null}
        </Scroll>
      </Tabs>
    </>
  );
}

/** Desktop: fixed 400 px column beside the chat. Hidden under lg; phones get InsightsSheet. */
export function SessionPanel(p: Props) {
  return (
    <aside
      aria-label={t(p.lang, "panelOpen")}
      className="hidden h-full w-[400px] shrink-0 flex-col border-l border-[var(--separator)] bg-[var(--background)] lg:flex"
    >
      <PanelBody {...p} />
    </aside>
  );
}

/** Phone and small tablet: the same three tabs in a bottom Drawer. Mounted only while open. */
export function InsightsSheet({ isOpen, ...p }: Props & { isOpen: boolean }) {
  return (
    <Drawer.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && p.onClose()}>
      <Drawer.Content placement="bottom">
        <Drawer.Dialog aria-label={t(p.lang, "insights")} className="flex h-[92dvh] flex-col rounded-t-3xl p-0">
          {isOpen ? <PanelBody {...p} sheet /> : null}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
