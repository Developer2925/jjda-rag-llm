/** Which saved palette "Delete all except one" keeps: the one in use if it is saved, else the most recently changed. */
export type Keepable = { id: string; modified?: number };

export function pickKept(mine: Keepable[], current: string): string | undefined {
  if (mine.some((p) => p.id === current)) return current;
  return [...mine].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0) || a.id.localeCompare(b.id))[0]?.id;
}
