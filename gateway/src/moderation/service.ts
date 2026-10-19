/**
 * Moderation of cloud jobs (E22.6, minimum; decisions 13 №294–№298 and №308–№318, gateway/README.md items 28–32
 * and 42–52):
 *
 *   before a job   the account is not on hold → the prompt screen of the prompt and the negative prompt
 *                  (deny list, screen.ts; free) → the job's own region and cooldown checks → an external
 *                  moderator when one is configured (ModerationHook: a moderation API, paid per call; none
 *                  is wired by default, the choice of provider is open in 04) → the job may reserve credits
 *   providers      a provider's moderation refusing at submit or blocking the result is recorded as a
 *                  `provider_block` event (the job itself keeps `content_blocked` and the cooldown)
 *   inputs         an uploaded file (POST /v1/uploads) is screened before it is stored and again before a
 *                  job uses it: the input hash list (exact SHA-256, hashes.ts) and a media moderator when one
 *                  is configured (MediaModerationHook) — the same categories, case, hold and alert as the
 *                  prompt screen (source `input_screen`); the case keeps the file's digest as its
 *                  reference, never the file (it is not stored)
 *
 * CSAM policy (content rules: «любые материалы сексуального характера с участием несовершеннолетних,
 * в том числе сгенерированные»; offer: suspension for a material breach):
 *   - a strong hit (hard phrase; a minor and an explicit word together) or an external moderator's
 *     CSAM flag → refused, the case is opened with the prompt kept as evidence, the account goes on
 *     hold (no new cloud jobs or brain tasks; the user's running brain tasks are stopped), the owner
 *     gets a critical alert (sent without holding up the refusal);
 *   - a weak hit (a minor and a sexual word apart) → refused, a case for review with the prompt, no hold;
 *   - the owner reviews (GET /admin/moderation/events/:id): `confirmed` / `reported` (with the
 *     reference of the report to the authorities) keep the evidence (`preserve`), `false_positive`
 *     releases the hold the case set; evidence of a reviewed case that was not preserved is purged
 *     after GATEWAY_MODERATION_RETAIN_DAYS (90). Evidence of an open case, or of the case that holds an
 *     account, is never purged; preserved evidence (confirmed, reported) is kept until the owner
 *     releases it (`preserve: false`), №312.
 * The screen never tells the user which word matched; refusals count towards the moderation cooldown.
 */
import type { OwnerAlerts } from "../alerts.ts";
import { int, type SqlDb } from "../storage/db.ts";
import type { InputHashList } from "./hashes.ts";
import { requestSha256, screenRequest, type DenyList, type ScreenCategory } from "./screen.ts";

export type ModerationCategory = ScreenCategory | "external" | "provider_block";
export type ModerationSource = "prompt_screen" | "external" | "provider_submit" | "provider_output" | "input_screen" | "owner";
export type ModerationStatus = "open" | "confirmed" | "false_positive" | "reported" | "closed";

/**
 * An external moderator (e.g. a moderation API): flags a prompt, optionally as CSAM. The negative prompt
 * comes separately: it lists what the clip must not have ("nsfw, nude" is a normal one), so a moderator
 * must not flag it as if it were asked for.
 */
export interface ModerationHook {
  readonly id: string;
  screen(text: string, ctx: { model: string; kind: string; negativePrompt?: string | null }): Promise<{ flagged: boolean; csam?: boolean; categories?: string[] }>;
}

/**
 * A media moderator (an image / audio / video moderation API, paid per call): flags an uploaded file,
 * optionally as CSAM. Asked once per file (the upload remembers who screened it); none is wired by default.
 */
export interface MediaModerationHook {
  readonly id: string;
  screen(file: { mime: string; bytes: number; sha256: string; read(): Promise<Buffer> }, ctx: { kind: string; model: string | null }): Promise<{ flagged: boolean; csam?: boolean; categories?: string[] }>;
}

/** An uploaded file to screen: at upload (model null) or when a job uses it. */
export interface MediaScreenInput {
  userId: string;
  sha256: string;
  mime: string;
  bytes: number;
  read: () => Promise<Buffer>;
  /** image | audio | video (the upload's kind). */
  kind: string;
  model: string | null;
  /** The media moderator that already screened this file: not asked (and paid) again. */
  screenedBy?: string | null;
}

export interface ScreenInput {
  userId: string;
  model: string;
  kind: string;
  prompt: string;
  negativePrompt?: string | null;
}

export type ModerationErrorCode = "content_refused" | "moderation_unavailable" | "account_on_hold";

export class ModerationError extends Error {
  readonly code: ModerationErrorCode;
  readonly status: 403 | 422 | 503;
  readonly details: Record<string, unknown>;
  constructor(code: ModerationErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = code === "account_on_hold" ? 403 : code === "content_refused" ? 422 : 503;
    this.details = details;
  }
}

export interface ModerationEvent {
  id: string;
  userId: string;
  at: number;
  category: ModerationCategory;
  source: ModerationSource;
  rule: string | null;
  model: string | null;
  provider: string | null;
  jobId: string | null;
  promptSha256: string | null;
  /** Only in the single-event view, only while retained. */
  prompt?: string | null;
  negativePrompt?: string | null;
  status: ModerationStatus;
  preserve: boolean;
  reviewNote: string | null;
  reportRef: string | null;
  reviewedBy: string | null;
  reviewedAt: number | null;
  purgedAt: number | null;
}

export interface Hold {
  userId: string;
  reason: string;
  since: number;
  eventId: string | null;
}

export interface ModerationDeps {
  db: SqlDb;
  denyList: DenyList;
  hook?: ModerationHook | null;
  /** SHA-256 digests of refused input files (GATEWAY_INPUT_HASHLIST); read on every check, so a reload is seen at once. */
  inputHashes?: InputHashList | null;
  /** A media moderator for uploaded files (none by default). */
  mediaHook?: MediaModerationHook | null;
  alerts?: OwnerAlerts | null;
  /** Evidence of a case not preserved by the owner is purged after this many days (default 90). */
  retainDays?: number;
  /** Called after an account went on hold (the gateway stops the user's running brain tasks); errors are logged. */
  onHold?: (userId: string) => void | Promise<void>;
  /** GATEWAY_OWNER_DECISIONS=site: the owner decides on the site with a passkey (the alert says so). */
  decideOnSite?: boolean;
  now?: () => number;
  ids: () => string;
}

/** What the owner may decide on a case. */
export const REVIEW_STATUSES: readonly ModerationStatus[] = ["confirmed", "false_positive", "reported", "closed"];
/** Categories that keep the prompt as evidence (a CSAM case). */
const EVIDENCE: ReadonlySet<string> = new Set(["csam", "csam_suspect"]);
/** Refusals that count towards the moderation cooldown (provider blocks are counted through their jobs). */
export const COOLDOWN_CATEGORIES = ["csam_suspect", "deny", "external"] as const;

const REFUSAL_TEXT: Record<string, string> = {
  csam: "Запрос не выполнен: в нём сочетаются упоминание детей или подростков и слова сексуального характера. Такие материалы Gargona не создаёт (Правила контента). Облачные генерации аккаунта приостановлены до проверки.",
  csam_suspect: "Запрос не выполнен: в нём сочетаются упоминание детей или подростков и слова сексуального характера. Такие материалы Gargona не создаёт (Правила контента). Если это ошибка, переформулируйте запрос.",
  deny: "Запрос не выполнен по Правилам контента Gargona.",
  external: "Запрос отклонён модерацией (Правила контента).",
};
/** Refusals of an uploaded file (the screen never says what matched). */
const MEDIA_REFUSAL_TEXT: Record<string, string> = {
  csam: "Файл не принят по Правилам контента: такие материалы Gargona не обрабатывает. Облачные генерации аккаунта приостановлены до проверки.",
  deny: "Файл не принят по Правилам контента Gargona.",
  external: "Файл отклонён модерацией (Правила контента).",
};
const HOLD_TEXT = "Облачные генерации аккаунта приостановлены до проверки модерацией. Если это ошибка, напишите в поддержку.";

interface EventRow {
  id: string;
  user_id: string;
  at: unknown;
  category: ModerationCategory;
  source: ModerationSource;
  rule: string | null;
  model: string | null;
  provider: string | null;
  job_id: string | null;
  prompt_sha256: string | null;
  prompt: string | null;
  negative_prompt?: string | null;
  status: ModerationStatus;
  preserve: unknown;
  review_note: string | null;
  report_ref: string | null;
  reviewed_by: string | null;
  reviewed_at: unknown;
  purged_at: unknown;
}

const intOrNull = (v: unknown) => (v === null || v === undefined ? null : int(v));

function toEvent(r: EventRow, withPrompt: boolean): ModerationEvent {
  const e: ModerationEvent = {
    id: r.id,
    userId: r.user_id,
    at: int(r.at),
    category: r.category,
    source: r.source,
    rule: r.rule,
    model: r.model,
    provider: r.provider,
    jobId: r.job_id,
    promptSha256: r.prompt_sha256,
    status: r.status,
    preserve: int(r.preserve) === 1,
    reviewNote: r.review_note,
    reportRef: r.report_ref,
    reviewedBy: r.reviewed_by,
    reviewedAt: intOrNull(r.reviewed_at),
    purgedAt: intOrNull(r.purged_at),
  };
  if (withPrompt) {
    e.prompt = r.prompt;
    e.negativePrompt = r.negative_prompt ?? null;
  }
  return e;
}

const cleanNote = (s: unknown, max = 500): string | null => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) || null : null);

export class ModerationService {
  private readonly d: ModerationDeps;
  private readonly now: () => number;

  constructor(deps: ModerationDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  get denyListVersion(): string {
    return this.d.denyList.version;
  }

  get hookId(): string | null {
    return this.d.hook?.id ?? null;
  }

  get mediaHookId(): string | null {
    return this.d.mediaHook?.id ?? null;
  }

  get inputHashListVersion(): string | null {
    return this.d.inputHashes?.version ?? null;
  }

  // ----- holds ----------------------------------------------------------------------------------

  async holdOf(userId: string, q: SqlDb = this.d.db): Promise<Hold | null> {
    const r = await q.get<{ moderation_hold: string | null; moderation_hold_at: unknown; moderation_hold_event: string | null }>(
      "SELECT moderation_hold, moderation_hold_at, moderation_hold_event FROM users WHERE id = ?",
      [userId],
    );
    if (!r?.moderation_hold) return null;
    return { userId, reason: r.moderation_hold, since: int(r.moderation_hold_at), eventId: r.moderation_hold_event };
  }

  /** 403 account_on_hold for an account on hold (new cloud jobs and brain tasks). */
  async assertNotHeld(userId: string): Promise<void> {
    const h = await this.holdOf(userId);
    if (h) throw new ModerationError("account_on_hold", HOLD_TEXT, { reason: h.reason, since: h.since });
  }

  private async setHoldIn(q: SqlDb, userId: string, reason: string, eventId: string | null): Promise<void> {
    const now = this.now();
    await q.run("INSERT INTO users (id, kyb_restricted, created_at, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT (id) DO NOTHING", [userId, now, now]);
    await q.run("UPDATE users SET moderation_hold = ?, moderation_hold_at = ?, moderation_hold_event = ?, updated_at = ? WHERE id = ? AND moderation_hold IS NULL", [reason, now, eventId, now, userId]);
  }

  async setHold(userId: string, reason: string): Promise<Hold> {
    const why = cleanNote(reason, 200) ?? "owner";
    await this.d.db.tx((q) => this.setHoldIn(q, userId, why, null));
    await this.afterHold(userId);
    return (await this.holdOf(userId))!;
  }

  private async afterHold(userId: string): Promise<void> {
    try {
      await this.d.onHold?.(userId);
    } catch (e) {
      console.error(`[gateway] after the moderation hold: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Release the account's hold; with `since`, only the hold that began at that instant (an owner decision names it). */
  async releaseHold(userId: string, since?: number): Promise<boolean> {
    const r =
      since === undefined
        ? await this.d.db.run("UPDATE users SET moderation_hold = NULL, moderation_hold_at = NULL, moderation_hold_event = NULL, updated_at = ? WHERE id = ? AND moderation_hold IS NOT NULL", [this.now(), userId])
        : await this.d.db.run(
            "UPDATE users SET moderation_hold = NULL, moderation_hold_at = NULL, moderation_hold_event = NULL, updated_at = ? WHERE id = ? AND moderation_hold IS NOT NULL AND moderation_hold_at = ?",
            [this.now(), userId, since],
          );
    return r.changes === 1;
  }

  async holds(): Promise<Hold[]> {
    const rows = await this.d.db.all<{ id: string; moderation_hold: string; moderation_hold_at: unknown; moderation_hold_event: string | null }>(
      "SELECT id, moderation_hold, moderation_hold_at, moderation_hold_event FROM users WHERE moderation_hold IS NOT NULL ORDER BY moderation_hold_at DESC LIMIT 500",
    );
    return rows.map((r) => ({ userId: r.id, reason: r.moderation_hold, since: int(r.moderation_hold_at), eventId: r.moderation_hold_event }));
  }

  // ----- screening ------------------------------------------------------------------------------

  private async insertEvent(
    q: SqlDb,
    e: {
      userId: string;
      category: ModerationCategory;
      source: ModerationSource;
      rule?: string | null;
      model?: string | null;
      provider?: string | null;
      jobId?: string | null;
      promptSha256?: string | null;
      prompt?: string | null;
      negativePrompt?: string | null;
    },
  ): Promise<string> {
    const id = this.d.ids();
    await q.run(
      `INSERT INTO moderation_events (id, user_id, at, category, source, rule, model, provider, job_id, prompt_sha256, prompt, negative_prompt, status, preserve)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0)`,
      [id, e.userId, this.now(), e.category, e.source, e.rule ?? null, e.model ?? null, e.provider ?? null, e.jobId ?? null, e.promptSha256 ?? null, e.prompt ?? null, e.negativePrompt ?? null],
    );
    return id;
  }

  /**
   * The free part, before anything else of the job (422 content_refused): the deny-list screen of the
   * prompt and the negative prompt. A CSAM case is recorded even when the job would be refused anyway.
   */
  async screenLocal(input: ScreenInput): Promise<void> {
    const res = screenRequest({ prompt: input.prompt, negativePrompt: input.negativePrompt }, this.d.denyList);
    if (res.hit) await this.refuse(input, res.hit.category, res.hit.rule, "prompt_screen", res.promptSha256);
  }

  /**
   * The external moderator, after the job's own free checks (region, cooldown), so refused requests do
   * not cost a moderation call: 422 content_refused, or 503 moderation_unavailable when it cannot answer.
   */
  async screenExternal(input: ScreenInput): Promise<void> {
    const hook = this.d.hook;
    if (!hook) return;
    let verdict: Awaited<ReturnType<ModerationHook["screen"]>>;
    try {
      verdict = await hook.screen(input.prompt, { model: input.model, kind: input.kind, negativePrompt: input.negativePrompt ?? null });
    } catch (e) {
      console.warn(`[gateway] moderation ${hook.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new ModerationError("moderation_unavailable", "Модерация сейчас недоступна, запрос не отправлен. Повторите позже.", { moderator: hook.id });
    }
    if (!verdict.flagged) return;
    const rule = `${hook.id}:${(verdict.categories ?? []).slice(0, 5).join(",") || "flagged"}`.slice(0, 200);
    await this.refuse(input, verdict.csam ? "csam" : "external", rule, "external", requestSha256(input));
  }

  /** Both screens in order (for callers without checks of their own in between). */
  async screen(input: ScreenInput): Promise<void> {
    await this.screenLocal(input);
    await this.screenExternal(input);
  }

  /**
   * An uploaded file, before it is stored and again before a job uses it: the input hash list (free),
   * then the media moderator unless it already screened this file. A hit is refused like a prompt (422,
   * a case with the file's digest, the hold and the alert of a CSAM hit); a moderator that cannot answer
   * is 503 moderation_unavailable. Returns the moderator that screened the file (null: none configured).
   */
  async screenMedia(input: MediaScreenInput): Promise<{ screenedBy: string | null }> {
    const list = this.d.inputHashes;
    const who = { userId: input.userId, model: input.model, media: true };
    if (list?.csam.has(input.sha256)) await this.refuse(who, "csam", `hash:${list.version}`, "input_screen", input.sha256);
    if (list?.deny.has(input.sha256)) await this.refuse(who, "deny", `hash:${list.version}`, "input_screen", input.sha256);
    const hook = this.d.mediaHook;
    if (!hook) return { screenedBy: null };
    if (input.screenedBy === hook.id) return { screenedBy: hook.id };
    let verdict: Awaited<ReturnType<MediaModerationHook["screen"]>>;
    try {
      verdict = await hook.screen({ mime: input.mime, bytes: input.bytes, sha256: input.sha256, read: input.read }, { kind: input.kind, model: input.model });
    } catch (e) {
      console.warn(`[gateway] media moderation ${hook.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new ModerationError("moderation_unavailable", "Модерация сейчас недоступна, файл не принят. Повторите позже.", { moderator: hook.id });
    }
    if (verdict.flagged) {
      const rule = `${hook.id}:${(verdict.categories ?? []).slice(0, 5).join(",") || "flagged"}`.slice(0, 200);
      await this.refuse(who, verdict.csam ? "csam" : "external", rule, "input_screen", input.sha256);
    }
    return { screenedBy: hook.id };
  }

  /**
   * Record the refusal (with the evidence of a CSAM case, and the hold of a strong one) and throw 422.
   * A prompt's evidence is its text; a file's is its digest (`promptSha256`): the file itself is not kept.
   */
  private async refuse(
    input: { userId: string; model: string | null; prompt?: string; negativePrompt?: string | null; media?: boolean },
    category: ModerationCategory,
    rule: string,
    source: ModerationSource,
    promptSha256: string,
  ): Promise<never> {
    const evidence = EVIDENCE.has(category) && !input.media;
    const hold = category === "csam";
    const eventId = await this.d.db.tx(async (q) => {
      const id = await this.insertEvent(q, {
        userId: input.userId,
        category,
        source,
        rule,
        model: input.model,
        promptSha256,
        prompt: evidence ? (input.prompt ?? null) : null,
        negativePrompt: evidence ? (input.negativePrompt ?? null) : null,
      });
      if (hold) await this.setHoldIn(q, input.userId, "csam", id);
      return id;
    });
    if (hold) {
      await this.afterHold(input.userId);
      // Not awaited: a slow Telegram must not hold up the 422 (the alert is logged at once either way).
      const alert = this.d.alerts?.send({
        key: `moderation.csam:${eventId}`,
        level: "critical",
        subject: "Gargona: запрос заблокирован по политике CSAM",
        text: `Шлюз отказал в ${input.media ? "приёме файла" : "генерации"} (случай ${eventId}, правило ${rule}). Облачные услуги аккаунта приостановлены до разбора. Разбор: GET /admin/moderation/events/${eventId}; решение — ${this.d.decideOnSite ? "в админке сайта, с passkey" : `POST /admin/moderation/events/${eventId}/review`}.`,
      });
      alert?.catch((e: unknown) => console.error(`[gateway] CSAM alert ${eventId} failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    const text = input.media ? (MEDIA_REFUSAL_TEXT[category] ?? MEDIA_REFUSAL_TEXT.deny) : (REFUSAL_TEXT[category] ?? REFUSAL_TEXT.deny);
    throw new ModerationError("content_refused", text, { category: category === "external" ? "moderation" : category, case: eventId, ...(input.media ? { input: true } : {}) });
  }

  /** Times of the user's refusals since `since` (the moderation cooldown counts them with blocked jobs). */
  async refusalTimes(userId: string, since: number): Promise<number[]> {
    const rows = await this.d.db.all<{ at: unknown }>(
      `SELECT at FROM moderation_events WHERE user_id = ? AND at > ? AND category IN (${COOLDOWN_CATEGORIES.map(() => "?").join(", ")}) ORDER BY at`,
      [userId, since, ...COOLDOWN_CATEGORIES],
    );
    return rows.map((r) => int(r.at));
  }

  /** A provider's moderation refused a job (at submit) or blocked its result (in the same transaction as the job's settlement). */
  async recordProviderBlock(q: SqlDb, e: { userId: string; jobId: string; provider: string; model: string; source: "provider_submit" | "provider_output" }): Promise<void> {
    await this.insertEvent(q, { userId: e.userId, category: "provider_block", source: e.source, rule: e.provider, model: e.model, provider: e.provider, jobId: e.jobId });
  }

  // ----- the owner's review ---------------------------------------------------------------------

  async list(filter: { status?: string; category?: string; since?: number } = {}): Promise<ModerationEvent[]> {
    const where = ["at >= ?"];
    const args: Array<string | number> = [filter.since ?? 0];
    if (filter.status) {
      where.push("status = ?");
      args.push(filter.status);
    }
    if (filter.category) {
      where.push("category = ?");
      args.push(filter.category);
    }
    const rows = await this.d.db.all<EventRow>(`SELECT * FROM moderation_events WHERE ${where.join(" AND ")} ORDER BY at DESC LIMIT 500`, args);
    return rows.map((r) => toEvent(r, false));
  }

  async get(id: string): Promise<ModerationEvent | null> {
    const r = await this.d.db.get<EventRow>("SELECT * FROM moderation_events WHERE id = ?", [id]);
    return r ? toEvent(r, true) : null;
  }

  /**
   * The owner's decision on a case. `confirmed` and `reported` keep the evidence unless `preserve:
   * false`; `false_positive` releases the hold this case set (unless `releaseHold: false`).
   */
  async review(id: string, input: { status: unknown; note?: unknown; reportRef?: unknown; preserve?: unknown; releaseHold?: unknown }, by: string): Promise<ModerationEvent> {
    if (!REVIEW_STATUSES.includes(input.status as ModerationStatus)) throw new RangeError(`status must be one of ${REVIEW_STATUSES.join(", ")}`);
    const status = input.status as ModerationStatus;
    const cur = await this.get(id);
    if (!cur) throw new RangeError(`case ${id} not found`);
    const preserve = typeof input.preserve === "boolean" ? input.preserve : status === "confirmed" || status === "reported" ? true : cur.preserve;
    const release = typeof input.releaseHold === "boolean" ? input.releaseHold : status === "false_positive";
    await this.d.db.tx(async (q) => {
      await q.run("UPDATE moderation_events SET status = ?, preserve = ?, review_note = COALESCE(?, review_note), report_ref = COALESCE(?, report_ref), reviewed_by = ?, reviewed_at = ? WHERE id = ?", [
        status,
        preserve ? 1 : 0,
        cleanNote(input.note),
        cleanNote(input.reportRef, 200),
        by,
        this.now(),
        id,
      ]);
      if (release) {
        await q.run("UPDATE users SET moderation_hold = NULL, moderation_hold_at = NULL, moderation_hold_event = NULL, updated_at = ? WHERE id = ? AND moderation_hold_event = ?", [this.now(), cur.userId, id]);
      }
    });
    return (await this.get(id))!;
  }

  /**
   * Evidence older than the retention period is erased (the case row stays) — only of a reviewed case
   * the owner did not preserve: an open case, and the case an account is held by, keep it (№312).
   */
  async purge(): Promise<number> {
    const before = this.now() - (this.d.retainDays ?? 90) * 86_400_000;
    const r = await this.d.db.run(
      `UPDATE moderation_events SET prompt = NULL, negative_prompt = NULL, purged_at = ?
        WHERE (prompt IS NOT NULL OR negative_prompt IS NOT NULL) AND preserve = 0 AND status <> 'open' AND at < ?
          AND id NOT IN (SELECT moderation_hold_event FROM users WHERE moderation_hold_event IS NOT NULL)`,
      [this.now(), before],
    );
    return r.changes;
  }
}
