import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, ToggleButton, toast } from "@heroui/react";
import { CaretDown, Check, Copy, DownloadSimple, TextAlignLeft } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import { fileNameOf, highlight, isDiffFence } from "../lib/highlightClient";
import type { Line } from "../lib/tokenize";

/** The plain text of a rendered code element (a string, or nodes that wrap strings). */
function plain(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plain).join("");
  if (isValidElement(node)) return plain((node.props as { children?: ReactNode }).children);
  return "";
}

/** The lines of `code` as coloured spans. Plain at once, coloured when the worker answers (or never,
 * for text it will not colour). While a block streams, lines already coloured are kept. */
function useLines(code: string, fence: string): Line[] {
  const last = useRef<{ code: string; fence: string; lines: Line[] } | null>(null);
  const [, bump] = useState(0);
  const plainLines = useMemo(() => code.split("\n").map((l): Line => (l ? [{ text: l }] : [])), [code]);
  useEffect(() => {
    let live = true;
    void highlight(code, fence).then((lines) => {
      if (live && lines) {
        last.current = { code, fence, lines };
        bump((n) => n + 1);
      }
    });
    return () => {
      live = false;
    };
  }, [code, fence]);
  const prev = last.current;
  if (prev && prev.fence === fence) {
    if (prev.code === code) return prev.lines;
    if (code.startsWith(prev.code)) return [...prev.lines.slice(0, -1), ...plainLines.slice(prev.lines.length - 1)];
  }
  return plainLines;
}

/** Blocks longer than this start cut off, with a Show all button. */
const COLLAPSE_LINES = 20;
/** Numbers only help once there is something to point at. */
const NUMBER_LINES = 4;

/** A fenced code block of an answer: language label, wrap, download and copy in the header,
 * line numbers, colour by language, tinted +/- lines for diffs, long blocks fold.
 * Text only: tokens are rendered as React text with a class, nothing from the model is parsed as markup. */
export function CodeBlock({ lang, children }: { lang: Lang; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const bodyId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const code = Children.toArray(children)[0];
  const props = isValidElement(code) ? (code.props as { className?: string; children?: ReactNode }) : {};
  const fence = /language-([\w+#.-]{1,20})/.exec(props.className ?? "")?.[1] ?? "";
  const text = plain(props.children).replace(/\n$/, "");
  const lines = useLines(text, fence);
  const isDiff = isDiffFence(fence);
  const numbered = lines.length >= NUMBER_LINES;
  const folded = lines.length > COLLAPSE_LINES && !open;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1500);
    } catch {
      toast(t(lang, "copyFailed"), { variant: "danger", timeout: 4000 });
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileNameOf(fence);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const iconBtn = "size-11 text-[var(--muted)] sm:size-8";
  return (
    <div className="code-block">
      <div className="code-block__bar">
        <span className="min-w-0 truncate">{fence || t(lang, "codeLabel")}</span>
        <div className="flex shrink-0 items-center">
          <ToggleButton
            isIconOnly
            size="sm"
            variant="ghost"
            className={`${iconBtn} data-[selected=true]:text-[var(--foreground)]`}
            aria-label={t(lang, "codeWrap")}
            isSelected={wrap}
            onChange={setWrap}
          >
            <TextAlignLeft size={14} />
          </ToggleButton>
          <Button isIconOnly size="sm" variant="ghost" className={iconBtn} aria-label={t(lang, "codeDownload")} onPress={download}>
            <DownloadSimple size={14} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-11 gap-1 px-2 text-[12px] text-[var(--muted)] sm:h-8"
            aria-label={t(lang, "codeCopy")}
            onPress={() => void copy()}
          >
            {done ? <Check size={14} /> : <Copy size={14} />}
            {done ? t(lang, "codeCopied") : t(lang, "codeCopy")}
          </Button>
        </div>
      </div>
      <pre id={bodyId} tabIndex={0} data-wrap={wrap || undefined} data-folded={folded || undefined}>
        <code style={numbered ? ({ "--gutter": `${String(lines.length).length}ch` } as React.CSSProperties) : undefined} data-numbered={numbered || undefined}>
          {lines.map((line, index) => {
            const mark = isDiff ? line[0]?.text[0] : "";
            const variant = mark === "+" ? "added" : mark === "-" ? "removed" : undefined;
            return (
              <span key={index} className="cl" data-variant={variant}>
                <span className="cl__t">
                  {line.length ? line.map((s, i) => <span key={i} className={s.cls ? `tok-${s.cls}` : undefined}>{s.text}</span>) : "\n"}
                </span>
              </span>
            );
          })}
        </code>
      </pre>
      {lines.length > COLLAPSE_LINES && (
        <div className="code-block__foot">
          <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-[12px] text-[var(--muted)]" aria-expanded={open} aria-controls={bodyId} onPress={() => setOpen(!open)}>
            <CaretDown size={14} className={`transition-transform duration-150 ease-out ${open ? "rotate-180" : ""}`} />
            {open ? t(lang, "codeShowLess") : t(lang, "codeShowAll").replace("{n}", String(lines.length))}
          </Button>
        </div>
      )}
      <span className="sr-only" aria-live="polite">{done ? t(lang, "codeCopied") : ""}</span>
    </div>
  );
}
