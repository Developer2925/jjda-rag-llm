import { ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { t, type Lang } from "../i18n";
import type { ThemeMode } from "../components/Sidebar";

// Neutral segmented control: selected segment is raised, never accent-tinted.
const SEG =
  "h-8 min-w-0 rounded-md! bg-transparent px-3 text-[13px] text-default-foreground data-[selected=true]:bg-surface data-[selected=true]:text-foreground";

type Props = {
  lang: Lang;
  theme: ThemeMode;
  onLang: (lang: Lang) => void;
  onTheme: (theme: ThemeMode) => void;
};

function firstKey(keys: unknown): string | null {
  if (keys === "all" || keys == null) return null;
  const step = (keys as Iterable<string>)[Symbol.iterator]().next();
  return step.done ? null : step.value;
}

export function Settings({ lang, theme, onLang, onTheme }: Props) {
  return (
    <main className="flex-1 bg-[var(--background)] px-6 py-12">
      <div className="mx-auto w-full max-w-[640px]">
        <h1 className="font-serif text-[32px] font-medium leading-[1.1] tracking-[-0.01em]">
          {t(lang, "settings")}
        </h1>

        <div className="mt-8 divide-y divide-[var(--border)] border-y border-[var(--border)]">
          <div className="flex items-center justify-between gap-6 py-5">
            <div>
              <p className="text-[15px] font-medium">{t(lang, "langLabel")}</p>
              <p className="mt-1 text-[13px] text-[var(--muted)]">{t(lang, "settingsLangHelp")}</p>
            </div>
            <ToggleButtonGroup
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[lang]}
              onSelectionChange={(keys) => {
                const key = firstKey(keys);
                if (key === "en" || key === "ja") onLang(key);
              }}
              aria-label={t(lang, "langLabel")}
              className="w-fit shrink-0 gap-0.5 rounded-lg bg-default p-0.5"
            >
              <ToggleButton id="en" className={SEG}>English</ToggleButton>
              <ToggleButton id="ja" className={SEG}>日本語</ToggleButton>
            </ToggleButtonGroup>
          </div>

          <div className="flex items-center justify-between gap-6 py-5">
            <div>
              <p className="text-[15px] font-medium">{t(lang, "themeLabel")}</p>
              <p className="mt-1 text-[13px] text-[var(--muted)]">{t(lang, "settingsThemeHelp")}</p>
            </div>
            <ToggleButtonGroup
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[theme]}
              onSelectionChange={(keys) => {
                const key = firstKey(keys);
                if (key === "system" || key === "light" || key === "dark") onTheme(key);
              }}
              aria-label={t(lang, "themeLabel")}
              className="w-fit shrink-0 gap-0.5 rounded-lg bg-default p-0.5"
            >
              <ToggleButton id="system" className={SEG}>{t(lang, "themeSystem")}</ToggleButton>
              <ToggleButton id="light" className={SEG}>{t(lang, "themeLight")}</ToggleButton>
              <ToggleButton id="dark" className={SEG}>{t(lang, "themeDark")}</ToggleButton>
            </ToggleButtonGroup>
          </div>
        </div>
      </div>
    </main>
  );
}
