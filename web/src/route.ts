import type { View } from "./components/Sidebar";

// Hash routes: #/  #/chat/<uuid>  #/skills  #/agents  #/library  #/settings
// Hash needs no server fallback (StaticFiles has none) and is never sent to the server.
export interface Route {
  view: View;
  sessionId: string | null;
}

const PLAIN: readonly View[] = ["skills", "agents", "library", "settings"];
// Same shape the server accepts for session ids (server.py _SESSION_ID).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseRoute(hash: string): Route {
  const [head = "", id] = hash.replace(/^#\/?/, "").split("/");
  if (PLAIN.includes(head as View) && id === undefined) return { view: head as View, sessionId: null };
  if (head === "chat" && id && UUID.test(id)) return { view: "chat", sessionId: id };
  return { view: "chat", sessionId: null };
}

export function formatRoute(route: Route): string {
  if (route.view !== "chat") return `#/${route.view}`;
  return route.sessionId ? `#/chat/${route.sessionId}` : "#/";
}
