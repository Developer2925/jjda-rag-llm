import { useEffect } from "react";
import { Button, Chip, Drawer, Modal, Spinner } from "@heroui/react";
import { ArrowsClockwise, FileText, ListBullets } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import { attachmentPageUrl } from "../api";

/** What the panel shows. `pages` are the text of a read file; `pending` is a file not yet sent. */
export type PreviewTarget = {
  name: string;
  method?: "text" | "ocr";
  truncated?: boolean;
  pages?: { page: number; text: string }[];
  /** Pages that have a picture, and where to fetch it. */
  images?: number[];
  sessionId?: string;
  attachmentId?: number;
  /** Scroll to this page once loaded (a click on "file.png p.2" in an answer). */
  page?: number;
  pendingKb?: number;
  /** data: URL of a not-yet-sent PNG/JPEG (CSP allows data: images; blob: is not allowed). */
  pendingImage?: string;
  loading?: boolean;
  failed?: boolean;
};

type Props = {
  lang: Lang;
  target: PreviewTarget | null;
  narrow: boolean;
  onClose: () => void;
  /** Read the shown file again with OCR (only offered for files that were read by OCR). */
  onRerun?: () => void;
  rerunning?: boolean;
  /** Summarize the shown file into the chat. `summarizeBusy`: the chat is working, so it cannot start now. */
  onSummarize?: () => void;
  summarizeBusy?: boolean;
};

function Content({
  lang,
  target,
  onRerun,
  rerunning,
  onSummarize,
  summarizeBusy,
}: {
  lang: Lang;
  target: PreviewTarget;
  onRerun?: () => void;
  rerunning?: boolean;
  onSummarize?: () => void;
  summarizeBusy?: boolean;
}) {
  const ready = target.pages !== undefined;
  useEffect(() => {
    if (!ready || !target.page) return;
    document.getElementById(`att-page-${target.page}`)?.scrollIntoView({ block: "start" });
  }, [ready, target.page]);
  const pictured = new Set(target.images ?? []);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <FileText size={16} />
        <span className="min-w-0 break-all text-[14px] font-medium text-[var(--foreground)]">{target.name}</span>
        {target.method === "ocr" ? (
          <Chip size="sm" variant="secondary">
            <Chip.Label>{t(lang, "attachOcr")}</Chip.Label>
          </Chip>
        ) : null}
      </div>
      {target.pendingKb !== undefined ? (
        <>
          <p className="text-[13px] text-[var(--muted)]">{fmt(t(lang, "attachSize"), { size: target.pendingKb })}</p>
          {target.pendingImage ? (
            <img
              src={target.pendingImage}
              alt={target.name}
              className="w-full rounded-lg border border-[var(--border)] bg-white"
            />
          ) : null}
          <p className="text-[13px] text-[var(--muted)]">{t(lang, "attachPending")}</p>
        </>
      ) : target.loading ? (
        <div className="flex justify-center py-8">
          <Spinner size="md" />
        </div>
      ) : target.failed ? (
        <p role="alert" className="text-[13px] text-[var(--danger)]">
          {t(lang, "attachPreviewFail")}
        </p>
      ) : (
        <>
          <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachPreviewNote")}</p>
          {target.truncated ? <p className="text-[12px] text-[var(--muted)]">{fmt(t(lang, "attachTruncated"), { name: target.name })}</p> : null}
          {pictured.size === 0 && (target.pages ?? []).length > 0 ? (
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachNoPicture")}</p>
          ) : null}
          {target.attachmentId !== undefined && onSummarize ? (
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="secondary" className="self-start" isDisabled={summarizeBusy} onPress={onSummarize}>
                <ListBullets size={14} />
                {t(lang, "attachSummarize")}
              </Button>
              <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachSummarizeNote")}</p>
            </div>
          ) : null}
          {target.method === "ocr" && target.attachmentId !== undefined && onRerun ? (
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="secondary" className="self-start" isPending={rerunning} onPress={onRerun}>
                {rerunning ? <Spinner size="sm" /> : <ArrowsClockwise size={14} />}
                {t(lang, rerunning ? "attachRerunning" : "attachRerun")}
              </Button>
              <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachRerunNote")}</p>
            </div>
          ) : null}
          {(target.pages ?? []).map((p) => (
            <section key={p.page} id={`att-page-${p.page}`} className="flex scroll-mt-2 flex-col gap-2">
              <h3 className="text-[12px] font-medium text-[var(--muted)]">{fmt(t(lang, "attachPageN"), { n: p.page })}</h3>
              {pictured.has(p.page) && target.sessionId && target.attachmentId !== undefined ? (
                <img
                  src={attachmentPageUrl(target.sessionId, target.attachmentId, p.page)}
                  alt={fmt(t(lang, "attachPageAlt"), { name: target.name, n: p.page })}
                  className="w-full rounded-lg border border-[var(--border)] bg-white"
                />
              ) : null}
              <p className="text-[12px] font-medium text-[var(--muted)]">
                {t(lang, target.method === "ocr" ? "attachTextLabelOcr" : "attachTextLabel")}
              </p>
              {/* Text node only: file text is untrusted and never rendered as HTML. */}
              <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary,transparent)] p-3 text-[13px] leading-relaxed text-[var(--foreground)]">{p.text}</p>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** Right panel on desktop, a modal on mobile. */
export function AttachmentPreview({ lang, target, narrow, onClose, onRerun, rerunning, onSummarize, summarizeBusy }: Props) {
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const title = t(lang, "attachPreview");

  if (narrow) {
    return (
      <Modal.Backdrop isOpen={target !== null} onOpenChange={onOpenChange}>
        <Modal.Container placement="center" scroll="inside">
          <Modal.Dialog aria-label={title}>
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>{title}</Modal.Heading>
            </Modal.Header>
            <Modal.Body>{target ? <Content lang={lang} target={target} onRerun={onRerun} rerunning={rerunning} onSummarize={onSummarize} summarizeBusy={summarizeBusy} /> : null}</Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" className="w-full">
                {t(lang, "close")}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    );
  }

  return (
    <Drawer.Backdrop isOpen={target !== null} onOpenChange={onOpenChange}>
      <Drawer.Content placement="right">
        <Drawer.Dialog className="w-[560px] max-w-full">
          <Drawer.CloseTrigger />
          <Drawer.Header>
            <Drawer.Heading>{title}</Drawer.Heading>
          </Drawer.Header>
          <Drawer.Body>{target ? <Content lang={lang} target={target} onRerun={onRerun} rerunning={rerunning} onSummarize={onSummarize} summarizeBusy={summarizeBusy} /> : null}</Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
