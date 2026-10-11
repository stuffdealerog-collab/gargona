import type { BaseDeps } from "../deps.ts";

/** Append-only audit trail of security- and money-relevant actions. Never put secrets in meta. */
export function audit(
  deps: Pick<BaseDeps, "db" | "now">,
  action: string,
  opts: { actor?: number | null; target?: string | number | null; meta?: Record<string, unknown> } = {},
): void {
  deps.db
    .prepare("INSERT INTO audit_log (actor_user_id, action, target, at, meta_json) VALUES (?, ?, ?, ?, ?)")
    .run(
      opts.actor ?? null,
      action,
      opts.target == null ? null : String(opts.target),
      deps.now(),
      opts.meta ? JSON.stringify(opts.meta) : null,
    );
}
