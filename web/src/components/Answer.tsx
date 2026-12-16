import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";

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

type Props = {
  text: string;
  /** True for an answer that just arrived: it is typed out once. Stored answers show at once. */
  typing?: boolean;
  /** Shown when the text is complete (source chips, actions). */
  children?: ReactNode;
};

/** The answer as markdown. A fresh one types itself out, follows the end of the thread, and can be skipped with a click. */
export function Answer({ text, typing = false, children }: Props) {
  const calm = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const animate = typing && !calm && text.length > 0;
  const [shown, setShown] = useState(animate ? 0 : text.length);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(false);
  const done = shown >= text.length;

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
        <ReactMarkdown disallowedElements={["a", "img"]} unwrapDisallowed>
          {text.slice(0, shown)}
        </ReactMarkdown>
      </div>
      {done ? children : null}
    </>
  );
}
