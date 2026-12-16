import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, ScrollShadow, Tooltip } from "@heroui/react";
import { ArrowDown } from "@phosphor-icons/react";

type Props = {
  children: ReactNode;
  /** Classes for the scrolling element (padding, flex column, ...). */
  className?: string;
  /** Classes for the wrapper (sizing inside its flex parent). */
  wrapperClassName?: string;
  as?: "div" | "main";
  /** Given: a button (with this label) travels to the bottom while the view is scrolled up. */
  toBottomLabel?: string;
};

const MIN_THUMB = 28;
const HIDE_AFTER_MS = 900;
const AWAY_PX = 120; // this far from the bottom shows the button

/**
 * Native scrollbars are hidden app-wide (styles.css). This wraps a HeroUI ScrollShadow, which
 * still scrolls natively (wheel, touch, keyboard), and draws a thin thumb over it. The thumb
 * shows while the pointer is over the area or the content moves, and can be dragged.
 */
export function Scroll({ children, className = "", wrapperClassName = "min-h-0 flex-1", as = "div", toBottomLabel }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ height: 0, top: 0 });
  const [awake, setAwake] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [away, setAway] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const { scrollHeight, clientHeight, scrollTop } = el;
    setAway(scrollHeight - scrollTop - clientHeight > AWAY_PX);
    if (scrollHeight <= clientHeight + 1) {
      setThumb({ height: 0, top: 0 });
      return;
    }
    const height = Math.max(MIN_THUMB, (clientHeight / scrollHeight) * clientHeight);
    const top = (scrollTop / (scrollHeight - clientHeight)) * (clientHeight - height);
    setThumb({ height, top });
  }, []);

  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), HIDE_AFTER_MS);
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // content size changes (new messages, expanding sections) move the thumb too
    const mutate = new MutationObserver(measure);
    mutate.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      mutate.disconnect();
      window.clearTimeout(timer.current);
    };
  }, [measure]);

  const onDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scroller.current;
    if (!el) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    const startY = event.clientY;
    const startTop = el.scrollTop;
    const ratio = (el.scrollHeight - el.clientHeight) / Math.max(1, el.clientHeight - thumb.height);
    const move = (e: PointerEvent) => {
      el.scrollTop = startTop + (e.clientY - startY) * ratio;
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const goBottom = () => {
    const el = scroller.current;
    if (!el) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: calm ? "auto" : "smooth" });
  };

  const Wrapper = as;
  const visible = thumb.height > 0 && (awake || dragging);

  return (
    <Wrapper
      className={`group/scroll relative flex flex-col ${wrapperClassName}`}
      onPointerEnter={wake}
      onPointerMove={() => !awake && wake()}
    >
      <ScrollShadow
        ref={scroller}
        hideScrollBar
        visibility="none"
        className={`min-h-0 flex-1 ${className}`}
        onScroll={() => {
          measure();
          wake();
        }}
      >
        {children}
      </ScrollShadow>
      {toBottomLabel ? (
        <div
          className={`pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            away ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
          }`}
        >
          <Tooltip delay={300}>
            <Button
              isIconOnly
              size="sm"
              variant="secondary"
              className={`rounded-full shadow-[0_2px_10px_rgba(0,0,0,0.10)] ${away ? "pointer-events-auto" : "pointer-events-none"}`}
              aria-label={toBottomLabel}
              isDisabled={!away}
              onPress={goBottom}
            >
              <ArrowDown size={16} weight="bold" />
            </Button>
            <Tooltip.Content>{toBottomLabel}</Tooltip.Content>
          </Tooltip>
        </div>
      ) : null}
      {thumb.height > 0 ? (
        <div
          aria-hidden
          onPointerDown={onDown}
          className={`absolute right-0.5 w-1 cursor-default touch-none rounded-full bg-[color-mix(in_oklab,var(--muted)_55%,transparent)] transition-opacity duration-150 hover:w-1.5 ${
            visible ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
          style={{ height: thumb.height, transform: `translateY(${thumb.top}px)`, top: 0 }}
        />
      ) : null}
    </Wrapper>
  );
}
