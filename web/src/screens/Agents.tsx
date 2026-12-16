import { Button, Description, FieldError, Input, Label, ListBox, Select, Slider, TextArea, TextField } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, X } from "@phosphor-icons/react";
import { StudioPage } from "../components/StudioPage";
import { useStudio } from "../useStudio";
import { t, type Lang, type StringKey } from "../i18n";
import type { Agent, AgentStep, Skill } from "../api";

const ID_RE = /^[a-z0-9_]{1,40}$/;
const STEP_TYPES = [
  ["clarify_missing_facts", "step_clarify_missing_facts"],
  ["multi_query_search", "step_multi_query_search"],
  ["execute_skill", "step_execute_skill"],
  ["safety_citation_auditor", "step_safety_citation_auditor"],
] as const satisfies ReadonlyArray<readonly [string, StringKey]>;

type Props = { lang: Lang; agents: Agent[]; skills: Skill[]; reload: () => Promise<void> };

const blank = (): Agent => ({
  agent_id: "",
  name: "",
  description: "",
  max_retrieval_loops: 2,
  steps: [{ type: "multi_query_search" }, { type: "safety_citation_auditor" }],
});

export function Agents({ lang, agents, skills, reload }: Props) {
  const s = useStudio<Agent>("agents", "agent_id", agents, blank, reload, t(lang, "saved"));
  const d = s.draft;
  const set = (patch: Partial<Agent>) => d && s.setDraft({ ...d, ...patch });
  const setStep = (index: number, step: AgentStep) =>
    d && set({ steps: d.steps.map((x, i) => (i === index ? step : x)) });
  const move = (index: number, by: -1 | 1) => {
    if (!d) return;
    const steps = [...d.steps];
    const target = index + by;
    if (target < 0 || target >= steps.length) return;
    [steps[index], steps[target]] = [steps[target], steps[index]];
    set({ steps });
  };

  const idError = !d
    ? null
    : !ID_RE.test(d.agent_id)
      ? t(lang, "idHelp")
      : s.isNew && agents.some((x) => x.agent_id === d.agent_id)
        ? t(lang, "idTaken")
        : null;

  return (
    <StudioPage
      lang={lang}
      title={t(lang, "agents")}
      heading={d?.name || t(lang, "new")}
      items={agents.map((x) => ({ id: x.agent_id, name: x.name }))}
      selectedId={s.selectedId}
      isNew={s.isNew}
      emptyText={t(lang, "noAgents")}
      deleteTitle={t(lang, "deleteAgentTitle")}
      error={s.error}
      saving={s.saving}
      onSelect={s.select}
      onNew={s.startNew}
      onSave={() => {
        if (!idError && d?.name.trim()) void s.save();
      }}
      onDuplicate={() => void s.duplicate()}
      onDelete={() => void s.remove()}
    >
      {d ? (
        <>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <TextField isRequired value={d.name} onChange={(name) => set({ name })}>
              <Label>{t(lang, "name")}</Label>
              <Input />
              <FieldError />
            </TextField>
            <TextField
              isRequired
              isReadOnly={!s.isNew}
              value={d.agent_id}
              onChange={(agent_id) => set({ agent_id })}
              isInvalid={idError !== null && (s.isNew || d.agent_id !== "")}
            >
              <Label>{t(lang, "id")}</Label>
              <Input />
              <FieldError>{idError}</FieldError>
            </TextField>
          </div>

          <TextField value={d.description} onChange={(description) => set({ description })}>
            <Label>{t(lang, "description")}</Label>
            <TextArea rows={3} />
          </TextField>

          <Slider
            minValue={1}
            maxValue={3}
            step={1}
            value={d.max_retrieval_loops}
            onChange={(v) => set({ max_retrieval_loops: Array.isArray(v) ? v[0] : v })}
            className="max-w-sm"
          >
            <Label>{t(lang, "loops")}</Label>
            <Slider.Output />
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          <div className="flex flex-col gap-3">
            <div>
              <p className="text-[14px] font-medium">{t(lang, "steps")}</p>
              <p className="text-[13px] text-[var(--muted)]">{t(lang, "stepsHelp")}</p>
              <p className="text-[12px] text-[var(--muted)]">{t(lang, "stepsNote")}</p>
            </div>

            {d.steps.map((step, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <span className="w-5 pb-2 text-[13px] text-[var(--muted)]">{index + 1}</span>
                <Select
                      className="min-w-[220px]"
                  aria-label={t(lang, "stepType")}
                  selectedKey={step.type}
                  onSelectionChange={(key) =>
                    key != null &&
                    setStep(
                      index,
                      key === "execute_skill"
                        ? { type: "execute_skill", skill_id: skills[0]?.skill_id ?? "" }
                        : { type: String(key) },
                    )
                  }
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {STEP_TYPES.map(([id, key]) => (
                        <ListBox.Item key={id} id={id}>
                          {t(lang, key)}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>

                {step.type === "execute_skill" ? (
                  <Select
                          className="min-w-[200px]"
                    aria-label={t(lang, "stepSkill")}
                    selectedKey={step.skill_id ?? null}
                    onSelectionChange={(key) =>
                      key != null && setStep(index, { type: "execute_skill", skill_id: String(key) })
                    }
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {skills.map((sk) => (
                          <ListBox.Item key={sk.skill_id} id={sk.skill_id}>
                            {sk.name}
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                ) : null}

                <div className="ml-auto flex gap-1">
                  <Button isIconOnly size="sm" variant="ghost" aria-label={t(lang, "moveUp")} isDisabled={index === 0} onPress={() => move(index, -1)}>
                    <ArrowUp size={16} />
                  </Button>
                  <Button isIconOnly size="sm" variant="ghost" aria-label={t(lang, "moveDown")} isDisabled={index === d.steps.length - 1} onPress={() => move(index, 1)}>
                    <ArrowDown size={16} />
                  </Button>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label={t(lang, "removeStep")}
                    isDisabled={d.steps.length <= 2}
                    onPress={() => set({ steps: d.steps.filter((_, i) => i !== index) })}
                  >
                    <X size={16} />
                  </Button>
                </div>
              </div>
            ))}

            <Button
              variant="outline"
              size="sm"
              className="w-fit"
              isDisabled={d.steps.length >= 4}
              onPress={() => set({ steps: [...d.steps, { type: "multi_query_search" }] })}
            >
              <Plus size={16} />
              {t(lang, "addStep")}
            </Button>
          </div>
          <Description className="sr-only">{t(lang, "stepsHelp")}</Description>
        </>
      ) : null}
    </StudioPage>
  );
}
