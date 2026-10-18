/**
 * The judge's check of a delivered generation (stream 4, E1.3 `gargona.gen-check/1`) as the gateway's
 * worker runs it — «The worker's protocol (interface for stream 6)» of src/craft/docs/generation-check.md:
 *
 *   step 1  node scripts/craft/check-generation.mjs <our copy> --attempt N --spec <served spec> --job <id>
 *           --state <refund policy, free regenerations> --prompt-file <the prompt in the private folder>
 *           --blind-frames <new folder>
 *           → one JSON line { check, decision, lint, blind? }; for "blind-check" the folder gets the
 *           strip's frames and request.json (the blind judge's Messages API body, frames inside)
 *   step 2  (after "blind-check") the blind judge's answer — the call is the cloud brain's (stream 5) —
 *   step 3  node scripts/craft/check-generation.mjs --decide <step-1 line .json> --state <json>
 *           --blind-answer <answer .json> | --blind-unavailable → { decision, blind, parse }
 *
 * The gateway runs TypeScript directly and does not load the craft module in-process; no rule is copied
 * here. Exit codes: 0 a verdict; 2 bad arguments (our bug); 3 the environment failed (no verdict: settle
 * unmeasured, never a refund); 4 dist/main/craft is not built.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** What the serving model was asked for (servedParams of the job), in the judge's terms. */
export interface GenSpec {
  kind: "video" | "image" | "voice" | "music";
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  aspect?: string | number | null;
  fps?: number | null;
  textInPrompt?: boolean;
}

export interface GenState {
  attempt?: number;
  warned?: string[];
  blind?: Record<string, "confirmed" | "false-positive">;
  freeRegenerationsLeft?: number | null;
  refund?: { threshold: number; metricPrecision: Record<string, number> } | null;
}

export interface BlindStrip {
  frames: Array<{ label: string; t: number }>;
  findings: Array<{ id: string; labels: string[] }>;
  question: string;
}

export type GenAction = "accept" | "blind-check" | "regenerate" | "refund" | "keep-out";

export interface GenDecision {
  action: GenAction;
  refund: { jobId: string | null; code: string; evidence: Record<string, unknown> } | null;
  /**
   * keep-out held back only by the refund policy (a metric code not enabled yet; stream 4's
   * generation.ts): stored as a «shadow» case for a person's review and exported with action "shadow" —
   * never sent, no money moves. Absent in decisions of older judge builds.
   */
  shadowRefund?: { jobId: string | null; code: string; evidence: Record<string, unknown> } | null;
  regenerate: boolean;
  nextAttempt: number | null;
  regenerationOf: string | null;
  intoProject: boolean;
  watermarkPreview: boolean;
  blindCheck: BlindStrip | null;
  defects: Array<{ code: string; gateway: string; kind: string }>;
  reason: string;
}

/** The gen-check document, kept opaque except for what the gateway reads. */
export interface GenCheckDoc {
  schema: "gargona.gen-check/1";
  jobId: string | null;
  attempt: number;
  verdict: "clean" | "defect" | "unchecked";
  defects: Array<{ code: string; gateway: string; kind: string }>;
  report: { id: string };
  [k: string]: unknown;
}

export type NoVerdict = { ok: false; kind: "environment" | "not_built" | "bad_input" | "crash" | "timeout"; reason: string };
export type CheckOutcome =
  | {
      ok: true;
      check: GenCheckDoc;
      decision: GenDecision;
      /** The whole step-1 line (step 3's input). */
      line: Record<string, unknown>;
      /** For "blind-check": the blind judge's Messages API body (request.json), or why it could not be made. */
      blindRequest?: unknown;
      blindError?: string;
    }
  | NoVerdict;
export type DecideOutcome = { ok: true; decision: GenDecision; parse: unknown } | NoVerdict;

export interface GenChecker {
  readonly id: string;
  /**
   * Step 1. `workDir` is the job's private folder (the copy, the frames' folder and the prompt file go
   * there; default: the parent of `framesDir`).
   */
  check(input: { file: string; spec: GenSpec; jobId: string; attempt: number; state: GenState; prompt?: string | null; framesDir: string; workDir?: string }): Promise<CheckOutcome>;
  /** Step 3: `answer` as it came back from the judge (a Messages API response, text or { defect_frames }); null = no answer. */
  decide(input: { line: Record<string, unknown>; state: GenState; answer: unknown }): Promise<DecideOutcome>;
}

const ACTIONS: ReadonlySet<string> = new Set(["accept", "blind-check", "regenerate", "refund", "keep-out"]);

/** The shape the gateway relies on; anything else is a crash (no verdict), never a refund. */
export function validDecision(d: unknown): d is GenDecision {
  const o = d as Partial<GenDecision> | null;
  if (!o || typeof o !== "object" || !ACTIONS.has(o.action as string) || typeof o.reason !== "string" || !Array.isArray(o.defects)) return false;
  if (o.refund !== null && (typeof o.refund !== "object" || typeof o.refund?.code !== "string")) return false;
  if (o.action === "blind-check" && (!o.blindCheck || !Array.isArray(o.blindCheck.frames) || !Array.isArray(o.blindCheck.findings))) return false;
  if ((o.action === "refund" || o.action === "regenerate") && !o.refund) return false;
  if (o.shadowRefund != null && (typeof o.shadowRefund !== "object" || typeof o.shadowRefund.code !== "string")) return false;
  return true;
}

export function validCheck(c: unknown): c is GenCheckDoc {
  const o = c as Partial<GenCheckDoc> | null;
  return !!o && typeof o === "object" && o.schema === "gargona.gen-check/1" && Array.isArray(o.defects) && typeof o.report?.id === "string";
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: string | null;
}

function runNode(node: string, args: string[], o: { timeoutMs: number; maxBytes?: number }): Promise<Run> {
  return new Promise((ok) => {
    const max = o.maxBytes ?? 32 * 1024 * 1024;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const done = (r: Omit<Run, "stdout" | "stderr" | "timedOut">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      ok({ ...r, stdout, stderr, timedOut });
    };
    const child = spawn(node, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, o.timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      if (stdout.length < max) stdout += d;
    });
    child.stderr.on("data", (d: string) => {
      if (stderr.length < 64 * 1024) stderr += d;
    });
    child.on("error", (e) => done({ code: null, spawnError: e.message }));
    child.on("close", (code) => done({ code, spawnError: null }));
  });
}

const lastJson = (text: string): unknown => {
  const line = text.trim().split(/\r?\n/).filter(Boolean).at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return null;
  }
};

function noVerdict(r: Run, what: string): NoVerdict {
  if (r.spawnError) return { ok: false, kind: "crash", reason: `${what} did not start: ${r.spawnError}` };
  if (r.timedOut) return { ok: false, kind: "timeout", reason: `${what} timed out` };
  const err = (lastJson(r.stdout) as { error?: { kind?: string; message?: string } } | null)?.error;
  const first = (s: string) => s.trim().split(/\r?\n/)[0]?.slice(0, 300) ?? "";
  if (r.code === 3) return { ok: false, kind: "environment", reason: `${err?.kind ?? "environment"}: ${err?.message ?? first(r.stderr)}` };
  if (r.code === 4) return { ok: false, kind: "not_built", reason: err?.message ?? "dist/main/craft is not built (npm run build:main)" };
  if (r.code === 2) return { ok: false, kind: "bad_input", reason: first(r.stderr) || "bad arguments" };
  return { ok: false, kind: "crash", reason: `${what} exited with ${r.code}: ${first(r.stderr)}` };
}

export interface CraftCheckerOptions {
  /** scripts/craft/check-generation.mjs of the desktop repository (stream 4). */
  script: string;
  node?: string;
  timeoutMs?: number;
}

export function createCraftChecker(o: CraftCheckerOptions): GenChecker {
  const node = o.node ?? process.execPath;
  const timeoutMs = o.timeoutMs ?? 180_000;
  return {
    id: "craft",
    async check(i) {
      const args = [o.script, i.file, "--attempt", String(i.attempt), "--spec", JSON.stringify(i.spec), "--job", i.jobId, "--state", JSON.stringify(i.state), "--blind-frames", i.framesDir];
      // The prompt goes through a file in the private folder, never argv: no argument-length limit, and
      // whatever it holds (a NUL included) cannot break the process start or pass for an option.
      if (i.prompt) {
        const promptFile = path.join(i.workDir ?? path.dirname(i.framesDir), "prompt.txt");
        fs.writeFileSync(promptFile, i.prompt, { encoding: "utf8", flag: "wx" });
        args.push("--prompt-file", promptFile);
      }
      const r = await runNode(node, args, { timeoutMs });
      if (r.code !== 0 || r.timedOut || r.spawnError) return noVerdict(r, "check-generation");
      const line = lastJson(r.stdout) as { check?: unknown; decision?: unknown; blind?: { requestFile?: unknown; error?: { message?: unknown } } } | null;
      if (!line || !validCheck(line.check) || !validDecision(line.decision)) return { ok: false, kind: "crash", reason: "check-generation answered something other than { check, decision }" };
      const out: CheckOutcome = { ok: true, check: line.check, decision: line.decision, line: line as Record<string, unknown> };
      if (line.decision.action === "blind-check") {
        const file = typeof line.blind?.requestFile === "string" ? line.blind.requestFile : null;
        if (file && path.resolve(path.dirname(file)) === path.resolve(i.framesDir)) {
          try {
            out.blindRequest = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
          } catch (e) {
            out.blindError = `request.json unreadable: ${e instanceof Error ? e.message : String(e)}`;
          }
        } else out.blindError = typeof line.blind?.error?.message === "string" ? line.blind.error.message : "no blind strip was made";
      }
      return out;
    },
    async decide(i) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-gateway-decide-"));
      try {
        const lineFile = path.join(dir, "step1.json");
        fs.writeFileSync(lineFile, JSON.stringify(i.line));
        const args = [o.script, "--decide", lineFile, "--state", JSON.stringify(i.state)];
        if (i.answer === null || i.answer === undefined) args.push("--blind-unavailable");
        else {
          const answerFile = path.join(dir, "answer.json");
          fs.writeFileSync(answerFile, typeof i.answer === "string" ? i.answer : JSON.stringify(i.answer));
          args.push("--blind-answer", answerFile);
        }
        const r = await runNode(node, args, { timeoutMs: 60_000 });
        if (r.code !== 0 || r.timedOut || r.spawnError) return noVerdict(r, "check-generation --decide");
        const out = lastJson(r.stdout) as { decision?: unknown; parse?: unknown } | null;
        if (!out || !validDecision(out.decision)) return { ok: false, kind: "crash", reason: "check-generation --decide answered something other than { decision }" };
        return { ok: true, decision: out.decision, parse: out.parse ?? null };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
