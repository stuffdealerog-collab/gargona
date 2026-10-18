// «Быстрый» from the interface (E10.1 UI): start a run in the engine (fast.* commands, stream 3) and hand
// the creator's words to the brain with the Fast context the main process reads (projectMode, fast —
// src/main/brain.ts fastBriefOf / fastModeOf, stream 1). The same message serves the creator's own Claude
// and, when there is none, Gargona's cloud brain v0 (the run records brain "cloud"; the cloud client of
// stream 5 picks it up — see the handoff in the sprint report).
import { brainChoice } from "../region";
import type { FastRun, MediaItem, Project } from "../../shared/types";
import { brainSend, brainStop, getBrain } from "../brain";
import { getState, rpc, toast } from "../store";
import { fm } from "./fast.messages";

/** The project is in «Быстрый» (it opens in the Fast view). */
export function isFast(p: Project | null | undefined): boolean {
  return p?.mode === "fast";
}

/** Media a Fast run takes as the creator's files: their footage, photos and sound (not motion graphics). */
export function fastInputs(p: Project): MediaItem[] {
  return p.media.filter((m) => m.kind !== "motion");
}

/** What the brain is told about the run (editor context `fast`, read by the main process). */
export function fastContext(p: Project, extra: { restart?: boolean } = {}): Record<string, unknown> {
  const r: FastRun | undefined = p.fast;
  const files = fastInputs(p).map((m) => m.name);
  return {
    ...(r?.format ? { format: r.format } : {}),
    ...(r?.length ? { length: r.length } : {}),
    ...(r?.language || p.speechLanguage ? { language: r?.language || p.speechLanguage } : {}),
    ...(files.length ? { inputs: files.slice(0, 40) } : {}),
    ...(r?.scenario ? { scenario: r.scenario } : {}),
    drafts: r?.drafts.length ?? 0,
    ...(r?.chosen ? { chosen: r.drafts.find((d) => d.id === r.chosen)?.label } : {}),
    ...(extra.restart ? { restart: true } : {}),
  };
}

/**
 * The brain to use: the creator's brain mode as the main process says it (region.ts brainChoice follows
 * brain.status().mode, so switching back to Claude is heard): "cloud" → the cloud brain, "claude" → the
 * creator's Claude; "auto" → the creator's Claude when the CLI is there, else the cloud brain v0.
 */
export function fastBrain(): "own" | "cloud" {
  if (brainChoice() === "cloud") return "cloud";
  const b = getBrain();
  if (b.mode === "claude") return "own";
  return b.checked && !b.cliPath ? "cloud" : "own";
}

/**
 * Start a Fast run with the creator's words and every file of the project, then ask the brain for the
 * two drafts. `format`: the Home chip ("9:16"…) or a platform word.
 */
export async function startFast(o: { prompt: string; format?: string; length?: number; restart?: boolean }): Promise<boolean> {
  const p = getState().project;
  if (!p) return false;
  const mediaIds = fastInputs(p).map((m) => m.id);
  const prompt = o.prompt.trim();
  if (!prompt && !mediaIds.length) {
    toast(fm.t("fast.start.ph"), "error");
    return false;
  }
  const r = await rpc("fast.start", { prompt, mediaIds, format: o.format, length: o.length, brain: fastBrain(), ...(o.restart ? { restart: true } : {}) });
  if (!r) return false;
  return sendFast(prompt, { restart: o.restart });
}

/** A message of a Fast project: the first one makes the drafts, later ones change them (main brain). */
export async function sendFast(text: string, o: { restart?: boolean } = {}): Promise<boolean> {
  const p = getState().project;
  if (!p) return false;
  const r = await brainSend(text.trim() || fm.t("fast.start.go"), { plan: false, extra: { projectMode: "fast", fast: fastContext(p, o) } });
  return r.ok;
}

/** «Стоп»: the run pauses in the engine and Claude stops its turn. */
export async function stopFast() {
  await rpc("fast.stop", {});
  if (getBrain().running) brainStop();
}

/** «Открыть в Про»: the project becomes a Pro project with the draft on screen; the brain is told once. */
export async function openFastInPro(): Promise<void> {
  const p = getState().project;
  const r = await rpc<{ draft?: string | null; changed: boolean }>("fast.openPro", {});
  if (!r) return;
  const chosen = p?.fast?.chosen ? p.fast.drafts.find((d) => d.id === p.fast!.chosen)?.label : r.draft ?? undefined;
  try {
    await window.gargona.brain.openInPro?.(p?.id || "", chosen || undefined);
  } catch {
    /* an older main process: the editor context's projectMode "pro" tells the brain the same */
  }
  if (r.changed) toast(fm.t("fast.openPro.done", { label: chosen || r.draft || "A" }));
}
