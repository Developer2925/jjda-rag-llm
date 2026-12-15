import { useState } from "react";
import { Button, Surface } from "@heroui/react";
import { ArrowUpRight, Book, Sparkle } from "@phosphor-icons/react";
import { Composer } from "../components/Composer";
import { t, type Lang } from "../i18n";
import type { Skill, Status } from "../api";

type Props = {
  lang: Lang;
  status: Status | null;
  skills: Skill[];
  busy: boolean;
  models: string[];
  onSend: (text: string, skillId: string | null, model: string) => void;
  onOpenLibrary: () => void;
};

export function Home({ lang, status, skills, busy, models, onSend, onOpenLibrary }: Props) {
  const [text, setText] = useState("");
  const [skillId, setSkillId] = useState("none");
  const [model, setModel] = useState(models[0] ?? "qwen3:8b");

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed, skillId === "none" ? null : skillId, model);
    setText("");
  };

  const suggestions = [
    [t(lang, "exWaitingRoom"), t(lang, "exWaitingRoomText")],
    [t(lang, "exFaint"), t(lang, "exFaintText")],
    [t(lang, "exNeedlestick"), t(lang, "exNeedlestickText")],
  ] as const;

  return (
    <main className="flex min-h-full flex-1 flex-col bg-[var(--background)]">
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="w-full max-w-[720px]">
          <div className="flex items-center justify-center gap-4">
            <Sparkle size={38} className="shrink-0 text-[var(--accent)]" />
            <h1 className="font-serif text-[44px] font-medium leading-[1.08] tracking-[-0.01em]">
              {t(lang, "greeting")}
            </h1>
          </div>

          <p className="mt-4 text-center text-[15px] leading-[26px] text-[var(--muted)]">
            {t(lang, "homeSubline")}
          </p>

          <div className="mt-8">
            <Composer
              lang={lang}
              value={text}
              onChange={setText}
              onSend={send}
              busy={busy}
              skills={skills}
              skillId={skillId}
              onSkill={setSkillId}
              models={models}
              model={model}
              onModel={setModel}
            />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {suggestions.map(([label, prompt]) => (
              <Button
                key={label}
                variant="outline"
                size="sm"
                className="rounded-xl"
                onPress={() => setText(prompt)}
              >
                <ArrowUpRight size={16} />
                {label}
              </Button>
            ))}
          </div>

          <p className="mt-4 text-center text-[13px] text-[var(--muted)]">{t(lang, "exNote")}</p>

          {status && status.count === 0 ? (
            <Surface
              variant="secondary"
              className="mt-8 flex flex-col items-center gap-3 rounded-2xl border border-[var(--border)] p-6 text-center"
            >
              <Book size={24} className="text-[var(--muted)]" />
              <p className="text-[15px] font-medium">{t(lang, "noIndexTitle")}</p>
              <p className="text-[13px] text-[var(--muted)]">{t(lang, "noIndexBody")}</p>
              <Button variant="primary" onPress={onOpenLibrary}>
                {t(lang, "openLibrary")}
              </Button>
            </Surface>
          ) : null}
        </div>
      </div>

      <p className="px-6 pb-8 text-center text-[12px] text-[var(--muted)]">
        {t(lang, "disclaimer")}
      </p>
    </main>
  );
}
