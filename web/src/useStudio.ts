import { useCallback, useEffect, useState } from "react";
import { toast } from "@heroui/react";
import { ApiError, deleteItem, duplicateItem, saveItem } from "./api";

type Kind = "skills" | "agents";

/** Selection, draft and CRUD for one studio kind. `idKey` is skill_id or agent_id. */
export function useStudio<T extends Record<string, unknown>>(
  kind: Kind,
  idKey: keyof T & string,
  items: T[],
  blank: () => T,
  reload: () => Promise<void>,
  savedText: string,
  autoSelect = true,
) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [draft, setDraft] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const select = useCallback(
    (id: string) => {
      const found = items.find((i) => i[idKey] === id);
      if (!found) return;
      setSelectedId(id);
      setIsNew(false);
      setDraft(structuredClone(found));
      setError(null);
    },
    [items, idKey],
  );

  useEffect(() => {
    // Side by side the form is never empty; on a phone the list is the first screen.
    if (autoSelect && draft === null && items.length > 0 && !isNew) select(String(items[0][idKey]));
  }, [autoSelect, draft, items, isNew, idKey, select]);

  const deselect = useCallback(() => {
    setSelectedId(null);
    setIsNew(false);
    setDraft(null);
    setError(null);
  }, []);

  const startNew = () => {
    setSelectedId(null);
    setIsNew(true);
    setDraft(blank());
    setError(null);
  };

  const message = (err: unknown) => (err instanceof ApiError ? err.message : String(err));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const id = String(draft[idKey]);
      await saveItem(kind, isNew ? null : id, draft);
      await reload();
      setIsNew(false);
      setSelectedId(id);
      toast(savedText, { timeout: 3000 });
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const duplicate = async () => {
    if (!selectedId) return;
    try {
      const { item } = await duplicateItem<T>(kind, selectedId);
      await reload();
      setSelectedId(String(item[idKey]));
      setDraft(structuredClone(item));
    } catch (err) {
      setError(message(err));
    }
  };

  const remove = async () => {
    if (!selectedId) return;
    try {
      await deleteItem(kind, selectedId);
      setSelectedId(null);
      setDraft(null);
      await reload();
    } catch (err) {
      setError(message(err));
    }
  };

  return { selectedId, isNew, draft, setDraft, error, saving, select, deselect, startNew, save, duplicate, remove };
}
