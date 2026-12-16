import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  Button,
  Chip,
  ListBox,
  Select,
  Switch,
  Tabs,
  ToggleButton,
  ToggleButtonGroup,
  toast,
} from "@heroui/react";
import { Desktop, Moon, Sun } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import { getInstructions, putInstructions, setModelAutoCompact, setModelCtx, setOcr, type Rules, type Status } from "../api";
import { AutoCompact } from "../components/AutoCompact";
import { InstructionsEditor } from "../components/InstructionsEditor";
import { StoragePanel } from "../components/StoragePanel";
import type { ThemeMode } from "../components/Sidebar";
import { Scroll } from "../components/Scroll";
import { SEG, SEG_ICON } from "../components/seg";
import type { Palette, PaletteId } from "../palettes";
import { PaletteDelete, PaletteFixer } from "../components/PaletteFixer";
import type { SettingsSection } from "../route";

type Props = {
  lang: Lang;
  theme: ThemeMode;
  onLang: (lang: Lang) => void;
  onTheme: (theme: ThemeMode) => void;
  palette: PaletteId;
  palettes: Palette[];
  /** The user saved or deleted a palette: reload the list. */
  onPalettesChanged: () => Promise<void>;
  /** True while a palette's stylesheet is loading; the app shows a loader over everything. */
  paletteBusy: boolean;
  onPalette: (palette: PaletteId) => void;
  status: Status | null;
  chatCount: number;
  panelOpen: boolean;
  onPanel: (open: boolean) => void;
  onOpenLibrary: () => void;
  /** The server's status changed (OCR switch); reload it. */
  onStatusChange: () => void;
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
};

type Section = SettingsSection;

const loadGlobal = () => getInstructions().then(({ text, language }) => ({ text, language }));
const saveGlobal = (rules: Rules) => putInstructions(rules).then(({ text, language }) => ({ text, language }));

function firstKey(keys: unknown): string | null {
  if (keys === "all" || keys == null) return null;
  const step = (keys as Iterable<string>)[Symbol.iterator]().next();
  return step.done ? null : step.value;
}

function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-5">
      <div className="min-w-0">
        <p className="text-[15px] font-medium">{label}</p>
        {help ? <p className="mt-1 text-[13px] leading-5 text-[var(--muted)]">{help}</p> : null}
      </div>
      <div className="shrink-0 text-right text-[14px]">{children}</div>
    </div>
  );
}

const Rows = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-[var(--separator)]">{children}</div>
);

const PaletteOption = ({ p, lang }: { p: Palette; lang: Lang }) => (
  <span className="flex items-center gap-2">
    <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.dot }} />
    <span className="truncate">{p.label[lang]}</span>
  </span>
);

const mono = (text: ReactNode) => <span className="font-mono text-[13px]">{text}</span>;

export function Settings({
  lang,
  theme,
  onLang,
  onTheme,
  palette,
  palettes,
  onPalettesChanged,
  paletteBusy,
  onPalette,
  status,
  chatCount,
  panelOpen,
  onPanel,
  onOpenLibrary,
  onStatusChange,
  section,
  onSection,
}: Props) {
  const [ocrAsk, setOcrAsk] = useState(false);
  const changeOcr = async (enabled: boolean) => {
    try {
      await setOcr(enabled, enabled);
      onStatusChange();
    } catch {
      toast(t(lang, "ocrFailed"), { timeout: 4000 });
    }
    setOcrAsk(false);
  };
  const changeCtx = async (model: string, numCtx: number) => {
    try {
      await setModelCtx(model, numCtx);
      onStatusChange();
    } catch {
      toast(t(lang, "ctxFailed"), { timeout: 4000 });
    }
  };
  const changeAuto = async (model: string, percent: number) => {
    try {
      await setModelAutoCompact(model, percent);
      onStatusChange();
    } catch {
      toast(t(lang, "autoCompactFailed"), { timeout: 4000 });
    }
  };
  const ctxModels = status?.chat_models?.length ? status.chat_models : (status?.models ?? []);
  const sections: [Section, string][] = [
    ["general", t(lang, "setGeneral")],
    ["instructions", t(lang, "setInstructions")],
    ["models", t(lang, "setModels")],
    ["privacy", t(lang, "setPrivacy")],
    ["storage", t(lang, "setStorageTab")],
    ["data", t(lang, "setData")],
    ["about", t(lang, "setAbout")],
  ];

  return (
    <Scroll as="main" wrapperClassName="min-h-0 flex-1 bg-[var(--background)]" className="px-6 py-12">
      <div className="mx-auto w-full max-w-[860px]">
        <h1 className="font-serif text-[32px] font-medium leading-[1.1] tracking-[-0.01em]">
          {t(lang, "settings")}
        </h1>

        <Tabs
          orientation="vertical"
          variant="secondary"
          align="start"
          selectedKey={section}
          onSelectionChange={(key) => onSection(String(key) as Section)}
          className="mt-8 flex-col gap-8 md:flex-row"
        >
          <Tabs.ListContainer className="md:w-[200px] md:shrink-0">
            <Tabs.List aria-label={t(lang, "settings")}>
              {sections.map(([id, label]) => (
                <Tabs.Tab key={id} id={id}>
                  {label}
                  <Tabs.Indicator />
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.ListContainer>

          <div className="min-w-0 flex-1">
            <Tabs.Panel id="general">
              <Rows>
                <Row label={t(lang, "langLabel")} help={t(lang, "settingsLangHelp")}>
                  <Select
                    variant="secondary"
                    aria-label={t(lang, "langLabel")}
                    selectedKey={lang}
                    onSelectionChange={(key) => {
                      if (key === "en" || key === "ja") onLang(key);
                    }}
                    className="w-56 max-w-full"
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="en" textValue="English">English</ListBox.Item>
                        <ListBox.Item id="ja" textValue="日本語">日本語</ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </Row>
                <Row label={t(lang, "themeLabel")} help={t(lang, "settingsThemeHelp")}>
                  <ToggleButtonGroup
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[theme]}
                    onSelectionChange={(keys) => {
                      const key = firstKey(keys);
                      if (key === "system" || key === "light" || key === "dark") onTheme(key);
                    }}
                    aria-label={t(lang, "themeLabel")}
                    className="w-fit gap-0.5 rounded-lg bg-default p-0.5"
                  >
                    <ToggleButton id="system" aria-label={t(lang, "themeSystem")} className={SEG_ICON}>
                      <Desktop size={16} />
                    </ToggleButton>
                    <ToggleButton id="light" aria-label={t(lang, "themeLight")} className={SEG_ICON}>
                      <Sun size={16} />
                    </ToggleButton>
                    <ToggleButton id="dark" aria-label={t(lang, "themeDark")} className={SEG_ICON}>
                      <Moon size={16} />
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Row>
                <Row label={t(lang, "paletteLabel")} help={t(lang, "paletteHelp")}>
                  <div className="flex flex-col items-end gap-2">
                  <Select
                    variant="secondary"
                    aria-label={t(lang, "paletteLabel")}
                    selectedKey={palette}
                    isDisabled={paletteBusy}
                    onSelectionChange={(key) => {
                      if (key != null && palettes.some((p) => p.id === key)) onPalette(String(key));
                    }}
                    className="w-56 max-w-full"
                  >
                    <Select.Trigger>
                      <Select.Value className="truncate">
                        {() => {
                          const cur = palettes.find((p) => p.id === palette) ?? palettes[0];
                          return <PaletteOption p={cur} lang={lang} />;
                        }}
                      </Select.Value>
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox className="max-h-72 overflow-y-auto">
                        {palettes.map((p) => (
                          <ListBox.Item key={p.id} id={p.id} textValue={p.label[lang]}>
                            <PaletteOption p={p} lang={lang} />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  {palettes.find((p) => p.id === palette)?.custom ? (
                    <PaletteDelete lang={lang} id={palette} current={palette} onPalette={onPalette} onChanged={onPalettesChanged} />
                  ) : null}
                  <PaletteFixer lang={lang} palettes={palettes} palette={palette} onPalette={onPalette} onChanged={onPalettesChanged} />
                  </div>
                </Row>
                <Row label={t(lang, "setPanelLabel")} help={t(lang, "setPanelHelp")}>
                  <Switch isSelected={panelOpen} onChange={onPanel}>
                    <Switch.Content aria-label={t(lang, "setPanelLabel")}>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </Row>
                <Row label={t(lang, "setTz")} help={t(lang, "setTzHelp")}>
                  {t(lang, "setTzValue")}
                </Row>
              </Rows>
            </Tabs.Panel>

            <Tabs.Panel id="instructions">
              <div className="py-5">
                <p className="text-[15px] font-medium">{t(lang, "instrGlobalLabel")}</p>
                <p className="mb-4 mt-1 text-[13px] leading-5 text-[var(--muted)]">
                  {t(lang, "instrGlobalHelp")}
                </p>
                <InstructionsEditor lang={lang} load={loadGlobal} save={saveGlobal} />
              </div>
            </Tabs.Panel>

            <Tabs.Panel id="models">
              <Rows>
                <Row label={t(lang, "setOllama")} help={t(lang, "setOllamaHelp")}>
                  <Chip color={status ? "success" : "danger"} variant="soft">
                    <Chip.Label>{status ? t(lang, "setRunning") : t(lang, "setOffline")}</Chip.Label>
                  </Chip>
                </Row>
                <Row label={t(lang, "setInstalled")}>
                  {status?.models?.length ? status.models.map((m) => <p key={m}>{mono(m)}</p>) : "–"}
                </Row>
                <div className="pt-5">
                  <p className="text-[15px] font-medium">{t(lang, "setCtx")}</p>
                  <p className="mt-1 text-[13px] leading-5 text-[var(--muted)]">{t(lang, "setCtxHelp")}</p>
                  <p className="mt-1 text-[13px] leading-5 text-[var(--muted)]">{t(lang, "setCtxCost")}</p>
                </div>
                {ctxModels.map((m) => {
                  const current = status?.model_ctx?.[m] ?? status?.context_limit ?? 8192;
                  const def = status?.context_limit ?? 8192;
                  return (
                    <Row key={m} label={m}>
                      <Select
                        variant="secondary"
                        aria-label={`${t(lang, "setCtx")}: ${m}`}
                        selectedKey={String(current)}
                        onSelectionChange={(key) => void changeCtx(m, Number(key))}
                        className="w-44 max-w-full"
                      >
                        <Select.Trigger>
                          <Select.Value />
                          <Select.Indicator />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {(status?.model_ctx_choices?.[m] ?? [4096, 8192, 16384]).map((n) => (
                              <ListBox.Item key={n} id={String(n)} textValue={n.toLocaleString("en-US")}>
                                <span className="flex items-center gap-2">
                                  {n.toLocaleString("en-US")}
                                  {n === def ? (
                                    <Chip size="sm" variant="soft">
                                      <Chip.Label>{t(lang, "setCtxDefault")}</Chip.Label>
                                    </Chip>
                                  ) : null}
                                </span>
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    </Row>
                  );
                })}
                <div className="pt-5">
                  <p className="text-[15px] font-medium">{t(lang, "autoCompact")}</p>
                  <p className="mt-1 text-[13px] leading-5 text-[var(--muted)]">{t(lang, "autoCompactHelp")}</p>
                </div>
                {ctxModels.map((m) => (
                  <Row key={`auto-${m}`} label={m}>
                    <div className="w-64 max-w-full">
                      <AutoCompact
                        lang={lang}
                        value={status?.model_autocompact?.[m] ?? 0}
                        range={status?.autocompact_range}
                        onChange={(p) => void changeAuto(m, p)}
                        label={m}
                      />
                    </div>
                  </Row>
                ))}
                <Row label={t(lang, "setEmbed")} help={t(lang, "setEmbedHelp")}>
                  {t(lang, "setEmbedValue")}
                </Row>
              </Rows>
            </Tabs.Panel>

            <Tabs.Panel id="privacy">
              <Rows>
                <Row label={t(lang, "setNetwork")} help={t(lang, "setNetworkHelp")}>
                  <Chip color="success" variant="soft">
                    <Chip.Label>{t(lang, "localOnly")}</Chip.Label>
                  </Chip>
                </Row>
                <Row label={t(lang, "setOcr")} help={t(lang, "setOcrHelp")}>
                  <Switch
                    isSelected={Boolean(status?.ocr_enabled)}
                    isDisabled={!status || Boolean(status.ocr_forced)}
                    onChange={(on) => (on ? setOcrAsk(true) : void changeOcr(false))}
                  >
                    <Switch.Content aria-label={t(lang, "setOcr")}>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </Row>
                {status?.ocr_forced ? (
                  <p className="py-3 text-[13px] leading-5 text-[var(--muted)]">{t(lang, "ocrForced")}</p>
                ) : null}
              </Rows>
            </Tabs.Panel>

            <Tabs.Panel id="storage">
              <StoragePanel lang={lang} />
            </Tabs.Panel>

            <Tabs.Panel id="data">
              <Rows>
                <Row label={t(lang, "setStorage")} help={t(lang, "setStorageHelp")}>
                  {t(lang, "setStorageValue")}
                </Row>
                <Row
                  label={t(lang, "setLibrary")}
                  help={fmt(t(lang, "setLibraryHelp"), { c: (status?.count ?? 0).toLocaleString("en-US") })}
                >
                  <Button variant="secondary" size="sm" onPress={onOpenLibrary}>
                    {t(lang, "setOpenLibrary")}
                  </Button>
                </Row>
                <Row label={t(lang, "setChats")}>{mono(chatCount)}</Row>
              </Rows>
            </Tabs.Panel>

            <Tabs.Panel id="about">
              <Rows>
                <Row label={t(lang, "setAboutApp")} help={t(lang, "setAboutHelp")}>
                  {""}
                </Row>
              </Rows>
            </Tabs.Panel>
          </div>
        </Tabs>
      </div>
          <AlertDialog.Backdrop isOpen={ocrAsk} onOpenChange={setOcrAsk}>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[460px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t(lang, "ocrDialogTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t(lang, "ocrLicenceBody")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t(lang, "cancel")}
              </Button>
              <Button variant="primary" onPress={() => void changeOcr(true)}>
                {t(lang, "ocrConfirm")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </Scroll>
  );
}
