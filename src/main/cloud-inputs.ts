// The media a Cloud head generation takes (refs, first / last frame, keyframes, control passes and masks,
// the shot it continues, a guide video: src/mcp/cloud-tools.ts) must be the project's own (note 03; the
// Brain's rule in brain.ts cloudMediaRefs, cloud/brain policy.ts CHECKED_FIELDS): a media or asset id of
// the open project, or a file whose real path (links resolved) is inside the project's asset folder or
// is one of its media or references. A web address is refused (import it first), and so is a relative
// path or a file outside the project; a network or device path (UNC, "\\?\", "\\.\", a file URL with a
// host) is refused before anything touches the filesystem (no SMB connection to a host a client names). The gateway takes no media yet (it has no upload endpoint until
// sprint 5): a call that passes these checks is still refused with the «not yet» text, but the creator
// and Claude learn the real problem first.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Engine } from "../engine/engine";
import { assetFolder } from "../engine/assets";

export interface CloudMediaField {
  field: string;
  value: string;
}

/** Every media reference of a generate call, with the field it came from. */
export function cloudMediaFields(q: any): CloudMediaField[] {
  const out: CloudMediaField[] = [];
  const add = (field: string, v: unknown) => {
    if (out.length >= 64) return;
    if (typeof v === "string" && v.trim()) out.push({ field, value: v.trim() });
    else if (v !== undefined && v !== null && typeof v !== "string") out.push({ field, value: String(typeof v === "object" ? JSON.stringify(v) : v).slice(0, 200) });
  };
  const list = (v: unknown): any[] => (Array.isArray(v) ? v.slice(0, 32) : v === undefined || v === null ? [] : [v]);
  for (const r of list(q?.refs)) add("refs", r);
  add("first_frame", q?.first_frame);
  add("last_frame", q?.last_frame);
  for (const k of list(q?.keyframes)) add(`keyframes[${Number.isFinite(Number(k?.frame)) ? Number(k.frame) : "?"}]`, k && typeof k === "object" ? k.image : k);
  add("control_video", q?.control_video);
  for (const m of list(q?.control_masks)) add("control_masks", m && typeof m === "object" ? m.mask : m);
  if (q?.chain !== undefined && q?.chain !== null) add("chain.from", typeof q.chain === "object" ? q.chain.from : q.chain);
  add("guide_video", q?.guide_video);
  return out;
}

const real = (p: string): string | null => {
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return null;
  }
};

/** `file` (already real) is inside `dir` (resolved here), not the folder itself. */
function inside(dir: string, file: string): boolean {
  const d = real(dir);
  if (!d) return false;
  const rel = path.relative(d, file);
  return !!rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * A network or device path: UNC ("\\host\share", "//host/share"), the Win32 device and NT namespaces
 * ("\\?\", "\\.\", "\??\"). Looking one up (realpath, stat) would open an SMB connection to whatever host
 * an outside client names (on Windows that can hand out the creator's NTLM credentials), so such a value
 * is refused before the filesystem is touched. A project's own files are on its disks.
 */
const networkOrDevice = (p: string) => /^[\\/]{2}/.test(p) || /^\\\?\?\\/.test(p);

export type CloudMediaCheck = { ok: true; inputs: { field: string; mediaId?: string; path: string }[] } | { ok: false; refusal: string };

/**
 * Checks the media fields of a generate call against the open project. The refusal starts with
 * invalid_params (cloud-head.ts CLOUD_NOT_STARTED: nothing was started, the credits are not spent).
 */
export function checkCloudMedia(engine: Engine, q: any): CloudMediaCheck {
  const fields = cloudMediaFields(q);
  const p = engine.project;
  const inputs: { field: string; mediaId?: string; path: string }[] = [];
  const own = [...p.media.map((m) => m.path), ...(p.references || []).map((r: any) => r?.path)].filter((x): x is string => typeof x === "string" && x.length > 0);
  for (const { field, value } of fields) {
    const shown = value.slice(0, 160);
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
    const drive = /^[a-z]:[\\/]/i.test(value);
    let file: string | null = null;
    const remote = `invalid_params: ${field} is a network or device path (${shown}). Gargona Cloud takes the project's own media there: import the file into the project first (media_import) and pass its media id.`;
    if (scheme && !drive) {
      if (scheme[1].toLowerCase() !== "file")
        return { ok: false, refusal: `invalid_params: ${field} is a web address (${shown}). Gargona Cloud takes the project's own media there: import it first (media_import_url) and pass its media id.` };
      // file://host/share/x is a UNC path on Windows: refused like one, before anything resolves it.
      let host = "";
      try {
        host = new URL(value).hostname;
      } catch {
        return { ok: false, refusal: `invalid_params: ${field} is not a valid file address (${shown}).` };
      }
      if (host && host.toLowerCase() !== "localhost") return { ok: false, refusal: remote };
      try {
        file = fileURLToPath(value);
      } catch {
        return { ok: false, refusal: `invalid_params: ${field} is not a valid file address (${shown}).` };
      }
    } else if (drive || path.isAbsolute(value) || /[\\/]/.test(value)) file = value;
    if (file !== null && (networkOrDevice(file) || networkOrDevice(value))) return { ok: false, refusal: remote };
    if (file === null) {
      const m = p.media.find((x) => x.id === value || x.assetId === value);
      if (!m) return { ok: false, refusal: `invalid_params: ${field} names ${shown}, which is no media or asset id of this project (editor_status lists them).` };
      inputs.push({ field, mediaId: m.id, path: m.path });
      continue;
    }
    if (!path.isAbsolute(file)) return { ok: false, refusal: `invalid_params: ${field} is a relative path (${shown}). Pass the project's media id, or a full path to a file inside the project.` };
    const target = real(file);
    let isFile = false;
    try {
      // the file may be gone between realpath and stat: then it is no file (a refusal, not a crash)
      isFile = !!target && fs.statSync(target).isFile();
    } catch {
      isFile = false;
    }
    if (!target || !isFile) return { ok: false, refusal: `invalid_params: ${field}: ${shown} is not a file.` };
    const ok = inside(assetFolder(p, engine.cacheDir), target) || own.some((f) => {
      const r = real(f);
      return !!r && same(r, target);
    });
    if (!ok) return { ok: false, refusal: `invalid_params: ${field}: ${shown} is outside the project. Gargona Cloud takes only the project's own files (its media, or files in its asset folder): import it first (media_import) and pass its media id.` };
    const m = p.media.find((x) => {
      const r = real(x.path);
      return !!r && same(r, target);
    });
    inputs.push({ field, ...(m ? { mediaId: m.id } : {}), path: target });
  }
  return { ok: true, inputs };
}
