import { useState } from "react";
import { Alert, Button, Input, Label, Modal, Spinner, TextArea, TextField, toast } from "@heroui/react";
import { MagicWand } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import { ApiError, repairPaletteCss } from "../api";
import { endPreview, previewPalette } from "../palettes";
import { REQUIRED_TOKENS } from "../lib/paletteLint";
import { repairPalette, type Repair } from "../lib/paletteRepair";

const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MONO = "font-mono text-[12.5px] leading-5";

/** Paste palette CSS (or just the --token lines). The local model corrects it; the lint decides what is shown as valid. */
export function PaletteFixer({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("my-palette");
  const [css, setCss] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Repair | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const idBad = !ID.test(id) || id === "clay";
  const close = (next: boolean) => {
    if (next) return setOpen(true);
    endPreview();
    setPreviewing(false);
    setOpen(false);
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    endPreview();
    setPreviewing(false);
    try {
      setResult(await repairPalette(id, css, (c, errors) => repairPaletteCss(id, c, errors, REQUIRED_TOKENS)));
    } catch (e) {
      setError(t(lang, e instanceof ApiError && e.message === "busy" ? "paletteFixBusy" : "paletteFixFailed"));
    } finally {
      setBusy(false);
    }
  };

  const valid = result !== null && result.errors.length === 0;

  return (
    <>
      <Button size="sm" variant="outline" className="h-11 lg:h-8" onPress={() => setOpen(true)}>
        <MagicWand size={16} />
        {t(lang, "paletteFixOpen")}
      </Button>
      <Modal.Backdrop isOpen={open} onOpenChange={close}>
        <Modal.Container scroll="inside">
          <Modal.Dialog className="sm:max-w-[640px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>{t(lang, "paletteFixTitle")}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-3 text-left">
              <p className="text-[13px] leading-5 text-[var(--muted)]">{t(lang, "paletteFixHelp")}</p>
              <TextField value={id} onChange={setId} isDisabled={busy} isInvalid={idBad}>
                <Label>{t(lang, "paletteFixId")}</Label>
                <Input autoComplete="off" spellCheck={false} className="font-mono" />
                {idBad ? <p className="mt-1 text-[12px] text-[var(--danger)]">{t(lang, "paletteFixIdBad")}</p> : null}
              </TextField>
              <TextField value={css} onChange={(v) => setCss(v.slice(0, 20000))} isDisabled={busy}>
                <Label>{t(lang, "paletteFixInput")}</Label>
                <TextArea
                  rows={10}
                  spellCheck={false}
                  autoComplete="off"
                  className={`resize-y whitespace-pre ${MONO}`}
                  placeholder={"--background: #f6f8fa;\n--foreground: #2a3441;\n--accent: #3b6ea5;\n…"}
                />
              </TextField>
              <div className="flex items-center gap-2">
                <Button variant="primary" onPress={() => void run()} isDisabled={busy || idBad || !css.trim()}>
                  {busy ? <Spinner size="sm" /> : null}
                  {t(lang, busy ? "paletteFixRunning" : "paletteFixRun")}
                </Button>
              </div>
              {error ? (
                <Alert status="danger">
                  <Alert.Content>
                    <Alert.Description>{error}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}
              {result ? (
                <div className="flex flex-col gap-2" aria-live="polite">
                  <p className="text-[13px] font-medium">
                    {valid
                      ? result.tries === 0
                        ? t(lang, "paletteFixClean")
                        : fmt(t(lang, "paletteFixDone"), { n: result.tries })
                      : fmt(t(lang, "paletteFixLeft"), { n: result.tries })}
                  </p>
                  {!valid ? (
                    <ul className="list-disc pl-5 text-[12.5px] text-[var(--danger)]">
                      {result.errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}
                    </ul>
                  ) : null}
                  {valid && result.warnings.length ? (
                    <>
                      <p className="text-[12.5px] text-[var(--muted)]">{t(lang, "paletteFixWarn")}</p>
                      <ul className="list-disc pl-5 text-[12.5px] text-[var(--muted)]">
                        {result.warnings.map((w) => <li key={w}>{w}</li>)}
                      </ul>
                    </>
                  ) : null}
                  {result.tries > 0 ? (
                    <TextField value={result.css} isReadOnly aria-label={t(lang, "paletteFixOutput")}>
                      <Label>{t(lang, "paletteFixOutput")}</Label>
                      <TextArea rows={10} className={`resize-y whitespace-pre ${MONO}`} />
                    </TextField>
                  ) : null}
                  {valid ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        onPress={() => {
                          if (previewing) endPreview();
                          else previewPalette(id, result.css);
                          setPreviewing(!previewing);
                        }}
                      >
                        {t(lang, previewing ? "paletteFixEndPreview" : "paletteFixPreview")}
                      </Button>
                      <Button
                        variant="tertiary"
                        onPress={() =>
                          void navigator.clipboard
                            .writeText(result.css)
                            .then(() => toast(t(lang, "paletteFixCopied"), { timeout: 2000 }))
                        }
                      >
                        {t(lang, "paletteFixCopy")}
                      </Button>
                    </div>
                  ) : null}
                  {valid ? (
                    <p className="text-[12.5px] text-[var(--muted)]">
                      {fmt(t(lang, "paletteFixSave"), { id })}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" className="w-full">
                {t(lang, "close")}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
