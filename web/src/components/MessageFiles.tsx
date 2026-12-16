import { useState } from "react";
import { Button, Surface } from "@heroui/react";
import { FileText, ImageSquare } from "@phosphor-icons/react";
import { attachmentPageUrl, type MsgFile } from "../api";
import { fmt, t, type Lang } from "../i18n";

const SHOWN = 3; // thumbnails before "+n more"

function Thumb({
  lang,
  sessionId,
  file,
  onOpen,
}: {
  lang: Lang;
  sessionId: string | null;
  file: MsgFile;
  onOpen: (id: number) => void;
}) {
  const [broken, setBroken] = useState(false);
  const picture = sessionId !== null && file.images > 0 && !broken;
  return (
    <Button
      variant="ghost"
      aria-label={fmt(t(lang, "attachOpen"), { name: file.name })}
      className="size-14 sm:size-[72px] min-w-0 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-white p-0"
      onPress={() => onOpen(file.id)}
    >
      {picture ? (
        <img
          src={attachmentPageUrl(sessionId, file.id, 1)}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          className="size-full object-cover object-top"
        />
      ) : file.kind === "pdf" ? (
        <FileText size={26} className="text-[var(--muted)]" />
      ) : (
        <ImageSquare size={26} className="text-[var(--muted)]" />
      )}
    </Button>
  );
}

/**
 * The files sent with a message, as thumbnails (the first page of each). Up to three show;
 * more collapse into a "+n more" tile that opens the rest. `bubble` frames them when the
 * message has no text, so a message of files alone still reads as a message.
 */
export function MessageFiles({
  lang,
  sessionId,
  files,
  onOpen,
  bubble,
}: {
  lang: Lang;
  sessionId: string | null;
  files: MsgFile[];
  onOpen: (id: number) => void;
  bubble: boolean;
}) {
  const [all, setAll] = useState(false);
  if (files.length === 0) return null;
  const shown = all ? files : files.slice(0, SHOWN);
  const more = files.length - shown.length;
  const row = (
    <div className="flex flex-wrap justify-end gap-2">
      {shown.map((f) => (
        <Thumb key={f.id} lang={lang} sessionId={sessionId} file={f} onOpen={onOpen} />
      ))}
      {more > 0 ? (
        <Button
          variant="secondary"
          aria-label={fmt(t(lang, "attachMore"), { n: more })}
          className="size-14 sm:size-[72px] min-w-0 shrink-0 rounded-xl p-0 text-[13px] font-medium"
          onPress={() => setAll(true)}
        >
          {fmt(t(lang, "attachMore"), { n: more })}
        </Button>
      ) : null}
    </div>
  );
  return bubble ? (
    <Surface variant="tertiary" className="max-w-full rounded-[14px] p-2">
      {row}
    </Surface>
  ) : (
    <div className="max-w-full">{row}</div>
  );
}
