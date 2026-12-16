import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog, Button, Checkbox, Chip, Spinner, Tabs, toast } from "@heroui/react";
import { DownloadSimple, FileText, ImageSquare, Trash } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import {
  deleteStorage,
  getAttachment,
  getStorage,
  STORAGE_DELETE_BATCH,
  attachmentPageUrl,
  STORAGE_DOWNLOAD_MAX,
  storageDownloadUrl,
  type StorageItem,
} from "../api";
import { AttachmentPreview, type PreviewTarget } from "./AttachmentPreview";
import { NARROW, useMedia } from "../useMedia";

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Settings > Storage: every attached file kept in any chat, to preview, download or remove. */
export function StoragePanel({ lang }: { lang: Lang }) {
  const [items, setItems] = useState<StorageItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [tab, setTab] = useState<"images" | "documents">("images");
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const seq = useRef(0);
  const narrow = useMedia(NARROW);

  const load = useCallback(async () => {
    try {
      const r = await getStorage();
      setItems(r.items);
      setTotal(r.total_bytes);
      setFailed(false);
      // keep only the selections that still exist
      setPicked((prev) => new Set([...prev].filter((id) => r.items.some((i) => i.id === id))));
    } catch {
      setFailed(true);
      setItems((cur) => cur ?? []);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const all = items ?? [];
  const pictures = all.filter((i) => i.kind !== "pdf");
  const documents = all.filter((i) => i.kind === "pdf");
  // The tab shown decides what select-all, Download and Remove act on: nothing out of sight is touched.
  const active = tab === "images" && pictures.length === 0 && documents.length > 0 ? "documents" : tab === "documents" && documents.length === 0 ? "images" : tab;
  const shown = active === "images" ? pictures : documents;
  const ids = shown.filter((i) => picked.has(i.id)).map((i) => i.id).sort((a, b) => a - b);
  const allOn = shown.length > 0 && ids.length === shown.length;
  const toggle = (id: number, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const download = () => {
    if (ids.length === 0) return;
    if (ids.length > STORAGE_DOWNLOAD_MAX) {
      toast(fmt(t(lang, "storageDownloadMax"), { n: STORAGE_DOWNLOAD_MAX }), { timeout: 5000 });
      return;
    }
    window.location.assign(storageDownloadUrl(ids)); // a Content-Disposition attachment: the page stays
  };

  const remove = async () => {
    setBusy(true);
    let deleted = 0;
    try {
      for (let i = 0; i < ids.length; i += STORAGE_DELETE_BATCH) {
        deleted += (await deleteStorage(ids.slice(i, i + STORAGE_DELETE_BATCH))).deleted;
      }
      toast(fmt(t(lang, "storageRemoved"), { n: deleted }), { timeout: 3000 });
    } catch {
      toast(t(lang, "storageRemoveFail"), { timeout: 5000 });
    }
    setBusy(false);
    setAsk(false);
    await load();
  };

  const open = async (item: StorageItem) => {
    const mine = ++seq.current;
    setPreview({ name: item.name, method: item.method, loading: true });
    try {
      const full = await getAttachment(item.session_id, item.id);
      if (mine === seq.current)
        setPreview({
          name: full.name,
          method: full.method,
          truncated: full.truncated,
          pages: full.pages_text,
          images: full.images,
          sessionId: item.session_id,
          attachmentId: item.id,
        });
    } catch {
      if (mine === seq.current) setPreview({ name: item.name, failed: true });
    }
  };

  if (items === null) {
    return (
      <div className="flex justify-center py-10">
        <Spinner size="md" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 py-2">
      <p className="text-[13px] leading-5 text-[var(--muted)]">{t(lang, "storageNote")}</p>
      {failed ? (
        <p role="alert" className="text-[13px] text-[var(--danger)]">
          {t(lang, "storageLoadFail")}
        </p>
      ) : null}
      <p className="font-mono text-[13px]">{fmt(t(lang, "storageSummary"), { n: all.length, size: size(total) })}</p>

      {all.length === 0 ? (
        <p className="py-6 text-[14px] text-[var(--muted)]">{t(lang, "storageEmpty")}</p>
      ) : (
        <>
          <Tabs variant="secondary" selectedKey={active} onSelectionChange={(key) => setTab(String(key) as "images" | "documents")}>
            <Tabs.ListContainer>
              <Tabs.List aria-label={t(lang, "setStorageTab")}>
                <Tabs.Tab id="images" isDisabled={pictures.length === 0}>
                  {fmt(t(lang, "storageImages"), { n: pictures.length })}
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="documents" isDisabled={documents.length === 0}>
                  {fmt(t(lang, "storageDocuments"), { n: documents.length })}
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel id="images" className="flex flex-col gap-3 pt-3">
          <div className="flex flex-wrap items-center gap-3 border-y border-[var(--separator)] py-3">
            <Checkbox
              aria-label={t(lang, "storageSelectAll")}
              isSelected={allOn}
              isIndeterminate={ids.length > 0 && !allOn}
              onChange={(on) =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  for (const i of shown) {
                    if (on) next.add(i.id);
                    else next.delete(i.id);
                  }
                  return next;
                })
              }
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {ids.length > 0 ? fmt(t(lang, "storageSelected"), { n: ids.length }) : t(lang, "storageSelectAll")}
              </Checkbox.Content>
            </Checkbox>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="secondary" isDisabled={ids.length === 0} onPress={download}>
                <DownloadSimple size={14} />
                {t(lang, "storageDownload")}
              </Button>
              <Button size="sm" variant="danger-soft" isDisabled={ids.length === 0 || busy} onPress={() => setAsk(true)}>
                <Trash size={14} />
                {t(lang, "storageRemove")}
              </Button>
            </div>
          </div>

                        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {pictures.map((item) => (
                  <li key={item.id} className="flex min-w-0 flex-col gap-1.5">
                    <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-white">
                      <Button
                        variant="ghost"
                        aria-label={fmt(t(lang, "storageOpen"), { name: item.name })}
                        className="block aspect-[4/3] h-auto w-full min-w-0 rounded-none p-0"
                        onPress={() => void open(item)}
                      >
                        {item.images > 0 ? (
                          <img
                            src={attachmentPageUrl(item.session_id, item.id, 1)}
                            alt=""
                            loading="lazy"
                            className="size-full object-cover object-top"
                          />
                        ) : (
                          <ImageSquare size={28} className="mx-auto text-[var(--muted)]" />
                        )}
                      </Button>
                      <div className="thumb-check absolute left-2 top-2 rounded-md bg-white p-1 shadow-md ring-1 ring-black/25">
                        <Checkbox
                          aria-label={item.name}
                          isSelected={picked.has(item.id)}
                          onChange={(on) => toggle(item.id, on)}
                        >
                          <Checkbox.Content>
                            <Checkbox.Control>
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                          </Checkbox.Content>
                        </Checkbox>
                      </div>
                    </div>
                    <p className="truncate text-[13px] font-medium" title={item.name}>
                      {item.name}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--muted)]">
                      <span>{size(item.bytes)}</span>
                      <span>{new Date(item.created_at).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US")}</span>
                      {item.method === "ocr" ? <span>{t(lang, "attachOcr")}</span> : null}
                    </p>
                  </li>
                ))}
              </ul>
            </Tabs.Panel>
            <Tabs.Panel id="documents" className="flex flex-col gap-1 pt-3">
          <div className="flex flex-wrap items-center gap-3 border-y border-[var(--separator)] py-3">
            <Checkbox
              aria-label={t(lang, "storageSelectAll")}
              isSelected={allOn}
              isIndeterminate={ids.length > 0 && !allOn}
              onChange={(on) =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  for (const i of shown) {
                    if (on) next.add(i.id);
                    else next.delete(i.id);
                  }
                  return next;
                })
              }
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {ids.length > 0 ? fmt(t(lang, "storageSelected"), { n: ids.length }) : t(lang, "storageSelectAll")}
              </Checkbox.Content>
            </Checkbox>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="secondary" isDisabled={ids.length === 0} onPress={download}>
                <DownloadSimple size={14} />
                {t(lang, "storageDownload")}
              </Button>
              <Button size="sm" variant="danger-soft" isDisabled={ids.length === 0 || busy} onPress={() => setAsk(true)}>
                <Trash size={14} />
                {t(lang, "storageRemove")}
              </Button>
            </div>
          </div>

                        <ul className="divide-y divide-[var(--separator)]">
                {documents.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 py-3">
                    <Checkbox
                      aria-label={item.name}
                      isSelected={picked.has(item.id)}
                      onChange={(on) => toggle(item.id, on)}
                    >
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                      </Checkbox.Content>
                    </Checkbox>
                    <div className="min-w-0 flex-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={fmt(t(lang, "storageOpen"), { name: item.name })}
                        className="h-auto min-w-0 max-w-full justify-start gap-1.5 p-0 text-[14px] font-medium"
                        onPress={() => void open(item)}
                      >
                        <FileText size={15} />
                        <span className="truncate">{item.name}</span>
                      </Button>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--muted)]">
                        <span className="max-w-[260px] truncate">{item.chat_title}</span>
                        <span>{fmt(t(lang, "storagePagesOnly"), { n: item.pages })}</span>
                        <span>{size(item.bytes)}</span>
                        <span>{new Date(item.created_at).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US")}</span>
                        {item.method === "ocr" ? (
                          <Chip size="sm" variant="secondary">
                            <Chip.Label>{t(lang, "attachOcr")}</Chip.Label>
                          </Chip>
                        ) : null}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Tabs.Panel>
          </Tabs>
        </>
      )}

      <AttachmentPreview
        lang={lang}
        target={preview}
        narrow={narrow}
        onClose={() => {
          seq.current += 1;
          setPreview(null);
        }}
      />

      <AlertDialog.Backdrop isOpen={ask} onOpenChange={setAsk}>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[460px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{fmt(t(lang, "storageRemoveTitle"), { n: ids.length })}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t(lang, "storageRemoveBody")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t(lang, "cancel")}
              </Button>
              <Button variant="danger" isDisabled={busy} onPress={() => void remove()}>
                {t(lang, "storageRemove")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
