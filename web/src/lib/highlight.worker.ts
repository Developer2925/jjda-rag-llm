import { toLines } from "./tokenize";

// Tokenising runs here, never on the page: a few inputs make the highlighter very slow
// (css + a long run of spaces is cubic), and the client kills this worker when one does.
self.onmessage = (e: MessageEvent<{ id: number; code: string; fence: string }>) => {
  const { id, code, fence } = e.data;
  self.postMessage({ id, lines: toLines(code, fence) });
};
