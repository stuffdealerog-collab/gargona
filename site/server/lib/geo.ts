/**
 * The country of the client IP from a local geo database (R0.4, К1 criterion 11): GEO_DB_PATH names a MaxMind DB
 * file — DB-IP «IP to Country Lite» (CC BY 4.0, no sign-up; refreshed monthly by deploy/geo/geo-update.sh) or a
 * GeoLite2 Country/City file. Read with server/lib/mmdb.ts, nothing leaves the server, nothing is stored: the
 * checkout rules use the answer and forget it.
 *
 * The file is re-read when it changes (checked at most once a minute), so the monthly refresh needs no restart. A
 * missing or broken file logs a warning once and the IP location is unknown — the rules then use the declared
 * country and the profile, as without a database.
 */
import fs from "node:fs";
import type { Logger } from "./log.ts";
import { MmdbReader } from "./mmdb.ts";

export interface GeoHit {
  /** ISO 3166-1 alpha-2, upper case. */
  country: string | null;
  /** ISO 3166-2 («UA-43») when the database has subdivisions with codes (GeoLite2 City); DB-IP Lite has none. */
  region: string | null;
}

const RECHECK_MS = 60_000;

interface Loaded {
  path: string;
  mtimeMs: number;
  size: number;
  reader: MmdbReader | null;
  checkedAt: number;
  warned: boolean;
}

let loaded: Loaded | null = null;

function load(path: string, now: number, log?: Pick<Logger, "warn" | "info">): MmdbReader | null {
  if (loaded && loaded.path === path && now - loaded.checkedAt < RECHECK_MS) return loaded.reader;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(path);
  } catch (err) {
    if (!loaded || loaded.path !== path || !loaded.warned) log?.warn("geo database missing: IP location unknown", { path, error: String((err as Error)?.message ?? err) });
    loaded = { path, mtimeMs: 0, size: 0, reader: null, checkedAt: now, warned: true };
    return null;
  }
  if (loaded && loaded.path === path && loaded.mtimeMs === stat.mtimeMs && loaded.size === stat.size) {
    loaded.checkedAt = now;
    return loaded.reader;
  }
  try {
    const reader = new MmdbReader(fs.readFileSync(path));
    log?.info("geo database loaded", { path, type: reader.metadata.database_type, built: reader.metadata.build_epoch });
    loaded = { path, mtimeMs: stat.mtimeMs, size: stat.size, reader, checkedAt: now, warned: false };
  } catch (err) {
    log?.warn("geo database unreadable: IP location unknown", { path, error: String((err as Error)?.message ?? err) });
    loaded = { path, mtimeMs: stat.mtimeMs, size: stat.size, reader: null, checkedAt: now, warned: true };
  }
  return loaded.reader;
}

const code = (v: unknown, re: RegExp): string | null => (typeof v === "string" && re.test(v.toUpperCase()) ? v.toUpperCase() : null);

/** The country (and region) of `ip`, or nulls when the database is missing or does not know the address. */
export function geoLookup(path: string, ip: string, now: number, log?: Pick<Logger, "warn" | "info">): GeoHit {
  const reader = load(path, now, log);
  if (!reader) return { country: null, region: null };
  let rec: unknown;
  try {
    rec = reader.lookup(ip);
  } catch {
    return { country: null, region: null };
  }
  const r = (rec && typeof rec === "object" ? rec : {}) as { country?: { iso_code?: unknown }; subdivisions?: Array<{ iso_code?: unknown }> };
  const country = code(r.country?.iso_code, /^[A-Z]{2}$/);
  const sub = Array.isArray(r.subdivisions) ? code(r.subdivisions[0]?.iso_code, /^[A-Z0-9]{1,3}$/) : null;
  return { country, region: country && sub ? `${country}-${sub}` : null };
}

/** Tests: forget the loaded file. */
export function resetGeoCache(): void {
  loaded = null;
}
