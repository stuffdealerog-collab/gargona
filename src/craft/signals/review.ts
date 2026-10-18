/**
 * «Взгляд мастера» v0 on a media file: the deterministic defect signals of stage 0 (plan 18 E1.2):
 * black and frozen frames, flashes, clipping and true peak, loudness jumps, voice level between
 * clips, clicks at cuts, digital silence, black bars, soft upscale, frame-rate judder, cuts against
 * the beat, banding, strobing of fast motion; with a generation spec also the delivered clip against
 * the request (D4) and an empty frame from a provider filter (D5); with a target platform also the frame's
 * format against it (К10 aspect-mismatch). Checks run only where they apply to the material's origin (17 §4.3); a check
 * that fails (a broken stream, a file too long for a pass) is listed in `skipped` with the reason
 * "error" and the rest of the review goes on.
 *
 *   const report = await reviewMedia(file, { origin: "generated", cuts: [3.0] });
 */
import { ReportBuilder } from "../core/review.js";
import type { Origin } from "../core/codes.js";
import { NOTHING_TO_CHECK, type CraftReport } from "../core/report.js";
import type { Hit as CoreHit } from "../core/findings.js";
import { formatHits, isVisualKind, type GenSpec } from "../core/generation.js";
import { aspectMismatch, targetPlatform, type TargetPlatform } from "../core/formats.js";
import { decodeAudio, displayFrame, integratedOf, isEnvironmentFault, isFileFault, loudness, probe, type Tools } from "./media.js";
import { bandingHits, blackBars, blackFrames, cuts as findCuts, emptyFrames, flashes, fpsJudder, frozenFrames, scanDetail, scanVideo, softUpscale, strobing, type Hit } from "./video.js";
import { beats as findBeats, clicksAt, clipStretches, clipping, cutsAgainstBeat, digitalSilence, levelJumps, loudnessJumps, scanClipping, speechIn, T2_MIN_CUTS } from "./audio.js";

export interface MediaReviewOptions extends Tools {
  /** Origin from the decision log; unknown (external file: the "imported" column of 17 §4.3) when left out. */
  origin?: Origin | null;
  /** Cut times the project knows (timeline); detected from the picture when left out. */
  cuts?: number[] | null;
  /** Beat times the project knows (media_beats); detected from the sound when left out. */
  beats?: number[] | null;
  /** Where the voice is (transcript segments, seconds); a speech-band energy test when left out. */
  voice?: Array<[number, number]> | null;
  /**
   * Where the video goes ("shorts", "reels", "tiktok", "youtube"; aliases as core/formats.ts targetPlatform):
   * turns on К10 aspect-mismatch, the frame against the format the platform shows full screen.
   */
  platform?: TargetPlatform | string | null;
  /** What a generation was ordered as (duration, size, fps): turns on D4 and D5 (plan 18 E1.3). */
  spec?: GenSpec | null;
  /**
   * A generation check (checkGeneration): a pass that fails for the environment (a tool missing, killed
   * or too slow, the file gone) fails the whole review instead of being skipped — such a failure must
   * never read as a verdict on the clip.
   */
  strict?: boolean;
  id?: string;
  createdAt?: string;
}

const toCore = (h: Hit): CoreHit => ({ time: h.time, value: h.value, measured: h.measured, confidence: h.confidence, region: (h.extra?.region as CoreHit["region"]) ?? null });
const why = (e: unknown) => String((e as Error)?.message || e).split("\n")[0].slice(0, 200);

/**
 * Throws MediaError when the file cannot be probed: kind "unreadable" (FFprobe ran and found no usable
 * stream: the file's fault) or an environment kind (missing, not-file, empty, access, tool, timeout).
 */
export async function reviewMedia(file: string, o: MediaReviewOptions = {}): Promise<CraftReport> {
  const pr = await probe(file, o);
  const b = new ReportBuilder({ kind: o.spec ? "generation" : "file", path: file, duration: pr.duration, width: pr.video?.width ?? null, height: pr.video?.height ?? null, fps: pr.video?.fps ?? null }, o.origin ?? null, { id: o.id, createdAt: o.createdAt });
  let broken = false;
  /**
   * Runs one stage; on failure its codes are skipped with the reason instead of losing the report. For a
   * generation, data the decoder cannot read (FFprobe could) is a broken delivery: D4.broken-file, once.
   */
  const stage = async (codes: string[], fn: () => Promise<void> | void) => {
    try {
      await fn();
    } catch (e) {
      if (o.signal?.aborted) throw e;
      if (o.strict && isEnvironmentFault(e)) throw e;
      if (o.spec && isFileFault(e) && !broken && b.applies("D4.broken-file")) {
        broken = true;
        b.add("D4.broken-file", [{ time: null, measured: `файл не декодируется: ${why(e)}`, confidence: 0.95 }]);
      }
      for (const c of codes) b.skip(c, "error", why(e));
    }
  };
  let cutTimes = o.cuts ?? null;
  // D5 (an empty picture) is a question for visual generations only: a voice or a music track has no frame to be empty
  const d5 = !!o.spec && o.origin === "generated" && isVisualKind(o.spec.kind);
  if (o.spec) {
    if (b.applies("D4.wrong-format")) {
      b.ran("D4.wrong-format");
      for (const { slug, hit } of formatHits(pr, o.spec)) b.add(`D4.${slug}`, [hit]);
    }
  } else if (o.origin === "generated") b.skip("D4.wrong-format", "no-input", "нет заказа генерации (длительность, размер): сверять не с чем");
  if (pr.video && b.applies("K10.aspect-mismatch")) {
    const platform = targetPlatform(o.platform);
    if (!platform) b.skip("K10.aspect-mismatch", "no-input", o.platform ? `неизвестная площадка «${String(o.platform).slice(0, 40)}»: формат сверять не с чем` : NOTHING_TO_CHECK.platform);
    else {
      const video = pr.video;
      await stage(["K10.aspect-mismatch"], async () => {
        const shown = await displayFrame(file, video, o);
        b.ran("K10.aspect-mismatch");
        const hit = aspectMismatch(shown, platform, pr.duration);
        if (hit) b.add("K10.aspect-mismatch", [hit]);
      });
    }
  }
  if (pr.video) {
    const video = pr.video;
    await stage(["D1.black-frames", "D2.frozen-frames", "D3.flashing", "K10.black-bars", "K10.fps-judder", "M11.strobing", ...(d5 ? ["D5.empty-frame"] : [])], async () => {
      const v = await scanVideo(file, video.fps, o);
      if (!cutTimes) cutTimes = findCuts(v);
      // D5 (an even fill instead of a picture) says it for the whole clip: no black or frozen frames on top.
      // An even fill is the technical defect; a nearly even one (D5.near-empty) goes to the blind judge first.
      const empty = d5 && b.applies("D5.empty-frame") ? emptyFrames(v) : [];
      if (d5) b.add("D5.empty-frame", empty.filter((h) => h.extra?.even !== false).map(toCore));
      const near = empty.filter((h) => h.extra?.even === false);
      if (near.length) b.add("D5.near-empty", near.map(toCore));
      if (empty.length) {
        for (const c of ["D1.black-frames", "D2.frozen-frames", "D3.flashing", "K10.black-bars", "K10.fps-judder", "M11.strobing"]) b.skip(c, "no-input", "картинки нет: ровная заливка (D5)");
        return;
      }
      // black frames inside a flashing stretch are its dark half: D3 says it once
      const flashing = flashes(v);
      const inFlashing = (h: Hit) => flashing.some((x) => h.time[0] >= x.time[0] - 0.05 && h.time[1] <= x.time[1] + 0.1);
      if (b.applies("D1.black-frames")) b.add("D1.black-frames", blackFrames(v).filter((h) => !inFlashing(h)).map(toCore));
      if (b.applies("D2.frozen-frames")) b.add("D2.frozen-frames", frozenFrames(v).map(toCore));
      if (b.applies("D3.flashing")) b.add("D3.flashing", flashing.map(toCore));
      if (b.applies("K10.black-bars")) b.add("K10.black-bars", blackBars(v).map(toCore));
      if (b.applies("K10.fps-judder")) b.add("K10.fps-judder", fpsJudder(v).map(toCore));
      if (b.applies("M11.strobing")) b.add("M11.strobing", strobing(v, video).map(toCore));
    });
    const wantSoft = b.applies("K10.soft-upscale");
    const wantBand = b.applies("M12.banding");
    if (wantSoft || wantBand) {
      await stage([...(wantSoft ? ["K10.soft-upscale"] : []), ...(wantBand ? ["M12.banding"] : [])], async () => {
        const d = await scanDetail(file, video, { ...o, total: pr.duration * video.fps });
        if (wantSoft) b.add("K10.soft-upscale", softUpscale(d, pr.duration).map(toCore));
        if (wantBand) b.add("M12.banding", bandingHits(d, pr.duration).map(toCore));
      });
    }
  } else b.skip("D1.black-frames", "no-input", NOTHING_TO_CHECK.video);
  if (pr.audio) {
    await stage(["Z6.clipping", "Z4.loudness-jump", "Z5.digital-silence", "Z7.click-at-cut", "IS8.level-jump", "T2.cut-off-beat"], async () => {
      const a = await decodeAudio(file, o);
      const l = await loudness(file, o);
      const c = scanClipping(a.samples, a.rate);
      const z6 = clipping(c, l.truePeak, clipStretches(c, a.samples, a.rate));
      if (b.applies("Z6.clipping")) {
        b.add("Z6.clipping", z6.clip.map(toCore));
        b.add("Z6.true-peak", z6.peak.map(toCore));
      }
      if (b.applies("Z5.digital-silence")) b.add("Z5.digital-silence", digitalSilence(a.samples, a.rate).map(toCore));
      const inner = (cutTimes || []).filter((t) => t > 0.2 && t < pr.duration - 0.2);
      // Ис8 first: stretches inside the louder clip of a level jump are its finding, not З4 peaks
      const louder: Array<{ start: number; end: number }> = [];
      if (inner.length) {
        if (b.applies("Z7.click-at-cut")) b.add("Z7.click-at-cut", clicksAt(a.samples, a.rate, inner).map(toCore));
        if (b.applies("IS8.level-jump")) {
          const edges = [0, ...inner, pr.duration];
          const segments: Array<{ start: number; end: number; lufs: number | null }> = [];
          let speech = 0;
          for (let i = 0; i < edges.length - 1; i++) {
            const [s, e] = [edges[i], edges[i + 1]];
            // a clip that mostly does not sound (a tail, a pause) has no voice level to compare
            const fr = l.frames.filter((f) => f.t - 0.4 >= s - 1e-6 && f.t <= e + 1e-6);
            const sounding = fr.filter((f) => f.M > -50).length / Math.max(1, fr.length);
            const voiced = o.voice ? covered(o.voice, s, e) >= 0.3 : speechIn(a.samples, a.rate, s, e).speech;
            if (voiced) speech++;
            segments.push({ start: s, end: e, lufs: sounding >= 0.6 && voiced ? integratedOf(l.frames, s, e) : null });
          }
          if (!speech) b.skip("IS8.level-jump", "no-input", o.voice ? "по расшифровке в клипах нет речи" : "в клипах не слышно речи (проверка по энергии в полосе речи)");
          else {
            const jumps = levelJumps(segments);
            b.add("IS8.level-jump", jumps.map(toCore));
            if (jumps.length) {
              const levels = segments.filter((s) => s.lufs != null);
              const quiet = Math.min(...levels.map((s) => s.lufs!));
              for (const s of levels) if (s.lufs! >= quiet + 4) louder.push(s);
            }
          }
        }
        if (b.applies("T2.cut-off-beat")) {
          const beatTimes = o.beats ?? (() => {
            const bt = findBeats(a.samples, a.rate);
            return bt.period ? bt.times : null;
          })();
          const t2 = beatTimes ? cutsAgainstBeat(inner, beatTimes, pr.video?.fps || 30) : null;
          if (!beatTimes) b.skip("T2.cut-off-beat", "no-input", "нет ровной доли в звуке");
          else if (!t2) b.skip("T2.cut-off-beat", "no-input", `меньше ${T2_MIN_CUTS} склеек на музыке: фазу склеек не оценить`);
          else {
            b.add("T2.cut-off-beat", t2.offBeat.map(toCore));
            b.add("T2.cut-every-beat", t2.everyBeat.map(toCore));
          }
        }
      } else for (const code of ["Z7.click-at-cut", "IS8.level-jump", "T2.cut-off-beat"]) b.skip(code, "no-input", NOTHING_TO_CHECK.cuts);
      if (b.applies("Z4.loudness-jump")) {
        const inLouderClip = (h: Hit) => louder.some((s) => overlap(h.time, [s.start, s.end]) >= 0.5 * (h.time[1] - h.time[0]));
        b.add("Z4.loudness-jump", loudnessJumps(l).filter((h) => !inLouderClip(h)).map(toCore));
      }
    });
  } else b.skip("Z6.clipping", "no-input", NOTHING_TO_CHECK.audio);
  b.skip("N1.caption-on-face", "not-implemented", "детектор лиц (YuNet) — этап 1");
  return b.finish();
}

const overlap = (a: [number, number], b: [number, number]) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
function covered(ranges: Array<[number, number]>, s: number, e: number): number {
  const len = ranges.reduce((sum, r) => sum + overlap(r, [s, e]), 0);
  return e > s ? len / (e - s) : 0;
}
