/**
 * The cookie-less visit counter (E19.8; server/domain/visits.ts): on each public page the SPA posts the path and,
 * on the first page of a visit only, the host of the page it came from. No cookie, no id, no storage; the server
 * keeps day × page × source and drops anything with Do Not Track or Global Privacy Control.
 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

let firstHit = true;

export function usePageCounter(): void {
  const { pathname } = useLocation();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || last.current === pathname) return;
    last.current = pathname;
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (nav.doNotTrack === "1" || nav.globalPrivacyControl) return;
    let ref: string | null = null;
    if (firstHit && document.referrer) {
      try {
        ref = new URL(document.referrer).origin; // the host only, never the referring page's path or query
      } catch {
        ref = null;
      }
    }
    firstHit = false;
    void fetch("/api/hit", { method: "POST", keepalive: true, credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: pathname, ref }) }).catch(() => undefined);
  }, [pathname]);
}
