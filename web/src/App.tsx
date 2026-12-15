import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Drawer, Toast } from "@heroui/react";
import { List } from "@phosphor-icons/react";
import { Sidebar, type ThemeMode, type View } from "./components/Sidebar";
import { Agents } from "./screens/Agents";
import { Chat } from "./screens/Chat";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { Settings } from "./screens/Settings";
import { Skills } from "./screens/Skills";
import {
  deleteSession,
  getStatus,
  listAgents,
  listSessions,
  listSkills,
  type Agent,
  type Session,
  type Skill,
  type Status,
} from "./api";
import { t, type Lang } from "./i18n";
import { useChat } from "./useChat";

const THEME_KEY = "jjda.theme";
const LANG_KEY = "jjda.lang";
const DEFAULT_MODELS = ["qwen3:8b", "qwen2.5:7b"];

function readTheme(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
}

function readLang(): Lang {
  return localStorage.getItem(LANG_KEY) === "ja" ? "ja" : "en";
}

export default function App() {
  const [lang, setLang] = useState<Lang>(readLang);
  const [theme, setTheme] = useState<ThemeMode>(readTheme);
  const [view, setView] = useState<View>("chat");
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);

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
    async () => setSessions(await listSessions().catch(() => [])),
    [],
  );

  const chat = useChat(reloadSessions);

  useEffect(() => {
    localStorage.setItem(THEME_KEY, theme);
    const dark =
      theme === "dark" ||
      (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    void Promise.all([reloadStatus(), reloadSkills(), reloadAgents(), reloadSessions()]);
  }, [reloadStatus, reloadSkills, reloadAgents, reloadSessions]);

  const models = status?.models?.length ? status.models : DEFAULT_MODELS;
  const hasChat = chat.state.messages.length > 0;

  const go = (next: View) => {
    setView(next);
    setMenuOpen(false);
  };

  const sendFromHome = (text: string, skillId: string | null, model: string) => {
    setView("chat");
    void chat.send(text, skillId, model);
  };

  const title = useMemo(() => {
    const known = sessions.find((s) => s.id === chat.state.sessionId)?.title;
    return known ?? chat.state.messages.find((m) => m.role === "user")?.content.slice(0, 40) ?? "";
  }, [sessions, chat.state.sessionId, chat.state.messages]);

  const skillName = skills.find((s) => s.skill_id === chat.state.skillId)?.name ?? null;

  const sidebar = (
    <Sidebar
      lang={lang}
      view={view}
      status={status}
      sessions={sessions}
      activeSessionId={chat.state.sessionId}
      onView={go}
      onNewChat={() => {
        chat.reset();
        go("chat");
      }}
      onOpenSession={(id) => {
        void chat.open(id);
        go("chat");
      }}
      onDeleteSession={(id) => {
        void deleteSession(id)
          .catch(() => undefined)
          .then(() => {
            if (id === chat.state.sessionId) chat.reset();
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

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {view === "settings" ? (
            <Settings lang={lang} theme={theme} onLang={setLang} onTheme={setTheme} />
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
              onSend={(text) => void chat.send(text, chat.state.skillId, chat.state.model)}
              onOpenLibrary={() => go("library")}
            />
          ) : (
            <Home
              lang={lang}
              status={status}
              skills={skills}
              models={models}
              busy={chat.state.busy}
              onSend={sendFromHome}
              onOpenLibrary={() => go("library")}
            />
          )}
        </div>
      </div>

      <Drawer.Backdrop isOpen={menuOpen} onOpenChange={setMenuOpen}>
        <Drawer.Content placement="left">
          <Drawer.Dialog className="w-[264px] p-0">{sidebar}</Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <Toast.Provider placement="bottom end" />
    </div>
  );
}
