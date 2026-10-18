/**
 * Report assembly shared by every review (media file, motion map, captions): checks run only where
 * they apply to the material's origin (17 §4.3), the rest go to `skipped` with the reason; findings
 * become gargona.craft-report/1 through makeFinding, then finalizeReport derives gates and scores.
 * Pure TypeScript.
 */
import { appliesTo, codeInfo, type Origin } from "./codes.js";
import { makeFinding, type Hit } from "./findings.js";
import { captionLayers, captionsUnderUi, competingMoves, glassGlow, lookTells, mirroredExits, motionMetrics, overshootBalance, rolesSameTiming, strobingMoves, textOutsideFrame, textUnderUi, titleTooShort, visibleTextLayers, type Platform } from "./motion-signals.js";
import { finalizeReport, newReport, type CraftReport, type Skipped, type Target } from "./report.js";
import { parseCues, uzbekText } from "./text-signals.js";
import type { AnimMap } from "./anim-map.js";

export const SIGNALS_VERSION = "craft-signals/0.2";

export class ReportBuilder {
  readonly report: CraftReport;
  private checked = new Set<string>();
  private n = 0;
  constructor(
    target: Target,
    readonly origin: Origin | null,
    o: { id?: string; createdAt?: string; depth?: CraftReport["depth"]; mode?: CraftReport["mode"] } = {},
  ) {
    this.report = newReport(target, { ...o, mode: o.mode || "defects-only", provenanceKnown: !!origin && origin !== "imported" });
    if (origin) this.report.provenance.shares = { [origin]: 1 };
  }
  /** May this code run on this material? Records why not. */
  applies(code: string): boolean {
    const a = appliesTo(code, this.origin);
    if (a === "no" || a === "on-request") {
      this.skip(code, "provenance", `не применяется к материалу «${this.origin ?? "происхождение неизвестно"}» (17, §4.3)`);
      return false;
    }
    return true;
  }
  /** The check ran (with or without findings). */
  ran(code: string, detector = SIGNALS_VERSION): void {
    const id = code.split(".")[0];
    this.checked.add(id);
    if (!this.report.engine.detectors.some((d) => d.id === code)) this.report.engine.detectors.push({ id: code, version: detector });
  }
  add(code: string, hits: Hit[], detector = SIGNALS_VERSION): void {
    this.ran(code, detector);
    for (const h of hits) {
      const f = makeFinding(`f${++this.n}`, code, h, { origin: this.origin, detector: { id: code, version: detector } });
      if (f) this.report.findings.push(f);
    }
  }
  skip(code: string, reason: Skipped["reason"], note?: string | null): void {
    if (!codeInfo(code)) return;
    if (this.report.skipped.some((s) => s.code === code)) return;
    this.report.skipped.push({ code, reason, note: note ?? null });
  }
  finish(): CraftReport {
    return finalizeReport(this.report, [...this.checked]);
  }
}

/**
 * Motion composition: defects М8 (text cut by the frame) and Н1 (captions under the platform
 * interface); in a full review also the motion metrics by code М1, М2, М3, М10, М14 (rough norms,
 * "minor" at most), М4 (the glass-and-glow look, a question) and М11 (strobing of fast moves).
 * М11 is a defect, but by code it runs in the full review only until the runtime renders a shutter
 * blur (the fix of 17 §5.5): flagging every quick entrance in the default review, with slowing down
 * as the only fix at hand, would teach slow motion everywhere. A rendered file is checked for М11 by
 * its pixels (reviewMedia). Metrics are attached in both modes.
 */
export function reviewAnimMap(map: AnimMap, o: { origin?: Origin; platform?: Platform | null; mode?: CraftReport["mode"]; path?: string; id?: string; createdAt?: string } = {}): CraftReport {
  const b = new ReportBuilder({ kind: "motion", path: o.path ?? null, duration: map.composition.duration, width: map.composition.width, height: map.composition.height, fps: map.composition.fps }, o.origin ?? "motion", o);
  const vertical = map.composition.height > map.composition.width;
  if (!map.frames) b.skip("M8.text-outside-frame", "no-input", "в карте анимаций нет кадров (animMap({ frames }))");
  else if (!visibleTextLayers(map).length) {
    // No text seen is not a pass: text drawn on canvas or in WebGL never reaches the map.
    const note = "карта не видит в кадре ни одного текстового слоя: текст на canvas, в WebGL или в картинке не меряется";
    b.skip("M8.text-outside-frame", "no-input", note);
    if (vertical) b.skip("N1.caption-under-ui", "no-input", note);
  } else {
    if (b.applies("M8.text-outside-frame")) b.add("M8.text-outside-frame", textOutsideFrame(map));
    if (vertical && b.applies("N1.caption-under-ui")) {
      // Captions are the layers marked as such; when none is, any text under the interface counts
      // (it is unreadable whatever its role).
      b.add("N1.caption-under-ui", captionsUnderUi(map, { platform: o.platform }));
      if (!captionLayers(map).length) b.add("N1.text-under-ui", textUnderUi(map, { platform: o.platform }));
    }
  }
  b.skip("N1.caption-on-face", "not-implemented", "детектор лиц (YuNet) — этап 1");
  if (o.mode === "full") {
    if (b.applies("M1.roles-same-speed")) b.add("M1.roles-same-speed", rolesSameTiming(map));
    if (b.applies("M2.mirrored-exit")) b.add("M2.mirrored-exit", mirroredExits(map));
    if (b.applies("M3.competing-moves")) b.add("M3.competing-moves", competingMoves(map));
    if (b.applies("M10.overshoot-everywhere")) {
      const hits = overshootBalance(map);
      b.add("M10.overshoot-everywhere", hits.filter((h) => (h.value ?? 0) > 0.4));
      b.add("M10.no-overshoot", hits.filter((h) => (h.value ?? 1) < 0.05));
    }
    if (map.frames && b.applies("M14.text-too-short")) b.add("M14.text-too-short", titleTooShort(map));
    if (b.applies("M11.strobing")) b.add("M11.strobing", strobingMoves(map));
    if (!map.look) b.skip("M4.glass-glow", "no-input", "в карте нет стиля слоёв (рантайм до версии с look)");
    else if (b.applies("M4.glass-glow")) b.add("M4.glass-glow", glassGlow(map));
  } else b.skip("M11.strobing", "not-implemented", "в рантайме нет размытия по углу затвора: по коду М11 проверяется в полном разборе, по пикселям — в разборе файла");
  const mm = motionMetrics(map);
  const round = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);
  b.report.metrics = [
    { id: "motion.key-moves", dim: "motion", value: mm.keyMoves },
    { id: "motion.overshoot-share", dim: "motion", value: round(mm.overshootShare) },
    { id: "motion.ease-variety", dim: "motion", value: mm.easeVariety },
    { id: "motion.max-simultaneous", dim: "motion", value: mm.maxSimultaneous },
  ];
  const tells = lookTells(map);
  if (tells) b.report.metrics.push({ id: "motion.look-tells", dim: "motion", value: [tells.dark, tells.glow.length, tells.glass.length, tells.blob.length].filter(Boolean).length });
  return b.finish();
}

/** Captions or on-screen text (SRT, WebVTT or plain): Н3. */
export function reviewCues(src: string, o: { language?: string | null; origin?: Origin; path?: string; id?: string; createdAt?: string } = {}): CraftReport {
  const cues = parseCues(src);
  const end = cues.reduce((m, c) => (Number.isFinite(c.end) ? Math.max(m, c.end) : m), 0);
  const b = new ReportBuilder({ kind: "text", path: o.path ?? null, duration: end || null }, o.origin ?? null, o);
  const r = uzbekText(cues, { language: o.language });
  if (b.applies("N3.uz-okina")) b.add("N3.uz-okina", r.okina);
  if (b.applies("N3.mixed-script")) b.add("N3.mixed-script", r.mixed);
  return b.finish();
}
