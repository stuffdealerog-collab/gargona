/** Progress of each sync with the site (site_sync_state): cursor, last success, last error. */
import { int, type SqlDb } from "../storage/db.ts";

export interface SyncState {
  name: string;
  cursor: string | null;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
}

export async function readSyncState(db: SqlDb, name: string): Promise<SyncState> {
  const r = await db.get<{ cursor: string | null; last_ok_at: unknown; last_error: string | null; last_error_at: unknown }>(
    "SELECT cursor, last_ok_at, last_error, last_error_at FROM site_sync_state WHERE name = ?",
    [name],
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : int(v));
  return { name, cursor: r?.cursor ?? null, lastOkAt: n(r?.last_ok_at), lastError: r?.last_error ?? null, lastErrorAt: n(r?.last_error_at) };
}

export async function writeSyncState(db: SqlDb, name: string, now: number, change: { ok: true; cursor?: string | null } | { ok: false; error: string }): Promise<void> {
  await db.run("INSERT INTO site_sync_state (name, updated_at) VALUES (?, ?) ON CONFLICT (name) DO NOTHING", [name, now]);
  if (change.ok) {
    if (change.cursor !== undefined) await db.run("UPDATE site_sync_state SET cursor = ?, last_ok_at = ?, updated_at = ? WHERE name = ?", [change.cursor, now, now, name]);
    else await db.run("UPDATE site_sync_state SET last_ok_at = ?, updated_at = ? WHERE name = ?", [now, now, name]);
  } else {
    await db.run("UPDATE site_sync_state SET last_error = ?, last_error_at = ?, updated_at = ? WHERE name = ?", [change.error.slice(0, 300), now, now, name]);
  }
}
