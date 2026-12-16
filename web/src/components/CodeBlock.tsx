import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, toast } from "@heroui/react";
import { Check, Copy } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";

/** The plain text of a rendered code element (a string, or nodes that wrap strings). */
function plain(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plain).join("");
  if (isValidElement(node)) return plain((node.props as { children?: ReactNode }).children);
  return "";
}

/** A fenced code block of an answer: language label, Copy button, horizontal scroll (code is never re-wrapped).
 * Text only: no highlighting library, nothing from the model is ever parsed as markup. */
export function CodeBlock({ lang, children }: { lang: Lang; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const code = Children.toArray(children)[0];
  const props = isValidElement(code) ? (code.props as { className?: string; children?: ReactNode }) : {};
  const language = /language-([\w+#.-]{1,20})/.exec(props.className ?? "")?.[1] ?? "";
  const text = plain(props.children).replace(/\n$/, "");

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

  return (
    <div className="code-block">
      <div className="code-block__bar">
        <span>{language || t(lang, "codeLabel")}</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-[12px] text-[var(--muted)]"
          aria-label={t(lang, "codeCopy")}
          onPress={() => void copy()}
        >
          {done ? <Check size={14} /> : <Copy size={14} />}
          {done ? t(lang, "codeCopied") : t(lang, "codeCopy")}
        </Button>
      </div>
      <pre tabIndex={0}>{children}</pre>
    </div>
  );
}
