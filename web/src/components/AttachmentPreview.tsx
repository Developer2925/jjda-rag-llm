import { useEffect } from "react";
import { Button, Chip, Modal, Spinner, Table } from "@heroui/react";
import { ArrowsClockwise, FileText, ListBullets } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import { attachmentPageUrl, TEXT_KINDS } from "../api";
import { csvRows } from "../lib/csv";

/** What the panel shows. `pages` are the text of a read file; `pending` is a file not yet sent. */
export type PreviewTarget = {
  name: string;
  /** txt, md, json, csv, docx show text only (no page pictures); csv as a table. */
  kind?: string;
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
  /** data: URLs of the pages of a not-yet-sent PDF, drawn by the server; `pendingBusy` while they load. */
  pendingPages?: string[];
  pendingBusy?: boolean;
  /** Page texts of a not-yet-sent txt/md/json/csv/docx, read by the server (nothing is kept). */
  pendingTexts?: { page: number; text: string }[];
  loading?: boolean;
  failed?: boolean;
};

type Props = {
  lang: Lang;
  target: PreviewTarget | null;
  onClose: () => void;
  /** Read the shown file again with OCR (only offered for files that were read by OCR). */
  onRerun?: () => void;
  rerunning?: boolean;
  /** Summarize the shown file into the chat. `summarizeBusy`: the chat is working, so it cannot start now. */
  onSummarize?: () => void;
  summarizeBusy?: boolean;
};

/** At most this many csv rows and columns are drawn; the model still gets the file's text. */
const CSV_SHOW_ROWS = 200;
const CSV_SHOW_COLS = 30;

function CsvTable({ lang, name, pages }: { lang: Lang; name: string; pages: string[] }) {
  const { header, rows, total } = csvRows(pages);
  if (header.length === 0) return null;
  const cols = header.slice(0, CSV_SHOW_COLS);
  const shown = rows.slice(0, CSV_SHOW_ROWS);
  return (
    <div className="flex flex-col gap-2">
      {/* Cells are text nodes only: file text is untrusted and never rendered as HTML. */}
      <Table>
        <Table.ScrollContainer className="app-scroll max-h-[56vh] overflow-y-auto">
          <Table.Content aria-label={name} className="min-w-max">
            <Table.Header>
              {cols.map((h, i) => (
                <Table.Column key={i} id={`c${i}`} isRowHeader={i === 0}>
                  {h || "\u00a0"}
                </Table.Column>
              ))}
            </Table.Header>
            <Table.Body>
              {shown.map((r, ri) => (
                <Table.Row key={ri} id={`r${ri}`}>
                  {cols.map((_, ci) => (
                    <Table.Cell key={ci}>{r[ci] ?? ""}</Table.Cell>
                  ))}
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
      <p className="text-[12px] text-[var(--muted)]">
        {fmt(t(lang, "csvRows"), { shown: shown.length, total })}
        {header.length > CSV_SHOW_COLS ? ` (${CSV_SHOW_COLS}/${header.length})` : ""}
      </p>
    </div>
  );
}

/** Pages of plain text (txt, md, json, docx, and the raw text of a csv) in a bounded scroll area. */
function TextPages({ lang, pages, bounded }: { lang: Lang; pages: { page: number; text: string }[]; bounded?: boolean }) {
  const list = pages.map((p) => (
    <section key={p.page} id={`att-page-${p.page}`} className="flex scroll-mt-2 flex-col gap-1">
      <h3 className="text-[12px] font-medium text-[var(--muted)]">{fmt(t(lang, "attachPageN"), { n: p.page })}</h3>
      {/* Text node only: file text is untrusted and never rendered as HTML. */}
      <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary,transparent)] p-3 font-mono text-[12.5px] leading-relaxed text-[var(--foreground)]">{p.text}</p>
    </section>
  ));
  return bounded ? (
    <div className="app-scroll flex max-h-[62vh] flex-col gap-3 overflow-y-auto rounded-lg border border-[var(--border)] p-2" tabIndex={0}>
      {list}
    </div>
  ) : (
    <>{list}</>
  );
}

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
  const textKind = target.kind !== undefined && TEXT_KINDS.includes(target.kind);
  const summarizeBlock =
    (target.attachmentId !== undefined || target.pendingKb !== undefined) && onSummarize ? (
      <div className="flex flex-col gap-1">
        <Button size="sm" variant="secondary" className="self-start" isDisabled={summarizeBusy} onPress={onSummarize}>
          <ListBullets size={14} />
          {t(lang, "attachSummarize")}
        </Button>
        <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachSummarizeNote")}</p>
      </div>
    ) : null;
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
          {target.pendingBusy ? (
            <div className="flex justify-center py-6">
              <Spinner size="md" />
            </div>
          ) : null}
          {target.pendingPages && target.pendingPages.length > 0 ? (
            // One scroll area for all pages: the pictures are drawn by the server from this very file.
            <div className="app-scroll flex max-h-[62vh] flex-col gap-3 overflow-y-auto rounded-lg border border-[var(--border)] p-2" tabIndex={0} aria-label={target.name}>
              {target.pendingPages.map((src, i) => (
                <section key={i} className="flex flex-col gap-1">
                  <h3 className="text-[12px] font-medium text-[var(--muted)]">{fmt(t(lang, "attachPageN"), { n: i + 1 })}</h3>
                  <img src={src} alt={fmt(t(lang, "attachPageAlt"), { name: target.name, n: i + 1 })} className="w-full rounded-lg border border-[var(--border)] bg-white" />
                </section>
              ))}
            </div>
          ) : null}
          {target.pendingTexts && target.pendingTexts.length > 0 ? (
            target.kind === "csv" ? (
              <CsvTable lang={lang} name={target.name} pages={target.pendingTexts.map((p) => p.text)} />
            ) : (
              <TextPages lang={lang} pages={target.pendingTexts} bounded />
            )
          ) : null}
          <p className="text-[13px] text-[var(--muted)]">{t(lang, "attachPending")}</p>
          {summarizeBlock}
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
          <p className="text-[12px] text-[var(--muted)]">{t(lang, textKind ? "attachPreviewNoteText" : "attachPreviewNote")}</p>
          {target.truncated ? <p className="text-[12px] text-[var(--muted)]">{fmt(t(lang, "attachTruncated"), { name: target.name })}</p> : null}
          {!textKind && pictured.size === 0 && (target.pages ?? []).length > 0 ? (
            <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachNoPicture")}</p>
          ) : null}
          {summarizeBlock}
          {target.method === "ocr" && target.attachmentId !== undefined && onRerun ? (
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="secondary" className="self-start" isPending={rerunning} onPress={onRerun}>
                {rerunning ? <Spinner size="sm" /> : <ArrowsClockwise size={14} />}
                {t(lang, rerunning ? "attachRerunning" : "attachRerun")}
              </Button>
              <p className="text-[12px] text-[var(--muted)]">{t(lang, "attachRerunNote")}</p>
            </div>
          ) : null}
          {textKind && target.kind === "csv" ? <CsvTable lang={lang} name={target.name} pages={(target.pages ?? []).map((p) => p.text)} /> : null}
          {textKind ? <TextPages lang={lang} pages={target.pages ?? []} /> : null}
          {(textKind ? [] : target.pages ?? []).map((p) => (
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

/** A modal docked to the right edge: a full-height card, full width on a narrow screen. */
export function AttachmentPreview({ lang, target, onClose, onRerun, rerunning, onSummarize, summarizeBusy }: Props) {
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const title = t(lang, "attachPreview");
  return (
    <Modal.Backdrop isOpen={target !== null} onOpenChange={onOpenChange}>
      <Modal.Container scroll="inside" className="items-end p-2 sm:p-4">
        <Modal.Dialog aria-label={title} className="h-full max-h-full w-full max-w-none sm:max-w-[560px]">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>{title}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="app-scroll">{target ? <Content lang={lang} target={target} onRerun={onRerun} rerunning={rerunning} onSummarize={onSummarize} summarizeBusy={summarizeBusy} /> : null}</Modal.Body>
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
