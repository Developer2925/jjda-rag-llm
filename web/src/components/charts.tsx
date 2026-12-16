/**
 * Small SVG charts for the Performance tab. Hand-drawn on purpose: no chart library, so no new
 * dependency to audit on a machine that must stay offline (decision log 15). Colours come from
 * the theme tokens, so light and dark need no extra work. Every chart has a text label for
 * screen readers and a <title> on each mark.
 */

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

function Frame({ height, label, children }: { height: number; label: string; children: React.ReactNode }) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${W} ${height}`}
      className="block h-auto w-full overflow-visible"
    >
      {children}
    </svg>
  );
}

export type Bar = { retrieval: number; generation: number; title: string } | null;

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
          <g key={i}>
            {b ? (
              <>
                <title>{b.title}</title>
                <rect x={x - 14} y={base - retrieval - generation} width={28} height={generation} rx={4} fill={ACCENT} />
                <rect x={x - 14} y={base - retrieval} width={28} height={retrieval} fill={NEUTRAL} />
              </>
            ) : null}
            <text x={x} y={106} textAnchor="middle" style={TEXT}>
              {i + first}
            </text>
          </g>
        );
      })}
      <line x1={0} x2={W} y1={base} y2={base} stroke={AXIS} />
    </Frame>
  );
}

type Point = { value: number | null; title: string };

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
      {drawn.length > 1 ? (
        <polyline
          points={drawn.map((d) => `${d.x},${d.y}`).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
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
        >
          <title>{d.p.title}</title>
        </circle>
      ))}
      {points.map((p, i) => (
        <text
          key={i}
          x={slot(i, n)}
          y={valueLabels ? 80 : 98}
          textAnchor="middle"
          style={valueLabels ? MONO : TEXT}
        >
          {valueLabels ? (p.value === null ? "–" : Math.round(p.value)) : i + first}
        </text>
      ))}
    </Frame>
  );
}

export type Dot = { score: number | null; hits: number; title: string } | null;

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
          <g key={i}>
            <circle cx={x} cy={y(d.score)} r={5} fill={weak ? WARN : ACCENT}>
              <title>{d.title}</title>
            </circle>
            <text x={x} y={62} textAnchor="middle" style={{ ...MONO, fill: weak ? WARN : css("--default-foreground") }}>
              {d.score.toFixed(2)}
            </text>
            <text x={x} y={76} textAnchor="middle" style={{ ...TEXT, fontSize: 10 }}>
              {hitsLabel(d.hits)}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}

export type Check = "ok" | "warn" | "none" | "fallback" | null;

/** One square per turn: green grounded, amber unverified value, grey no sources or fallback. */
export function CheckStrip({ checks, titles, label, first = 1 }: { checks: Check[]; titles: string[]; label: string; first?: number }) {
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
          <g key={i}>
            <title>{titles[i]}</title>
            <rect x={x - 14} y={0} width={28} height={28} rx={8} fill={bg} />
            <text x={x} y={18} textAnchor="middle" style={{ ...MONO, fontSize: 12, fill: fg }}>
              {i + first}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}
