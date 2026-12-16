import { useEffect, useRef, useState } from "react";
import { AlertDialog, Button, Dropdown, Label, SearchField, Tabs } from "@heroui/react";
import { Book, BookOpenText, ChatCircle, DotsThree, GearSix, Plus, Robot, Sparkle } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { SearchHit, Session, SessionKind, Status } from "../api";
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
  mode: SessionKind;
  onMode: (mode: SessionKind) => void;
  query: string;
  onQuery: (query: string) => void;
  /** null: not searching. */
  results: SearchHit[] | null;
  searchFailed: boolean;
};

/** The matched text in the accent colour, the rest as is. Text nodes only. */
function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-medium text-[var(--accent)]">{text.slice(at, at + query.length)}</span>
      {text.slice(at + query.length)}
    </>
  );
}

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
  mode,
  onMode,
  query,
  onQuery,
  results,
  searchFailed,
}: Props) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const modeLabel = t(lang, mode === "rag" ? "modeRag" : "modeChat");
  const q = query.trim();

  // Cmd/Ctrl+K jumps to the search field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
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

      <Tabs
        selectedKey={mode}
        onSelectionChange={(key) => onMode(String(key) as SessionKind)}
        className="mt-4"
      >
        <Tabs.ListContainer className="w-full">
          <Tabs.List aria-label={t(lang, "modeSwitch")} className="w-full">
            <Tabs.Tab id="rag" className="flex-1 gap-1.5">
              <BookOpenText size={16} />
              {t(lang, "modeRag")}
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="chat" className="flex-1 gap-1.5">
              <ChatCircle size={16} />
              {t(lang, "modeChat")}
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
      </Tabs>

      <Button variant="ghost" className="mt-3 w-full justify-start gap-2.5 px-2" onPress={onNewChat}>
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-foreground)]">
          <Plus size={14} weight="bold" />
        </span>
        {t(lang, mode === "rag" ? "newRag" : "newGeneral")}
      </Button>

      <SearchField
        value={query}
        onChange={onQuery}
        variant="secondary"
        fullWidth
        aria-label={t(lang, mode === "rag" ? "searchRag" : "searchChat")}
        className="mt-2"
      >
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input
            ref={searchRef}
            placeholder={t(lang, mode === "rag" ? "searchRag" : "searchChat")}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                listRef.current?.querySelector<HTMLElement>("button")?.focus();
              }
            }}
          />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>

      <p className="mt-4 px-2 text-[13px] text-[var(--muted)]" aria-live="polite">
        {results !== null
          ? fmt(t(lang, "searchResults"), { n: results.length, mode: modeLabel })
          : t(lang, mode === "rag" ? "ragSessions" : "chatSessions")}
      </p>
      <Scroll wrapperClassName="mt-1 min-h-0" className="flex flex-col gap-0.5">
        {results !== null ? (
          <div ref={listRef} className="flex flex-col gap-0.5">
            {searchFailed ? (
              <p className="px-2 py-1.5 text-[13px] text-[var(--muted)]">{t(lang, "searchFailed")}</p>
            ) : results.length === 0 ? (
              <div className="px-2 py-2">
                <p className="text-[14px] font-medium">{fmt(t(lang, "searchEmpty"), { mode: modeLabel })}</p>
                <p className="mt-1 text-[12px] text-[var(--muted)]">{fmt(t(lang, "searchEmptyHint"), { q })}</p>
              </div>
            ) : (
              results.map((hit) => (
                <Button
                  key={hit.id}
                  variant="ghost"
                  className={`h-auto w-full flex-col items-start gap-0.5 px-2 py-2 text-left ${
                    view === "chat" && hit.id === activeSessionId ? "bg-default text-foreground" : ""
                  }`}
                  onPress={() => onOpenSession(hit.id)}
                >
                  <span className="w-full truncate text-[14px] font-medium">
                    <Highlight text={hit.title} query={q} />
                  </span>
                  {hit.snippet ? (
                    <span className="line-clamp-2 w-full whitespace-normal text-[12px] font-normal text-[var(--muted)]">
                      <Highlight text={hit.snippet} query={q} />
                    </span>
                  ) : null}
                </Button>
              ))
            )}
          </div>
        ) : sessions.length === 0 ? (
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
