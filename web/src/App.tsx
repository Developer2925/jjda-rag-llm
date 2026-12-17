import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Drawer, Spinner, Toast, toast } from "@heroui/react";
import { List } from "@phosphor-icons/react";
import { Sidebar, type ThemeMode, type View } from "./components/Sidebar";
import { Agents } from "./screens/Agents";
import { Chat } from "./screens/Chat";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { Settings } from "./screens/Settings";
import { Skills } from "./screens/Skills";
import {
  ApiError,
  createSession,
  deleteSession,
  getSessionDetails,
  getStatus,
  listAgents,
  listSessions,
  pinSession,
  listSkills,
  searchSessions,
  setModelAutoCompact,
  uploadAttachment,
  type Agent,
  type Effort,
  type MsgFile,
  type SearchHit,
  type Session,
  type SessionKind,
  type Skill,
  type Status,
} from "./api";
import { t, type Lang } from "./i18n";
import { formatRoute, parseRoute, type Route } from "./route";
import { useChat } from "./useChat";
import { Scroll } from "./components/Scroll";
import { applyPalette, chosenPalette, listPalettes, readPalette, refreshCustom, type Palette, type PaletteId } from "./palettes";

const THEME_KEY = "jjda.theme";
const LANG_KEY = "jjda.lang";
const PANEL_KEY = "jjda.panel";
const MODE_KEY = "jjda.mode";
const DEFAULT_MODELS = ["qwen3:8b", "qwen2.5:7b"];
const DEFAULT_CHAT_MODELS = [...DEFAULT_MODELS, "qwen2.5-coder:7b"];
const EFFORT_KEY = "jjda.effort";

function readTheme(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
}

function readLang(): Lang {
  return localStorage.getItem(LANG_KEY) === "ja" ? "ja" : "en";
}

function readMode(): SessionKind {
  return localStorage.getItem(MODE_KEY) === "chat" ? "chat" : "rag";
}

export default function App() {
  const [lang, setLang] = useState<Lang>(readLang);
  const [theme, setTheme] = useState<ThemeMode>(readTheme);
  const [palette, setPalette] = useState<PaletteId>(readPalette);
  const [paletteBusy, setPaletteBusy] = useState(false);
  const [palettes, setPalettes] = useState<Palette[]>(listPalettes);
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const view = route.view;
  const [menuOpen, setMenuOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem(PANEL_KEY) !== "closed");
  const [status, setStatus] = useState<Status | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [mode, setMode] = useState<SessionKind>(readMode);
  const [effort, setEffortState] = useState<Effort>(() => (localStorage.getItem(EFFORT_KEY) === "deep" ? "deep" : "fast"));
  const setEffort = (next: Effort) => {
    setEffortState(next);
    localStorage.setItem(EFFORT_KEY, next);
  };
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);

  const reloadStatus = useCallback(async () => {
    try {
      setStatus(await getStatus());
    } catch {
      setStatus(null);
    }
  }, []);
  const reloadSkills = useCallback(async () => setSkills(await listSkills().catch(() => [])), []);
  const reloadAgents = useCallback(async () => setAgents(await listAgents().catch(() => [])), []);
  const reloadSessions = useCallback(
    async () => setSessions(await listSessions(mode).catch(() => [])),
    [mode],
  );

  const chat = useChat(reloadSessions, mode, effort, status?.model_autocompact);

  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
  }, [mode]);

  // The list follows the mode: RAG sessions in RAG mode, chat sessions in Chat mode.
  useEffect(() => {
    void reloadSessions();
  }, [reloadSessions]);

  // A summary or compaction keeps running on the server when the page is reloaded: pick it up again.
  const { attach: attachRun } = chat;
  useEffect(() => {
    void attachRun().then((outcome) => {
      if (outcome === "stopped") toast(t(lang, "summaryStopped"), { timeout: 3000 });
      else if (outcome === "error") toast(t(lang, "summaryFailed"), { variant: "danger", timeout: 5000 });
    });
    // Once, when the page loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Search the current mode's sessions: 2+ characters, 200 ms after the last key.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setSearchFailed(false);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      searchSessions(q, mode)
        .then((rows) => {
          if (!alive) return;
          setResults(rows);
          setSearchFailed(false);
        })
        .catch(() => {
          if (!alive) return;
          setResults([]);
          setSearchFailed(true);
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, mode, sessions]);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, theme);
    const dark =
      theme === "dark" ||
      (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }, [theme]);

  // The user's own palettes come from the server. If the saved one is gone (deleted elsewhere), fall back to the default.
  useEffect(() => {
    void refreshCustom().then((list) => {
      setPalettes(list);
      // A saved palette that was a built-in before (or whose cache is gone) comes back once the list has loaded.
      const want = chosenPalette();
      const to = want && list.some((p) => p.id === want) ? want : list.some((p) => p.id === palette) ? palette : "clay";
      if (to === palette) return;
      void applyPalette(to).then(() => setPalette(to));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch palette: show the loader until the stylesheet is in, and for at least 400 ms so it reads as a step.
  const changePalette = useCallback(
    async (next: PaletteId) => {
      if (paletteBusy || next === palette) return;
      setPaletteBusy(true);
      try {
        await Promise.all([applyPalette(next), new Promise((done) => setTimeout(done, 400))]);
        setPalette(next);
      } catch {
        toast(t(lang, "paletteFailed"), { timeout: 4000 });
      }
      setPaletteBusy(false);
    },
    [paletteBusy, palette, lang],
  );

  useEffect(() => {
    localStorage.setItem(PANEL_KEY, panelOpen ? "open" : "closed");
  }, [panelOpen]);

  useEffect(() => {
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    void Promise.all([reloadStatus(), reloadSkills(), reloadAgents()]);
  }, [reloadStatus, reloadSkills, reloadAgents]);

  // Chat mode also offers the coder model; RAG mode flags its recommended model.
  const ragModels = status?.models?.length ? status.models : DEFAULT_MODELS;
  const chatModels = status?.chat_models?.length ? status.chat_models : DEFAULT_CHAT_MODELS;
  const models = mode === "chat" ? chatModels : ragModels;
  const recommended = mode === "rag" ? status?.recommended : undefined;
  const thinking = status?.thinking ?? [];
  const hasChat = chat.state.messages.length > 0;

  // The URL hash is the source of truth for the screen; state follows it.
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const navigate = (next: Route, replace = false) => {
    setMenuOpen(false);
    const hash = formatRoute(next);
    if (replace) {
      window.history.replaceState(null, "", hash);
      setRoute(next);
    } else {
      window.location.hash = hash; // hashchange updates the route
    }
  };

  // Route -> chat: load the session in the URL, or clear for #/.
  const { open: openChat, reset: resetChat } = chat;
  const activeId = chat.state.sessionId;
  useEffect(() => {
    if (route.view !== "chat") return;
    if (route.sessionId) {
      if (route.sessionId === activeId) return;
      const wanted = route.sessionId;
      openChat(wanted)
        .then((count) => {
          if (!count) throw new Error("empty");
          // A link to a session of the other kind switches the mode so the list matches.
          return getSessionDetails(wanted)
            .then((d) => {
              if (d.session.kind && d.session.kind !== mode) setMode(d.session.kind);
            })
            .catch(() => undefined);
        })
        .catch(() => {
          resetChat();
          setRoute({ view: "chat", sessionId: null });
          window.history.replaceState(null, "", formatRoute({ view: "chat", sessionId: null }));
        });
    } else if (activeId) {
      resetChat();
    }
    // Only a route change may load or clear a chat; activeId is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  // Chat -> route: a first message creates a session; pin its id into the URL.
  useEffect(() => {
    if (activeId && view === "chat" && route.sessionId !== activeId) {
      navigate({ view: "chat", sessionId: activeId }, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const go = (next: View) =>
    navigate({ view: next, sessionId: next === "chat" ? activeId : null });

  const changeAutoCompact = async (model: string, percent: number) => {
    try {
      await setModelAutoCompact(model, percent);
      await reloadStatus();
    } catch {
      toast(t(lang, "autoCompactFailed"), { variant: "danger", timeout: 4000 });
    }
  };
  const compactNow = async () => {
    try {
      const result = await chat.compact(chat.state.model);
      if (result?.compacted) toast(t(lang, "compactDone"), { timeout: 3000 });
      else if (result?.reason === "too_short") toast(t(lang, "compactNothing"), { timeout: 3000 });
      else if (result?.stopped) return;
      else if (result === null) return;
    } catch {
      toast(t(lang, "compactFailed"), { variant: "danger", timeout: 4000 });
    }
  };

  const summarizeNow = async (attachmentId: number, name: string, model = chat.state.model) => {
    const outcome = await chat.summarize(attachmentId, name, model, lang);
    if (outcome === "stopped") toast(t(lang, "summaryStopped"), { timeout: 3000 });
    return outcome;
  };

  // Sent from Home. Files need a session to live in, so one is made first and the request goes into it.
  // If a file cannot be read nothing is sent and the empty session is removed.
  const sendFromHome = async (
    text: string,
    skillId: string | null,
    model: string,
    files: File[],
    progress: (name: string) => void,
    summarize?: File,
  ): Promise<string | null> => {
    if (files.length === 0) {
      void chat.send(text, skillId, model);
      return null;
    }
    const sent: MsgFile[] = [];
    let target: { id: number; name: string } | null = null;
    const made = await createSession(mode).catch(() => null);
    if (!made) return "attach_failed";
    for (const file of files) {
      progress(file.name);
      try {
        const up = await uploadAttachment(made.id, file);
        sent.push({ id: up.id, name: up.name, kind: up.kind, images: 1 }); // pictures are checked when the chat is read back
        if (file === summarize) target = { id: up.id, name: up.name };
      } catch (err) {
        await deleteSession(made.id).catch(() => undefined);
        return err instanceof ApiError ? err.message : "attach_failed";
      }
    }
    chat.adopt(made.id);
    if (target) {
      const { id, name } = target;
      void (async () => {
        const outcome = await summarizeNow(id, name, model);
        if (outcome === "ok") return;
        // Nothing was written, and a chat with no messages is not kept: drop it and go back to Home.
        await deleteSession(made.id).catch(() => undefined);
        chat.reset();
        navigate({ view: "chat", sessionId: null }, true);
        if (outcome === "error") toast(t(lang, "summaryFailed"), { variant: "danger", timeout: 5000 });
      })();
      return null;
    }
    void chat.send(text, skillId, model, false, sent);
    return null;
  };

  const changeMode = (next: SessionKind) => {
    if (next === mode) return;
    setMode(next);
    setQuery("");
    if (view === "chat") {
      chat.reset();
      navigate({ view: "chat", sessionId: null });
    }
  };

  const title = useMemo(() => {
    const known = sessions.find((s) => s.id === chat.state.sessionId)?.title;
    return known ?? chat.state.messages.find((m) => m.role === "user")?.content ?? "";
  }, [sessions, chat.state.sessionId, chat.state.messages]);

  const skillName = skills.find((s) => s.skill_id === chat.state.skillId)?.name ?? null;

  const sidebar = (
    <Sidebar
      lang={lang}
      view={view}
      status={status}
      sessions={sessions}
      activeSessionId={chat.state.sessionId}
      runningSessionId={chat.runningId}
      mode={mode}
      onMode={changeMode}
      query={query}
      onQuery={setQuery}
      results={results}
      searchFailed={searchFailed}
      onView={go}
      onNewChat={() => {
        chat.reset();
        navigate({ view: "chat", sessionId: null });
      }}
      onOpenSession={(id) => navigate({ view: "chat", sessionId: id })}
      onPinSession={(id, pinned) => {
        void pinSession(id, pinned)
          .catch(() => toast(t(lang, "pinFailed"), { variant: "danger", timeout: 4000 }))
          .then(() => reloadSessions());
      }}
      onDeleteSession={(id) => {
        void deleteSession(id)
          .catch(() => undefined)
          .then(() => {
            if (id === chat.state.sessionId) {
              chat.reset();
              navigate({ view: "chat", sessionId: null });
            }
            return reloadSessions();
          });
      }}
    />
  );

  return (
    <div className="flex h-full overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      <div className="hidden md:block">{sidebar}</div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center px-3 py-2 md:hidden">
          <Button isIconOnly variant="ghost" aria-label={t(lang, "menu")} onPress={() => setMenuOpen(true)}>
            <List size={20} />
          </Button>
        </header>

        <Scroll wrapperClassName="min-h-0 flex-1" className="flex flex-col">
          {view === "settings" ? (
            <Settings
              lang={lang}
              theme={theme}
              onLang={setLang}
              onTheme={setTheme}
              palette={palette}
              palettes={palettes}
              onPalettesChanged={() => refreshCustom().then(setPalettes)}
              paletteBusy={paletteBusy}
              onPalette={(id) => void changePalette(id)}
              status={status}
              chatCount={sessions.length}
              panelOpen={panelOpen}
              onPanel={setPanelOpen}
              onOpenLibrary={() => go("library")}
              onStatusChange={() => void reloadStatus()}
              section={route.section ?? "general"}
              onSection={(section) => navigate({ view: "settings", sessionId: null, section }, true)}
            />
          ) : view === "library" ? (
            <Library lang={lang} onChanged={() => void reloadStatus()} />
          ) : view === "skills" ? (
            <Skills lang={lang} skills={skills} reload={reloadSkills} />
          ) : view === "agents" ? (
            <Agents lang={lang} agents={agents} skills={skills} reload={reloadAgents} />
          ) : hasChat || chat.state.busy ? (
            <Chat
              lang={lang}
              chat={chat.state}
              title={title}
              skillName={skillName}
              onSend={(text, replace, files) =>
                replace
                  ? void chat.send(text, chat.state.skillId, chat.state.model, true)
                  : chat.submit(text, chat.state.skillId, chat.state.model, false, files)
              }
              onSteer={(text) => chat.submit(text, chat.state.skillId, chat.state.model, true)}
              onStop={chat.stop}
              onSteerQueued={chat.steerQueued}
              onUnqueue={chat.unqueue}
              onResume={chat.resume}
              autoPct={status?.model_autocompact?.[chat.state.model] ?? 0}
              autoRange={status?.autocompact_range}
              onAutoPct={(p) => void changeAutoCompact(chat.state.model, p)}
              models={models}
              recommended={recommended}
              thinking={thinking}
              effort={effort}
              onEffort={setEffort}
              onModel={chat.setModel}
              onCompact={() => void compactNow()}
              onSummarize={(id, name) => void summarizeNow(id, name)}
              onOpenLibrary={() => go("library")}
              panelOpen={panelOpen}
              onPanel={setPanelOpen}
            />
          ) : (
            <Home
              lang={lang}
              status={status}
              skills={skills}
              models={models}
              recommended={recommended}
              thinking={thinking}
              effort={effort}
              onEffort={setEffort}
              mode={mode}
              busy={chat.state.busy}
              onSend={sendFromHome}
              onOpenLibrary={() => go("library")}
            />
          )}
        </Scroll>
      </div>

      <Drawer.Backdrop isOpen={menuOpen} onOpenChange={setMenuOpen}>
        <Drawer.Content placement="left">
          <Drawer.Dialog className="w-[264px] p-0">{sidebar}</Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      {paletteBusy ? (
        <div
          role="status"
          aria-live="polite"
          className="palette-loader fixed inset-0 z-[60] grid place-items-center bg-[color-mix(in_oklab,var(--background)_82%,transparent)] backdrop-blur-[2px]"
        >
          <div className="flex items-center gap-3 rounded-xl border border-[var(--separator)] bg-[var(--overlay)] px-4 py-3 text-[14px] text-[var(--overlay-foreground)]">
            <Spinner size="sm" />
            {t(lang, "paletteLoading")}
          </div>
        </div>
      ) : null}

      <Toast.Provider placement="bottom end" />
    </div>
  );
}
