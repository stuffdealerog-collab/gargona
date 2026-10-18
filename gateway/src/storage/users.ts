/**
 * The account row as a per-user lock: per-user caps (cancels a day, brain tasks a day, at once and
 * per month) count rows of other tables, so two requests of one user must not count at the same
 * time. Postgres locks only rows that exist, so the row is created first when missing (an account
 * that reached a service without the HTTP auth writing it, e.g. a second process or a script).
 * SQLite transactions are serial anyway.
 */
import type { SqlDb } from "./db.ts";

export async function lockUser(q: SqlDb, userId: string, now: number): Promise<void> {
  await q.run("INSERT INTO users (id, kyb_restricted, created_at, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT (id) DO NOTHING", [userId, now, now]);
  await q.get(`SELECT id FROM users WHERE id = ?${q.forUpdate}`, [userId]);
}
