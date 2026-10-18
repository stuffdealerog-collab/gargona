/**
 * The site's own visit counter without cookies (E19.8 «для сайта — счётчик без cookies»; Obsidian «18 Полный план»).
 *
 * Instead of a third-party script (Plausible would need its own server and a licence check, and a CDN script
 * breaks the strict CSP), the SPA posts the public page it shows: one counter per UTC day × page × source.
 * Kept: those three and a number. Never kept or derived: IP addresses, cookies, user or session ids, the user
 * agent, the full referrer URL, query strings, fingerprints. `DNT: 1` or `Sec-GPC: 1` → not counted. Robots are
 * skipped by their user agent (read, never stored). Member and admin pages are never counted.
 *
 * The table stays small whatever a script posts (review of 18.10): only pages that exist are counted (the five
 * legal documents, the paid plans' checkouts), and once a day has MAX_SOURCES_PER_DAY distinct sources, a host not
 * seen that day counts as «other».
 */
import { isPaidPlanId } from "../../src/config/plans.ts";
import { LEGAL_DOCS } from "../../src/content/legal/types.ts";
import type { BaseDeps } from "../deps.ts";

/** Public pages only (no /app, no /admin, no codes or tokens in paths). */
const COUNTED_PATH = /^\/(?:|pricing|download|hub|waitlist|login|activate|founders|where|checkout\/[a-z_]{2,20}|legal\/[a-z-]{2,30})$/;
/** Distinct sources one day keeps before new hosts become «other». */
export const MAX_SOURCES_PER_DAY = 200;
const CHANNELS = new Set(["direct", "internal", "telegram", "youtube", "google", "yandex", "instagram", "x", "vk", "other"]);
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor/i;

/** Where a visit came from, reduced to a small set: a known channel or a bare host, never a URL. */
export function visitSource(ref: unknown, ownHosts: string[]): string {
  if (typeof ref !== "string" || !ref) return "direct";
  let host: string;
  try {
    host = new URL(ref).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "direct";
  }
  if (ownHosts.includes(host)) return "internal";
  if (host === "t.me" || host.endsWith(".t.me") || host === "telegram.org" || host === "web.telegram.org") return "telegram";
  if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") return "youtube";
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return "google";
  if (/(^|\.)yandex\.[a-z.]+$/.test(host)) return "yandex";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "instagram";
  if (host === "x.com" || host === "twitter.com" || host === "t.co") return "x";
  if (host === "vk.com" || host.endsWith(".vk.com")) return "vk";
  return /^[a-z0-9.-]{1,60}$/.test(host) ? host : "other";
}

export function normalizeVisitPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 80) return null;
  const path = raw.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const p = path === "/" ? "/" : path.toLowerCase();
  if (!COUNTED_PATH.test(p)) return null;
  if (p.startsWith("/legal/") && !(LEGAL_DOCS as readonly string[]).includes(p.slice(7))) return null;
  if (p.startsWith("/checkout/") && !isPaidPlanId(p.slice(10))) return null;
  return p;
}

export interface VisitHeaders {
  dnt?: string | null;
  gpc?: string | null;
  ua?: string | null;
}

/** Count one view; returns whether it was counted. */
export function countVisit(deps: Pick<BaseDeps, "db" | "now" | "config">, input: { path: unknown; ref?: unknown }, h: VisitHeaders): boolean {
  if (h.dnt === "1" || h.gpc === "1") return false;
  if (!h.ua || BOT_UA.test(h.ua)) return false;
  const path = normalizeVisitPath(input.path);
  if (!path) return false;
  const own = [new URL(deps.config.PUBLIC_URL).hostname.toLowerCase().replace(/^www\./, "")];
  const day = new Date(deps.now()).toISOString().slice(0, 10);
  let source = visitSource(input.ref, own);
  if (!CHANNELS.has(source) && !deps.db.prepare("SELECT 1 FROM page_counts WHERE day = ? AND source = ? LIMIT 1").get(day, source)) {
    const distinct = (deps.db.prepare("SELECT COUNT(DISTINCT source) AS n FROM page_counts WHERE day = ?").get(day) as { n: number }).n;
    if (distinct >= MAX_SOURCES_PER_DAY) source = "other";
  }
  deps.db
    .prepare("INSERT INTO page_counts (day, path, source, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, path, source) DO UPDATE SET n = n + 1")
    .run(day, path, source);
  return true;
}

export interface VisitsSummary {
  days: number;
  total: number;
  byDay: Array<{ day: string; n: number }>;
  byPath: Array<{ path: string; n: number }>;
  bySource: Array<{ source: string; n: number }>;
}

export function visitsSummary(deps: Pick<BaseDeps, "db" | "now">, days = 30): VisitsSummary {
  const since = new Date(deps.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const q = <T>(sql: string) => deps.db.prepare(sql).all(since) as T[];
  const byDay = q<{ day: string; n: number }>("SELECT day, SUM(n) AS n FROM page_counts WHERE day >= ? GROUP BY day ORDER BY day");
  return {
    days,
    total: byDay.reduce((a, r) => a + r.n, 0),
    byDay,
    byPath: q<{ path: string; n: number }>("SELECT path, SUM(n) AS n FROM page_counts WHERE day >= ? GROUP BY path ORDER BY n DESC LIMIT 30"),
    bySource: q<{ source: string; n: number }>("SELECT source, SUM(n) AS n FROM page_counts WHERE day >= ? AND source <> 'internal' GROUP BY source ORDER BY n DESC LIMIT 30"),
  };
}
