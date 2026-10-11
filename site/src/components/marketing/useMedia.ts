/** Subscribe to a media query (layouts of the product mock-ups switch at the phone breakpoint). */
import { useEffect, useState } from "react";

export const PHONE_QUERY = "(max-width: 640px)";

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
