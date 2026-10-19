/**
 * Uploads for job inputs (contract A4; sprint 5a part 2): image-to-video, edit, reference and
 * first/last-frame models take media the user uploaded first.
 *
 *   POST /v1/uploads   the raw file (Content-Type, X-Content-Sha256) → { uploadId, mime, bytes, expiresAt }
 *                      the type comes from the magic bytes (sniff.ts), the header must agree; caps 20 / 50 /
 *                      200 MB; a Content-Length over the cap, a wrong type or a digest mismatch is a 400 before
 *                      anything is kept (the bytes stream into a temporary file that is removed on refusal);
 *                      the input screen (hash list, media moderator) runs before the file is kept; the same
 *                      file of the same user is the same upload (its life is renewed); uploads are free
 *   a job              lookup (the owner's own upload — anyone else's is 404 —, alive, of the param's kind,
 *                      small enough to travel inline on the owner's gateway) → screen (the hash list again: it
 *                      may have grown; the moderator only if it has not seen the file) → addresses, all before
 *                      the credits are held; the job row keeps the ids, never an address
 *   providers          the server: GET /v1/uploads/:id/:sig, an HMAC-signed link of ≤ 1 h on the public origin
 *                      (no bearer token: the signature is the authority); the owner-local gateway listens on
 *                      loopback, so a file ≤ 5 MB travels as a data URI (≤ 20 MB of files per job) and a
 *                      larger one is refused (input_too_large_local, before any hold)
 *   uploads.sweep      hourly: rows and files past their 24 h, temporary files of interrupted uploads
 *
 * The signature is computed per submit and never stored or logged: it lives in the provider request only
 * (provider texts are cut with redactMedia).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { UploadConfig } from "../config.ts";
import { JobError, UPLOAD_ID, type JobUploads, type UploadRef } from "../jobs/service.ts";
import { ModerationError, type ModerationService } from "../moderation/service.ts";
import type { JobParams } from "../providers/types.ts";
import { int, isUniqueViolation, type SqlDb } from "../storage/db.ts";
import { normalizeMime, sniffMime, SNIFF_BYTES, UPLOAD_CAPS, UPLOAD_TYPES, type UploadKind } from "./sniff.ts";

/** An upload lives this long (contract A4). */
export const UPLOAD_TTL_MS = 24 * 60 * 60_000;
/** A provider's signed link lives at most this long. */
export const SIGNED_URL_TTL_MS = 60 * 60_000;
/** The largest file that travels inside a request (a data URI) from the owner-local gateway. */
export const INLINE_MAX_BYTES = 5 * 1024 * 1024;
/** The most bytes of all of one job's files inside its request (16 × 5 MB would be ~107 MB of base64 per submit). */
export const INLINE_TOTAL_MAX_BYTES = 20 * 1024 * 1024;
/** A temporary file of an interrupted upload (or a file without a row) older than this is removed by the sweep. */
const STRAY_MAX_AGE_MS = 60 * 60_000;
/** Live uploads one user may hold at once (a soft cap: a disk is not filled by one account). */
export const UPLOAD_QUOTA = { bytes: 2 * 1024 * 1024 * 1024, files: 200 } as const;
const SHA256 = /^[0-9a-f]{64}$/;
const TMP = ".tmp";

export type UploadErrorCode = "invalid_upload" | "uploads_unavailable" | "not_found" | "forbidden" | "link_expired" | "upload_quota";

/** POST /v1/uploads and the signed link: 400 invalid_upload (with `reason`), 403, 404, 503. */
export class UploadError extends Error {
  readonly code: UploadErrorCode;
  readonly status: 400 | 403 | 404 | 429 | 503;
  readonly details: Record<string, unknown>;
  constructor(code: UploadErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = code === "invalid_upload" ? 400 : code === "uploads_unavailable" ? 503 : code === "not_found" ? 404 : code === "upload_quota" ? 429 : 403;
    this.details = details;
  }
}

export type InvalidUploadReason = "type" | "magic" | "too_large" | "empty" | "sha_required" | "sha_mismatch";
const invalid = (reason: InvalidUploadReason, message: string, extra: Record<string, unknown> = {}) => new UploadError("invalid_upload", message, { reason, ...extra });

/** What the caller sees of an upload (contract A4). */
export interface UploadView {
  uploadId: string;
  mime: string;
  bytes: number;
  expiresAt: number;
}

interface UploadRow {
  id: string;
  user_id: string;
  sha256: string;
  mime: string;
  bytes: unknown;
  screened_by: string | null;
  created_at: unknown;
  expires_at: unknown;
}

const view = (r: UploadRow): UploadView => ({ uploadId: r.id, mime: r.mime, bytes: int(r.bytes), expiresAt: int(r.expires_at) });

/** The kind each upload param takes. */
const PARAM_KIND: Readonly<Record<string, UploadKind>> = { imageUpload: "image", endImageUpload: "image", refUploads: "image", audioUpload: "audio", videoUpload: "video" };

/** Every upload a job names, with its param (refUploads once per id). */
export function uploadEntries(p: JobParams): Array<{ param: string; id: string }> {
  const out: Array<{ param: string; id: string }> = [];
  for (const k of ["imageUpload", "endImageUpload", "audioUpload", "videoUpload"] as const) if (p[k] !== undefined) out.push({ param: k, id: p[k] });
  for (const id of p.refUploads ?? []) out.push({ param: "refUploads", id });
  return out;
}

export interface UploadServiceDeps {
  db: SqlDb;
  config: UploadConfig;
  /** The account hold and the input screen (hash list, media moderator). */
  moderation: ModerationService | null;
  now?: () => number;
}

export class UploadService implements JobUploads {
  private readonly d: UploadServiceDeps;
  private readonly now: () => number;
  private readonly dir: string;
  private readonly key: Buffer | null;

  constructor(deps: UploadServiceDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
    this.dir = deps.config.dir;
    this.key = deps.config.delivery === "signed" ? Buffer.from(deps.config.signingKey, "utf8") : null;
    fs.mkdirSync(path.join(this.dir, TMP), { recursive: true });
  }

  get delivery(): UploadConfig["delivery"] {
    return this.d.config.delivery;
  }

  private file(id: string): string {
    if (!UPLOAD_ID.test(id)) throw new Error(`not an upload id: ${id}`);
    return path.join(this.dir, id);
  }

  private async unlink(file: string): Promise<void> {
    await fs.promises.rm(file, { force: true }).catch(() => undefined);
  }

  // ----- POST /v1/uploads ---------------------------------------------------------------------

  /**
   * Take one file. Refusals (400 invalid_upload, 422 content_refused, 403 account_on_hold) keep nothing:
   * the temporary file is removed and no row is written. `created: false`: the user had this file already.
   */
  async put(input: { userId: string; contentType: string | null | undefined; sha256: string | null | undefined; contentLength: number | null; body: ReadableStream<Uint8Array> | null }): Promise<{ upload: UploadView; created: boolean }> {
    await this.d.moderation?.assertNotHeld(input.userId);
    const mime = normalizeMime(input.contentType);
    if (!mime) throw invalid("type", `Content-Type must be one of ${Object.keys(UPLOAD_TYPES).join(", ")}`);
    const kind = UPLOAD_TYPES[mime].kind;
    const cap = UPLOAD_CAPS[kind];
    const sha = (input.sha256 ?? "").trim().toLowerCase();
    if (!SHA256.test(sha)) throw invalid("sha_required", "X-Content-Sha256 (the file's SHA-256 as 64 hex digits) is required");
    if (input.contentLength !== null && input.contentLength > cap) throw invalid("too_large", `${kind} uploads are at most ${cap / 1024 / 1024} MB`, { maxBytes: cap });
    if (!input.body) throw invalid("empty", "the request has no file");
    if (input.contentLength !== null) await this.checkQuota(input.userId, input.contentLength);
    const got = await this.receive(input.body, mime, cap);
    try {
      if (got.sha256 !== sha) throw invalid("sha_mismatch", "the file's SHA-256 is not the one in X-Content-Sha256 (a broken transfer?)");
      const now = this.now();
      const live = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE user_id = ? AND sha256 = ? AND expires_at > ?", [input.userId, sha, now]);
      // A file the user has already costs no room; a new one must fit (before a paid media moderator is asked).
      if (!live) await this.checkQuota(input.userId, got.bytes);
      let screenedBy: string | null;
      try {
        ({ screenedBy } = await this.screenFile({ userId: input.userId, sha256: sha, mime, bytes: got.bytes, read: () => fs.promises.readFile(got.file), kind, model: null, screenedBy: live?.screened_by ?? null }));
      } catch (e) {
        // A file the screen refuses now is not kept under an older upload either.
        if (live && e instanceof ModerationError && e.code === "content_refused") await this.drop(live.id);
        throw e;
      }
      if (live) {
        const renewed = await this.renew(live.id, screenedBy);
        if (renewed) return { upload: renewed, created: false };
      }
      // An expired row of the same file (not swept yet) gives way to the new upload.
      const stale = await this.d.db.get<{ id: string }>("SELECT id FROM uploads WHERE user_id = ? AND sha256 = ? AND expires_at <= ?", [input.userId, sha, now]);
      if (stale) await this.drop(stale.id);
      const id = `upl_${randomBytes(18).toString("base64url")}`;
      await fs.promises.rename(got.file, this.file(id));
      try {
        await this.d.db.run("INSERT INTO uploads (id, user_id, sha256, mime, bytes, screened_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
          id,
          input.userId,
          sha,
          mime,
          got.bytes,
          screenedBy,
          now,
          now + UPLOAD_TTL_MS,
        ]);
      } catch (e) {
        await this.unlink(this.file(id));
        if (!isUniqueViolation(e)) throw e;
        // The same file of the same user arrived twice at once: one upload.
        const winner = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE user_id = ? AND sha256 = ?", [input.userId, sha]);
        if (!winner) throw e;
        return { upload: view(winner), created: false };
      }
      return { upload: { uploadId: id, mime, bytes: got.bytes, expiresAt: now + UPLOAD_TTL_MS }, created: true };
    } finally {
      await this.unlink(got.file);
    }
  }

  /** 429 upload_quota when one more file of `bytes` would not fit the user's live uploads. */
  private async checkQuota(userId: string, bytes: number): Promise<void> {
    const r = await this.d.db.get<{ n: unknown; total: unknown }>("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS total FROM uploads WHERE user_id = ? AND expires_at > ?", [userId, this.now()]);
    const files = int(r?.n);
    const total = int(r?.total);
    if (files + 1 > UPLOAD_QUOTA.files || total + bytes > UPLOAD_QUOTA.bytes) {
      throw new UploadError("upload_quota", `at most ${UPLOAD_QUOTA.files} files and ${UPLOAD_QUOTA.bytes / 1024 / 1024 / 1024} GB of uploads at once (they expire after 24 hours)`, { files, bytes: total, maxFiles: UPLOAD_QUOTA.files, maxBytes: UPLOAD_QUOTA.bytes });
    }
  }

  /** Renew an upload's life (the same file again); null when the sweep took it meanwhile. */
  private async renew(id: string, screenedBy: string | null): Promise<UploadView | null> {
    const r = await this.d.db.run("UPDATE uploads SET expires_at = ?, screened_by = COALESCE(?, screened_by) WHERE id = ? AND expires_at > ?", [this.now() + UPLOAD_TTL_MS, screenedBy, id, this.now()]);
    if (r.changes !== 1) return null;
    const row = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE id = ?", [id]);
    return row ? view(row) : null;
  }

  /**
   * Stream the body into a temporary file: the first bytes decide the type before anything is written;
   * past the cap the transfer is stopped and the file removed.
   */
  private async receive(body: ReadableStream<Uint8Array>, mime: string, cap: number): Promise<{ file: string; bytes: number; sha256: string }> {
    const reader = body.getReader();
    const hash = createHash("sha256");
    const head: Uint8Array[] = [];
    let headBytes = 0;
    let done = false;
    while (headBytes < SNIFF_BYTES) {
      const r = await reader.read();
      if (r.done) {
        done = true;
        break;
      }
      if (r.value?.length) {
        head.push(r.value);
        headBytes += r.value.length;
      }
    }
    const first = Buffer.concat(head);
    if (!first.length) throw invalid("empty", "the file is empty");
    if (sniffMime(first) !== mime) {
      await reader.cancel().catch(() => undefined);
      throw invalid("magic", `the file is not ${mime} (its first bytes say ${sniffMime(first) ?? "something else"})`, { detected: sniffMime(first) });
    }
    if (first.length > cap) {
      await reader.cancel().catch(() => undefined);
      throw invalid("too_large", `the file is larger than ${cap / 1024 / 1024} MB`, { maxBytes: cap });
    }
    const file = path.join(this.dir, TMP, `${randomBytes(12).toString("hex")}.part`);
    const fh = await fs.promises.open(file, "wx");
    let bytes = 0;
    try {
      const write = async (chunk: Uint8Array) => {
        bytes += chunk.length;
        if (bytes > cap) throw invalid("too_large", `the file is larger than ${cap / 1024 / 1024} MB`, { maxBytes: cap });
        hash.update(chunk);
        await fh.write(chunk);
      };
      await write(first);
      while (!done) {
        const r = await reader.read();
        if (r.done) break;
        if (r.value?.length) await write(r.value);
      }
      await fh.close();
      return { file, bytes, sha256: hash.digest("hex") };
    } catch (e) {
      await reader.cancel().catch(() => undefined);
      await fh.close().catch(() => undefined);
      await this.unlink(file);
      throw e;
    }
  }

  /** The upload of this user (GET /v1/uploads/:id); anyone else's, or an expired one, is null (404). */
  async view(userId: string, id: string): Promise<UploadView | null> {
    if (!UPLOAD_ID.test(id)) return null;
    const row = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE id = ? AND user_id = ? AND expires_at > ?", [id, userId, this.now()]);
    return row ? view(row) : null;
  }

  /** Remove an upload (row and file). */
  private async drop(id: string): Promise<void> {
    await this.d.db.run("DELETE FROM uploads WHERE id = ?", [id]);
    await this.unlink(this.file(id));
  }

  // ----- a job's inputs (JobUploads) -----------------------------------------------------------

  /**
   * Every upload the params name: the caller's own (anyone else's is 404 upload_not_found, the same as
   * none), not expired (410 upload_expired), of the kind the param takes, and on the owner's gateway small
   * enough to travel inline: each ≤ 5 MB, all of them ≤ 20 MB (413 input_too_large_local). Before anything
   * of the job is held.
   */
  async lookup(userId: string, params: JobParams): Promise<UploadRef[]> {
    return this.lookupEntries(
      userId,
      uploadEntries(params).map((e) => ({ ...e, kind: PARAM_KIND[e.param] })),
    );
  }

  /** The same checks for named entries (fal.any's file fields, owner-local): `kind` null takes any upload kind. */
  async lookupEntries(userId: string, entries: Array<{ param: string; id: string; kind: UploadKind | null }>): Promise<UploadRef[]> {
    const refs: UploadRef[] = [];
    const now = this.now();
    const counted = new Set<string>();
    let inlineTotal = 0;
    for (const { param, id, kind: want } of entries) {
      if (!UPLOAD_ID.test(id)) throw new JobError("invalid_params", `${param} must be an upload id (upl_…) from POST /v1/uploads`, { field: param });
      const row = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE id = ?", [id]);
      if (!row || row.user_id !== userId) throw new JobError("upload_not_found", `${param}: no upload ${id} (upload the file with POST /v1/uploads)`, { field: param, uploadId: id });
      if (int(row.expires_at) <= now || !fs.existsSync(this.file(id))) {
        throw new JobError("upload_expired", `${param}: upload ${id} has expired (uploads live 24 hours): upload the file again`, { field: param, uploadId: id, expiresAt: int(row.expires_at) });
      }
      const kind = UPLOAD_TYPES[row.mime]?.kind;
      if (!kind || (want !== null && kind !== want)) throw new JobError("invalid_params", `${param} takes an ${want ?? "image, audio or video"} upload; ${id} is ${row.mime}`, { field: param, uploadId: id });
      const bytes = int(row.bytes);
      if (this.d.config.delivery === "inline" && bytes > INLINE_MAX_BYTES) {
        throw new JobError("input_too_large_local", `${param}: the owner's local gateway sends files of up to ${INLINE_MAX_BYTES / 1024 / 1024} MB inside the request (this one is ${(bytes / 1024 / 1024).toFixed(1)} MB); nothing was started`, {
          field: param,
          uploadId: id,
          bytes,
          maxBytes: INLINE_MAX_BYTES,
        });
      }
      // All of the job's files travel in one request: their sum is capped too (the same upload counts once).
      if (this.d.config.delivery === "inline" && !counted.has(id)) {
        counted.add(id);
        inlineTotal += bytes;
        if (inlineTotal > INLINE_TOTAL_MAX_BYTES) {
          throw new JobError(
            "input_too_large_local",
            `${param}: the owner's local gateway sends up to ${INLINE_TOTAL_MAX_BYTES / 1024 / 1024} MB of files inside one request (this job's come to ${(inlineTotal / 1024 / 1024).toFixed(1)} MB with ${id}); nothing was started`,
            { field: param, uploadId: id, totalBytes: inlineTotal, maxTotalBytes: INLINE_TOTAL_MAX_BYTES },
          );
        }
      }
      refs.push({ param, id, mime: row.mime, bytes, sha256: row.sha256, screenedBy: row.screened_by });
    }
    return refs;
  }

  /** The input screen of a job's uploads (the hash list may have grown since the upload): a hit drops the upload. */
  async screen(userId: string, refs: UploadRef[], ctx: { model: string; kind: string }): Promise<void> {
    const seen = new Set<string>();
    for (const ref of refs) {
      if (seen.has(ref.id)) continue;
      seen.add(ref.id);
      let screenedBy: string | null;
      try {
        ({ screenedBy } = await this.screenFile({
          userId,
          sha256: ref.sha256,
          mime: ref.mime,
          bytes: ref.bytes,
          read: () => fs.promises.readFile(this.file(ref.id)),
          kind: UPLOAD_TYPES[ref.mime]?.kind ?? "image",
          model: ctx.model,
          screenedBy: ref.screenedBy,
        }));
      } catch (e) {
        if (e instanceof ModerationError && e.code === "content_refused") await this.drop(ref.id);
        throw e;
      }
      if (screenedBy && screenedBy !== ref.screenedBy) await this.d.db.run("UPDATE uploads SET screened_by = ? WHERE id = ?", [screenedBy, ref.id]);
    }
  }

  private async screenFile(input: Parameters<ModerationService["screenMedia"]>[0]): Promise<{ screenedBy: string | null }> {
    return this.d.moderation ? this.d.moderation.screenMedia(input) : { screenedBy: null };
  }

  /** What the provider reads, per upload id: a signed link of ≤ 1 h (the server) or a data URI (the owner's gateway). */
  async addresses(refs: UploadRef[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const ref of refs) {
      if (out.has(ref.id)) continue;
      if (this.d.config.delivery === "signed") {
        out.set(ref.id, `${this.d.config.publicUrl}/v1/uploads/${ref.id}/${this.sign(ref.id, this.now() + SIGNED_URL_TTL_MS)}`);
      } else {
        const data = await fs.promises.readFile(this.file(ref.id));
        out.set(ref.id, `data:${ref.mime};base64,${data.toString("base64")}`);
      }
    }
    return out;
  }

  // ----- the provider's signed link -----------------------------------------------------------

  private mac(id: string, expSec: number): Buffer {
    return createHmac("sha256", this.key!).update(`gargona-upload:${id}:${expSec}`).digest();
  }

  /** "<expiry, unix seconds>.<HMAC-SHA256, base64url>" for one upload. */
  sign(id: string, expiresAtMs: number): string {
    if (!this.key) throw new Error("uploads are inline on this gateway: no signed links");
    const exp = Math.floor(expiresAtMs / 1000);
    return `${exp}.${this.mac(id, exp).toString("base64url")}`;
  }

  /**
   * GET /v1/uploads/:id/:sig: a tampered or foreign signature is 403 forbidden, an old one 403
   * link_expired, an upload that is gone 404; otherwise the file.
   */
  async open(id: string, sig: string): Promise<{ body: ReadableStream<Uint8Array>; mime: string; bytes: number }> {
    if (!this.key) throw new UploadError("not_found", "no such link");
    const m = /^([0-9]{1,12})\.([A-Za-z0-9_-]{43})$/.exec(sig);
    if (!UPLOAD_ID.test(id) || !m) throw new UploadError("forbidden", "bad link");
    const exp = Number(m[1]);
    // Compared as the canonical text: base64url's last character carries 2 unused bits, so decoding first
    // would let a changed character pass.
    const given = Buffer.from(m[2], "utf8");
    const want = Buffer.from(this.mac(id, exp).toString("base64url"), "utf8");
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new UploadError("forbidden", "bad link");
    const now = this.now();
    if (exp * 1000 < now) throw new UploadError("link_expired", "this link has expired");
    if (exp * 1000 > now + SIGNED_URL_TTL_MS + 60_000) throw new UploadError("forbidden", "bad link");
    const row = await this.d.db.get<UploadRow>("SELECT * FROM uploads WHERE id = ? AND expires_at > ?", [id, now]);
    if (!row) throw new UploadError("not_found", "the upload is gone");
    const file = this.file(id);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      throw new UploadError("not_found", "the upload is gone");
    }
    return { body: Readable.toWeb(fs.createReadStream(file)) as ReadableStream<Uint8Array>, mime: row.mime, bytes: stat.size };
  }

  // ----- the sweep ----------------------------------------------------------------------------

  /** Rows and files past their life; temporary files and files without a row older than an hour. */
  async sweep(): Promise<{ removed: number; stray: number }> {
    const now = this.now();
    let removed = 0;
    const due = await this.d.db.all<{ id: string }>("SELECT id FROM uploads WHERE expires_at <= ? ORDER BY expires_at LIMIT 5000", [now]);
    for (const { id } of due) {
      // Re-checked in the delete: the same file uploaded again meanwhile renewed the row.
      const r = await this.d.db.run("DELETE FROM uploads WHERE id = ? AND expires_at <= ?", [id, now]);
      if (r.changes === 1) {
        await this.unlink(this.file(id));
        removed++;
      }
    }
    let stray = 0;
    // File times are the machine's clock, not the gateway's (tests move that one).
    const old = (file: string) => {
      try {
        return Date.now() - fs.statSync(file).mtimeMs > STRAY_MAX_AGE_MS;
      } catch {
        return false;
      }
    };
    for (const name of fs.readdirSync(path.join(this.dir, TMP))) {
      const file = path.join(this.dir, TMP, name);
      if (old(file)) {
        await this.unlink(file);
        stray++;
      }
    }
    for (const name of fs.readdirSync(this.dir)) {
      if (!UPLOAD_ID.test(name)) continue;
      const file = path.join(this.dir, name);
      if (!old(file)) continue;
      if (await this.d.db.get("SELECT id FROM uploads WHERE id = ?", [name])) continue;
      await this.unlink(file);
      stray++;
    }
    return { removed, stray };
  }
}
