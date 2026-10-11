// How each Settings › Components entry is fetched and set up (components.ts runs them). A recipe works
// only inside its job's folders: it downloads into ctx.tmp, builds the finished component in ctx.stage
// and returns what to record in manifest.json. components.ts then swaps ctx.stage into place with one
// rename, so a failed or cancelled install never leaves a half-installed component behind.
//
// Sources (official distributors only, HTTPS, checksums verified):
//  - FFmpeg: Gyan Doshi's Windows builds, linked from ffmpeg.org (gyan.dev, mirror on GitHub
//    GyanD/codexffmpeg). Version pinned; the archive's SHA-256 is pinned here and must also match the
//    checksum gyan.dev publishes next to it.
//  - uv (Astral, astral-sh/uv GitHub release, pinned + published .sha256) installs CPython 3.12
//    (python-build-standalone, checksums built into uv) and faster-whisper with every dependency from
//    a lock file shipped with Gargona (tools/stt/speech-cpu|cuda.lock.txt): exact versions, each wheel's
//    SHA-256 (uv pip install --require-hashes --no-deps --only-binary :all:). A new PyPI release never
//    reaches customers without a new Gargona build.
//  - Whisper "small" (Systran/faster-whisper-small) and the Uzbek model from huggingface.co, each at a
//    pinned commit (revision).
//  - yt-dlp.exe from a pinned yt-dlp/yt-dlp GitHub release, its SHA-256 pinned here and cross-checked
//    with the release's SHA2-256SUMS (yt-dlp then updates itself weekly, research.ts: its own updater
//    checks the release's SHA2-256SUMS over https).
import fs from "node:fs";
import path from "node:path";
import { ComponentError, cancelled, downloadFile, fetchText, pickChecksum, proxyEnvFor, type ComponentErrorCode } from "./components-net";
import { appRootDir, unpackedPath } from "./product";
import { extractZip, listZip } from "./components-zip";
import type { ComponentId } from "./components";
import { sysExe } from "../shared/sysexe";

export type Stage = "download" | "verify" | "extract" | "setup" | "model";

export interface RunResult {
  code: number;
  /** Tail of stdout + stderr. */
  out: string;
  stdout: string;
}
export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs?: number;
  onLine?: (line: string) => void;
  /** Run a whole command line through the system shell (GARGONA_CLAUDE_INSTALLER_CMD). */
  shell?: boolean;
}

export interface Ctx {
  id: ComponentId;
  /** Becomes the component folder (componentsRoot()/<id>) when the recipe succeeds. */
  stage: string;
  /** That final folder (for paths that must be written before the swap). */
  final: string;
  /** Scratch space of this job (downloads, caches); deleted afterwards. */
  tmp: string;
  root: string;
  signal: AbortSignal;
  sources: Sources;
  report(stage: Stage, progress?: number, bytes?: number, total?: number): void;
  /** A child process that is killed (with its children) on cancel. */
  run(cmd: string, args: string[], o?: RunOptions): Promise<RunResult>;
  /** Python for model downloads (speech-uz uses the speech component's or the system one). */
  python?: string;
  verifiers: Verifiers;
  cuda: boolean;
}

export interface ArchiveRecord {
  url: string;
  sha256: string;
  bytes: number;
}
export interface RecipeResult {
  version: string;
  files: string[];
  archives: ArchiveRecord[];
  extra?: Record<string, unknown>;
  /** Last edits that need the final path (written into ctx.stage just before the swap). */
  beforeCommit?: (final: string) => void;
  /** Check the component at its final path; a failure rolls the swap back. */
  verify?: (final: string) => Promise<void>;
}

export interface Verifiers {
  ffmpeg?: (ffmpeg: string, ffprobe: string, ctx: Ctx) => Promise<string>;
  ytdlp?: (exe: string, ctx: Ctx) => Promise<string>;
  /** Tests: an extra check at the final path (a failure must roll the swap back). */
  final?: (id: ComponentId, final: string) => Promise<void>;
}

export interface Sources {
  ffmpeg: { version: string; file: string; urls: string[]; sha256: string | null; sha256Url: string | null; size: number };
  uv: { version: string; file: string; url: string; sha256: string | null; sha256Url: string | null; size: number };
  /** `pinned`: install exactly this release (tag + SHA-256 of yt-dlp.exe); without it the latest release (tests). */
  ytdlp: { api: string | null; base: string; latest: string; asset: string; sums: string; size: number; pinned?: { tag: string; sha256: string } | null };
  python: string;
  /** Hash-pinned requirement lists (uv pip compile --generate-hashes): without / with the NVIDIA libraries. */
  speechLocks: { cpu: string; cuda: string };
  whisperModel: string;
  /** Commit of the Hugging Face repository to download (null: the current main). */
  whisperRevision: string | null;
  uzModel: string;
  uzRevision: string | null;
  claude: { cmd: string; args: string[] };
}

export const SOURCES: Sources = {
  ffmpeg: {
    version: "8.1.2",
    file: "ffmpeg-8.1.2-essentials_build.zip",
    // Gyan's own GitHub release first (CDN, ~10x faster here than gyan.dev), the same file on gyan.dev second.
    urls: ["https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/ffmpeg-8.1.2-essentials_build.zip", "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.1.2-essentials_build.zip"],
    sha256: "db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec",
    sha256Url: "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.1.2-essentials_build.zip.sha256",
    size: 109_728_040,
  },
  uv: {
    version: "0.12.24",
    file: "uv-x86_64-pc-windows-msvc.zip",
    url: "https://github.com/astral-sh/uv/releases/download/0.12.24/uv-x86_64-pc-windows-msvc.zip",
    sha256: "7c38608c8a18ee137d748a1773053b07ec8f3a30fab49aebaa6f4e4efeceb019",
    sha256Url: "https://github.com/astral-sh/uv/releases/download/0.12.24/uv-x86_64-pc-windows-msvc.zip.sha256",
    size: 15_685_515,
  },
  ytdlp: {
    api: "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
    base: "https://github.com/yt-dlp/yt-dlp/releases/download",
    latest: "https://github.com/yt-dlp/yt-dlp/releases/latest/download",
    asset: "yt-dlp.exe",
    sums: "SHA2-256SUMS",
    size: 17_840_399,
    pinned: { tag: "2026.08.19", sha256: "66674953fe251b89f4d08c5f0e35e0728679bd67ab3d7d05c0562af101dd3e7a" },
  },
  python: "3.12",
  // tools/stt is unpacked next to app.asar (uv reads real files)
  speechLocks: {
    cpu: unpackedPath(path.join(appRootDir(), "tools", "stt", "speech-cpu.lock.txt")),
    cuda: unpackedPath(path.join(appRootDir(), "tools", "stt", "speech-cuda.lock.txt")),
  },
  whisperModel: "small",
  whisperRevision: "536b0662742c02347bc0e980a01041f333bce120",
  uzModel: "yuldashev222/uzbek_stt_v1-ct2",
  uzRevision: "58e65df776e16f2eae01a483266ef05b17e4588d",
  claude: { cmd: sysExe("powershell"), args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"] },
};

/** Licence notes written next to each component (THIRD-PARTY.txt). */
export const THIRD_PARTY: Partial<Record<ComponentId, string>> = {
  ffmpeg: [
    "FFmpeg (https://ffmpeg.org) — Windows build by Gyan Doshi (https://www.gyan.dev/ffmpeg/builds/).",
    "Licence: GNU GPL v3 (this build enables GPL and version-3 components; see LICENSE.txt and README.txt).",
    "Source code: https://ffmpeg.org/download.html (git tag n<version>), https://github.com/FFmpeg/FFmpeg.",
    "Build configuration and the sources of the bundled libraries: README.txt in this folder and https://www.gyan.dev/ffmpeg/builds/.",
    "Downloaded by Gargona from the distributor on the user's request; Gargona runs it as a separate program.",
  ].join("\n"),
  speech: [
    "uv (https://github.com/astral-sh/uv) — MIT or Apache-2.0, Astral Software Inc.",
    "CPython 3.12 (python-build-standalone, https://github.com/astral-sh/python-build-standalone) — Python Software Foundation License and the licences listed in python/*/LICENSE*.",
    "faster-whisper (https://github.com/SYSTRAN/faster-whisper) — MIT; CTranslate2 — MIT; PyAV — BSD; onnxruntime — MIT; huggingface_hub, tokenizers — Apache-2.0.",
    "Whisper small (OpenAI, MIT) converted to CTranslate2 by Systran: https://huggingface.co/Systran/faster-whisper-small.",
    "NVIDIA cuBLAS / cuDNN wheels (only on PCs with an NVIDIA GPU) — NVIDIA software licence (https://docs.nvidia.com/cuda/eula/).",
  ].join("\n"),
  "speech-uz": "Uzbek speech model yuldashev222/uzbek_stt_v1-ct2 (CTranslate2 build of Kotib/uzbek_stt_v1, Whisper medium fine-tuned on Uzbek) — Apache-2.0: https://huggingface.co/yuldashev222/uzbek_stt_v1-ct2",
  ytdlp: "yt-dlp (https://github.com/yt-dlp/yt-dlp) — The Unlicense (public domain); the Windows executable bundles Python and libraries under their own licences (see the project's THIRD_PARTY_LICENSES.txt).",
};

// ---------------------------------------------------------------------------------------------
// shared steps

const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

/** A mirror slower than this after the first 20 s is given up for the next one (the last one is kept). */
export const SLOW_MIRROR = { afterMs: 20_000, minBytesPerSec: 150_000 };

/** Download from the first address that works (mirrors), reporting progress in [p0, p1]. */
async function downloadFirst(ctx: Ctx, urls: string[], dest: string, p0: number, p1: number, sizeHint: number): Promise<ArchiveRecord> {
  let last: any = null;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    if (ctx.signal.aborted) throw cancelled();
    const mine = new AbortController();
    const onAbort = () => mine.abort();
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    const started = Date.now();
    let tooSlow = false;
    const hasNext = i < urls.length - 1;
    try {
      const r = await downloadFile(url, dest, {
        signal: mine.signal,
        maxBytes: sizeHint ? sizeHint * 3 : undefined,
        onProgress: (b, t) => {
          ctx.report("download", p0 + (p1 - p0) * Math.min(1, b / (t || sizeHint || b || 1)), b, t || sizeHint || undefined);
          const ms = Date.now() - started;
          if (hasNext && !tooSlow && ms > SLOW_MIRROR.afterMs && (b / ms) * 1000 < SLOW_MIRROR.minBytesPerSec && (!t || b < t * 0.8)) {
            tooSlow = true;
            mine.abort();
          }
        },
      });
      return { url, sha256: r.sha256, bytes: r.bytes };
    } catch (e: any) {
      if (ctx.signal.aborted) throw cancelled();
      last = tooSlow ? new ComponentError("network", `${new URL(url).host} is too slow`) : e;
      if (e?.code === "cancelled" && !tooSlow) throw cancelled();
    } finally {
      ctx.signal.removeEventListener("abort", onAbort);
    }
  }
  throw last || new ComponentError("network", "no download address worked");
}

/**
 * The expected SHA-256: the pinned one, cross-checked with the published one when it can be read. A
 * published checksum that disagrees with the pin is treated as tampering.
 */
async function expectedHash(ctx: Ctx, pinned: string | null, publishedUrl: string | null, name: string): Promise<string> {
  let published: string | null = null;
  if (publishedUrl) {
    try {
      published = pickChecksum(await fetchText(publishedUrl, { signal: ctx.signal }), name);
    } catch (e: any) {
      if (e?.code === "cancelled") throw e;
      if (!pinned) throw e;
    }
  }
  if (pinned && published && pinned.toLowerCase() !== published) throw new ComponentError("checksum", `the published checksum of ${name} differs from the one Gargona expects`);
  const h = (pinned || published || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(h)) throw new ComponentError("checksum", `no checksum published for ${name}`);
  return h;
}

function checkHash(got: ArchiveRecord, expected: string, name: string) {
  if (got.sha256 !== expected) throw new ComponentError("checksum", `${name} failed its checksum (got ${got.sha256.slice(0, 12)}…, expected ${expected.slice(0, 12)}…); the download was damaged or replaced`);
}

/** Classify a failed tool's output (uv, pip, Python, an installer). */
export function classifyOutput(text: string): ComponentErrorCode {
  if (/no space left|not enough space|os error 112|ENOSPC|disk is full|There is not enough space/i.test(text)) return "disk";
  if (/failed to download|error sending request|dns error|tcp connect|connection (reset|refused|aborted|closed)|timed? ?out|Max retries exceeded|ConnectionError|NameResolution|getaddrinfo|SSLError|certificate|network is unreachable|Could not resolve host|ReadTimeout|HTTP status (5\d\d|429)|503|502|504|Temporary failure|unable to connect|WinError 10060|WinError 10054|WinError 11001/i.test(text)) return "network";
  return "failed";
}

function lastLines(text: string, n = 4) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-n)
    .join(" | ")
    .slice(0, 600);
}

async function runOk(ctx: Ctx, what: string, cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  const r = await ctx.run(cmd, args, o);
  if (ctx.signal.aborted) throw cancelled();
  if (r.code !== 0) throw new ComponentError(classifyOutput(r.out), `${what} failed (exit ${r.code}): ${lastLines(r.out)}`);
  return r;
}

function writeThirdParty(ctx: Ctx, extra = "") {
  const t = THIRD_PARTY[ctx.id];
  if (t) fs.writeFileSync(path.join(ctx.stage, "THIRD-PARTY.txt"), `${t}${extra ? `\n${extra}` : ""}\n`, "utf8");
}

function windowsOnly(what: string) {
  if (process.platform !== "win32") throw new ComponentError("unsupported", `Gargona downloads ${what} on Windows only; install it with your system's package manager`);
}

// ---------------------------------------------------------------------------------------------
// FFmpeg

/** Encoders and filters Gargona's exports, motion renders and analysis use (render-graph, engine presets, motion-host). */
export const FFMPEG_ENCODERS = ["libx264", "aac", "prores_ks", "libvpx-vp9", "png", "gif"];
export const FFMPEG_FILTERS = ["drawtext", "loudnorm", "ebur128", "palettegen", "scdet"];

/** "8.1.2-essentials_build-www.gyan.dev" → "8.1.2"; git builds ("N-121-g1a2b") stay as they are. */
export function shortFfmpegVersion(v: string): string {
  return v.match(/^n?(\d+\.\d+(?:\.\d+)?)/)?.[1] || v;
}

async function verifyFfmpeg(ffmpeg: string, ffprobe: string, ctx: Ctx): Promise<string> {
  const enc = await runOk(ctx, "ffmpeg -encoders", ffmpeg, ["-hide_banner", "-encoders"], { timeoutMs: 120_000 });
  const encoders = new Set<string>();
  for (const l of enc.stdout.split(/\r?\n/)) {
    const m = l.match(/^\s*[VAS][.A-Z]{5}\s+(\S+)/);
    if (m) encoders.add(m[1]);
  }
  const missingEnc = FFMPEG_ENCODERS.filter((e) => !encoders.has(e));
  const fil = await runOk(ctx, "ffmpeg -filters", ffmpeg, ["-hide_banner", "-filters"], { timeoutMs: 60_000 });
  const filters = new Set<string>();
  for (const l of fil.stdout.split(/\r?\n/)) {
    const m = l.match(/^\s*[.A-Z|]{2,3}\s+(\w+)\s/);
    if (m) filters.add(m[1]);
  }
  const missingFil = FFMPEG_FILTERS.filter((f) => !filters.has(f));
  if (missingEnc.length || missingFil.length) throw new ComponentError("failed", `this FFmpeg build lacks ${[...missingEnc, ...missingFil].join(", ")}`);
  const probe = await runOk(ctx, "ffprobe -version", ffprobe, ["-hide_banner", "-version"], { timeoutMs: 60_000 });
  if (!/ffprobe version/i.test(probe.stdout)) throw new ComponentError("failed", "ffprobe did not report a version");
  const v = await runOk(ctx, "ffmpeg -version", ffmpeg, ["-hide_banner", "-version"], { timeoutMs: 60_000 });
  return v.stdout.match(/ffmpeg version (\S+)/)?.[1] || ctx.sources.ffmpeg.version;
}

export async function installFfmpeg(ctx: Ctx): Promise<RecipeResult> {
  windowsOnly("FFmpeg");
  const S = ctx.sources.ffmpeg;
  const zip = path.join(ctx.tmp, S.file);
  const got = await downloadFirst(ctx, S.urls, zip, 0, 0.8, S.size);
  ctx.report("verify", 0.8);
  checkHash(got, await expectedHash(ctx, S.sha256, S.sha256Url, S.file), S.file);
  ctx.report("extract", 0.83);
  const entries = await listZip(zip);
  const want: Record<string, RegExp> = { "bin/ffmpeg.exe": /^[^/]+\/bin\/ffmpeg\.exe$/i, "bin/ffprobe.exe": /^[^/]+\/bin\/ffprobe\.exe$/i, "LICENSE.txt": /^[^/]+\/LICENSE(\.txt)?$/i, "README.txt": /^[^/]+\/README\.txt$/i };
  const items: { entry: (typeof entries)[number]; dest: string }[] = [];
  for (const [rel, re] of Object.entries(want)) {
    const e = entries.find((x) => re.test(x.name));
    if (e) items.push({ entry: e, dest: path.join(ctx.stage, rel) });
    else if (rel.startsWith("bin/")) throw new ComponentError("failed", `the FFmpeg archive has no ${rel}`);
  }
  await extractZip(zip, items, { signal: ctx.signal, onProgress: (b, t) => ctx.report("extract", 0.83 + 0.14 * (b / (t || 1))) });
  fs.rmSync(zip, { force: true });
  ctx.report("setup", 0.97);
  const ffmpeg = path.join(ctx.stage, "bin", "ffmpeg.exe");
  const ffprobe = path.join(ctx.stage, "bin", "ffprobe.exe");
  const build = await (ctx.verifiers.ffmpeg || verifyFfmpeg)(ffmpeg, ffprobe, ctx);
  writeThirdParty(ctx, `Version: ${build}\nArchive: ${got.url}\nSHA-256: ${got.sha256}`);
  return {
    version: shortFfmpegVersion(build),
    files: ["bin/ffmpeg.exe", "bin/ffprobe.exe"],
    archives: [got],
    extra: { build },
    verify: async (final) => {
      if (ctx.verifiers.ffmpeg) return;
      await runOk(ctx, "ffmpeg -version", path.join(final, "bin", "ffmpeg.exe"), ["-hide_banner", "-version"], { timeoutMs: 60_000 });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// yt-dlp

async function verifyYtDlp(exe: string, ctx: Ctx): Promise<string> {
  const r = await runOk(ctx, "yt-dlp --version", exe, ["--version"], { timeoutMs: 180_000, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
  const v = r.stdout.trim().split(/\r?\n/).pop() || "";
  if (!/^\d{4}\.\d{1,2}\.\d{1,2}/.test(v)) throw new ComponentError("failed", `yt-dlp did not report its version (${lastLines(r.out)})`);
  return v;
}

export async function installYtDlp(ctx: Ctx): Promise<RecipeResult> {
  windowsOnly("yt-dlp");
  const S = ctx.sources.ytdlp;
  // One release for both files: the pinned tag, or the tag from the API (a release published between two
  // requests to ".../latest/download/..." would pair a new exe with old checksums).
  let base = S.latest;
  let tag = "latest";
  if (S.pinned) {
    tag = S.pinned.tag;
    base = `${S.base}/${tag}`;
  } else if (S.api) {
    try {
      const j = JSON.parse(await fetchText(S.api, { signal: ctx.signal, headers: { accept: "application/vnd.github+json" } }));
      if (typeof j?.tag_name === "string" && /^[\w.-]+$/.test(j.tag_name)) {
        tag = j.tag_name;
        base = `${S.base}/${tag}`;
      }
    } catch (e: any) {
      if (e?.code === "cancelled") throw e;
      /* API limit or offline: fall back to the latest/download redirect */
    }
  }
  const sums = await fetchText(`${base}/${S.sums}`, { signal: ctx.signal });
  const published = pickChecksum(sums, S.asset);
  if (!published) throw new ComponentError("checksum", `${S.sums} lists no ${S.asset}`);
  if (S.pinned && published !== S.pinned.sha256.toLowerCase()) throw new ComponentError("checksum", `the published checksum of ${S.asset} ${tag} differs from the one Gargona expects`);
  const expected = S.pinned ? S.pinned.sha256.toLowerCase() : published;
  const file = path.join(ctx.tmp, S.asset);
  const got = await downloadFirst(ctx, [`${base}/${S.asset}`], file, 0, 0.9, S.size);
  ctx.report("verify", 0.9);
  checkHash(got, expected, S.asset);
  const exe = path.join(ctx.stage, S.asset);
  fs.renameSync(file, exe);
  ctx.report("setup", 0.93);
  const version = await (ctx.verifiers.ytdlp || verifyYtDlp)(exe, ctx);
  writeThirdParty(ctx, `Version: ${version}\nDownloaded: ${got.url}\nSHA-256: ${got.sha256}\nGargona lets it update itself weekly (yt-dlp -U checks the release's SHA2-256SUMS).`);
  return { version, files: [S.asset], archives: [got], extra: { tag } };
}

// ---------------------------------------------------------------------------------------------
// speech: uv → CPython 3.12 → venv → faster-whisper (+ CUDA libraries) → Whisper "small"

/**
 * Environment for uv and Python: everything inside the job folders, nothing user-level touched. A user's
 * PyPI mirror (UV_INDEX_URL / UV_DEFAULT_INDEX) is kept — the lock's hashes make a mirror unable to change
 * a byte — but never an extra index or an «insecure host».
 */
function toolEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const keepUv = /^UV_(INDEX_URL|DEFAULT_INDEX|NATIVE_TLS|PYTHON_INSTALL_MIRROR|HTTP_TIMEOUT|CONCURRENT_DOWNLOADS)$/;
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    const K = k.toUpperCase();
    if (K.startsWith("UV_") && !keepUv.test(K)) continue;
    if (["VIRTUAL_ENV", "CONDA_PREFIX", "PYTHONHOME", "PYTHONPATH", "PYTHONSTARTUP", "PIP_REQUIRE_VIRTUALENV"].includes(K)) continue;
    if (K === "ELECTRON_RUN_AS_NODE") continue;
    env[k] = v;
  }
  return { ...env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONNOUSERSITE: "1", HF_HUB_DISABLE_TELEMETRY: "1", HF_HUB_DISABLE_SYMLINKS_WARNING: "1", HF_HUB_DISABLE_PROGRESS_BARS: "1", HF_HUB_DISABLE_XET: "1", ...extra };
}

/**
 * Model download with byte progress (the approach of transcribe.py's ensure_model): Python resolves
 * the repository, prints its size, downloads into `cache`; Node counts the bytes that reach the
 * cache's blobs folder. Size names ("small") go through faster-whisper's own download (same files).
 */
const FETCH_MODEL_PY = String.raw`
import fnmatch, json, os, sys
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # noqa: BLE001
    pass
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
name, cache = sys.argv[1], sys.argv[2]
rev = (sys.argv[3] if len(sys.argv) > 3 else "") or None
size_name = "/" not in name
repo, pats = name, None
if size_name:
    from faster_whisper import utils as fwu
    repo = getattr(fwu, "_MODELS", {}).get(name) or ("Systran/faster-whisper-" + name)
    pats = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
print("REPO " + repo, flush=True)
from huggingface_hub import HfApi, snapshot_download
try:
    info = HfApi().model_info(repo, revision=rev, files_metadata=True)
    total = sum((f.size or 0) for f in (info.siblings or []) if not pats or any(fnmatch.fnmatch(f.rfilename, p) for p in pats))
    print("TOTAL %d" % total, flush=True)
except Exception as e:  # noqa: BLE001
    print("NOTOTAL " + str(e).splitlines()[0][:200], flush=True)
# a pinned commit: exactly the files Gargona was tested with, whatever the repository's main is now
p = snapshot_download(repo_id=repo, cache_dir=cache, revision=rev, allow_patterns=pats)
if rev:
    # transcribe.py resolves "main" offline (local_files_only): point it at the pinned snapshot
    refs = os.path.join(cache, "models--" + repo.replace("/", "--"), "refs")
    os.makedirs(refs, exist_ok=True)
    with open(os.path.join(refs, "main"), "w", encoding="ascii") as f:
        f.write(rev)
print("PATH " + p, flush=True)
`;

export const hfFolder = (repo: string) => `models--${repo.replace(/\//g, "--")}`;

async function dirBytes(dir: string): Promise<number> {
  let n = 0;
  try {
    for (const f of await fs.promises.readdir(dir)) {
      try {
        const st = await fs.promises.lstat(path.join(dir, f));
        if (st.isFile()) n += st.size;
      } catch {
        /* being renamed */
      }
    }
  } catch {
    /* not created yet */
  }
  return n;
}

/**
 * Bytes of a model in a Hugging Face cache: blobs (including *.incomplete downloads) plus regular files
 * in snapshots (without symlink support, Windows moves finished blobs there; symlinks are not counted).
 */
async function modelBytes(repoDir: string): Promise<number> {
  let n = await dirBytes(path.join(repoDir, "blobs"));
  try {
    for (const s of await fs.promises.readdir(path.join(repoDir, "snapshots"))) n += await dirBytes(path.join(repoDir, "snapshots", s));
  } catch {
    /* no snapshot yet */
  }
  return n;
}

async function fetchModel(ctx: Ctx, python: string, name: string, cache: string, p0: number, p1: number, env: NodeJS.ProcessEnv, revision: string | null = null): Promise<{ repo: string; path: string; bytes: number }> {
  fs.mkdirSync(cache, { recursive: true });
  let repo = name.includes("/") ? name : "";
  let total = 0;
  let snapshot = "";
  let watching = true;
  const watch = (async () => {
    while (watching && !ctx.signal.aborted) {
      await new Promise((r) => setTimeout(r, 1000));
      if (!repo) continue;
      const bytes = await modelBytes(path.join(cache, hfFolder(repo)));
      if (watching) ctx.report("model", total ? p0 + (p1 - p0) * Math.min(0.995, bytes / total) : undefined, bytes, total || undefined);
    }
  })();
  ctx.report("model", p0, 0, undefined);
  try {
    await runOk(ctx, `model download (${name})`, python, ["-I", "-c", FETCH_MODEL_PY, name, cache, revision || ""], {
      env,
      cwd: ctx.tmp,
      timeoutMs: 3 * 3600_000,
      onLine: (l) => {
        const m = l.match(/^(REPO|TOTAL|PATH) (.+)$/);
        if (!m) return;
        if (m[1] === "REPO") repo = m[2].trim();
        else if (m[1] === "TOTAL") total = Number(m[2]) || 0;
        else snapshot = m[2].trim();
      },
    });
  } finally {
    watching = false;
    await watch;
  }
  if (!snapshot || !fs.existsSync(path.join(snapshot, "model.bin"))) throw new ComponentError("failed", `the model ${name} downloaded without model.bin`);
  const bytes = await modelBytes(path.join(cache, hfFolder(repo)));
  ctx.report("model", p1, bytes, total || bytes);
  return { repo, path: snapshot, bytes };
}

/** Best-effort progress from uv's plain output ("Resolved 31 packages", "Downloaded torch", "Installed 31 packages"). */
function uvProgress(ctx: Ctx, p0: number, p1: number) {
  let resolved = 0;
  let downloaded = 0;
  return (l: string) => {
    const r = l.match(/Resolved (\d+) packages?/i);
    if (r) resolved = Number(r[1]);
    if (/^\s*Downloaded /i.test(l)) downloaded++;
    let f = 0.1;
    if (resolved) f = 0.15 + 0.7 * Math.min(1, downloaded / Math.max(1, Math.min(resolved, 8)));
    if (/^\s*Prepared \d+/i.test(l)) f = 0.9;
    if (/^\s*Installed \d+/i.test(l)) f = 1;
    ctx.report("setup", p0 + (p1 - p0) * f);
  };
}

/** The real CPython folder uv installed (not its minor-version junction). */
function pythonDir(installDir: string): string {
  const names = fs.readdirSync(installDir).filter((n) => /^cpython-\d+\.\d+\.\d+/i.test(n));
  for (const n of names) {
    const p = path.join(installDir, n);
    const st = fs.lstatSync(p);
    if (st.isDirectory() && !st.isSymbolicLink() && fs.existsSync(path.join(p, process.platform === "win32" ? "python.exe" : "bin/python3"))) return p;
  }
  throw new ComponentError("failed", "uv installed no Python");
}

/** Remove uv's links and bookkeeping from the Python folder: links would point into the staging folder after the move. */
function tidyPythonDir(installDir: string, keep: string) {
  for (const n of fs.readdirSync(installDir)) {
    const p = path.join(installDir, n);
    if (p === keep) continue;
    try {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        try {
          fs.rmdirSync(p);
        } catch {
          fs.unlinkSync(p);
        }
      } else fs.rmSync(p, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

export function venvPython(venv: string): string {
  return path.join(venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
}

/** Point a moved venv at its base Python (pyvenv.cfg "home"; uv --relocatable makes the rest relative). */
export function rehomeVenv(venv: string, home: string) {
  const cfg = path.join(venv, "pyvenv.cfg");
  const text = fs.readFileSync(cfg, "utf8");
  fs.writeFileSync(cfg, /^home\s*=.*$/m.test(text) ? text.replace(/^home\s*=.*$/m, () => `home = ${home}`) : `home = ${home}\n${text}`, "utf8");
}

const HEALTH_PY = "import sys, faster_whisper, ctranslate2; print('OK', faster_whisper.__version__, ctranslate2.__version__, sys.version.split()[0])";

export async function installSpeech(ctx: Ctx): Promise<RecipeResult> {
  windowsOnly("the speech engine");
  const S = ctx.sources;
  const cuda = ctx.cuda;
  // 1. uv
  const uvZip = path.join(ctx.tmp, S.uv.file);
  const got = await downloadFirst(ctx, [S.uv.url], uvZip, 0, 0.03, S.uv.size);
  ctx.report("verify", 0.03);
  checkHash(got, await expectedHash(ctx, S.uv.sha256, S.uv.sha256Url, S.uv.file), S.uv.file);
  ctx.report("extract", 0.035);
  const entries = await listZip(uvZip);
  const uvEntry = entries.find((e) => /(^|\/)uv\.exe$/i.test(e.name));
  if (!uvEntry) throw new ComponentError("failed", "the uv archive has no uv.exe");
  const uv = path.join(ctx.stage, "bin", "uv.exe");
  await extractZip(uvZip, [{ entry: uvEntry, dest: uv }], { signal: ctx.signal });
  fs.rmSync(uvZip, { force: true });

  // 2. CPython, venv, packages — caches and Python inside the job folders; no PATH, registry or ~/.local changes.
  const pyInstall = path.join(ctx.stage, "python");
  const proxy = await proxyEnvFor("https://pypi.org/simple/");
  const env = toolEnv({ ...proxy, UV_NO_CONFIG: "1", UV_CACHE_DIR: path.join(ctx.tmp, "uv-cache"), UV_PYTHON_INSTALL_DIR: pyInstall, UV_PYTHON_BIN_DIR: path.join(ctx.tmp, "uv-bin"), UV_TOOL_BIN_DIR: path.join(ctx.tmp, "uv-bin"), UV_NO_MODIFY_PATH: "1" });
  ctx.report("setup", 0.05);
  await runOk(ctx, "Python install", uv, ["python", "install", S.python, "--no-bin", "--no-registry"], { env, cwd: ctx.tmp, timeoutMs: 20 * 60_000, onLine: (l) => /Installed Python/i.test(l) && ctx.report("setup", 0.14) });
  const pyHome = pythonDir(pyInstall);
  tidyPythonDir(pyInstall, pyHome);
  const basePy = path.join(pyHome, "python.exe");
  ctx.report("setup", 0.15);
  const venv = path.join(ctx.stage, "venv");
  await runOk(ctx, "venv", uv, ["venv", venv, "--python", basePy, "--relocatable", "--no-project", "--no-python-downloads"], { env, cwd: ctx.tmp, timeoutMs: 5 * 60_000 });
  const py = venvPython(venv);
  // exactly the tested packages, each wheel checked against its SHA-256 (no resolution on the customer's PC)
  const lock = cuda ? S.speechLocks.cuda : S.speechLocks.cpu;
  if (!fs.existsSync(lock)) throw new ComponentError("failed", `the speech engine's package list is missing (${lock}): reinstall Gargona`);
  const pipEnd = cuda ? 0.7 : 0.45;
  ctx.report("setup", 0.17);
  await runOk(ctx, "pip install", uv, ["pip", "install", "--python", py, "--no-python-downloads", "--require-hashes", "--no-deps", "--only-binary", ":all:", "-r", lock], { env, cwd: ctx.tmp, timeoutMs: 60 * 60_000, onLine: uvProgress(ctx, 0.17, pipEnd) });
  const health = await runOk(ctx, "faster-whisper check", py, ["-I", "-c", HEALTH_PY], { env, cwd: ctx.tmp, timeoutMs: 180_000 });
  const hm = health.stdout.match(/OK (\S+) (\S+) (\S+)/);
  if (!hm) throw new ComponentError("failed", `faster-whisper does not import: ${lastLines(health.out)}`);
  fs.rmSync(path.join(ctx.tmp, "uv-cache"), { recursive: true, force: true });

  // 3. Whisper "small", where transcribe.py looks (GARGONA_STT_MODELS = <speech>/models first).
  const models = path.join(ctx.stage, "models");
  const model = await fetchModel(ctx, py, S.whisperModel, models, pipEnd, 1, env, S.whisperRevision);

  writeThirdParty(ctx, `faster-whisper ${hm[1]}, CTranslate2 ${hm[2]}, Python ${hm[3]}${cuda ? ", CUDA libraries (NVIDIA GPU found)" : ""}`);
  const rel = (p: string) => path.relative(ctx.stage, p).replace(/\\/g, "/");
  const homeName = path.basename(pyHome);
  return {
    version: hm[1],
    files: [rel(py), rel(basePy), rel(uv), rel(path.join(models, hfFolder(model.repo)))],
    archives: [got],
    extra: { python: hm[3], ctranslate2: hm[2], cuda, model: model.repo, modelBytes: model.bytes, uv: S.uv.version },
    beforeCommit: (final) => rehomeVenv(venv, path.join(final, "python", homeName)),
    verify: async (final) => {
      const r = await ctx.run(venvPython(path.join(final, "venv")), ["-I", "-c", HEALTH_PY], { env, cwd: ctx.root, timeoutMs: 180_000 });
      if (r.code !== 0 || !/OK /.test(r.stdout)) throw new ComponentError("failed", `the speech engine does not start after the move: ${lastLines(r.out)}`);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// speech-uz: the Uzbek model (2.9 GB) into its own Hugging Face cache folder

export async function installSpeechUz(ctx: Ctx): Promise<RecipeResult> {
  const python = ctx.python;
  if (!python || !fs.existsSync(python)) throw new ComponentError("failed", "the speech engine is not installed");
  const proxy = await proxyEnvFor("https://huggingface.co/");
  const env = toolEnv(proxy);
  const model = await fetchModel(ctx, python, ctx.sources.uzModel, ctx.stage, 0, 1, env, ctx.sources.uzRevision);
  writeThirdParty(ctx);
  const rev = path.basename(model.path).slice(0, 7);
  return { version: `rev ${rev}`, files: [hfFolder(model.repo)], archives: [], extra: { repo: model.repo, revision: path.basename(model.path), modelBytes: model.bytes } };
}

export { mb };
