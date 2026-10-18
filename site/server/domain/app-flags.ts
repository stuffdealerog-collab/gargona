/**
 * The app's server switches (note 22 §4.9 п.5, §7 №10): YouTube functions on or off (with the reason
 * the app shows), the lowest app version that may use them, and Telegram channel data for Claude
 * (off until Telegram answers). Every licence check (/api/license) carries them, and so does the public
 * GET /api/app/flags for an app without a licence; the app writes them to feature-flags.json.
 * The owner changes them in the admin (/api/admin/app-flags), each change in the audit log.
 */
import type { AppFlags } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { audit } from "./audit.ts";

interface Row {
  youtube: number;
  reason: string | null;
  min_version: string | null;
  telegram_ai: number;
  updated_at: number;
}

export const VERSION_RE = /^\d+(\.\d+){0,3}$/;

export function readAppFlags(deps: Pick<BaseDeps, "db">): AppFlags {
  const r = deps.db.prepare("SELECT youtube, reason, min_version, telegram_ai, updated_at FROM app_flags WHERE id = 1").get() as Row | undefined;
  if (!r) return { youtube: true, reason: null, minVersion: null, telegramAi: false };
  return { youtube: r.youtube === 1, reason: r.reason, minVersion: r.min_version, telegramAi: r.telegram_ai === 1 };
}

/** Change some switches; the rest keep their values. */
export function setAppFlags(deps: Pick<BaseDeps, "db" | "now">, patch: Partial<AppFlags>, actor: number | null): AppFlags {
  const cur = readAppFlags(deps);
  const next: AppFlags = {
    youtube: patch.youtube ?? cur.youtube,
    reason: patch.reason === undefined ? cur.reason : patch.reason?.trim() ? patch.reason.trim().slice(0, 300) : null,
    minVersion: patch.minVersion === undefined ? cur.minVersion : patch.minVersion?.trim() || null,
    telegramAi: patch.telegramAi ?? cur.telegramAi,
  };
  if (next.minVersion && !VERSION_RE.test(next.minVersion)) throw new Error("minVersion must look like 0.2.0");
  deps.db
    .prepare("UPDATE app_flags SET youtube = ?, reason = ?, min_version = ?, telegram_ai = ?, updated_at = ? WHERE id = 1")
    .run(next.youtube ? 1 : 0, next.reason, next.minVersion, next.telegramAi ? 1 : 0, deps.now());
  audit(deps, "app_flags.update", { actor, meta: { before: cur, after: next } });
  return next;
}
