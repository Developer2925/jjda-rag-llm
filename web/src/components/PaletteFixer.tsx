import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  ColorArea,
  ColorField,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  Input,
  Label,
  Modal,
  parseColor,
  Spinner,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  toast,
  type Color,
} from "@heroui/react";
import { CaretRight, MagicWand } from "@phosphor-icons/react";
import { fmt, t, type Lang, type StringKey } from "../i18n";
import { ApiError, deleteCustomPalette, repairPaletteCss, saveCustomPalette } from "../api";
import { customCss, endPreview, previewPalette, type Palette } from "../palettes";
import { buildPalette, CLAY_PICKS, PICK_KEYS, type PaletteInput, type PickKey } from "../lib/paletteBuild";
import { pickKept } from "../lib/paletteKeep";
import { lintPalette, REQUIRED_TOKENS } from "../lib/paletteLint";
import { repairPalette, type Repair } from "../lib/paletteRepair";

const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MONO = "font-mono text-[12.5px] leading-5";
const PICK_LABEL: Record<PickKey, StringKey> = {
  background: "pickBackground", foreground: "pickForeground", surface: "pickSurface", accent: "pickAccent",
  accentText: "pickAccentText", muted: "pickMuted", border: "pickBorder", danger: "pickDanger",
};

/** One colour: a swatch that opens the HeroUI picker (area, hue, hex field). Keeps its own Color so dragging a grey does not lose the hue. */
function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const [color, setColor] = useState<Color>(() => parseColor(value));
  useEffect(() => {
    if (color.toString("hex").toLowerCase() !== value.toLowerCase()) setColor(parseColor(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <ColorPicker
      value={color}
      onChange={(c) => {
        setColor(c);
        onChange(c.toString("hex").toLowerCase());
      }}
    >
      <ColorPicker.Trigger className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left">
        <ColorSwatch size="md" />
        <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--foreground)]">{label}</span>
        <span className={`${MONO} text-[var(--muted)]`}>{value}</span>
      </ColorPicker.Trigger>
      <ColorPicker.Popover className="gap-2">
        <ColorArea aria-label={label} className="max-w-full" colorSpace="hsb" xChannel="saturation" yChannel="brightness">
          <ColorArea.Thumb />
        </ColorArea>
        <ColorSlider aria-label={`${label} hue`} channel="hue" colorSpace="hsb" className="px-1">
          <ColorSlider.Track>
            <ColorSlider.Thumb />
          </ColorSlider.Track>
        </ColorSlider>
        <ColorField aria-label={`${label} hex`}>
          <ColorField.Group variant="secondary">
            <ColorField.Prefix>
              <ColorSwatch size="xs" />
            </ColorField.Prefix>
            <ColorField.Input />
          </ColorField.Group>
        </ColorField>
      </ColorPicker.Popover>
    </ColorPicker>
  );
}

/** Delete a saved palette: first press asks, second press deletes. If it is the one in use, go back to the default. */
export function PaletteDelete({ lang, id, current, onPalette, onChanged, label }: {
  lang: Lang; id: string; current: string; onPalette: (id: string) => void; onChanged: () => Promise<void>; label?: string;
}) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ask) return;
    const timer = setTimeout(() => setAsk(false), 8000); // an unanswered question lapses
    return () => clearTimeout(timer);
  }, [ask]);
  return (
    <Button
      size="sm"
      variant={ask ? "danger" : "tertiary"}
      isDisabled={busy}
      aria-label={label ? `${t(lang, "paletteDelete")}: ${label}` : undefined}
      onPress={async () => {
        if (!ask) return setAsk(true);
        setBusy(true);
        try {
          await deleteCustomPalette(id);
          if (id === current) onPalette("clay");
          await onChanged();
          toast(t(lang, "paletteDeleted"), { timeout: 2000 });
        } catch {
          toast(t(lang, "paletteSaveFailed"), { timeout: 4000 });
        } finally {
          setBusy(false);
          setAsk(false);
        }
      }}
    >
      {busy ? <Spinner size="sm" /> : null}
      {t(lang, ask ? "paletteDeleteConfirm" : "paletteDelete")}
    </Button>
  );
}

/** Delete every saved palette except the one in use (or the newest). Two presses, like a single delete. */
function PaletteDeleteOthers({ lang, mine, current, onPalette, onChanged }: {
  lang: Lang; mine: Palette[]; current: string; onPalette: (id: string) => void; onChanged: () => Promise<void>;
}) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ask) return;
    const timer = setTimeout(() => setAsk(false), 8000);
    return () => clearTimeout(timer);
  }, [ask]);
  const keep = pickKept(mine, current);
  const kept = mine.find((p) => p.id === keep);
  if (!kept || mine.length < 2) return null;
  const drop = mine.filter((p) => p.id !== keep);
  return (
    <Button
      size="sm"
      variant={ask ? "danger" : "tertiary"}
      isDisabled={busy}
      className="mt-2 self-start"
      onPress={async () => {
        if (!ask) return setAsk(true);
        setBusy(true);
        let gone = 0;
        try {
          for (const p of drop) {
            await deleteCustomPalette(p.id);
            gone++;
          }
          if (drop.some((p) => p.id === current)) onPalette("clay"); // not reachable: the one in use is kept
          toast(fmt(t(lang, "paletteDeletedOthers"), { n: gone }), { timeout: 2500 });
        } catch {
          toast(t(lang, "paletteSaveFailed"), { timeout: 4000 });
        } finally {
          await onChanged(); // also after a partial failure, so the list shows what is left
          setBusy(false);
          setAsk(false);
        }
      }}
    >
      {busy ? <Spinner size="sm" /> : null}
      {ask ? fmt(t(lang, "paletteDeleteOthersConfirm"), { n: drop.length }) : fmt(t(lang, "paletteDeleteOthers"), { name: kept.label[lang] })}
    </Button>
  );
}

type Props = {
  lang: Lang;
  palettes: Palette[];
  /** The palette in use. */
  palette: string;
  onPalette: (id: string) => void;
  /** Saved or deleted: reload the list. */
  onChanged: () => Promise<void>;
};

/** Add a palette: pick colours (live preview) or paste CSS (a local model fixes it). Saved palettes join the picker. */
export function PaletteFixer({ lang, palettes, palette, onPalette, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"pick" | "paste">("pick");
  const [id, setId] = useState("my-palette");
  const [name, setName] = useState("My palette");
  const [picks, setPicks] = useState<PaletteInput>(CLAY_PICKS);
  const [side, setSide] = useState<"light" | "dark">("light");
  const [showCss, setShowCss] = useState<string | null>(null);
  const [css, setCss] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Repair | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const idBad = !ID.test(id) || id === "clay";
  const taken = palettes.find((p) => p.id === id);
  const builtinClash = !!taken && !taken.custom;
  const mine = palettes.filter((p) => p.custom);

  const built = useMemo(() => {
    if (idBad) return null;
    try {
      return buildPalette(id, { en: name, ja: name }, picks);
    } catch {
      return null;
    }
  }, [id, name, picks, idBad]);

  // The candidate is what Save/Copy/Preview act on: the built palette, or the repaired pasted CSS once it is valid.
  const candidate = mode === "pick" ? built : result && result.errors.length === 0 ? result.css : null;
  const warnings = candidate ? lintPalette(id, candidate).warnings : [];

  // Pick mode previews live, on the page behind the dialog.
  useEffect(() => {
    if (!open || mode !== "pick" || !built) return;
    previewPalette(id, built);
    setPreviewing(true);
  }, [open, mode, built, id]);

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

  const save = async () => {
    if (!candidate) return;
    setSaving(true);
    setError(null);
    try {
      await saveCustomPalette(id, candidate);
      endPreview();
      setPreviewing(false);
      await onChanged(); // the list must hold the new palette before it can be applied
      onPalette(id);
      toast(t(lang, "paletteSaved"), { timeout: 2500 });
      setOpen(false);
    } catch {
      setError(t(lang, "paletteSaveFailed"));
    } finally {
      setSaving(false);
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
              <ToggleButtonGroup
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[mode]}
                onSelectionChange={(keys) => {
                  const k = [...(keys as Set<string>)][0];
                  if (k === "pick" || k === "paste") {
                    endPreview();
                    setPreviewing(false);
                    setMode(k);
                  }
                }}
                aria-label={t(lang, "paletteFixTitle")}
                className="w-fit gap-0.5 rounded-lg bg-default p-0.5"
              >
                <ToggleButton id="pick" className="h-8 rounded-md px-3 text-[13px]">{t(lang, "paletteModePick")}</ToggleButton>
                <ToggleButton id="paste" className="h-8 rounded-md px-3 text-[13px]">{t(lang, "paletteModePaste")}</ToggleButton>
              </ToggleButtonGroup>

              <div className="grid gap-3 sm:grid-cols-2">
                <TextField value={name} onChange={(v) => setName(v.slice(0, 30))} isDisabled={busy}>
                  <Label>{t(lang, "paletteName")}</Label>
                  <Input autoComplete="off" />
                </TextField>
                <TextField value={id} onChange={setId} isDisabled={busy} isInvalid={idBad || builtinClash}>
                  <Label>{t(lang, "paletteFixId")}</Label>
                  <Input autoComplete="off" spellCheck={false} className="font-mono" />
                  {idBad ? <p className="mt-1 text-[12px] text-[var(--danger)]">{t(lang, "paletteFixIdBad")}</p> : null}
                  {builtinClash ? <p className="mt-1 text-[12px] text-[var(--danger)]">{t(lang, "paletteBuiltinId")}</p> : null}
                  {taken?.custom ? <p className="mt-1 text-[12px] text-[var(--muted)]">{fmt(t(lang, "paletteOverwrite"), { id })}</p> : null}
                </TextField>
              </div>

              {mode === "pick" ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12.5px] text-[var(--muted)]">{t(lang, "palettePickHint")}</p>
                    <ToggleButtonGroup
                      selectionMode="single"
                      disallowEmptySelection
                      selectedKeys={[side]}
                      onSelectionChange={(keys) => {
                        const k = [...(keys as Set<string>)][0];
                        if (k === "light" || k === "dark") setSide(k);
                      }}
                      aria-label={t(lang, "themeLabel")}
                      className="w-fit shrink-0 gap-0.5 rounded-lg bg-default p-0.5"
                    >
                      <ToggleButton id="light" className="h-8 rounded-md px-3 text-[13px]">{t(lang, "themeLight")}</ToggleButton>
                      <ToggleButton id="dark" className="h-8 rounded-md px-3 text-[13px]">{t(lang, "themeDark")}</ToggleButton>
                    </ToggleButtonGroup>
                  </div>
                  <div className="grid gap-x-6 sm:grid-cols-2">
                    {PICK_KEYS.map((k) => (
                      <ColorRow
                        key={`${side}-${k}`}
                        label={t(lang, PICK_LABEL[k])}
                        value={picks[side][k]}
                        onChange={(hex) => setPicks((p) => ({ ...p, [side]: { ...p[side], [k]: hex } }))}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-[13px] leading-5 text-[var(--muted)]">{t(lang, "paletteFixHelp")}</p>
                  <TextField value={css} onChange={(v) => setCss(v.slice(0, 20000))} isDisabled={busy}>
                    <Label>{t(lang, "paletteFixInput")}</Label>
                    <TextArea
                      rows={9}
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
                  {result ? (
                    <div className="flex flex-col gap-2" aria-live="polite">
                      <p className="text-[13px] font-medium">
                        {valid
                          ? result.converted && result.tries === 0
                            ? t(lang, "paletteFixConverted")
                            : result.tries === 0
                              ? t(lang, "paletteFixClean")
                              : fmt(t(lang, "paletteFixDone"), { n: result.tries })
                          : fmt(t(lang, "paletteFixLeft"), { n: result.tries })}
                      </p>
                      {!valid ? (
                        <ul className="list-disc pl-5 text-[12.5px] text-[var(--danger)]">
                          {result.errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}
                        </ul>
                      ) : null}
                      {valid && result.adjusted.length ? (
                        <>
                          <p className="text-[12.5px] text-[var(--muted)]">{t(lang, "paletteFixAdjusted")}</p>
                          <ul className="list-disc pl-5 text-[12.5px] text-[var(--muted)]">
                            {result.adjusted.map((a) => <li key={a}>{a}</li>)}
                          </ul>
                        </>
                      ) : null}
                      {result.css !== css ? (
                        <TextField value={result.css} isReadOnly aria-label={t(lang, "paletteFixOutput")}>
                          <Label>{t(lang, "paletteFixOutput")}</Label>
                          <TextArea rows={8} className={`resize-y whitespace-pre ${MONO}`} />
                        </TextField>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}

              {candidate && warnings.length ? (
                <>
                  <p className="text-[12.5px] text-[var(--muted)]">{t(lang, "paletteFixWarn")}</p>
                  <ul className="list-disc pl-5 text-[12.5px] text-[var(--muted)]">
                    {warnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                </>
              ) : null}

              {error ? (
                <Alert status="danger">
                  <Alert.Content>
                    <Alert.Description>{error}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" onPress={() => void save()} isDisabled={!candidate || idBad || builtinClash || saving}>
                  {saving ? <Spinner size="sm" /> : null}
                  {t(lang, "paletteSave")}
                </Button>
                {mode === "paste" ? (
                  <Button
                    variant="secondary"
                    isDisabled={!candidate}
                    onPress={() => {
                      if (!candidate) return;
                      if (previewing) endPreview();
                      else previewPalette(id, candidate);
                      setPreviewing(!previewing);
                    }}
                  >
                    {t(lang, previewing ? "paletteFixEndPreview" : "paletteFixPreview")}
                  </Button>
                ) : null}
                <Button
                  variant="tertiary"
                  isDisabled={!candidate}
                  onPress={() =>
                    candidate && void navigator.clipboard.writeText(candidate).then(() => toast(t(lang, "paletteFixCopied"), { timeout: 2000 }))
                  }
                >
                  {t(lang, "paletteFixCopy")}
                </Button>
              </div>

              <div className="mt-1 border-t border-[var(--separator)] pt-3">
                <p className="mb-1 text-[13px] font-medium">{t(lang, "paletteMine")}</p>
                {mine.length === 0 ? (
                  <p className="text-[12.5px] text-[var(--muted)]">{t(lang, "paletteMineEmpty")}</p>
                ) : (
                  <ul className="flex flex-col">
                    {mine.map((p) => {
                      const shown = showCss === p.id;
                      const css = shown ? customCss(p.id) : undefined;
                      return (
                        <li key={p.id} className="py-1">
                          <div className="flex items-center gap-2">
                            <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.dot }} />
                            <Button
                              size="sm"
                              variant="ghost"
                              className="min-w-0 flex-1 justify-start"
                              aria-expanded={shown}
                              aria-label={fmt(t(lang, "paletteShowCss"), { name: p.label[lang] })}
                              onPress={() => setShowCss(shown ? null : p.id)}
                            >
                              <CaretRight size={12} weight="bold" className={shown ? "rotate-90" : ""} />
                              <span className="truncate text-[13.5px]">{p.label[lang]}</span>
                            </Button>
                            <span className={`${MONO} text-[var(--muted)]`}>{p.id}</span>
                            <PaletteDelete lang={lang} id={p.id} current={palette} onPalette={onPalette} onChanged={onChanged} label={p.label[lang]} />
                          </div>
                          {css ? (
                            <div className="mt-1 ml-5">
                              <pre className={`${MONO} max-h-64 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface-secondary)] p-2 whitespace-pre`} tabIndex={0}>{css}</pre>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="mt-1"
                                onPress={() => void navigator.clipboard.writeText(css).then(() => toast(t(lang, "paletteFixCopied"), { timeout: 2000 }))}
                              >
                                {t(lang, "paletteFixCopy")}
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <PaletteDeleteOthers lang={lang} mine={mine} current={palette} onPalette={onPalette} onChanged={onChanged} />
              </div>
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
