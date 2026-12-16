import { Description, FieldError, Input, Label, ListBox, Select, Slider, TextArea, TextField } from "@heroui/react";
import { StudioPage } from "../components/StudioPage";
import { SkillInstall } from "../components/SkillInstall";
import { useStudio } from "../useStudio";
import { NARROW, useMedia } from "../useMedia";
import { t, type Lang } from "../i18n";
import type { Skill } from "../api";

const ID_RE = /^[a-z0-9_]{1,40}$/;
const PARTIES = [
  ["all", "partyAll"],
  ["patient", "partyPatient"],
  ["visitor", "partyVisitor"],
  ["staff", "partyStaff"],
] as const;

type Props = { lang: Lang; skills: Skill[]; reload: () => Promise<void> };

const blank = (): Skill => ({
  skill_id: "",
  name: "",
  description: "",
  affected_party_filter: "all",
  recency_boost: 0,
  system_instructions: "",
  output_template: "",
});

export function Skills({ lang, skills, reload }: Props) {
  const narrow = useMedia(NARROW);
  const s = useStudio<Skill>("skills", "skill_id", skills, blank, reload, t(lang, "saved"), !narrow);
  const d = s.draft;
  const set = (patch: Partial<Skill>) => d && s.setDraft({ ...d, ...patch });

  const idError = !d
    ? null
    : !ID_RE.test(d.skill_id)
      ? t(lang, "idHelp")
      : s.isNew && skills.some((x) => x.skill_id === d.skill_id)
        ? t(lang, "idTaken")
        : null;

  return (
    <StudioPage
      lang={lang}
      title={t(lang, "skills")}
      heading={d?.name || t(lang, "new")}
      items={skills.map((x) => ({ id: x.skill_id, name: x.name }))}
      selectedId={s.selectedId}
      isNew={s.isNew}
      emptyText={t(lang, "noSkills")}
      deleteTitle={t(lang, "deleteSkillTitle")}
      error={s.error}
      saving={s.saving}
      onSelect={s.select}
      onBack={s.deselect}
      onNew={s.startNew}
      listActions={<SkillInstall lang={lang} reload={reload} />}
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
              value={d.skill_id}
              onChange={(skill_id) => set({ skill_id })}
              isInvalid={idError !== null && (s.isNew || d.skill_id !== "")}
            >
              <Label>{t(lang, "id")}</Label>
              <Input />
              <FieldError>{idError}</FieldError>
            </TextField>
          </div>

          <TextField value={d.description ?? ""} onChange={(description) => set({ description })}>
            <Label>{t(lang, "description")}</Label>
            <TextArea rows={3} />
          </TextField>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Select
              selectedKey={d.affected_party_filter ?? "all"}
              onSelectionChange={(key) => key != null && set({ affected_party_filter: String(key) })}
            >
              <Label>{t(lang, "party")}</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {PARTIES.map(([id, key]) => (
                    <ListBox.Item key={id} id={id}>
                      {t(lang, key)}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            <Slider
              minValue={0}
              maxValue={0.3}
              step={0.01}
              value={d.recency_boost ?? 0}
              onChange={(v) => set({ recency_boost: Array.isArray(v) ? v[0] : v })}
            >
              <Label>{t(lang, "recency")}</Label>
              <Slider.Output />
              <Slider.Track>
                <Slider.Fill />
                <Slider.Thumb />
              </Slider.Track>
            </Slider>
          </div>

          <TextField value={d.system_instructions ?? ""} onChange={(system_instructions) => set({ system_instructions })}>
            <Label>{t(lang, "systemPrompt")}</Label>
            <TextArea rows={7} />
            <Description>{t(lang, "systemPromptHelp")}</Description>
          </TextField>

          <TextField value={d.output_template ?? ""} onChange={(output_template) => set({ output_template })}>
            <Label>{t(lang, "outputTemplate")}</Label>
            <TextArea rows={8} />
          </TextField>
        </>
      ) : null}
    </StudioPage>
  );
}
