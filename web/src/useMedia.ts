import { useEffect, useState } from "react";

/** Below Tailwind's lg (1024 px): list and detail screens stack instead of sitting side by side. */
export const NARROW = "(max-width: 1023.98px)";

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}
