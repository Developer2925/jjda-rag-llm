import { Children, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@heroui/react";
import ReactMarkdown from "react-markdown";
import { CodeBlock } from "./CodeBlock";
import type { Lang } from "../i18n";

const TICK_MS = 16;
const MAX_MS = 4500; // a long answer still finishes typing within this
const MIN_STEP = 2; // characters per tick

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export type FileRef = { id: number; name: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Turns the names of this chat's attached files (and a following "p.2") into buttons. Only names of
 * known files match, so model output can never make a link of its own. */
function linkify(children: ReactNode, refs: FileRef[], open: (id: number, page?: number) => void): ReactNode {
  if (refs.length === 0) return children;
  const names = [...refs].sort((a, b) => b.name.length - a.name.length);
  const re = new RegExp(`(${names.map((r) => escapeRe(r.name)).join("|")})(\\s*p\\.?\\s?(\\d{1,3}))?`, "g");
  return Children.map(children, (child) => {
    if (typeof child !== "string") return child;
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of child.matchAll(re)) {
      const at = m.index ?? 0;
      if (at > last) out.push(child.slice(last, at));
      const ref = names.find((r) => r.name === m[1]);
      if (ref) {
        out.push(
          <Button
            key={`${at}-${ref.id}`}
            variant="ghost"
            size="sm"
            className="inline-flex h-auto min-w-0 items-baseline rounded px-1 py-0 align-baseline font-normal text-[var(--accent)] underline"
            onPress={() => open(ref.id, m[3] ? Number(m[3]) : undefined)}
          >
            {m[0]}
          </Button>,
        );
      } else out.push(m[0]);
      last = at + m[0].length;
    }
    if (out.length === 0) return child;
    if (last < child.length) out.push(child.slice(last));
    return out;
  });
}

type Props = {
  lang?: Lang;
  /** Files attached to this chat. Their names in the answer open the preview. */
  refs?: FileRef[];
  onOpenRef?: (id: number, page?: number) => void;
  text: string;
  /** True for an answer that just arrived: it is typed out once. Stored answers show at once. */
  typing?: boolean;
  /** Shown when the text is complete (source chips, actions). */
  children?: ReactNode;
};

/** The answer as markdown. A fresh one types itself out, follows the end of the thread, and can be skipped with a click. */
export function Answer({ lang = "en", text, typing = false, refs, onOpenRef, children }: Props) {
  const calm = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const animate = typing && !calm && text.length > 0;
  const [shown, setShown] = useState(animate ? 0 : text.length);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(false);
  const done = shown >= text.length;
  // Stable between renders (typing re-renders every tick): rebuilt only when the file list changes.
  const open = useRef(onOpenRef);
  open.current = onOpenRef;
  const sig = (refs ?? []).map((r) => `${r.id}:${r.name}`).join("\n");
  const components = useMemo(() => {
    const list = refs ?? [];
    const pre = ({ node: _node, children }: { node?: unknown; children?: ReactNode }) => <CodeBlock lang={lang}>{children}</CodeBlock>;
    if (list.length === 0 || !open.current) return { pre };
    const wrap = (Tag: "p" | "li" | "strong" | "em" | "code" | "td") =>
      function Linked({ node: _node, children }: { node?: unknown; children?: ReactNode }) {
        return <Tag>{linkify(children, list, (id, page) => open.current?.(id, page))}</Tag>;
      };
    return { pre, p: wrap("p"), li: wrap("li"), strong: wrap("strong"), em: wrap("em"), code: wrap("code"), td: wrap("td") };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, lang]);

  useEffect(() => {
    if (!animate) return;
    const step = Math.max(MIN_STEP, Math.ceil(text.length / (MAX_MS / TICK_MS)));
    const timer = window.setInterval(() => {
      const sp = scrollParent(box.current);
      // follow the text only if the reader is already at the bottom
      stick.current = sp ? sp.scrollHeight - sp.scrollTop - sp.clientHeight < 80 : false;
      setShown((n) => {
        const next = Math.min(text.length, n + step);
        if (next >= text.length) window.clearInterval(timer);
        return next;
      });
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [animate, text]);

  useLayoutEffect(() => {
    if (!stick.current) return;
    const sp = scrollParent(box.current);
    if (sp) sp.scrollTop = sp.scrollHeight;
  }, [shown]);

  return (
    <>
      <div
        ref={box}
        className={`answer${done ? "" : " typing"}`}
        onClick={done ? undefined : () => setShown(text.length)}
        aria-busy={!done}
      >
        {/* Model output is untrusted (PDF text can steer it): no links, no images. */}
        <ReactMarkdown disallowedElements={["a", "img"]} unwrapDisallowed components={components}>
          {text.slice(0, shown)}
        </ReactMarkdown>
      </div>
      {done ? children : null}
    </>
  );
}
