import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AlertDialog,
  Button,
  Chip,
  ProgressBar,
  Separator,
  Surface,
  Table,
  toast,
} from "@heroui/react";
import { Check, FilePdf, Trash, UploadSimple } from "@phosphor-icons/react";
import { ApiError, deleteVolume, getLibrary, upload, type Volume } from "../api";
import { fmt, t, type Lang, type StringKey } from "../i18n";

const MAX_BYTES = 50 * 1024 * 1024;
const STEPS: StringKey[] = ["stepSaved", "stepOcr", "stepChunk", "stepEmbed", "stepIndexed"];
const STAGE_STEP: Record<string, number> = { saving: 1, ocr: 2, chunk: 3, embed: 4 };

type Job = { name: string; step: number; detail: string };
type Rejected = { name: string; reason: string };
type Group = { volume: string; issues: string[]; files: number; chunks: number };

type Props = { lang: Lang; onChanged: () => void };

export function Library({ lang, onChanged }: Props) {
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [rejected, setRejected] = useState<Rejected | null>(null);
  const [over, setOver] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setVolumes((await getLibrary()).volumes);
    } catch {
      setVolumes([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const groups = useMemo<Group[]>(() => {
    const byVolume = new Map<string, Group>();
    for (const v of volumes) {
      const g = byVolume.get(v.volume) ?? { volume: v.volume, issues: [], files: 0, chunks: 0 };
      if (v.issue && !g.issues.includes(v.issue)) g.issues.push(v.issue);
      g.files += 1;
      g.chunks += Number(v.chunks) || 0;
      byVolume.set(v.volume, g);
    }
    return [...byVolume.values()].sort((a, b) => b.volume.localeCompare(a.volume, undefined, { numeric: true }));
  }, [volumes]);
  const totalChunks = groups.reduce((sum, g) => sum + g.chunks, 0);

  const addFiles = async (files: FileList | File[]) => {
    setRejected(null);
    for (const file of Array.from(files)) {
      if (!file.name.toLowerCase().endsWith(".pdf")) {
        setRejected({ name: file.name, reason: t(lang, "uploadNotPdf") });
        continue;
      }
      if (file.size > MAX_BYTES) {
        setRejected({ name: file.name, reason: t(lang, "uploadTooLarge") });
        continue;
      }
      setJob({ name: file.name, step: 1, detail: "" });
      let failed = false;
      try {
        await upload(file, ({ event, data }) => {
          if (event === "status") {
            const step = STAGE_STEP[String(data.stage ?? "")];
            setJob((prev) =>
              prev ? { ...prev, step: step ?? prev.step, detail: String(data.detail ?? "") } : prev,
            );
          } else if (event === "error") {
            failed = true;
            setRejected({ name: file.name, reason: t(lang, "uploadRejectedBody") });
          } else if (event === "skipped") {
            toast(fmt(t(lang, "uploadSkipped"), { name: file.name }), { timeout: 4000 });
          } else if (event === "done" && data.ok === false) {
            failed = true;
          }
        });
        if (!failed) toast(fmt(t(lang, "uploadDone"), { name: file.name }), { timeout: 4000 });
      } catch (err) {
        const code = err instanceof ApiError ? err.message : "";
        setRejected({
          name: file.name,
          reason: code === "busy" ? t(lang, "busyBody") : t(lang, "uploadRejectedBody"),
        });
      }
      setJob(null);
      await refresh();
      onChanged();
    }
  };

  const confirmDelete = async () => {
    const volume = pendingDelete;
    setPendingDelete(null);
    if (!volume) return;
    try {
      await deleteVolume(volume);
    } catch {
      toast(t(lang, "failBody"), { variant: "danger", timeout: 4000 });
    }
    await refresh();
    onChanged();
  };

  return (
    <main className="flex-1 overflow-y-auto bg-[var(--background)] px-6 py-12">
      <div className="mx-auto w-full max-w-[800px]">
        <h1 className="font-serif text-[36px] font-medium leading-[1.1] tracking-[-0.01em]">
          {t(lang, "libraryTitle")}
        </h1>
        <p className="mt-2 text-[15px] text-[var(--muted)]">{t(lang, "librarySub")}</p>

        <div
          className={`mt-8 rounded-2xl border border-dashed ${
            over ? "border-[var(--accent)]" : "border-[var(--field-border)]"
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
          }}
        >
          <Surface
            variant="secondary"
            className="flex flex-col items-center gap-3 rounded-2xl px-6 py-10 text-center"
          >
            <Surface
              variant="default"
              className="grid size-11 place-items-center rounded-xl border border-[var(--border)]"
            >
              <UploadSimple size={20} />
            </Surface>
            <p className="text-[15px] font-semibold">{t(lang, "dropTitle")}</p>
            <p className="text-[13px] text-[var(--muted)]">{t(lang, "dropHelp")}</p>
            <Button variant="primary" isDisabled={job !== null} onPress={() => picker.current?.click()}>
              {t(lang, "chooseFiles")}
            </Button>
            <input
              ref={picker}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length) void addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </Surface>
        </div>

        {rejected ? (
          <Alert status="danger" className="mt-4">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{fmt(t(lang, "uploadRejected"), { name: rejected.name })}</Alert.Title>
              <Alert.Description>{rejected.reason}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}

        {job ? (
          <Surface
            variant="default"
            className="mt-4 rounded-2xl border border-[var(--border)] p-4"
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-2 text-[14px]">
                <FilePdf size={18} />
                <span className="truncate">{job.name}</span>
              </div>
              <span className="shrink-0 text-[12px] text-[var(--muted)]">
                {fmt(t(lang, "stepOf"), { n: job.step })}
              </span>
            </div>
            <div className="mt-4 flex items-center gap-2">
              {STEPS.map((key, i) => {
                const n = i + 1;
                const state = n < job.step ? "done" : n === job.step ? "active" : "todo";
                return (
                  <div key={key} className="flex flex-1 items-center gap-2 last:flex-none">
                    <Chip
                      size="sm"
                      color={state === "done" ? "success" : state === "active" ? "accent" : "default"}
                      variant={state === "active" ? "primary" : "soft"}
                    >
                      {state === "done" ? <Check size={12} weight="bold" /> : <Chip.Label>{n}</Chip.Label>}
                      <Chip.Label>{t(lang, key)}</Chip.Label>
                    </Chip>
                    {n < STEPS.length ? <Separator className="flex-1" /> : null}
                  </div>
                );
              })}
            </div>
            <ProgressBar
              aria-label={job.name}
              className="mt-4"
              value={((job.step - 1) / STEPS.length) * 100}
            >
              <ProgressBar.Track>
                <ProgressBar.Fill />
              </ProgressBar.Track>
            </ProgressBar>
            {job.detail ? <p className="mt-2 text-[12px] text-[var(--muted)]">{job.detail}</p> : null}
          </Surface>
        ) : null}

        <div className="mt-10 flex items-baseline justify-between">
          <h2 className="text-[17px] font-semibold">{t(lang, "indexedVolumes")}</h2>
          <span className="text-[13px] text-[var(--muted)]">
            {fmt(t(lang, "volumesCount"), { v: groups.length, c: totalChunks.toLocaleString() })}
          </span>
        </div>

        <Table className="mt-3">
          <Table.ScrollContainer>
            <Table.Content aria-label={t(lang, "indexedVolumes")} className="min-w-[560px]">
              <Table.Header>
                <Table.Column isRowHeader>{t(lang, "colVolume")}</Table.Column>
                <Table.Column>{t(lang, "colIssue")}</Table.Column>
                <Table.Column>{t(lang, "colFiles")}</Table.Column>
                <Table.Column>{t(lang, "colChunks")}</Table.Column>
                <Table.Column className="w-12">
                  <span className="sr-only">{t(lang, "delete")}</span>
                </Table.Column>
              </Table.Header>
              <Table.Body
                renderEmptyState={() => (
                  <p className="py-8 text-center text-[13px] text-[var(--muted)]">
                    {t(lang, "emptyLibrary")}
                  </p>
                )}
              >
                {groups.map((g) => (
                  <Table.Row key={g.volume} id={g.volume}>
                    <Table.Cell>vol.{g.volume}</Table.Cell>
                    <Table.Cell>{g.issues.join(", ")}</Table.Cell>
                    <Table.Cell>{g.files}</Table.Cell>
                    <Table.Cell>{g.chunks.toLocaleString()}</Table.Cell>
                    <Table.Cell>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label={`${t(lang, "deleteVolume")} ${g.volume}`}
                        onPress={() => setPendingDelete(g.volume)}
                      >
                        <Trash size={16} />
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      </div>

      <AlertDialog.Backdrop
        isOpen={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[420px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>
                {fmt(t(lang, "deleteVolumeTitle"), { v: pendingDelete ?? "" })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t(lang, "deleteVolumeBody")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t(lang, "cancel")}
              </Button>
              <Button variant="danger" onPress={() => void confirmDelete()}>
                {t(lang, "delete")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </main>
  );
}
