/**
 * Small SVG charts for the Performance tab. Hand-drawn on purpose: no chart library, so no new
 * dependency to audit on a machine that must stay offline (decision log 15). Colours come from
 * the theme tokens, so light and dark need no extra work. Every chart has a text label for
 * screen readers and a hover/focus tooltip on each turn.
 */

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

const W = 360;
const css = (v: string) => `var(${v})`;
const MUTED = css("--muted");
const ACCENT = css("--accent");
const GRID = css("--separator");
const AXIS = css("--border");
const NEUTRAL = css("--field-border");
const WARN = css("--warning");
const TEXT = { fontSize: 11, fill: MUTED, fontFamily: "inherit" } as const;
const MONO = { ...TEXT, fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace" } as const;

const slot = (i: number, n: number) => (W / n) * i + W / n / 2;

/** Hover card for one turn: a heading, an optional model line and label/value rows. */
export type Tip = {
  head: string;
  sub?: string;
  rows: { label: string; value: string; swatch?: "accent" | "neutral" | "warn" }[];
};

const tipText = (tip: Tip) => `${tip.head}${tip.sub ? `, ${tip.sub}` : ""}: ${tip.rows.map((r) => `${r.label} ${r.value}`).join(", ")}`;
const SWATCH = { accent: ACCENT, neutral: NEUTRAL, warn: WARN } as const;

type Shown = { tip: Tip; x: number; y: number };
const TipCtx = createContext<{ show: (s: Shown) => void; hide: () => void }>({ show: () => {}, hide: () => {} });

function Frame({ height, label, children }: { height: number; label: string; children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const api = useMemo(() => ({ show: setShown, hide: () => setShown(null) }), []);

  // Centre the card on the mark, then keep it inside the chart's width.
  useLayoutEffect(() => {
    if (!shown || !box.current || !card.current) return;
    const bw = box.current.clientWidth;
    const cw = card.current.offsetWidth;
    const ax = (shown.x / W) * bw;
    card.current.style.left = `${Math.min(Math.max(ax - cw / 2, 0), Math.max(0, bw - cw))}px`;
    card.current.style.top = `${(shown.y / height) * box.current.clientHeight}px`;
  }, [shown, height]);

  return (
    <TipCtx.Provider value={api}>
      <div ref={box} className="relative" onPointerLeave={api.hide}>
        <svg
          role="group"
          aria-label={label}
          viewBox={`0 0 ${W} ${height}`}
          className="block h-auto w-full overflow-visible"
        >
          {children}
        </svg>
        {shown ? (
          <div
            ref={card}
            role="tooltip"
            className="chart-tip pointer-events-none absolute z-20 min-w-[132px] max-w-[220px] rounded-lg border border-[var(--separator)] bg-[var(--overlay)] px-2.5 py-2 text-[12px] leading-4 text-[var(--overlay-foreground)] shadow-[0_2px_10px_rgba(0,0,0,0.08)]"
          >
            <p className="font-medium">{shown.tip.head}</p>
            {shown.tip.sub ? <p className="mt-0.5 break-all text-[11px] text-[var(--muted)]">{shown.tip.sub}</p> : null}
            <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {shown.tip.rows.map((r) => (
                <div key={r.label} className="contents">
                  <dt className="flex items-center gap-1.5 text-[var(--muted)]">
                    {r.swatch ? (
                      <span className="size-2 rounded-[2px]" style={{ background: SWATCH[r.swatch] }} />
                    ) : null}
                    {r.label}
                  </dt>
                  <dd className="text-right font-mono tabular-nums">{r.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </div>
    </TipCtx.Provider>
  );
}

/**
 * One turn's hover column: a faint highlight behind the mark, the tooltip anchored at (ax, ay),
 * and a text label for screen readers. Turns without data get no column and no tooltip.
 */
function Column({
  i,
  n,
  height,
  tip,
  ax,
  ay,
  children,
}: {
  i: number;
  n: number;
  height: number;
  tip: Tip | null | undefined;
  ax: number;
  ay: number;
  children: ReactNode;
}) {
  const { show, hide } = useContext(TipCtx);
  const w = W / n;
  const on = () => tip && show({ tip, x: ax, y: ay });
  return (
    <g
      className="group outline-none"
      tabIndex={tip ? 0 : undefined}
      role={tip ? "img" : undefined}
      aria-label={tip ? tipText(tip) : undefined}
      onPointerEnter={on}
      onFocus={on}
      onBlur={hide}
    >
      <rect
        x={w * i}
        y={0}
        width={w}
        height={height}
        rx={6}
        className={`fill-transparent transition-colors duration-150 ${
          tip
            ? "group-hover:fill-[color-mix(in_oklab,var(--default)_55%,transparent)] group-focus-visible:fill-[color-mix(in_oklab,var(--default)_55%,transparent)]"
            : ""
        }`}
      />
      {children}
    </g>
  );
}

export type Bar = { retrieval: number; generation: number; tip: Tip } | null;

/** Response time per turn: retrieval (grey) under generation (accent). Seconds. */
export function StackedBars({ bars, label, first = 1 }: { bars: Bar[]; label: string; first?: number }) {
  const base = 92;
  const top = Math.max(4, ...bars.map((b) => (b ? b.retrieval + b.generation : 0)));
  const max = Math.ceil(top / 2) * 2;
  const n = bars.length;
  return (
    <Frame height={112} label={label}>
      <line x1={0} x2={W} y1={base / 2} y2={base / 2} stroke={GRID} />
      {bars.map((b, i) => {
        const x = slot(i, n);
        const retrieval = b ? Math.max(2, (b.retrieval / max) * base) : 0;
        const generation = b ? Math.max(0, (b.generation / max) * base) : 0;
        return (
          <Column key={i} i={i} n={n} height={112} tip={b?.tip} ax={x} ay={base - retrieval - generation}>
            {b ? (
              <>
                <rect x={x - 14} y={base - retrieval - generation} width={28} height={generation} rx={4} fill={ACCENT} />
                <rect x={x - 14} y={base - retrieval} width={28} height={retrieval} fill={NEUTRAL} />
              </>
            ) : null}
            <text x={x} y={106} textAnchor="middle" style={TEXT}>
              {i + first}
            </text>
          </Column>
        );
      })}
      <line x1={0} x2={W} y1={base} y2={base} stroke={AXIS} />
    </Frame>
  );
}

type Point = { value: number | null; tip: Tip | null };

/** A line over turns. `limit` draws a dashed ceiling with a label (the context window). */
export function LineChart({
  points,
  max,
  limit,
  limitLabel,
  tone = "accent",
  label,
  valueLabels = false,
  first = 1,
}: {
  points: Point[];
  max: number;
  limit?: number;
  limitLabel?: string;
  tone?: "accent" | "neutral";
  label: string;
  valueLabels?: boolean;
  first?: number;
}) {
  const color = tone === "accent" ? ACCENT : css("--default-foreground");
  const height = valueLabels ? 88 : 104;
  const top = limit !== undefined ? 26 : 6;
  const span = 58;
  const y = (v: number) => top + (1 - Math.min(v, max) / max) * span;
  const n = points.length;
  const drawn = points
    .map((p, i) => (p.value === null ? null : { x: slot(i, n), y: y(p.value), p, i }))
    .filter((p): p is NonNullable<typeof p> => p !== null);
  return (
    <Frame height={height} label={label}>
      {limit !== undefined ? (
        <>
          <line x1={0} x2={W} y1={y(limit)} y2={y(limit)} stroke={WARN} strokeDasharray="4 4" />
          <text x={0} y={y(limit) - 8} style={{ ...TEXT, fill: WARN }}>
            {limitLabel}
          </text>
        </>
      ) : (
        <line x1={0} x2={W} y1={top} y2={top} stroke={GRID} />
      )}
      {points.map((p, i) => {
        const d = drawn.find((m) => m.i === i);
        return d ? <Column key={i} i={i} n={n} height={height} tip={p.tip} ax={d.x} ay={d.y}>{null}</Column> : null;
      })}
      {drawn.length > 1 ? (
        <polyline
          points={drawn.map((d) => `${d.x},${d.y}`).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none"
        />
      ) : null}
      {drawn.map((d) => (
        <circle
          key={d.i}
          cx={d.x}
          cy={d.y}
          r={tone === "accent" ? 4 : 3.5}
          fill={tone === "accent" ? css("--background") : color}
          stroke={color}
          strokeWidth={2}
          className="pointer-events-none"
        />
      ))}
      {points.map((p, i) => (
        <text
          key={i}
          x={slot(i, n)}
          y={valueLabels ? 80 : 98}
          textAnchor="middle"
          className="pointer-events-none"
          style={valueLabels ? MONO : TEXT}
        >
          {valueLabels ? (p.value === null ? "–" : Math.round(p.value)) : i + first}
        </text>
      ))}
    </Frame>
  );
}

export type Dot = { score: number | null; hits: number; tip: Tip } | null;

/** Top retrieval score per turn, 0 to 1. Weak retrieval (under 0.5) is drawn in the warning colour. */
export function ScoreDots({ dots, hitsLabel, label }: { dots: Dot[]; hitsLabel: (n: number) => string; label: string }) {
  const n = dots.length;
  const y = (v: number) => 6 + (1 - Math.min(Math.max(v, 0), 1)) * 42;
  return (
    <Frame height={86} label={label}>
      <line x1={0} x2={W} y1={6} y2={6} stroke={GRID} />
      <line x1={0} x2={W} y1={48} y2={48} stroke={AXIS} />
      {dots.map((d, i) => {
        const x = slot(i, n);
        if (!d || d.score === null) {
          return (
            <text key={i} x={x} y={62} textAnchor="middle" style={MONO}>
              –
            </text>
          );
        }
        const weak = d.score < 0.5;
        return (
          <Column key={i} i={i} n={n} height={86} tip={d.tip} ax={x} ay={y(d.score)}>
            <circle cx={x} cy={y(d.score)} r={5} fill={weak ? WARN : ACCENT} />
            <text x={x} y={62} textAnchor="middle" style={{ ...MONO, fill: weak ? WARN : css("--default-foreground") }}>
              {d.score.toFixed(2)}
            </text>
            <text x={x} y={76} textAnchor="middle" style={{ ...TEXT, fontSize: 10 }}>
              {hitsLabel(d.hits)}
            </text>
          </Column>
        );
      })}
    </Frame>
  );
}

export type Check = "ok" | "warn" | "none" | "fallback" | null;

/** One square per turn: green grounded, amber unverified value, grey no sources or fallback. */
export function CheckStrip({ checks, tips, label, first = 1 }: { checks: Check[]; tips: (Tip | null)[]; label: string; first?: number }) {
  const n = checks.length;
  const tone = (c: Check) =>
    c === "ok"
      ? { bg: "color-mix(in oklab, var(--success) 16%, transparent)", fg: css("--success") }
      : c === "warn"
        ? { bg: "color-mix(in oklab, var(--warning) 18%, transparent)", fg: WARN }
        : { bg: css("--default"), fg: MUTED };
  return (
    <Frame height={30} label={label}>
      {checks.map((c, i) => {
        const { bg, fg } = tone(c);
        const x = slot(i, n);
        return (
          <Column key={i} i={i} n={n} height={30} tip={tips[i]} ax={x} ay={0}>
            <rect x={x - 14} y={0} width={28} height={28} rx={8} fill={bg} />
            <text x={x} y={18} textAnchor="middle" style={{ ...MONO, fontSize: 12, fill: fg }}>
              {i + first}
            </text>
          </Column>
        );
      })}
    </Frame>
  );
}
