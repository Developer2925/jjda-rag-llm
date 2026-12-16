import { useState } from "react";
import { Alert, Button, Checkbox, Chip, Input, Label, Modal, Spinner, TextField, toast } from "@heroui/react";
import { GithubLogo } from "@phosphor-icons/react";
import { fetchSkills, saveItem, ApiError, type Skill, type SkillDraft } from "../api";
import { fmt, t, type Lang } from "../i18n";

type Props = { lang: Lang; reload: () => Promise<void> };

const ERR = ["bad_url", "fetch_failed", "too_large", "no_skills", "bad_zip", "busy"];

/** Install skills from a public GitHub repo: find the SKILL.md files, show each as text, save only the ones picked. */
export function SkillInstall({ lang, reload }: Props) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [drafts, setDrafts] = useState<SkillDraft[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [look, setLook] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) {
      setDrafts(null);
      setPicked(new Set());
      setLook(null);
      setError(null);
    }
  };

  const message = (e: unknown) => {
    const code = e instanceof ApiError ? e.message : "";
    return t(lang, (ERR.includes(code) ? `skillInstErr_${code}` : "skillInstErr_fail") as "skillInstErr_fail");
  };

  const find = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(null);
    setDrafts(null);
    try {
      const items = await fetchSkills(url.trim());
      setDrafts(items);
      setPicked(new Set(items.filter((d) => !d.warn).map((d) => d.skill_id))); // flagged ones start unticked
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!drafts || busy) return;
    setBusy(true);
    setError(null);
    let done = 0;
    try {
      for (const d of drafts.filter((x) => picked.has(x.skill_id))) {
        const { chars: _c, cut: _k, warn: _w, ...skill } = d;
        await saveItem<Skill>("skills", null, skill);
        done += 1;
      }
      toast(fmt(t(lang, "skillInstalled"), { n: done }), { timeout: 4000 });
      await reload();
      setBusy(false);
      close(false);
    } catch (e) {
      setError(message(e));
      setBusy(false);
      if (done > 0) await reload();
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" className="h-11 lg:h-8" onPress={() => setOpen(true)}>
        <GithubLogo size={16} />
        {t(lang, "skillInstallBtn")}
      </Button>
      <Modal.Backdrop isOpen={open} onOpenChange={close}>
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[560px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>{t(lang, "skillInstallTitle")}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
              <p className="text-[13px] text-[var(--muted)]">{t(lang, "skillInstallNote")}</p>
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void find();
                }}
              >
                <TextField className="min-w-0 flex-1" value={url} onChange={setUrl} isDisabled={busy}>
                  <Label>{t(lang, "skillInstallUrl")}</Label>
                  <Input placeholder="https://github.com/owner/repo" inputMode="url" autoComplete="off" spellCheck={false} />
                </TextField>
                <Button type="submit" variant="secondary" isDisabled={!url.trim() || busy}>
                  {busy && !drafts ? <Spinner size="sm" /> : null}
                  {t(lang, "skillInstallFind")}
                </Button>
              </form>
              {error ? (
                <Alert status="danger">
                  <Alert.Content>
                    <Alert.Description>{error}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}
              {drafts ? (
                <>
                  <p className="text-[13px]">{fmt(t(lang, "skillInstallFound"), { n: drafts.length })}</p>
                  <ul className="flex flex-col gap-2">
                    {drafts.map((d) => (
                      <li key={d.skill_id} className="rounded-xl border border-[var(--separator)] p-3">
                        <Checkbox
                          isSelected={picked.has(d.skill_id)}
                          isDisabled={busy}
                          onChange={(on) =>
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (on) next.add(d.skill_id);
                              else next.delete(d.skill_id);
                              return next;
                            })
                          }
                        >
                          <Checkbox.Content>
                            <Checkbox.Control>
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                            <span className="font-medium">{d.name}</span>
                          </Checkbox.Content>
                        </Checkbox>
                        {d.description ? <p className="mt-1 text-[13px] text-[var(--muted)]">{d.description}</p> : null}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <Chip size="sm" variant="soft">
                            <Chip.Label>{d.skill_id}</Chip.Label>
                          </Chip>
                          {d.cut ? (
                            <Chip size="sm" color="warning" variant="soft">
                              <Chip.Label>
                                {fmt(t(lang, "skillInstallCut"), { n: (d.system_instructions ?? "").length, total: d.chars })}
                              </Chip.Label>
                            </Chip>
                          ) : null}
                          {d.warn ? (
                            <Chip size="sm" color="danger" variant="soft">
                              <Chip.Label>{t(lang, "skillInstallWarn")}</Chip.Label>
                            </Chip>
                          ) : null}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ml-auto"
                            onPress={() => setLook(look === d.skill_id ? null : d.skill_id)}
                          >
                            {look === d.skill_id ? t(lang, "skillInstallHide") : t(lang, "skillInstallPreview")}
                          </Button>
                        </div>
                        {look === d.skill_id ? (
                          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-secondary)] p-3 text-[12px] leading-5">
                            {d.system_instructions}
                          </pre>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </Modal.Body>
            <Modal.Footer>
              <Button variant="tertiary" onPress={() => close(false)} isDisabled={busy}>
                {t(lang, "cancel")}
              </Button>
              <Button variant="primary" onPress={() => void install()} isDisabled={!drafts || picked.size === 0 || busy}>
                {busy && drafts ? <Spinner size="sm" /> : null}
                {fmt(t(lang, "skillInstallDo"), { n: picked.size })}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
