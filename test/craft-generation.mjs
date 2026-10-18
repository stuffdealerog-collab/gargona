// Generation checks (plan 18 E1.3; note 17 §8.1, §12.4): a delivered clip against its order (D4), an
// empty frame from a provider filter (D5), black frames (D1) → gargona.gen-check/1 with the gateway's own
// defect codes; what happens next by the §8.1 rules (blind judge only cancels, one free regeneration,
// refund after the second, warned risks and imprecise metrics are not refunded, a defective clip stays
// out of the project); the partial charge of a trimmed clip; the prompt linter. Regressions of the
// stream-4 review (sprint 2): environment failures never become broken_file, an undecodable stream does;
// sparse or pale pictures are not D5; provider sizes divisible by 16 are not wrong_format; safe defaults
// of decideGeneration; the blind strip; the linter's word boundaries and negation. Synthetic media made
// here with FFmpeg (OS temp). No network: the gateway is not called, its code list is read from source.
//   node test/craft-generation.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadCraft, root } from "./fixtures/craft/build.mjs";

const core = loadCraft("core/index.js");
const { checkGeneration } = loadCraft("signals/generation.js");
const { reviewMedia } = loadCraft("signals/review.js");
const media = loadCraft("signals/media.js");
const video = loadCraft("signals/video.js");
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-gen-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const ff = (args) => {
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
};
const clip = (name, src, d, extra = []) => {
  const f = path.join(tmp, name);
  ff(["-f", "lavfi", "-i", src, "-f", "lavfi", "-i", `sine=frequency=330:sample_rate=48000:duration=${d}`, ...extra, "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", String(d), f]);
  return f;
};
/** The error a promise rejects with (null when it resolves). */
const rejection = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const fixed = { createdAt: "2026-10-18T00:00:00.000Z" };
const spec = { kind: "video", durationSec: 5, width: 640, height: 360 };
const policy = { threshold: 0.85, metricPrecision: { black_frames: 0.95 } };

try {
  // ---------------------------------------------------------------- the contract with the gateway
  const svc = fs.readFileSync(path.join(root, "gateway", "src", "jobs", "service.ts"), "utf8");
  const list = (name) => JSON.parse((new RegExp(`export const ${name} = (\\[[^\\]]*\\])`).exec(svc) || [, "[]"])[1].replace(/'/g, '"'));
  const technical = list("TECHNICAL_DEFECTS");
  const metric = list("METRIC_DEFECTS");
  ok(technical.length && metric.length, `gateway defect lists read from source (${technical.length} technical, ${metric.length} metric)`);
  ok(Object.values(core.GATEWAY_CODE).every((c) => technical.includes(c) || metric.includes(c)), "every gateway code the judge emits is on the gateway's list (POST /v1/jobs/:id/defect accepts it)");
  ok(core.TECHNICAL.every((c) => technical.includes(c)) && !core.TECHNICAL.some((c) => metric.includes(c)), "technical vs metric split agrees with the gateway");

  // ---------------------------------------------------------------- clean delivery
  const good = clip("good.mp4", "testsrc2=size=640x360:rate=30:duration=5", 5);
  const g = await checkGeneration(good, spec, { jobId: "job-good", ...fixed });
  ok(g.schema === core.GEN_CHECK_SCHEMA && g.verdict === "clean" && !g.defects.length && core.validateReport(g.report).ok && core.validateGenCheck(g).length === 0, `a clip as ordered is clean (${g.verdict}; report valid)`);
  ok(g.report.target.kind === "generation" && g.report.provenance.known && g.notChecked.some((n) => n.gateway === "face_drift") && g.notChecked.some((n) => n.gateway === "morphing"), "the check names what stage 0 does not measure (face swap, lost limb)");
  ok(JSON.stringify(JSON.parse(JSON.stringify(g))) === JSON.stringify(g), "a gen-check is plain JSON (crosses process and service boundaries)");
  const dg = core.decideGeneration(g);
  ok(dg.action === "accept" && dg.intoProject && !dg.refund && !dg.regenerate && dg.nextAttempt === null, "clean → accept, into the project");
  const noKind = await rejection(checkGeneration(good, { durationSec: 5 }, fixed));
  ok(noKind instanceof TypeError && /kind is required/.test(noKind.message) && core.validateGenCheck({ ...g, spec: { durationSec: 5 } }).some((x) => /kind/.test(x)), "spec.kind is required: a voice or music job is never checked as a video by default");

  // ---------------------------------------------------------------- D4: duration, size, aspect, format, broken
  const short = clip("short.mp4", "testsrc2=size=640x360:rate=30:duration=2", 2);
  const s = await checkGeneration(short, spec, { jobId: "job-short", ...fixed });
  const sd = s.defects.find((d) => d.code === "D4.wrong-duration");
  ok(s.verdict === "defect" && sd && sd.gateway === "wrong_duration" && sd.kind === "technical", `2 s instead of 5 s → D4.wrong-duration → wrong_duration, technical (${sd && sd.measured})`);
  const ds = core.decideGeneration(s, { freeRegenerationsLeft: 1 });
  ok(ds.action === "regenerate" && ds.refund?.code === "wrong_duration" && ds.refund.jobId === "job-short" && !ds.blindCheck && !ds.intoProject && ds.watermarkPreview && ds.nextAttempt === 2 && ds.regenerationOf === "job-short", "a technical defect skips the blind judge: refund the first clip, one free regeneration checked as attempt 2, stays out of the project");
  const dsUnknown = core.decideGeneration(s);
  ok(dsUnknown.action === "refund" && !dsUnknown.regenerate && dsUnknown.refund?.code === "wrong_duration" && /неизвестен/.test(dsUnknown.reason), "unknown count of free regenerations → refund without starting one (safe default)");
  const big = await checkGeneration(good, { ...spec, width: 1280, height: 720 }, fixed);
  ok(big.defects.some((d) => d.code === "D4.wrong-size" && d.gateway === "wrong_format" && /ниже заказанного/.test(d.measured)), "640×360 delivered for 1280×720 → D4.wrong-size (a lower tier than paid for) → wrong_format");
  const tall = await checkGeneration(good, { kind: "video", durationSec: 5, aspect: "9:16" }, fixed);
  ok(tall.defects.some((d) => d.code === "D4.wrong-size" && /горизонтальный/.test(d.measured)), "16:9 delivered for 9:16 → D4.wrong-size (orientation)");
  const fine = await checkGeneration(good, { kind: "video", durationSec: 5.6, aspect: "16:9", fps: 30 }, fixed);
  ok(fine.verdict === "clean", "within the gateway's duration tolerance (max(0.5 s, 20 %)), aspect and fps as ordered → clean");
  // provider sizes divisible by 16 / 32 are not a defect (review: 1280×704 and Wan 832×480 were auto-refunded)
  const fh = (w, h, sp, fps = 24) => core.formatHits({ duration: 5, video: { width: w, height: h, fps } }, { kind: "video", ...sp }).map((x) => x.slug);
  ok(["1280x704", "832x480", "1920x1088", "848x480"].every((wh) => !fh(...wh.split("x").map(Number), { aspect: "16:9" }).length), "1280×704, 832×480, 1920×1088, 848×480 for aspect 16:9 → no D4");
  ok(!fh(1280, 704, { width: 1280, height: 720 }).length && !fh(1920, 1088, { width: 1920, height: 1080 }).length && !fh(832, 480, { width: 854, height: 480 }).length && !fh(2560, 1440, { width: 1280, height: 720 }).length, "…nor against an ordered 1280×720, 1920×1080, 854×480; a larger frame than ordered is fine");
  ok(fh(1440, 1080, { aspect: "16:9" }).includes("wrong-size") && fh(1080, 1920, { aspect: "16:9" }).includes("wrong-size") && fh(1080, 1350, { aspect: "9:16" }).includes("wrong-size"), "gross mismatches stay defects: 4:3 for 16:9, a vertical frame for 16:9, 4:5 for 9:16");
  ok(!fh(832, 480, { aspect: "16:9" }, 16).length && fh(832, 480, { aspect: "16:9", fps: 24 }, 16).includes("wrong-fps"), "the frame rate is checked only when the order names it (Wan's 16 fps without an fps in the order → no D4)");
  const audioOnly = path.join(tmp, "audio.m4a");
  ff(["-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=5", "-c:a", "aac", audioOnly]);
  const ao = await checkGeneration(audioOnly, spec, fixed);
  ok(ao.defects.some((d) => d.code === "D4.wrong-format" && d.gateway === "wrong_format"), "a video job delivered as sound only → D4.wrong-format → wrong_format");
  const voice = await checkGeneration(audioOnly, { kind: "voice" }, fixed);
  ok(voice.verdict === "clean" && !voice.defects.length && !voice.notChecked.length, "the same file as a voice job → clean (an audio stream is what a voice owes; no frame checks)");
  const mute = path.join(tmp, "mute.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=3", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", mute]);
  const music = await checkGeneration(mute, { kind: "music", durationSec: 3 }, fixed);
  ok(music.defects.length === 1 && music.defects[0].code === "D4.wrong-format" && /звуковой/.test(music.defects[0].measured), "a music job delivered without an audio stream → D4.wrong-format");
  const broken = path.join(tmp, "broken.mp4");
  fs.writeFileSync(broken, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251)));
  const br = await checkGeneration(broken, spec, fixed);
  ok(br.defects.length === 1 && br.defects[0].gateway === "broken_file" && core.validateReport(br.report).ok, "a file FFprobe cannot read → D4.broken-file → broken_file (report still valid)");
  ok(br.report.findings[0].fixes.every((f) => !f.auto) && !/можно без вопроса/.test(core.reportText(br.report)), "regenerating a clip costs credits: never an automatic fix in a report (the free one is decideGeneration's)");

  // ---------------------------------------------------------------- environment failures are never broken_file
  const missing = await rejection(checkGeneration(path.join(tmp, "nope.mp4"), spec, fixed));
  ok(missing instanceof media.MediaError && missing.kind === "missing" && media.isEnvironmentFault(missing), `no file → MediaError "missing", no verdict (not broken_file)`);
  const noProbe = await rejection(checkGeneration(good, spec, { ...fixed, ffprobe: path.join(tmp, "missing-bin", "ffprobe.exe") }));
  ok(noProbe instanceof media.MediaError && noProbe.kind === "tool", `no FFprobe → MediaError "tool" (${noProbe && noProbe.message})`);
  const noFfmpeg = await rejection(checkGeneration(good, spec, { ...fixed, ffmpeg: path.join(tmp, "missing-bin", "ffmpeg.exe"), ffprobe: process.env.GARGONA_FFPROBE || "ffprobe" }));
  ok(noFfmpeg instanceof media.MediaError && noFfmpeg.kind === "tool", "FFprobe present, FFmpeg missing → MediaError \"tool\" from the pass, not «unchecked → accept» and not broken_file");
  const folder = await rejection(checkGeneration(tmp, spec, fixed));
  const empty = path.join(tmp, "empty.mp4");
  fs.writeFileSync(empty, "");
  const emptyErr = await rejection(checkGeneration(empty, spec, fixed));
  ok(folder?.kind === "not-file" && emptyErr?.kind === "empty", "a folder → \"not-file\", a 0-byte download → \"empty\": the environment's, never a refund");
  const lenient = await reviewMedia(good, { ...fixed, origin: "live", ffmpeg: path.join(tmp, "missing-bin", "ffmpeg.exe"), ffprobe: process.env.GARGONA_FFPROBE || "ffprobe" });
  ok(lenient.skipped.some((x) => x.code === "D1.black-frames" && x.reason === "error"), "an ordinary review (not a generation check) still skips a failed pass and goes on");

  // ---------------------------------------------------------------- an undecodable stream is broken_file
  const fast = clip("fast.mp4", "testsrc2=size=320x180:rate=30:duration=2", 2, ["-movflags", "+faststart", "-an"]);
  const bytes = fs.readFileSync(fast);
  const mdat = bytes.indexOf(Buffer.from("mdat"));
  for (let k = mdat + 4; k < bytes.length; k++) bytes[k] = (k * 7919) % 251;
  const garbage = path.join(tmp, "garbage.mp4");
  fs.writeFileSync(garbage, bytes);
  const pr = await media.probe(garbage);
  const gb = await checkGeneration(garbage, { kind: "video", durationSec: 2 }, { jobId: "job-garbage", ...fixed });
  const gbd = gb.defects.find((d) => d.code === "D4.broken-file");
  ok(pr.video && gb.verdict === "defect" && gbd && gbd.gateway === "broken_file" && gbd.kind === "technical" && /декодируется/.test(gbd.measured), `FFprobe reads the header, the decoder fails on the data → D4.broken-file (${gbd && gbd.measured.slice(0, 70)}…)`);
  ok(core.decideGeneration(gb, { freeRegenerationsLeft: 1 }).refund?.code === "broken_file", "…refunded as broken_file, not accepted into the project as «unchecked»");
  const gbLive = await reviewMedia(garbage, { origin: "live", ...fixed });
  ok(!gbLive.findings.some((f) => f.code.startsWith("D4")) && gbLive.skipped.some((x) => x.code === "D1.black-frames" && x.reason === "error"), "outside a generation check the same file is skipped with the reason (D4 belongs to generations)");

  // ---------------------------------------------------------------- D5: an even fill, and pictures that are not
  const grey = clip("grey.mp4", "color=c=0x808080:s=640x360:r=30:d=5", 5);
  const gr = await checkGeneration(grey, spec, fixed);
  ok(gr.defects.length === 1 && gr.defects[0].code === "D5.empty-frame" && gr.defects[0].gateway === "empty_output" && gr.defects[0].kind === "technical", `a grey fill instead of a picture → D5 → empty_output (${gr.defects.map((d) => d.code).join(", ")})`);
  const black = clip("black.mp4", "color=c=black:s=640x360:r=30:d=5", 5);
  const bl = await checkGeneration(black, spec, fixed);
  ok(bl.defects.length === 1 && bl.defects[0].code === "D5.empty-frame", "an all-black delivery is D5 once, not D1 and D2 on top");
  const pic = await reviewMedia(grey, { origin: "live", ...fixed });
  ok(!pic.findings.some((f) => f.code.startsWith("D5")) && !pic.skipped.some((x) => x.code.startsWith("D4")), "without an order (not a generation) D4 and D5 do not run and are not even listed");
  // the review's counter-examples: low deviation (std < 3 on ≥ 90 % of frames, the old rule) but a picture
  const oldRule = async (f) => {
    const v = await video.scanVideo(f, 30);
    return Array.from(v.std).filter((x) => x < 3).length / v.count >= 0.9;
  };
  const stars = clip("stars.mp4", "nullsrc=s=640x360:r=30:d=5,geq=lum='if(eq(mod(X*7+Y*13+3*N,2503),0),235,16)':cb=128:cr=128,format=yuv420p", 5);
  const fog = clip("fog.mp4", "nullsrc=s=640x360:r=30:d=5,geq=lum='120+5*sin(X/90+N/20)*cos(Y/70)':cb=128:cr=128,noise=alls=3:allf=t+u,format=yuv420p", 5);
  const pale = clip("pale.mp4", "color=c=0xF0F0F0:s=640x360:r=30:d=5,drawbox=x=300:y=178:w=24:h=2:color=0x404040:t=fill", 5);
  for (const [name, f] of [["starry sky (sparse white points on black)", stars], ["fog with weak noise", fog], ["a minimal pale background with a thin line", pale]]) {
    const c = await checkGeneration(f, spec, fixed);
    const d = core.decideGeneration(c, { freeRegenerationsLeft: 1 });
    ok((await oldRule(f)) && !c.defects.some((x) => x.code.startsWith("D5")) && !c.defects.some((x) => x.kind === "technical") && d.action !== "regenerate" && d.action !== "refund", `${name}: the old rule fired, now no D5 and no technical refund (${c.verdict}${c.defects.length ? `: ${c.defects.map((x) => x.code).join(", ")}` : ""} → ${d.action})`);
  }
  const starsCheck = await checkGeneration(stars, spec, fixed);
  ok(core.decideGeneration(starsCheck).action === "blind-check", "the dark starry sky reads as black frames (D1, a metric defect): the blind judge decides, the money does not move by itself");
  const haze = clip("haze.mp4", "nullsrc=s=640x360:r=30:d=5,geq=lum='120+3*sin(X/90+N/20)*cos(Y/70)':cb=128:cr=128,format=yuv420p", 5);
  const hz = await checkGeneration(haze, spec, { jobId: "job-haze", ...fixed });
  const hzd = hz.defects.find((d) => d.code === "D5.near-empty");
  const hz0 = core.decideGeneration(hz, { freeRegenerationsLeft: 1 });
  ok(hzd && hzd.gateway === "empty_output" && hz0.action === "blind-check" && !hz0.refund, "a nearly even fill (spread 5 of 255) → D5.near-empty: the blind judge first, no refund yet");
  const hz1 = core.decideGeneration(hz, { freeRegenerationsLeft: 1, blind: { [hzd.finding]: "confirmed" } });
  const hzFp = core.decideGeneration(hz, { freeRegenerationsLeft: 1, blind: { [hzd.finding]: "false-positive" } });
  ok(hz1.action === "regenerate" && hz1.refund?.code === "empty_output" && hzFp.action === "accept", "…confirmed → refunded as empty_output (technical: no precision policy needed); cancelled → accepted");

  // ---------------------------------------------------------------- D1: a metric defect and the §8.1 rules
  const holes = clip("holes.mp4", "testsrc2=size=640x360:rate=30:duration=5", 5, ["-vf", "drawbox=enable='between(n,60,65)':x=0:y=0:w=iw:h=ih:color=black:t=fill"]);
  const h = await checkGeneration(holes, spec, { jobId: "job-holes", ...fixed });
  const hd = h.defects.find((d) => d.code === "D1.black-frames");
  ok(h.verdict === "defect" && hd && hd.gateway === "black_frames" && hd.kind === "metric", "6 black frames → D1 → black_frames, a metric defect");
  const b0 = core.decideGeneration(h);
  const bc = b0.blindCheck;
  const times = bc ? bc.frames.map((f) => f.t) : [];
  ok(b0.action === "blind-check" && !b0.refund && !b0.intoProject && bc.frames.length === core.BLIND.frames && bc.frames.every((f) => Object.keys(f).join() === "label,t"), `a metric defect goes to the blind judge first: a strip of ${bc?.frames.length} frames, label and time only`);
  ok(times.some((t) => t >= 2 && t < 2.2) && times.some((t) => Math.abs(t - 1.5) < 0.05) && times.some((t) => Math.abs(t - 2.7) < 0.05) && times.filter((t) => t < 1.4 || t > 2.8).length >= 5, `the strip covers the whole clip: the found moments, ±0.5 s of context, frames far from them (${[...times].sort((a, b) => a - b).join(", ")})`);
  ok(times.some((t, i) => i && t < times[i - 1]) && !JSON.stringify(bc.frames).includes("D1") && !/чёрн|кадров подряд/.test(JSON.stringify(bc.frames)) && /случайном порядке/.test(bc.question), "shuffled, with no code and no measurement; the question names the classes of the list, not what was found");
  const mine = bc.findings.find((f) => f.id === hd.finding);
  ok(mine && mine.labels.length >= 2 && mine.labels.every((l) => { const t = bc.frames.find((f) => f.label === l).t; return t >= 2 && t < 2.2; }), "the host keeps which labels lie inside the finding (never shown to the judge)");
  const outside = bc.frames.find((f) => f.t > 3).label;
  ok(core.blindVerdicts(bc, [mine.labels[0]])[hd.finding] === "confirmed" && core.blindVerdicts(bc, [outside])[hd.finding] === "false-positive" && core.blindVerdicts(bc, [])[hd.finding] === "false-positive", "blindVerdicts: a named frame inside the stretch confirms it; frames elsewhere or «нет» cancel it");
  const fp = core.decideGeneration(h, { blind: { [hd.finding]: "false-positive" } });
  ok(fp.action === "accept" && fp.intoProject && !fp.refund, "the blind judge cancels a false positive → accept");
  const confirmed = { [hd.finding]: "confirmed" };
  const c1 = core.decideGeneration(h, { blind: confirmed, refund: policy, freeRegenerationsLeft: 1 });
  ok(c1.action === "regenerate" && c1.regenerate && c1.nextAttempt === 2 && c1.regenerationOf === "job-holes" && c1.refund?.code === "black_frames" && c1.refund.evidence.craftCode === "D1.black-frames" && c1.refund.evidence.report === h.report.id, "confirmed, a precise metric, a free regeneration left → refund the first clip with evidence, regenerate as attempt 2");
  const c2 = core.decideGeneration(h, { attempt: 2, blind: confirmed, refund: policy, freeRegenerationsLeft: 1 });
  ok(c2.action === "refund" && !c2.regenerate && c2.nextAttempt === null && c2.refund?.code === "black_frames" && /Повторная/.test(c2.reason), "the regeneration (attempt 2) has the defect too → refund and say why, no third generation");
  const c0 = core.decideGeneration(h, { freeRegenerationsLeft: 0, blind: confirmed, refund: policy });
  ok(c0.action === "refund" && !c0.regenerate && /Лимит/.test(c0.reason), "no free regenerations left this month → refund without regenerating");
  const noPolicy = core.decideGeneration(h, { blind: confirmed, freeRegenerationsLeft: 1 });
  ok(noPolicy.action === "keep-out" && !noPolicy.refund && /политика возврата/.test(noPolicy.reason), "no refund policy → a metric defect is not refunded (the gateway would answer 422; the creator would pay twice)");
  const w = core.decideGeneration(h, { warned: ["black_frames"], blind: confirmed, refund: policy, freeRegenerationsLeft: 1 });
  ok(w.action === "keep-out" && !w.refund && !w.intoProject && /предупреждали/.test(w.reason), "a risk the linter warned about → no auto-refund, the clip stays out of the project");
  const lowP = core.decideGeneration(h, { refund: { threshold: 0.85, metricPrecision: { black_frames: 0.8 } }, blind: confirmed, freeRegenerationsLeft: 1 });
  ok(lowP.action === "keep-out" && !lowP.refund && /точность/.test(lowP.reason), "a metric below the gateway's precision threshold → not refunded automatically");
  const both = { ...h, defects: [...h.defects, { code: "D4.wrong-duration", gateway: "wrong_duration", kind: "technical", finding: "fx", time: [0, 5], measured: "длительность 2 с вместо 5 с", confidence: 0.99 }] };
  const bt = core.decideGeneration(both, { freeRegenerationsLeft: 1 });
  ok(bt.action === "regenerate" && !bt.blindCheck && bt.refund?.code === "wrong_duration" && bt.defects.every((d) => d.kind === "technical"), "a technical defect with an unjudged metric one: no blind check (it would not change the outcome), refund on the technical code");

  // ---------------------------------------------------------------- partial charge (§8.1 p. 4)
  const p1 = core.partialCharge({ priceCredits: 30, durationSec: 5, kept: [0, 2], defectStart: 2.5 });
  ok(p1.ok && p1.charge === 12 && p1.refund === 18, `trimmed to 2 of 5 s before the failure: pays 12 of 30 credits (${p1.charge})`);
  const p2 = core.partialCharge({ priceCredits: 30, durationSec: 5, kept: [0, 3], defectStart: 2.5 });
  ok(!p2.ok && p2.charge === 30 && p2.refund === 0, "keeping the failing part → no partial charge");
  const p3 = core.partialCharge({ priceCredits: 30, durationSec: 5, kept: [0, 0.05] });
  ok(p3.ok && p3.charge === 1, "any kept length pays at least 1 credit");
  const p4 = core.partialCharge({ priceCredits: 30, durationSec: 5, kept: [3, 5], defect: [1, 1.2] });
  const p5 = core.partialCharge({ priceCredits: 30, durationSec: 5, kept: [0, 3], defect: [2.5, 2.7] });
  ok(p4.ok && p4.charge === 12 && !p5.ok, "the tail kept after a short failure (kept 3–5 s, defect 1.0–1.2 s) pays its share; a kept part over the defect does not");

  // ---------------------------------------------------------------- prompt linter (rules, v0)
  const L = core.lintPrompt;
  const hands = L("Девушка держит чашку кофе у окна");
  ok(hands.warnings.some((x) => x.id === "hands-object") && hands.warned.includes("morphing") && !hands.textInPrompt, "«держит чашку» → hands risk, no auto-refund for anatomy");
  ok(!L("Поддержка клиентов: оператор у монитора").warned.includes("morphing") && !L("Удержание аудитории растёт").warned.includes("morphing"), "«Поддержка», «Удержание» are not hands (word forms, not the stem «держ»)");
  const crowd = L("A crowd of people dancing in the street at night");
  ok(crowd.warned.includes("face_drift"), "a crowd → faces risk");
  ok(["Пять человек сидят за столом", "5 человек танцуют", "Трое друзей гуляют по парку", "three friends at a table"].every((p) => L(p).warned.includes("face_drift")), "«Пять человек», «5 человек», «Трое друзей», «three friends» → group (Unicode word boundaries: \\b does not see Cyrillic)");
  ok(!L("Пять минут до заката, пустой пляж").warned.length && !L("An empty street, no people").warned.length && !L("Улица без людей на рассвете").warned.length, "«пять минут», «no people», «без людей» → no group warning");
  const uzCrowd = L("Toshkent bozorida olomon, bolalar o'yin o'ynamoqda");
  ok(uzCrowd.warned.includes("face_drift") && !uzCrowd.textInPrompt, "Uzbek: «olomon» is a group; o' apostrophes are not quoted text");
  const sign = L("Вывеска кафе с надписью «Добро пожаловать в Ташкент»");
  ok(sign.textInPrompt && sign.warned.includes("garbled_text") && /кириллиц/.test(sign.warnings.find((x) => x.id === "long-text").message), "long Cyrillic text in the frame → warned: garbled text is not refunded");
  const neon = L('A neon sign that says "OPEN" above the door');
  ok(neon.textInPrompt && !neon.warned.includes("garbled_text"), "a short Latin sign → the prompt asks for text (textInPrompt), no warning: a garbled one stays refundable");
  const noText = L("Product shot of a bottle, no text, no logos");
  const bez = L("Чашка на столе, без текста и надписей");
  ok(!noText.textInPrompt && !bez.textInPrompt && !bez.warnings.length && !L("Kitob, matnsiz muqova").textInPrompt && !L("Каменная текстура стены").textInPrompt, "«no text, no logos», «без текста и надписей», «matnsiz», «текстура» → no text asked: no waiver of garbled_text");
  const steps = L("The cat walks to the bowl, then jumps on the table, then falls asleep");
  ok(steps.warnings.some((x) => x.id === "multi-action") && !steps.warned.length, "three actions in a row → a warning with the VBench figure, not tied to a refund code");
  ok(!L("Затемнение в конце сцены, медленно").warnings.some((x) => x.id === "multi-action"), "«затемнение» is not «затем»");
  const rated = L("Он держит телефон", { rates: { morphing: 0.23 } });
  ok(/23 %/.test(rated.warnings[0].message), "with the model's measured rate the warning gives the price of the risk (23 %)");
  ok(L("Горы на рассвете, медленный пролёт камеры").warnings.length === 0, "a calm landscape → no warnings (the linter does not push towards stock shots)");
  const chain = core.decideGeneration(h, { warned: sign.warned, blind: confirmed, refund: policy, freeRegenerationsLeft: 1 });
  ok(chain.action === "regenerate", "warnings waive only their own codes (a text warning does not waive black frames)");

  // ---------------------------------------------------------------- as a process (for the gateway's worker)
  const script = path.join(root, "scripts", "craft", "check-generation.mjs");
  const cli = (...a) => spawnSync(process.execPath, [script, ...a], { cwd: root, encoding: "utf8" });
  const c = cli(grey, "--attempt", "1", "--spec", JSON.stringify(spec), "--job", "job-cli", "--state", JSON.stringify({ freeRegenerationsLeft: 1 }), "--prompt", "Девушка держит чашку");
  const out = c.status === 0 ? JSON.parse(c.stdout) : null;
  ok(out && out.check.jobId === "job-cli" && out.check.defects[0]?.gateway === "empty_output" && out.decision.action === "regenerate" && out.decision.nextAttempt === 2 && out.decision.refund?.code === "empty_output" && out.lint.warned.includes("morphing"), "scripts/craft/check-generation.mjs: { check, decision, lint } as one JSON line");
  const noAttempt = cli(grey, "--spec", JSON.stringify(spec));
  const noKindCli = cli(grey, "--attempt", "1", "--spec", JSON.stringify({ durationSec: 5 }));
  ok(noAttempt.status === 2 && /--attempt is required/.test(noAttempt.stderr) && noKindCli.status === 2 && /kind/.test(noKindCli.stderr), "--attempt and spec.kind are required (exit 2): a regeneration is never checked as attempt 1 by default");
  const gone = cli(path.join(tmp, "gone.mp4"), "--attempt", "1", "--spec", JSON.stringify(spec));
  const goneOut = gone.stdout.trim() ? JSON.parse(gone.stdout) : null;
  ok(gone.status === 3 && goneOut?.error?.kind === "missing" && !goneOut.check, "no file → exit 3 with { error: { kind: \"missing\" } }: no verdict, the worker settles unmeasured");
  const src = fs.readFileSync(script, "utf8");
  ok(!/test\/fixtures|build\.mjs|typescript|tsc/.test(src.replace(/^\/\/.*$/gm, "")), "the worker script loads the built dist/main/craft and never compiles (scripts/craft/lib/load.mjs)");
} catch (e) {
  ok(false, e.stack || e.message);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nall generation checks passed");
process.exit(failures ? 1 : 0);
