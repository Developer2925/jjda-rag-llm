import { useState } from "react";
import { AlertDialog, Button, Dropdown, Label } from "@heroui/react";
import { Book, DotsThree, GearSix, Plus, Robot, Sparkle } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Session, Status } from "../api";
import { Scroll } from "./Scroll";

export type View = "chat" | "skills" | "agents" | "library" | "settings";
export type ThemeMode = "system" | "light" | "dark";

type Props = {
  lang: Lang;
  view: View;
  status: Status | null;
  sessions: Session[];
  activeSessionId: string | null;
  onView: (view: View) => void;
  onNewChat: () => void;
  onOpenSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
};

// Active row = --default fill with normal text (not the accent-coloured secondary variant).
const rowClass = (active: boolean) =>
  `w-full justify-start gap-2.5 px-2 ${active ? "bg-default text-foreground" : ""}`;

export function Sidebar({
  lang,
  view,
  status,
  sessions,
  activeSessionId,
  onView,
  onNewChat,
  onOpenSession,
  onDeleteSession,
}: Props) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const model = status?.models?.[0] ?? "qwen3:8b";
  const system = status?.system ?? {};
  const ramUsed = typeof system.ram_used_gb === "number" ? system.ram_used_gb : null;
  const ramTotal = typeof system.ram_total_gb === "number" ? system.ram_total_gb : null;
  const online = Boolean(status);

  return (
    <nav
      aria-label="Workspace"
      className="flex h-full w-[264px] shrink-0 flex-col border-r bg-[var(--sidebar)] px-3 py-5 text-[var(--sidebar-foreground)]"
      style={{ borderColor: "var(--separator)" }}
    >
      <div className="px-2">
        <p className="font-serif text-[24px] font-medium leading-none">JJDA Assist</p>
        <p className="mt-1 text-[12px] text-[var(--muted)]">{t(lang, "tagline")}</p>
      </div>

      <Button variant="ghost" className="mt-5 w-full justify-start gap-2.5 px-2" onPress={onNewChat}>
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-foreground)]">
          <Plus size={14} weight="bold" />
        </span>
        {t(lang, "newChat")}
      </Button>

      <p className="mt-5 px-2 text-[13px] text-[var(--muted)]">{t(lang, "recent")}</p>
      <Scroll wrapperClassName="mt-1 min-h-0" className="flex flex-col gap-0.5">
        {sessions.length === 0 ? (
          <p className="px-2 py-1.5 text-[13px] text-[var(--muted)]">{t(lang, "noChats")}</p>
        ) : (
          sessions.slice(0, 30).map((s) => (
            <div key={s.id} className="group relative">
              <Button
                variant="ghost"
                className={`${rowClass(view === "chat" && s.id === activeSessionId)} pr-9`}
                onPress={() => onOpenSession(s.id)}
              >
                <span className="truncate">{s.title}</span>
              </Button>
              <Dropdown>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label={t(lang, "openMenu")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[pressed=true]:opacity-100"
                >
                  <DotsThree size={18} weight="bold" />
                </Button>
                <Dropdown.Popover>
                  <Dropdown.Menu aria-label={t(lang, "menu")} onAction={() => setPendingDelete(s.id)}>
                    <Dropdown.Item id="delete" textValue={t(lang, "deleteChat")} variant="danger">
                      <Label>{t(lang, "deleteChat")}</Label>
                    </Dropdown.Item>
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>
            </div>
          ))
        )}
      </Scroll>

      <p className="mt-5 px-2 text-[13px] text-[var(--muted)]">{t(lang, "workspace")}</p>
      <div className="mt-1 flex flex-col gap-0.5">
        {(
          [
            ["skills", t(lang, "skills"), <Sparkle key="s" size={18} />],
            ["agents", t(lang, "agents"), <Robot key="a" size={18} />],
            ["library", t(lang, "library"), <Book key="l" size={18} />],
          ] as const
        ).map(([key, label, icon]) => (
          <Button
            key={key}
            variant="ghost"
            className={rowClass(view === key)}
            onPress={() => onView(key)}
          >
            {icon}
            {label}
          </Button>
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-3 px-2 pt-6">
        <div className="flex items-center gap-2 text-[13px]">
          <span
            aria-hidden="true"
            className="size-[6px] rounded-full"
            style={{ backgroundColor: online ? "var(--success)" : "var(--muted)" }}
          />
          <span>
            {online ? t(lang, "ollamaRunning") : t(lang, "ollamaOffline")} · {model}
          </span>
        </div>
        {ramUsed !== null && ramTotal !== null ? (
          <p className="text-[12px] text-[var(--muted)]">
            {fmt(t(lang, "ramLine"), { used: ramUsed, total: ramTotal })}
          </p>
        ) : null}

        <Button
          variant="ghost"
          className={`-mx-2 w-[calc(100%+1rem)] justify-start gap-2.5 px-2 ${view === "settings" ? "bg-default text-foreground" : ""}`}
          onPress={() => onView("settings")}
        >
          <GearSix size={18} />
          {t(lang, "settings")}
        </Button>
      </div>

      <AlertDialog.Backdrop
        isOpen={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[420px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{t(lang, "deleteChatTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t(lang, "deleteChatBody")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t(lang, "cancel")}
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  if (pendingDelete) onDeleteSession(pendingDelete);
                  setPendingDelete(null);
                }}
              >
                {t(lang, "delete")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </nav>
  );
}
