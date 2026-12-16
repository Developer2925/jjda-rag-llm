import { useCallback, useEffect, useState } from "react";
import { ApiError, deleteAttachment, listAttachments, uploadAttachment, type Attachment } from "./api";

/** The files attached to one chat. `reading` is the name of the file being read (a scan can take minutes). */
export function useAttachments(sessionId: string | null) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [max, setMax] = useState(5);
  const [reading, setReading] = useState<string | null>(null);

  useEffect(() => {
    setItems([]);
    if (!sessionId) return;
    let alive = true;
    listAttachments(sessionId)
      .then((r) => {
        if (!alive) return;
        setItems(r.attachments);
        setMax(r.max);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [sessionId]);

  /** Resolves with an error code, or null when attached. */
  const add = useCallback(
    async (file: File): Promise<string | null> => {
      if (!sessionId) return "no_chat";
      setReading(file.name);
      try {
        const made = await uploadAttachment(sessionId, file);
        setItems((prev) => [...prev, made]);
        return null;
      } catch (err) {
        return err instanceof ApiError ? err.message : "attach_failed";
      } finally {
        setReading(null);
      }
    },
    [sessionId],
  );

  const remove = useCallback(
    async (id: number) => {
      if (!sessionId) return;
      await deleteAttachment(sessionId, id).catch(() => undefined);
      setItems((prev) => prev.filter((a) => a.id !== id));
    },
    [sessionId],
  );

  return { items, max, reading, add, remove };
}
