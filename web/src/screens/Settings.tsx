import { useState, type ReactNode } from "react";
import { Button, Chip, Switch, Tabs, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { Desktop, Moon, Sun } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Status } from "../api";
import type { ThemeMode } from "../components/Sidebar";
import { Scroll } from "../components/Scroll";

// Neutral segmented control: selected segment is raised, never accent-tinted.
const SEG =
  "h-8 min-w-0 rounded-md! bg-transparent px-3 text-[13px] text-default-foreground data-[selected=true]:bg-surface data-[selected=true]:text-foreground";

const SEG_ICON = SEG.replace("px-3", "w-9 px-0");

type Props = {
  lang: Lang;
  theme: ThemeMode;
  onLang: (lang: Lang) => void;
  onTheme: (theme: ThemeMode) => void;
  status: Status | null;
  chatCount: number;
  panelOpen: boolean;
  onPanel: (open: boolean) => void;
  onOpenLibrary: () => void;
};

type Section = "general" | "models" | "privacy" | "data" | "about";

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

const mono = (text: ReactNode) => <span className="font-mono text-[13px]">{text}</span>;

export function Settings({
  lang,
  theme,
  onLang,
  onTheme,
  status,
  chatCount,
  panelOpen,
  onPanel,
  onOpenLibrary,
}: Props) {
  const [section, setSection] = useState<Section>("general");
  const sections: [Section, string][] = [
    ["general", t(lang, "setGeneral")],
    ["models", t(lang, "setModels")],
    ["privacy", t(lang, "setPrivacy")],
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
          onSelectionChange={(key) => setSection(String(key) as Section)}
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
                  <ToggleButtonGroup
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[lang]}
                    onSelectionChange={(keys) => {
                      const key = firstKey(keys);
                      if (key === "en" || key === "ja") onLang(key);
                    }}
                    aria-label={t(lang, "langLabel")}
                    className="w-fit gap-0.5 rounded-lg bg-default p-0.5"
                  >
                    <ToggleButton id="en" className={SEG}>English</ToggleButton>
                    <ToggleButton id="ja" className={SEG}>日本語</ToggleButton>
                  </ToggleButtonGroup>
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
                <Row label={t(lang, "setCtx")} help={t(lang, "setCtxHelp")}>
                  {mono(status?.context_limit?.toLocaleString("en-US") ?? "–")}
                </Row>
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
                  <Chip variant="secondary">
                    <Chip.Label>{status?.ocr_enabled ? t(lang, "on") : t(lang, "off")}</Chip.Label>
                  </Chip>
                </Row>
              </Rows>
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
    </Scroll>
  );
}
