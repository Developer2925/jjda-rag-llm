import { useEffect, useState } from "react";
import { Button, TextArea, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import type { AnswerLanguage, Rules } from "../api";
import { SEG } from "./seg";
import { fmt, t, type Lang } from "../i18n";

type Props = {
  lang: Lang;
  /** Read the stored text when the editor opens. */
  load: () => Promise<Rules>;
  /** Store the rules; resolves with what the server kept. */
  save: (rules: Rules) => Promise<Rules>;
  max?: number;
  rows?: number;
};

/** Answer language (a hard setting) plus free-text rules for the assistant. */
export function InstructionsEditor({ lang, load, save, max = 2000, rows = 5 }: Props) {
  const [text, setText] = useState("");
  const [stored, setStored] = useState("");
  const [language, setLanguage] = useState<AnswerLanguage>("auto");
  const [storedLanguage, setStoredLanguage] = useState<AnswerLanguage>("auto");
  const [state, setState] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");

  useEffect(() => {
    let alive = true;
    load()
      .then((value) => {
        if (!alive) return;
        setText(value.text);
        setStored(value.text);
        setLanguage(value.language);
        setStoredLanguage(value.language);
        setState("idle");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, [load]);

  const submit = async (next: Rules) => {
    setState("saving");
    try {
      const kept = await save(next);
      setText(kept.text);
      setStored(kept.text);
      setLanguage(kept.language);
      setStoredLanguage(kept.language);
      setState("saved");
    } catch {
      setState("error");
    }
  };
  const addLine = (line: string) =>
    setText((prev) => (prev.includes(line) ? prev : prev.trim() ? `${prev.trim()}\n${line}` : line).slice(0, max));
  const dirty = text.trim() !== stored.trim() || language !== storedLanguage;
  const busy = state === "saving" || state === "loading";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium">{t(lang, "answerLangLabel")}</p>
          <p className="text-[12px] leading-5 text-[var(--muted)]">{t(lang, "answerLangHelp")}</p>
        </div>
        <ToggleButtonGroup
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[language]}
          isDisabled={state === "loading"}
          onSelectionChange={(keys) => {
            const key = String([...(keys as Iterable<string>)][0] ?? "");
            if (key === "auto" || key === "en" || key === "ja") {
              setLanguage(key);
              if (state === "saved" || state === "error") setState("idle");
            }
          }}
          aria-label={t(lang, "answerLangLabel")}
          className="w-fit gap-0.5 rounded-lg bg-default p-0.5"
        >
          <ToggleButton id="auto" className={SEG}>{t(lang, "answerLangAuto")}</ToggleButton>
          <ToggleButton id="en" className={SEG}>English</ToggleButton>
          <ToggleButton id="ja" className={SEG}>日本語</ToggleButton>
        </ToggleButtonGroup>
      </div>
      <TextField
        value={text}
        onChange={(value) => {
          setText(value.slice(0, max));
          if (state === "saved" || state === "error") setState("idle");
        }}
        aria-label={t(lang, "setInstructions")}
        isDisabled={state === "loading"}
        className="w-full"
      >
        <TextArea
          variant="secondary"
          rows={rows}
          className="resize-y"
          placeholder={t(lang, "instrPlaceholder")}
        />
      </TextField>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="tertiary" onPress={() => addLine(t(lang, "instrPresetStrictText"))}>
          {t(lang, "instrPresetStrict")}
        </Button>
        <Button size="sm" variant="tertiary" onPress={() => addLine(t(lang, "instrPresetShortText"))}>
          {t(lang, "instrPresetShort")}
        </Button>
        <span className="ml-auto text-[12px] tabular-nums text-[var(--muted)]">
          {fmt(t(lang, "instrCount"), { n: text.length, max })}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          isDisabled={!dirty || busy}
          onPress={() => void submit({ text, language })}
        >
          {t(lang, "instrSave")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={(!text.trim() && language === "auto") || busy}
          onPress={() => void submit({ text: "", language: "auto" })}
        >
          {t(lang, "instrClear")}
        </Button>
        <span
          role="status"
          className={`text-[12px] ${state === "error" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}
        >
          {state === "saved" ? t(lang, "instrSaved") : state === "error" ? t(lang, "instrFailed") : ""}
        </span>
      </div>
    </div>
  );
}
