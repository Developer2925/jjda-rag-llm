import { useEffect, useRef, useState } from "react";
import type { AttachProps } from "./components/Composer";

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** Whole-window file drop for a screen that can attach files. Returns true while a file is held over the window
 *  and would be accepted (the screen shows its drop overlay then). A drop it cannot take is still swallowed, so
 *  the browser never opens the file and leaves the app. Files go in one at a time: each read can be heavy. */
export function useScreenDrop(attach: AttachProps | undefined): boolean {
  const [over, setOver] = useState(false);
  const depth = useRef(0); // dragenter and dragleave fire for every child element; count them
  const latest = useRef(attach);
  latest.current = attach;
  const room = attach ? attach.max - attach.items.length : 0;
  const open = Boolean(attach) && !attach?.disabled && attach?.reading === null && room > 0;
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const reset = () => {
      depth.current = 0;
      setOver(false);
    };
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      if (openRef.current) setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    };
    const move = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = openRef.current ? "copy" : "none";
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      reset();
      const target = latest.current;
      if (!target || !openRef.current) return;
      const take = dropped.slice(0, Math.max(0, target.max - target.items.length));
      void (async () => {
        for (const file of take) await target.onAdd(file);
      })();
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", move);
    window.addEventListener("drop", drop);
    window.addEventListener("dragend", reset);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", move);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragend", reset);
    };
  }, []);

  return over && open;
}
