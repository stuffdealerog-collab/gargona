/**
 * «Взгляд мастера» v0 on a media file: the deterministic defect signals of stage 0 (plan 18 E1.2):
 * black and frozen frames, flashes, clipping and true peak, loudness jumps, voice level between
 * clips, clicks at cuts, digital silence, black bars, soft upscale, frame-rate judder, cuts against
 * the beat, banding. Checks run only where they apply to the material's origin (17 §4.3); a check
 * that fails (a broken stream, a file too long for a pass) is listed in `skipped` with the reason
 * "error" and the rest of the review goes on.
 *
 *   const report = await reviewMedia(file, { origin: "generated", cuts: [3.0] });
 */
import { ReportBuilder } from "../core/review.js";
import type { Origin } from "../core/codes.js";
import type { CraftReport } from "../core/report.js";
import type { Hit as CoreHit } from "../core/findings.js";
import { decodeAudio, integratedOf, loudness, probe, type Tools } from "./media.js";
import { bandingHits, blackBars, blackFrames, cuts as findCuts, flashes, fpsJudder, frozenFrames, scanDetail, scanVideo, softUpscale, type Hit } from "./video.js";
import { beats as findBeats, clicksAt, clipping, cutsAgainstBeat, digitalSilence, levelJumps, loudnessJumps, scanClipping, speechIn, T2_MIN_CUTS } from "./audio.js";

export interface MediaReviewOptions extends Tools {
  /** Origin from the decision log; unknown (external file: the "imported" column of 17 §4.3) when left out. */
  origin?: Origin | null;
  /** Cut times the project knows (timeline); detected from the picture when left out. */
  cuts?: number[] | null;
  /** Beat times the project knows (media_beats); detected from the sound when left out. */
  beats?: number[] | null;
  /** Where the voice is (transcript segments, seconds); a speech-band energy test when left out. */
  voice?: Array<[number, number]> | null;
  id?: string;
  createdAt?: string;
}

const toCore = (h: Hit): CoreHit => ({ time: h.time, value: h.value, measured: h.measured, confidence: h.confidence, region: (h.extra?.region as CoreHit["region"]) ?? null });
const why = (e: unknown) => String((e as Error)?.message || e).split("\n")[0].slice(0, 200);

export async function reviewMedia(file: string, o: MediaReviewOptions = {}): Promise<CraftReport> {
  const pr = await probe(file, o);
  const b = new ReportBuilder({ kind: "file", path: file, duration: pr.duration, width: pr.video?.width ?? null, height: pr.video?.height ?? null, fps: pr.video?.fps ?? null }, o.origin ?? null, { id: o.id, createdAt: o.createdAt });
  /** Runs one stage; on failure its codes are skipped with the reason instead of losing the report. */
  const stage = async (codes: string[], fn: () => Promise<void> | void) => {
    try {
      await fn();
    } catch (e) {
      if (o.signal?.aborted) throw e;
      for (const c of codes) b.skip(c, "error", why(e));
    }
  };
  let cutTimes = o.cuts ?? null;
  if (pr.video) {
    const video = pr.video;
    await stage(["D1.black-frames", "D2.frozen-frames", "D3.flashing", "K10.black-bars", "K10.fps-judder"], async () => {
      const v = await scanVideo(file, video.fps, o);
      if (!cutTimes) cutTimes = findCuts(v);
      // black frames inside a flashing stretch are its dark half: D3 says it once
      const flashing = flashes(v);
      const inFlashing = (h: Hit) => flashing.some((x) => h.time[0] >= x.time[0] - 0.05 && h.time[1] <= x.time[1] + 0.1);
      if (b.applies("D1.black-frames")) b.add("D1.black-frames", blackFrames(v).filter((h) => !inFlashing(h)).map(toCore));
      if (b.applies("D2.frozen-frames")) b.add("D2.frozen-frames", frozenFrames(v).map(toCore));
      if (b.applies("D3.flashing")) b.add("D3.flashing", flashing.map(toCore));
      if (b.applies("K10.black-bars")) b.add("K10.black-bars", blackBars(v).map(toCore));
      if (b.applies("K10.fps-judder")) b.add("K10.fps-judder", fpsJudder(v).map(toCore));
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
    b.skip("M11.strobing", "not-implemented", "скорость элементов по пикселям — после карты анимаций для кода моушна");
  } else b.skip("D1.black-frames", "no-input", "в файле нет видео");
  if (pr.audio) {
    await stage(["Z6.clipping", "Z4.loudness-jump", "Z5.digital-silence", "Z7.click-at-cut", "IS8.level-jump", "T2.cut-off-beat"], async () => {
      const a = await decodeAudio(file, o);
      const l = await loudness(file, o);
      const c = scanClipping(a.samples, a.rate);
      const z6 = clipping(c, l.truePeak);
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
      } else for (const code of ["Z7.click-at-cut", "IS8.level-jump", "T2.cut-off-beat"]) b.skip(code, "no-input", "в файле нет склеек");
      if (b.applies("Z4.loudness-jump")) {
        const inLouderClip = (h: Hit) => louder.some((s) => overlap(h.time, [s.start, s.end]) >= 0.5 * (h.time[1] - h.time[0]));
        b.add("Z4.loudness-jump", loudnessJumps(l).filter((h) => !inLouderClip(h)).map(toCore));
      }
    });
  } else b.skip("Z6.clipping", "no-input", "в файле нет звука");
  b.skip("N1.caption-on-face", "not-implemented", "детектор лиц (YuNet) — этап 1");
  return b.finish();
}

const overlap = (a: [number, number], b: [number, number]) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
function covered(ranges: Array<[number, number]>, s: number, e: number): number {
  const len = ranges.reduce((sum, r) => sum + overlap(r, [s, e]), 0);
  return e > s ? len / (e - s) : 0;
}
