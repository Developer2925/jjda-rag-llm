import { useState } from "react";
import { Button, Surface, toast } from "@heroui/react";
import { ArrowUpRight, Book, Sparkle } from "@phosphor-icons/react";
import { Composer, type AttachProps } from "../components/Composer";
import { AttachmentPreview, type PreviewTarget } from "../components/AttachmentPreview";
import { DropOverlay } from "../components/DropOverlay";
import { useScreenDrop } from "../useScreenDrop";
import { t, type Lang } from "../i18n";
import { previewFile, type Effort, type SessionKind, type Skill, type Status } from "../api";

type Props = {
  lang: Lang;
  status: Status | null;
  skills: Skill[];
  busy: boolean;
  models: string[];
  recommended?: string;
  thinking?: string[];
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  mode: SessionKind;
  /** Files go to a new session first; resolves with an error code, or null when the request was sent. */
  onSend: (
    text: string,
    skillId: string | null,
    model: string,
    files: File[],
    progress: (name: string) => void,
    /** Summarize this one of the files instead of sending a request. */
    summarize?: File,
  ) => Promise<string | null>;
  onOpenLibrary: () => void;
};

const MAX_FILES = 5;

export function Home({ lang, status, skills, busy, models, recommended, thinking, effort, onEffort, mode, onSend, onOpenLibrary }: Props) {
  const [text, setText] = useState("");
  const [skillId, setSkillId] = useState("none");
  const [picked, setModel] = useState(models[0] ?? "qwen3:8b");
  // RAG and Chat offer different models: a pick the current mode does not offer gives way to its first one.
  const model = models.includes(picked) ? picked : (models[0] ?? picked);

  const [files, setFiles] = useState<File[]>([]);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);

  const send = async () => {
    const trimmed = text.trim();
    if ((!trimmed && files.length === 0) || preparing !== null) return; // files alone may be sent
    if (files.length > 0) setPreparing(files[0].name);
    const code = await onSend(trimmed, skillId === "none" ? null : skillId, model, files, setPreparing);
    setPreparing(null);
    if (code) {
      // Nothing was sent: keep the text and the files so the user can fix it and try again.
      toast(t(lang, `attachErr_${code}` as "attachErr_fail") ?? t(lang, "attachErr_fail"), { timeout: 6000 });
      return;
    }
    setText("");
    setFiles([]);
  };

  // Summarize needs the file read, so the session is made, the files are read, and the summary starts there.
  const summarizePending = async () => {
    const f = files.find((x) => x.name === preview?.name);
    if (!f || preparing !== null || busy) return;
    setPreview(null);
    setPreparing(files[0].name);
    const code = await onSend("", null, model, files, setPreparing, f);
    setPreparing(null);
    if (code) {
      toast(t(lang, `attachErr_${code}` as "attachErr_fail") ?? t(lang, "attachErr_fail"), { timeout: 6000 });
      return;
    }
    setFiles([]);
  };

  // Files wait here; the session that holds them is made when the request is sent.
  const attach: AttachProps = {
    items: files.map((f, i) => ({ id: i, name: f.name, kind: "pdf", method: "text", pages: 0, chars: 0, truncated: false })),
    max: MAX_FILES,
    reading: preparing,
    disabled: preparing !== null,
    onAdd: (file) => setFiles((prev) => (prev.length < MAX_FILES ? [...prev, file] : prev)),
    onRemove: (index) => setFiles((prev) => prev.filter((_, i) => i !== index)),
    // Not read yet, so only the file's name and size are known here.
    onOpen: (index) => {
      const f = files[index];
      if (!f) return;
      const readable = /\.(pdf|txt|md|json|csv|docx)$/i.test(f.name);
      const target: PreviewTarget = { name: f.name, pendingKb: Math.max(1, Math.round(f.size / 1024)), pendingBusy: readable };
      setPreview(target);
      if (readable) {
        // The server draws the pages or reads the text (nothing is kept); a failure just leaves the name and size.
        previewFile(f)
          .then((p) =>
            setPreview((cur) =>
              cur?.name === f.name
                ? { ...target, pendingBusy: false, kind: p.kind, pendingPages: p.images, pendingTexts: p.texts }
                : cur,
            ),
          )
          .catch(() => setPreview((cur) => (cur?.name === f.name ? { ...target, pendingBusy: false } : cur)));
      }
      if (/^image\/(png|jpeg)$/.test(f.type)) {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") setPreview((cur) => (cur?.name === f.name ? { ...target, pendingImage: reader.result as string } : cur));
        };
        reader.readAsDataURL(f);
      }
    },
  };

  const dropping = useScreenDrop(attach);

  const suggestions = [
    [t(lang, "exWaitingRoom"), t(lang, "exWaitingRoomText")],
    [t(lang, "exFaint"), t(lang, "exFaintText")],
    [t(lang, "exNeedlestick"), t(lang, "exNeedlestickText")],
  ] as const;

  return (
    <main className="flex min-h-full flex-1 flex-col bg-[var(--background)]">
      <DropOverlay lang={lang} show={dropping} />
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="w-full max-w-[720px]">
          <div className="flex items-center justify-center gap-4">
            <Sparkle size={38} className="shrink-0 text-[var(--accent)]" />
            <h1 className="font-serif text-[44px] font-medium leading-[1.08] tracking-[-0.01em]">
              {t(lang, "greeting")}
            </h1>
          </div>

          <p className="mt-4 text-center text-[15px] leading-[26px] text-[var(--muted)]">
            {t(lang, mode === "chat" ? "homeSublineChat" : "homeSubline")}
          </p>

          <div className="mt-8">
            <Composer
              lang={lang}
              value={text}
              onChange={setText}
              onSend={() => void send()}
              busy={busy || preparing !== null}
              attach={attach}
              mode={mode}
              skills={skills}
              skillId={skillId}
              onSkill={setSkillId}
              models={models}
              model={model}
              onModel={setModel}
              recommended={recommended}
              thinking={thinking}
              effort={effort}
              onEffort={onEffort}
            />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {suggestions.map(([label, prompt]) => (
              <Button
                key={label}
                variant="outline"
                size="sm"
                className="rounded-xl"
                onPress={() => setText(prompt)}
              >
                <ArrowUpRight size={16} />
                {label}
              </Button>
            ))}
          </div>

          <p className="mt-4 text-center text-[13px] text-[var(--muted)]">{t(lang, mode === "chat" ? "exNoteChat" : "exNote")}</p>

          {status && status.count === 0 ? (
            <Surface
              variant="secondary"
              className="mt-8 flex flex-col items-center gap-3 rounded-2xl border border-[var(--border)] p-6 text-center"
            >
              <Book size={24} className="text-[var(--muted)]" />
              <p className="text-[15px] font-medium">{t(lang, "noIndexTitle")}</p>
              <p className="text-[13px] text-[var(--muted)]">{t(lang, "noIndexBody")}</p>
              <Button variant="primary" onPress={onOpenLibrary}>
                {t(lang, "openLibrary")}
              </Button>
            </Surface>
          ) : null}
        </div>
      </div>

      <p className="px-6 pb-8 text-center text-[12px] text-[var(--muted)]">
        {t(lang, "disclaimer")}
      </p>

      <AttachmentPreview
        lang={lang}
        target={preview}
        onClose={() => setPreview(null)}
        onSummarize={() => void summarizePending()}
        summarizeBusy={busy || preparing !== null}
      />
    </main>
  );
}
