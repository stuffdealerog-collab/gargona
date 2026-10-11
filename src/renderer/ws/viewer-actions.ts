// Viewer actions that reach outside the island: Claude requests about the frame / a note / an ink
// loop, the time parser for the transport field, stage mode and full screen.
// Ids and file paths travel in the hidden context, never in the visible message (DESIGN §4.11).
import type { ReviewNote } from "../../shared/types";
import { brainSend, type ErrorKind } from "../brain";
import { getState, openClaudeTab, toast } from "../store";
import { toggleStage } from "./shell-layout";
import { fmtClock, timeMode } from "./time";
import { vm } from "./viewer.messages";

/** The playhead (or any time) in the user's time mode, for strings Claude and the creator read. */
export function clockNow(sec = getState().playhead): string {
  const s = getState();
  return fmtClock(sec, s.project?.fps || 30, timeMode(s.prefs));
}

type SendResult = { ok: boolean; message?: string; errorKind?: ErrorKind };

/**
 * Send a complete request to Claude (queued while Claude works) and bring the Claude tab forward —
 * the island, or its drawer when the shell keeps it a rail (narrow windows).
 */
export async function sendToClaude(text: string, context: string): Promise<SendResult> {
  const s = getState();
  openClaudeTab("brain");
  return brainSend(text, { context, model: s.prefs.model, effort: s.prefs.effort, autonomy: s.prefs.autonomy });
}

/**
 * A failed request in the creator's words. The brain's own reason is internal English
 * («Already sending.», exception text); the Claude thread already shows it, localized.
 */
export function claudeFailText(r: SendResult): string {
  return r.errorKind === "auth" ? vm.t("claude.auth") : vm.t("claude.off");
}

/** Render the composed frame at `time` (all layers, motion included) for Claude to look at. */
export async function snapshotFrame(time: number, maxWidth = 1280): Promise<{ path: string | null; error?: string }> {
  try {
    const r = await window.gargona.rpc("timeline.look", { time, maxWidth });
    if (r.error) return { path: null, error: r.error };
    return { path: (r.result as { path?: string })?.path || null };
  } catch (e) {
    return { path: null, error: String((e as Error)?.message || e) };
  }
}

const regionText = (r?: { x: number; y: number; w: number; h: number }) =>
  r ? `region x ${r.x.toFixed(3)} y ${r.y.toFixed(3)} w ${r.w.toFixed(3)} h ${r.h.toFixed(3)} (0..1 of the frame)` : "whole frame";

/** «Отправить Claude» for a pinned review note (§5.14): Claude fixes it and replies on the note. */
export async function askClaudeAboutNote(n: ReviewNote): Promise<SendResult> {
  const ctx = [
    `review note id ${n.id}`,
    `note time ${n.time.toFixed(3)} s`,
    regionText(n.region),
    "Look with notes_look, fix it, verify with timeline_look, then notes_resolve with a short reply.",
  ].join("; ");
  return sendToClaude(vm.t("note.prompt.claude", { t: clockNow(n.time), text: n.text }), ctx);
}

/** ⋯ › «Показать кадр Claude»: the rendered frame goes along as an image file. */
export async function showFrameToClaude(): Promise<void> {
  const t = getState().playhead;
  const { path } = await snapshotFrame(t);
  if (!path) {
    toast(vm.t("look.fail"), "error");
    return;
  }
  const r = await sendToClaude(vm.t("look.prompt", { t: clockNow(t) }), `frame image (rendered): ${path}; time ${t.toFixed(3)} s`);
  if (!r.ok) toast(claudeFailText(r), "error");
}

/** Alt+drag ink loop (§5.5 «обведи и скажи»): Claude gets the region and the frame. */
export async function askClaudeAboutRegion(text: string, time: number, region: { x: number; y: number; w: number; h: number }, path: string | null): Promise<SendResult> {
  const ctx = [`ink loop on the frame at ${time.toFixed(3)} s`, regionText(region), path ? `frame image (rendered): ${path}` : ""].filter(Boolean).join("; ");
  return sendToClaude(vm.t("ink.prompt.claude", { t: clockNow(time), text }), ctx);
}

/** The old «N open · fix with Claude» button, now in the ⋯ menu. */
export async function fixNotesWithClaude(): Promise<void> {
  const open = (getState().project?.notes || []).filter((n) => n.status === "open").length;
  const r = await sendToClaude(vm.t("notes.prompt"), `open review notes: ${open}; use notes_list(open), notes_look, fix, timeline_look, notes_resolve with a reply`);
  if (!r.ok) toast(claudeFailText(r), "error");
}

/**
 * Parse a typed time (§3.5): `12,3` · `12.3s` · `0:12` · `1:02:05` · `00:00:12:08` · `+2s` · `-10f`.
 * Returns seconds, or null. Three-part values read as h:mm:ss in Human mode and mm:ss:ff in Pro.
 */
export function parseTime(raw: string, fps: number, current: number, pro: boolean): number | null {
  const s = raw.trim().replace(/−/g, "-").replace(/,/g, ".").replace(/\s+/g, "");
  if (!s) return null;
  const rel = /^([+-])(\d+(?:\.\d+)?)(s|с|f|к|k)?$/i.exec(s);
  if (rel) {
    const v = parseFloat(rel[2]);
    const sec = /^(f|к|k)$/i.test(rel[3] || "") ? v / fps : v;
    return Math.max(0, current + (rel[1] === "-" ? -sec : sec));
  }
  const one = /^(\d+(?:\.\d+)?)(s|с|f|к|k)?$/i.exec(s);
  if (one) {
    const v = parseFloat(one[1]);
    return /^(f|к|k)$/i.test(one[2] || "") ? v / fps : v;
  }
  const parts = s.split(":");
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const n = parts.map(parseFloat);
  if (n.length === 4) return n[0] * 3600 + n[1] * 60 + n[2] + n[3] / fps;
  if (n.length === 3) return pro && !parts[2].includes(".") ? n[0] * 60 + n[1] + n[2] / fps : n[0] * 3600 + n[1] * 60 + n[2];
  return n[0] * 60 + n[1];
}

/** Stage mode belongs to the shell (ws/shell-layout toggleStage → `.app[data-stage-mode]`, F). */
export function toggleStageMode(): void {
  toggleStage();
}

/*
 * Full screen (HUD ⤢, ⋯ › «Во весь экран»). The whole document goes full screen and the shell's stage
 * mode takes the picture: menus, tooltips and the toaster portal to <body>, so an island as the
 * fullscreen element would hide them. Leaving full screen (Esc, the OS) leaves the stage mode it
 * opened; leaving stage mode (Esc chain, F) leaves our full screen.
 */
let fsOwned = false; // this module asked for full screen
let fsStage = false; // …and turned stage mode on for it

export function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
    return;
  }
  const el = document.documentElement;
  if (!el.requestFullscreen) return;
  void el
    .requestFullscreen({ navigationUI: "hide" })
    .then(() => {
      fsOwned = true;
      fsStage = !getState().stageMode;
      if (fsStage) toggleStage(true);
    })
    .catch(() => {});
}

/** `fullscreenchange`: full screen ended → close the stage mode it opened. */
export function onFullscreenChange(): void {
  if (document.fullscreenElement) return;
  if (fsOwned && fsStage && getState().stageMode) toggleStage(false);
  fsOwned = false;
  fsStage = false;
}

/** Stage mode ended while our full screen is on → leave full screen too. */
export function onStageModeOff(): void {
  if (!fsOwned || !document.fullscreenElement) return;
  fsStage = false;
  void document.exitFullscreen().catch(() => {});
}
