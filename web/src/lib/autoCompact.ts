/** True when a chat that carries `used` tokens in a window of `limit` has reached `pct` percent of it. 0 is off. */
export function autoCompactDue(used: number | null, limit: number, pct: number): boolean {
  if (used === null || !(limit > 0) || !(pct > 0)) return false;
  return used * 100 >= limit * pct; // integers on both sides: no rounding at the exact boundary
}
