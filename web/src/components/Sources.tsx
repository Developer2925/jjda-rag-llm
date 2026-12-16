import { useState } from "react";
import { Button, Disclosure } from "@heroui/react";
import { ArrowUpRight, Files } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Citation } from "../api";
import { sourceLabel, uniqueSources } from "../lib/sources";

/** "Used 3 sources" under an answer. It opens onto one line per page; each opens the page drawer. */
export function Sources({ citations, lang, onOpen }: { citations?: Citation[]; lang: Lang; onOpen: (c: Citation) => void }) {
  const [open, setOpen] = useState(false);
  const list = uniqueSources(citations);
  if (!list.length) return null;
  return (
    <Disclosure isExpanded={open} onExpandedChange={setOpen}>
      <Disclosure.Heading>
        <Button slot="trigger" variant="ghost" size="sm" className="-ms-2 h-8 gap-2 px-2 text-[13px] font-normal text-[var(--muted)]">
          <span aria-hidden="true" className="grid size-4 place-items-center">
            <Files size={16} />
          </span>
          {fmt(t(lang, list.length === 1 ? "sourcesUsedOne" : "sourcesUsed"), { n: list.length })}
          <Disclosure.Indicator />
        </Button>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="ms-2 flex flex-col items-start border-s border-[var(--border)] ps-4 pt-1">
          {list.map((c, i) => (
            <Button
              key={i}
              variant="ghost"
              size="sm"
              className="h-8 max-w-full justify-start gap-2 px-2 text-[13px] font-normal text-[var(--muted)]"
              onPress={() => onOpen(c)}
            >
              <span className="min-w-0 truncate">{sourceLabel(c)}</span>
              <span className="shrink-0 text-[12px] opacity-70">{`vol.${c.volume ?? "?"} · p.${c.page ?? "?"}`}</span>
              <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
            </Button>
          ))}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
