import type { View } from "./components/Sidebar";

// Hash routes: #/  #/chat/<uuid>  #/skills  #/agents  #/library  #/settings  #/settings/<section>
// Hash needs no server fallback (StaticFiles has none) and is never sent to the server.
export const SETTINGS_SECTIONS = ["general", "instructions", "models", "privacy", "storage", "data", "about"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export interface Route {
  view: View;
  sessionId: string | null;
  section?: SettingsSection; // settings sub-tab; absent = general
}

const PLAIN: readonly View[] = ["skills", "agents", "library", "settings"];
// Same shape the server accepts for session ids (server.py _SESSION_ID).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseRoute(hash: string): Route {
  const [head = "", id] = hash.replace(/^#\/?/, "").split("/");
  if (head === "settings" && id !== undefined) {
    const section = SETTINGS_SECTIONS.find((s) => s === id) ?? "general";
    return { view: "settings", sessionId: null, section };
  }
  if (PLAIN.includes(head as View) && id === undefined) return { view: head as View, sessionId: null };
  if (head === "chat" && id && UUID.test(id)) return { view: "chat", sessionId: id };
  return { view: "chat", sessionId: null };
}

export function formatRoute(route: Route): string {
  if (route.view === "settings" && route.section && route.section !== "general") return `#/settings/${route.section}`;
  if (route.view !== "chat") return `#/${route.view}`;
  return route.sessionId ? `#/chat/${route.sessionId}` : "#/";
}
