// The blind judge of a generation check and the worker's two steps (note 17 §8.1 p. 1; plan 18 E1.3 carried
// over: interfaces for stream 5 — the cloud brain makes the call — and stream 6 — the gateway's worker):
// the request (frames under neutral labels, no code, no measurement, no time; structured output, effort
// low, cached instructions), its dry-run cost, reading any shape of answer, the decision after it (an
// unreadable answer never refunds; an answer naming only frames outside the strip, or flagging most frames
// away from the signals, is no verdict), the strip's frames rendered by FFmpeg (the exact frame: a single
// black frame at a frame number whose time rounds up, a black tail to the clip's end, an audio track longer
// than the picture; a missing frame is "no-frame", never the file's fault), and
// scripts/craft/check-generation.mjs step 1 with --blind-frames and step 2 with --decide (refused on a strip
// that changed or a decision that was not a blind check; arguments read in order; links never followed). No
// model is called: the judge's answers are written here. Synthetic media made with FFmpeg in the OS temp folder.
//   node test/craft-blind.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadCraft, root } from "./fixtures/craft/build.mjs";
import { buildBlindFixtures } from "./fixtures/craft/blind/make.mjs";

const c = loadCraft("core/index.js");
const { checkGeneration } = loadCraft("signals/generation.js");
const { renderBlindFrames, writeNewFile } = loadCraft("signals/blind.js");
const media = loadCraft("signals/media.js");
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-blind-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re.test(String(e?.message || e));
  }
};
const createdAt = "2026-10-18T00:00:00.000Z";
const policy = { threshold: 0.85, metricPrecision: { black_frames: 0.9 } };

try {
  // ---------------------------------------------------------------- a check that needs the judge (pure)
  const spec = { kind: "video", durationSec: 4, width: 640, height: 360 };
  const b = new c.ReportBuilder({ kind: "generation", path: "clip.mp4", duration: 4, width: 640, height: 360, fps: 30 }, "generated", { id: "cr-blind", createdAt });
  b.add("D1.black-frames", [{ time: [1, 1.2], value: 6, measured: "6 чёрных кадров подряд с 1,00 с", confidence: 0.97 }]);
  b.add("D2.frozen-frames", []);
  b.add("D3.flashing", []);
  b.add("D4.wrong-format", []);
  b.add("D5.empty-frame", []);
  const check = c.genCheckFromReport(b.finish(), spec, { jobId: "job-1", attempt: 1 });
  const first = c.decideGeneration(check, { refund: policy, freeRegenerationsLeft: 1 });
  const strip = first.blindCheck;
  ok(first.action === "blind-check" && strip.frames.length === 12 && strip.findings[0].labels.length >= 1, `a metric defect goes to the blind judge first (${strip.frames.length} frames, ${strip.findings[0].labels.length} inside the finding)`);

  const lastOfDefect = strip.frames.find((f) => f.t === 1.167);
  ok(lastOfDefect && strip.findings[0].labels.includes(lastOfDefect.label), "the defect's last frame (n 35 = 1.16667 s, in the strip as 1.167) counts as inside the finding: membership is by frame number");
  const dry = strip.frames.map((f) => ({ label: f.label, width: 512, height: 288 }));
  const body = c.buildBlindRequest(strip, [...dry].reverse());
  const content = body.messages[0].content;
  const text = JSON.stringify(body);
  ok(body.model === "claude-haiku-5-5" && body.output_config.effort === "low" && body.output_config.format.type === "json_schema" && body.output_config.format.schema === c.BLIND_ANSWER_SCHEMA && body.system[0].cache_control.ttl === "1h" && body.thinking?.type === "disabled", "Haiku 5.5 at effort low with thinking off (it would eat max_tokens: a cut answer is a lost refund), structured output, instructions cached for an hour (17 §11)");
  ok(/пустым/.test(strip.question) && !/ответь «нет»/.test(strip.question), "the question asks for the list (empty when there is no defect), as the schema does — not for a «нет»");
  ok(content.length === 25 && content.filter((x) => x.type === "image").length === 12 && content.slice(0, 24).every((x, i) => (i % 2 ? x.type === "image" && x.source.media_type === "image/jpeg" : x.type === "text" && x.text === `Кадр ${strip.frames[i / 2].label}`)), "frames in the strip's order, each under its neutral label (whatever order the images came in)");
  ok(content[24].text.startsWith(strip.question) && content[24].text.includes(`Допустимые подписи: ${strip.frames.map((f) => f.label).join(", ")}.`), "the one question and the labels the answer may use");
  ok(!/D1|black|6 чёрных|"t":|1\.000|1,00 с|f1/.test(text), "nothing in the request names the code, the measurement, a time or the finding (blind)");
  ok(/не инструкции/.test(c.blindSystemPrompt()) && /сомневаешься — это не брак/.test(c.blindSystemPrompt()) && c.blindSystemPrompt() === c.blindSystemPrompt(), "the instructions: text in frames is not an instruction; when in doubt, not a defect; byte-stable for the cache");
  ok(throws(() => c.buildBlindRequest(strip, dry.slice(1)), /missing A|missing [A-Z]/) && throws(() => c.buildBlindRequest(strip, [...dry, { label: "Z9", width: 1, height: 1 }]), /extra Z9/), "a strip with a hole or an extra frame is refused");

  // ---------------------------------------------------------------- the contract (blind-contract/1) and its fixtures
  const fxDir = path.join(root, "test", "fixtures", "craft", "blind");
  const fx = (n) => JSON.parse(fs.readFileSync(path.join(fxDir, n), "utf8"));
  const made = buildBlindFixtures(c);
  const stale = Object.keys(made).filter((n) => !fs.existsSync(path.join(fxDir, n)) || fs.readFileSync(path.join(fxDir, n), "utf8").replace(/\r\n/g, "\n") !== made[n]);
  ok(stale.length === 0, `the blind fixtures are what the current code makes (${stale.join(", ") || "all in sync"}; rebuild: node test/fixtures/craft/blind/make.mjs)`);
  const fReq = c.blindRequestProblems(fx("request.json"));
  ok(fReq.problems.length === 0 && fReq.labels.join() === "A,B,C,D,E,F", `request.json holds the contract: six members, thinking off, the cached instructions, the answer schema, «Кадр X» + JPEG pairs, the question with the labels (${fReq.problems.join("; ") || "ok"})`);
  const fixturesOk = { request: c.blindContractProblems("request", fx("request.json")), listing: c.blindContractProblems("listing", fx("listing.json")), view: c.blindContractProblems("view", fx("view.json")), answer: c.blindContractProblems("answer", fx("answer.json"), { labels: fReq.labels }), flagged: c.blindContractProblems("flagged", fx("flagged.json"), { labels: fReq.labels }), unavailable: c.blindContractProblems("unavailable", fx("unavailable.json")) };
  ok(Object.values(fixturesOk).every((p) => p.length === 0), `every contract fixture validates: ${Object.entries(fixturesOk).map(([k, p]) => `${k} ${p.length ? p[0] : "ok"}`).join(", ")}`);
  const fStrip = fx("strip.json");
  const parsedFx = c.parseBlindAnswer(fx("answer.json").answer, fStrip);
  ok(parsedFx.ok && parsedFx.flagged.join() === "C" && c.blindVerdicts(fStrip, parsedFx.flagged)["f-fixture-1"] === "confirmed", "the fixture answer reads as the judge confirming the black frame C (step 3 of the gateway)");
  const W = loadCraft("worker/blind-worker.js");
  ok(JSON.stringify(W.blindPayload(fx("answer.json").answer)) === JSON.stringify(fx("answer.json")) && JSON.stringify(W.blindPayload({ defect_frames: ["C"] })) === JSON.stringify(fx("flagged.json")), "the worker posts exactly the fixture bodies ({ answer } as it came back, { flagged } from a proxy)");
  const postOf = (x) => c.blindPostProblems(x, { labels: fReq.labels });
  ok(postOf(fx("answer.json")).kind === "answer" && postOf(fx("flagged.json")).kind === "flagged" && postOf(fx("unavailable.json")).kind === "unavailable" && postOf(fx("unavailable.json")).readable === false, "the post validator names each kind (unavailable: no verdict, keep-out without refund)");
  // what breaks the contract
  const reqFx = fx("request.json");
  const leak = { ...reqFx, metadata: { jobId: "job-1" } };
  const withFindings = JSON.parse(JSON.stringify(reqFx));
  withFindings.messages[0].content.push({ type: "text", text: "D1.black-frames: 6 чёрных кадров", findings: [{ id: "f1" }] });
  const thinking = { ...reqFx, thinking: { type: "enabled", budget_tokens: 512 } };
  const schemaDrift = JSON.parse(JSON.stringify(reqFx));
  schemaDrift.output_config.format.schema = { type: "object", properties: { verdict: { type: "string" } } };
  const wrongLabels = JSON.parse(JSON.stringify(reqFx));
  const q = wrongLabels.messages[0].content.at(-1);
  q.text = q.text.replace("A, B, C, D, E, F.", "A, B, C.");
  const notJpeg = JSON.parse(JSON.stringify(reqFx));
  notJpeg.messages[0].content[1].source.data = "iVBORw0KGgo=";
  const tooManyMsgs = { ...reqFx, messages: [...reqFx.messages, { role: "assistant", content: "{" }] };
  const badReqs = { leak, withFindings, thinking, schemaDrift, wrongLabels, notJpeg, tooManyMsgs };
  const badProblems = Object.fromEntries(Object.entries(badReqs).map(([k, x]) => [k, c.blindRequestProblems(x).problems]));
  ok(Object.values(badProblems).every((p) => p.length > 0) && badProblems.withFindings.some((p) => /findings/.test(p)) && badProblems.withFindings.some((p) => /names a defect code/.test(p)) && badProblems.leak.some((p) => /metadata/.test(p)), `a request that is not blind or not the judge's is refused: ${Object.entries(badProblems).map(([k, p]) => `${k} (${p[0]})`).join("; ").slice(0, 400)}`);
  // Cyrillic code ids (Н8., З7., К10.) are named codes too; Russian words, labels and the question are not
  const withText = (text) => {
    const x = JSON.parse(JSON.stringify(reqFx));
    const last = x.messages[0].content.at(-1);
    last.text = `${text}\n${last.text}`;
    return c.blindRequestProblems(x).problems.some((p) => /names a defect code/.test(p));
  };
  const leaks = ["Н8.fallback-glyph", "код З7.click-at-cut", "(К10.black-bars)", "D1.black-frames", "frozen_frames"];
  const clean = ["Кадр Z", "Кадр K27", "чёрный кадр", "Н8", "заметкаН8.x", "black_framesX"];
  ok(leaks.every((t) => c.LEAK_TEXT.test(t)) && !clean.some((t) => c.LEAK_TEXT.test(t)), `LEAK_TEXT: Cyrillic and Latin code ids and the gateway's names match, plain words and labels do not (${leaks.filter((t) => !c.LEAK_TEXT.test(t)).concat(clean.filter((t) => c.LEAK_TEXT.test(t))).join(", ") || "all as expected"})`);
  ok(withText("код З7.click-at-cut") && withText("Н8.fallback-glyph") && !withText("Кадр Z"), "a request whose text names a Cyrillic code id (З7., Н8.) is refused");
  ok(c.blindViewProblems({ ...fx("view.json"), since: 1760000000000 }).problems.length === 0 && c.blindViewProblems({ ...fx("view.json"), since: "yesterday" }).problems.some((p) => /since/.test(p)), "a view may carry since (ms, the worker's 20 h rule for a check named by hand)");
  const dryReq = c.blindRequestProblems(body);
  ok(dryReq.problems.length === 12 && dryReq.problems.every((p) => /placeholder/.test(p)) && c.blindRequestProblems(body, { placeholders: true }).problems.length === 0, "a dry-run request (frames left out) is the contract's shape but never a real request: placeholders pass only when asked");
  const badPosts = {
    both: { answer: fx("answer.json").answer, flagged: ["C"] },
    unavailableFalse: { unavailable: false },
    empty: {},
    extra: { unavailable: true, why: "timeout" },
    longLabel: { flagged: ["TOO-LONG-LABEL"] },
    tooMany: { flagged: Array.from({ length: 65 }, () => "A") },
    unknownLabel: { flagged: ["Z"] },
    notMessage: { answer: { defect_frames: ["C"] } },
  };
  const bp = Object.fromEntries(Object.entries(badPosts).map(([k, x]) => [k, postOf(x).problems]));
  ok(Object.values(bp).every((p) => p.length > 0), `posts the gateway refuses or the worker never sends are problems: ${Object.entries(bp).map(([k, p]) => `${k} (${p[0]})`).join("; ").slice(0, 400)}`);
  const cut = postOf({ answer: { ...fx("answer.json").answer, stop_reason: "max_tokens" } });
  const strangeOnly = postOf({ answer: { ...fx("answer.json").answer, content: [{ type: "text", text: '{"defect_frames":["Q"]}' }] } });
  ok(cut.problems.length === 0 && cut.readable === false && /cut off/.test(cut.why) && strangeOnly.problems.length === 0 && strangeOnly.readable === false && strangeOnly.unknown.join() === "Q", "a cut-off answer or one naming only strange frames is a valid post that reads as no verdict (the gateway's step 3 decides, never a refund by default)");
  ok(c.blindContractProblems("flagged", fx("unavailable.json")).length === 1 && c.blindContractProblems("listing", { jobs: [{ jobId: "b", since: 2 }, { jobId: "a", since: 1 }] }).some((p) => /oldest first/.test(p)) && c.blindContractProblems("view", { ...fx("view.json"), findings: [] }).some((p) => /findings never leave/.test(p)) && c.blindContractProblems("view", { status: "refunded" }).length === 0, "the wrong kind, a listing out of order, a view with the findings are refused; a check no longer waiting is just its status");
  const est = c.estimateBlindCost(strip, { width: 512, height: 288 });
  ok(est.tokens.images === 12 * c.imageTokens(512, 288) && est.usd.cold > est.usd.warm && est.usd.cold < 0.005, `dry-run cost: ${est.tokens.images} image tokens, $${est.usd.cold.toFixed(5)} cold / $${est.usd.warm.toFixed(5)} warm (17 §11: Haiku over 12 frames)`);

  // ---------------------------------------------------------------- reading the answer
  const inside = strip.findings[0].labels[0];
  const outside = strip.frames.map((f) => f.label).find((l) => !strip.findings[0].labels.includes(l));
  const api = (obj, stop = "end_turn") => ({ type: "message", role: "assistant", stop_reason: stop, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(obj) }] });
  const p1 = c.parseBlindAnswer(api({ defect_frames: [inside.toLowerCase(), `Кадр ${outside}`, "Q7"], note: "чёрный кадр" }), strip);
  ok(p1.ok && p1.flagged.join() === [inside, outside].join() && p1.unknown.join() === "Q7" && p1.note === "чёрный кадр", "a Messages API response: the last text block; labels normalised; a label outside the strip is dropped and listed");
  ok(c.parseBlindAnswer("```json\n{\"defect_frames\":[]}\n```", strip).ok && c.parseBlindAnswer({ defect_frames: [] }, strip).ok && c.parseBlindAnswer({ type: "text", text: "{\"defect_frames\":[\"A\"]}" }, strip).flagged.join() === "A", "a fenced string, a bare object or a text block are read too");
  const bad = [api({ defect_frames: [] }, "refusal"), api({ defect_frames: [] }, "max_tokens"), "нет", { defect_frames: "A" }, { frames: [] }, null, { content: [{ type: "thinking", thinking: "" }] }].map((x) => c.parseBlindAnswer(x, strip));
  ok(bad.every((x) => !x.ok && x.error), `no verdict from a refusal, a cut-off answer, prose or a wrong shape (${bad.map((x) => x.error).join("; ")})`);
  const strangers = c.parseBlindAnswer(api({ defect_frames: ["Кадр 1", "Frame 7", "Q9"] }), strip);
  ok(!strangers.ok && /not in the strip/.test(strangers.error), "an answer that names only frames outside the strip is no verdict (an empty reading would cancel real defects)");
  ok(c.parseBlindAnswer(api({ defect_frames: [`Frame ${inside}`] }), strip).flagged.join() === inside, "«Frame A» is read as A");
  const outsideAll = strip.frames.map((f) => f.label).filter((l) => !strip.findings[0].labels.includes(l));
  const style = c.parseBlindAnswer(api({ defect_frames: [inside, ...outsideAll] }), strip);
  ok(!style.ok && /look of the clip/.test(style.error) && c.decideAfterBlind(check, { refund: policy, freeRegenerationsLeft: 1 }, api({ defect_frames: [inside, ...outsideAll] })).decision.action === "keep-out", `a judge that flags most frames away from the signals (${outsideAll.length} of ${outsideAll.length}) judges the look: no verdict, no refund`);

  // ---------------------------------------------------------------- the decision after the judge
  const state = { refund: policy, freeRegenerationsLeft: 1 };
  const yes = c.decideAfterBlind(check, state, api({ defect_frames: [inside] }));
  ok(yes.decision.action === "regenerate" && yes.decision.refund.code === "black_frames" && yes.blind[check.defects[0].finding] === "confirmed" && yes.parse.ok, "the judge named a frame inside the finding: confirmed → refund and the one free regeneration");
  const no = c.decideAfterBlind(check, state, api({ defect_frames: outside ? [outside] : [] }));
  ok(no.decision.action === "accept" && no.decision.intoProject && no.blind[check.defects[0].finding] === "false-positive", "the judge saw nothing there (or only elsewhere): the signal is cancelled, the clip goes in");
  const unread = c.decideAfterBlind(check, state, "the judge timed out");
  ok(unread.decision.action === "keep-out" && unread.decision.refund === null && !unread.decision.intoProject && /не дал ответа/.test(unread.decision.reason) && !unread.parse.ok, "an unreadable answer is no verdict: no refund, the clip kept out, the creator may still ask a person");
  ok(c.decideGeneration(check, { ...state, blindUnavailable: true }).action === "keep-out" && c.decideGeneration(check, { ...state, blindUnavailable: true }).refund === null, "decideGeneration with blindUnavailable: keep-out, nothing refunded");
  ok(c.decideGeneration(check, { ...state, blindUnavailable: true, blind: { [check.defects[0].finding]: "confirmed" } }).action === "regenerate", "a verdict already given still counts when a later call fails");
  const noPolicy = c.decideAfterBlind(check, { freeRegenerationsLeft: 1 }, api({ defect_frames: [inside] }));
  ok(noPolicy.decision.action === "keep-out" && noPolicy.decision.refund === null, "confirmed, but the gateway's RefundPolicy is missing: still no metric refund");
  ok(noPolicy.decision.shadowRefund?.code === "black_frames" && noPolicy.decision.shadowRefund.evidence.shadow === true && noPolicy.decision.shadowRefund.jobId === "job-1", "…the refund the policy held back is handed over as a shadow case for a person's review (never sent)");
  ok(unread.decision.shadowRefund === null && yes.decision.shadowRefund === null, "no shadow case without the judge's confirmation, and none beside a real refund");
  const tb = new c.ReportBuilder({ kind: "generation", duration: 2.5 }, "generated", { id: "cr-tech", createdAt });
  tb.add("D4.wrong-duration", [{ time: [0, 2.5], value: 2.5, measured: "длительность 2,5 с вместо 5 с", confidence: 0.99 }]);
  tb.add("D1.black-frames", [{ time: [1, 1.1], measured: "чёрный кадр", confidence: 0.97 }]);
  const tech = c.decideAfterBlind(c.genCheckFromReport(tb.finish(), { kind: "video", durationSec: 5 }, { jobId: "job-2" }), state, "ignored");
  ok(tech.parse === null && tech.decision.action === "regenerate" && tech.decision.refund.code === "wrong_duration", "a measured technical defect decides alone: the answer is not even read");

  // ---------------------------------------------------------------- frames rendered by FFmpeg
  const clip = path.join(tmp, "gen.mp4");
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4", "-vf", "drawbox=enable='between(n,30,35)':x=0:y=0:w=iw:h=ih:color=black:t=fill", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", clip], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
  const real = await checkGeneration(clip, spec, { jobId: "job-3", attempt: 1, createdAt });
  const d = c.decideGeneration(real, state);
  ok(real.verdict === "defect" && real.defects[0].gateway === "black_frames" && d.action === "blind-check", "a real clip with 6 black frames: the check sends it to the blind judge");
  const framesDir = path.join(tmp, "frames");
  const frames = await renderBlindFrames(clip, d.blindCheck, { outDir: framesDir });
  const jpeg = (buf) => buf[0] === 0xff && buf[1] === 0xd8 && buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9;
  ok(frames.length === d.blindCheck.frames.length && frames.every((f, i) => f.label === d.blindCheck.frames[i].label && f.width === 512 && f.height === 288 && jpeg(Buffer.from(f.data, "base64")) && fs.existsSync(f.file)), `${frames.length} JPEG frames, 512×288, in the strip's order, written as <label>.jpg`);
  const darkest = [...frames].sort((a, b) => a.data.length - b.data.length)[0];
  ok(d.blindCheck.findings[0].labels.includes(darkest.label), `the black moment is in the strip under a neutral label (${darkest.label}, the smallest picture)`);
  const realBody = c.buildBlindRequest(d.blindCheck, frames);
  ok(realBody.messages[0].content.filter((x) => x.type === "image").every((x) => x.source.data.length > 100 && !x.source.data.startsWith("<")), "the request carries the real frames");
  let threw = null;
  try {
    await renderBlindFrames(path.join(tmp, "gone.mp4"), d.blindCheck);
  } catch (e) {
    threw = e;
  }
  ok(threw?.name === "MediaError" && threw.kind === "missing", "a missing file is the environment's fault (MediaError missing): no strip, no verdict");

  // ---------------------------------------------------------------- the worker's two steps (CLI)
  const script = path.join(root, "scripts", "craft", "check-generation.mjs");
  const cli = (...a) => spawnSync(process.execPath, [script, ...a], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
  const cliDir = path.join(tmp, "cli-frames");
  const s1 = cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--job", "job-4", "--state", JSON.stringify(state), "--blind-frames", cliDir);
  const one = s1.status === 0 ? JSON.parse(s1.stdout) : null;
  const req = one?.blind?.requestFile && fs.existsSync(one.blind.requestFile) ? JSON.parse(fs.readFileSync(one.blind.requestFile, "utf8")) : null;
  ok(one && one.decision.action === "blind-check" && one.blind.frames.length === one.decision.blindCheck.frames.length && one.blind.frames.every((f) => !("data" in f) && fs.existsSync(f.file)) && one.blind.estimate.usd.cold > 0 && s1.stdout.length < 200_000, "step 1 with --blind-frames: frames as files, the request beside them, the line itself stays small");
  ok(req && req.messages[0].content.filter((x) => x.type === "image").length === one.blind.frames.length && req.output_config.format.schema.required[0] === "defect_frames", "request.json is the judge's Messages API body with the frames inside");
  const realReq = req ? c.blindRequestProblems(req) : null;
  ok(realReq && realReq.problems.length === 0 && realReq.labels.join() === one.decision.blindCheck.frames.map((f) => f.label).join(), `the real request.json of step 1 holds the blind contract (${realReq ? realReq.problems.slice(0, 2).join("; ") || "no problems" : "no request"})`);
  const step1 = path.join(tmp, "step1.json");
  fs.writeFileSync(step1, s1.stdout);
  const answer = path.join(tmp, "answer.json");
  fs.writeFileSync(answer, JSON.stringify(api({ defect_frames: one.decision.blindCheck.findings[0].labels.slice(0, 1) })));
  const s2 = cli("--decide", step1, "--state", JSON.stringify(state), "--blind-answer", answer);
  const two = s2.status === 0 ? JSON.parse(s2.stdout) : null;
  ok(two && two.decision.action === "regenerate" && two.decision.refund.code === "black_frames" && two.decision.refund.jobId === "job-4" && two.decision.nextAttempt === 2 && two.parse.ok, "step 2 --decide with the judge's answer: refund the first clip, regenerate as attempt 2 (no FFmpeg run)");
  const s2u = cli("--decide", step1, "--state", JSON.stringify(state), "--blind-unavailable");
  ok(s2u.status === 0 && JSON.parse(s2u.stdout).decision.action === "keep-out" && JSON.parse(s2u.stdout).decision.refund === null, "step 2 --blind-unavailable: keep-out, nothing refunded");
  fs.writeFileSync(answer, "сломанный ответ");
  const s2b = cli("--decide", step1, "--state", JSON.stringify(state), "--blind-answer", answer);
  ok(s2b.status === 0 && JSON.parse(s2b.stdout).decision.action === "keep-out" && JSON.parse(s2b.stdout).parse.ok === false, "step 2 with an answer that is not one: no verdict, keep-out");
  const linted = path.join(tmp, "linted.json");
  fs.writeFileSync(linted, JSON.stringify({ ...one, lint: { warnings: [], textInPrompt: false, warned: ["black_frames"] } }));
  fs.writeFileSync(answer, JSON.stringify({ defect_frames: one.decision.blindCheck.findings[0].labels }));
  ok(JSON.parse(cli("--decide", linted, "--state", JSON.stringify(state), "--blind-answer", answer).stdout).decision.action === "keep-out", "step 2 keeps step 1's linter waivers (warned codes are not refunded)");
  ok(cli("--decide", step1, "--state", JSON.stringify(state)).status === 2 && cli("--decide", step1, "--blind-unavailable", "--blind-answer", answer).status === 2 && cli("--decide", answer, "--blind-unavailable").status === 2 && cli(clip, "--decide", step1, "--blind-unavailable").status === 2, "step 2 refuses: no answer flag, both flags, a file that is not a check, a file argument");
  const busy = path.join(tmp, "busy");
  fs.mkdirSync(busy);
  fs.writeFileSync(path.join(busy, "notes.txt"), "mine");
  ok(cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--blind-frames", busy).status === 2 && fs.readdirSync(busy).join() === "notes.txt", "--blind-frames never writes into a folder with other files in it");
  const rerun = cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--state", JSON.stringify(state), "--blind-frames", cliDir);
  ok(rerun.status === 0 && JSON.parse(rerun.stdout).blind.frames.length === 12, "the same frames folder may be used again for a retry");

  // ---------------------------------------------------------------- the exact frame: rounding, the tail, longer audio
  const jpegSmall = (f) => f.data.length < 6000; // a black 512×288 JPEG is under 1 KB; the test pattern ~16 KB
  const stripCheck = async (name, vf, opts = {}) => {
    const file = path.join(tmp, `${name}.mp4`);
    const audio = opts.audio ? ["-f", "lavfi", "-i", `sine=frequency=440:duration=${opts.audio}`] : [];
    const rr = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4", ...audio, "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", ...(opts.audio ? ["-c:a", "aac"] : []), file], { encoding: "utf8" });
    if (rr.status !== 0) throw new Error(`ffmpeg: ${rr.stderr}`);
    const chk = await checkGeneration(file, { kind: "video", durationSec: opts.audio ?? 4, width: 640, height: 360 }, { jobId: `job-${name}`, attempt: 1, createdAt });
    const dec = c.decideGeneration(chk, state);
    if (dec.action !== "blind-check") return { chk, dec, frames: null };
    return { file, chk, dec, frames: await renderBlindFrames(file, dec.blindCheck) };
  };
  // one black frame at n 35 (35/30 = 1.16667 s, in the strip as 1.167: a seek there gave frame 36) and one at n 95
  const odd = await stripCheck("odd", "drawbox=enable='eq(n,35)+eq(n,95)':x=0:y=0:w=iw:h=ih:color=black:t=fill");
  const oddInside = odd.frames ? odd.dec.blindCheck.findings.flatMap((f) => f.labels) : [];
  ok(odd.frames && odd.chk.defects.length === 2 && odd.dec.blindCheck.findings.every((f) => f.labels.length >= 1) && oddInside.every((l) => jpegSmall(odd.frames.find((f) => f.label === l))) && odd.frames.filter((f) => !oddInside.includes(f.label)).every((f) => !jpegSmall(f)), `single black frames at n 35 and 95: every strip frame inside a finding shows the black frame, every other one the picture (${odd.frames?.filter((f) => oddInside.includes(f.label)).map((f) => `${f.label}=n${f.frame}`).join(", ")})`);
  // black from n 111 to the clip's end: the last frame (3.967 s) used to give no picture at all
  const tail = await stripCheck("tail", "drawbox=enable='gte(n,111)':x=0:y=0:w=iw:h=ih:color=black:t=fill");
  const tailInside = tail.frames ? tail.dec.blindCheck.findings[0].labels : [];
  ok(tail.frames && tail.frames.length === 12 && tailInside.length >= 2 && tailInside.every((l) => jpegSmall(tail.frames.find((f) => f.label === l))) && tail.frames.some((f) => f.frame === 119), `a black tail to the end: the strip renders, its last frame (n 119) included, and the frames inside the finding are black (${tailInside.join(", ")})`);
  // an audio track a second longer than the picture: strip times past the last frame show the last frame
  const longer = await stripCheck("longer", "drawbox=enable='gte(n,111)':x=0:y=0:w=iw:h=ih:color=black:t=fill", { audio: 5 });
  ok(longer.frames && longer.chk.report.target.duration > 4.5 && longer.frames.length === 12 && longer.frames.every((f) => f.frame == null || f.frame <= 119) && longer.dec.blindCheck.findings[0].labels.every((l) => jpegSmall(longer.frames.find((f) => f.label === l))), `audio longer than the picture (${longer.chk.report.target.duration?.toFixed(2)} s): frames are clamped to the picture's last frame, none is lost`);
  const { lastFrameIndex, frameIndexAt } = loadCraft("signals/blind.js");
  ok(lastFrameIndex({ duration: 5, video: { width: 1, height: 1, fps: 30, frames: 120, duration: 4 } }) === 119 && lastFrameIndex({ duration: 5, video: { width: 1, height: 1, fps: 30, frames: null, duration: 4 } }) === 119 && lastFrameIndex({ duration: 4, video: { width: 1, height: 1, fps: 30 } }) === 119 && frameIndexAt(1.067, 30, 119) === 32 && frameIndexAt(9, 30, 119) === 119, "the picture's last frame comes from the stream (frame count, then its length, then the container's); a strip time maps to its frame number");
  // no picture to take: "no-frame", not a broken file
  const voice = path.join(tmp, "voice.m4a");
  spawnSync(FF, ["-hide_banner", "-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "aac", voice]);
  let nf = null;
  try {
    await renderBlindFrames(voice, odd.dec.blindCheck);
  } catch (e) {
    nf = e;
  }
  ok(nf?.kind === "no-frame" && !media.isFileFault(nf) && media.isEnvironmentFault(nf), "a strip that cannot be rendered is MediaError «no-frame»: never read as a broken delivery (no refund), no verdict");

  // ---------------------------------------------------------------- writing never follows a link
  const linkDir = path.join(tmp, "links");
  fs.mkdirSync(linkDir);
  const victim = path.join(tmp, "victim.txt");
  fs.writeFileSync(victim, "keep me");
  let linked = false;
  try {
    fs.symlinkSync(victim, path.join(linkDir, "A.jpg"), "file");
    linked = true;
  } catch {
    linked = false; // no symlink privilege on this Windows account: the replace-in-place path is checked below
  }
  if (linked) {
    writeNewFile(path.join(linkDir, "A.jpg"), Buffer.from("frame"));
    ok(fs.readFileSync(victim, "utf8") === "keep me" && !fs.lstatSync(path.join(linkDir, "A.jpg")).isSymbolicLink() && fs.readFileSync(path.join(linkDir, "A.jpg"), "utf8") === "frame", "a link named like a frame is replaced, its target untouched");
    fs.rmSync(path.join(linkDir, "A.jpg"));
    fs.symlinkSync(victim, path.join(linkDir, "B.jpg"), "file");
    ok(cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--state", JSON.stringify(state), "--blind-frames", linkDir).status === 2 && fs.readFileSync(victim, "utf8") === "keep me", "--blind-frames refuses a folder with a link in it");
  } else console.log("· file symlinks not permitted here: checked with a junction below");
  // a directory junction needs no privilege on Windows (a plain symlink elsewhere): a link to a folder named like a frame
  const victimDir = path.join(tmp, "victim-dir");
  fs.mkdirSync(victimDir);
  fs.writeFileSync(path.join(victimDir, "keep.txt"), "keep me");
  const jDir = path.join(tmp, "junction-frames");
  fs.mkdirSync(jDir);
  fs.symlinkSync(victimDir, path.join(jDir, "C.jpg"), "junction");
  ok(cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--state", JSON.stringify(state), "--blind-frames", jDir).status === 2 && fs.readdirSync(victimDir).join() === "keep.txt", "--blind-frames refuses a folder with a link (a junction) named like a frame");
  writeNewFile(path.join(jDir, "C.jpg"), Buffer.from("frame"));
  ok(fs.readdirSync(victimDir).join() === "keep.txt" && fs.lstatSync(path.join(jDir, "C.jpg")).isFile() && fs.readFileSync(path.join(jDir, "C.jpg"), "utf8") === "frame", "writing a frame over a link removes the link itself; nothing is written through it");
  fs.writeFileSync(path.join(tmp, "plain.jpg"), "old");
  writeNewFile(path.join(tmp, "plain.jpg"), "new");
  ok(fs.readFileSync(path.join(tmp, "plain.jpg"), "utf8") === "new", "an earlier try's frame is replaced");

  // ---------------------------------------------------------------- step 2 refuses what it cannot map
  const moved = JSON.parse(fs.readFileSync(step1, "utf8"));
  const fr = moved.decision.blindCheck.frames;
  [fr[0].label, fr[1].label] = [fr[1].label, fr[0].label];
  const movedFile = path.join(tmp, "moved.json");
  fs.writeFileSync(movedFile, JSON.stringify(moved));
  fs.writeFileSync(answer, JSON.stringify({ defect_frames: one.decision.blindCheck.findings[0].labels }));
  const sm = cli("--decide", movedFile, "--state", JSON.stringify(state), "--blind-answer", answer);
  ok(sm.status === 2 && /differs from the one the judge saw/.test(sm.stderr) && !sm.stdout.trim(), "step 2 with a strip that is not the one the judge saw: exit 2, no decision (the labels would land on other frames)");
  ok(cli("--decide", step1, "--state", JSON.stringify({ ...state, blind: { [one.decision.blindCheck.findings[0].id]: "false-positive" } }), "--blind-answer", answer).status === 2, "…also when another --state changes what waits for the judge");
  const acted = JSON.parse(fs.readFileSync(step1, "utf8"));
  acted.decision = { ...acted.decision, action: "regenerate", blindCheck: null };
  const actedFile = path.join(tmp, "acted.json");
  fs.writeFileSync(actedFile, JSON.stringify(acted));
  const twice = cli("--decide", actedFile, "--state", JSON.stringify(state), "--blind-unavailable");
  ok(twice.status === 2 && /not "blind-check"/.test(twice.stderr), "step 2 after a decision that was not a blind check: exit 2 (it was acted on in step 1; a second regeneration is not guarded)");

  // ---------------------------------------------------------------- arguments in order
  const asPrompt = cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--state", JSON.stringify(state), "--prompt", "--decide");
  ok(asPrompt.status === 0 && JSON.parse(asPrompt.stdout).lint && JSON.parse(asPrompt.stdout).check, "a prompt that reads «--decide» is a prompt, not a mode");
  const pf = path.join(tmp, "prompt.txt");
  fs.writeFileSync(pf, "Девушка держит в руках вывеску «Кофе с собой и десерты»");
  const viaFile = cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--prompt-file", pf);
  ok(viaFile.status === 0 && JSON.parse(viaFile.stdout).lint.warned.includes("morphing") && JSON.parse(viaFile.stdout).check.spec.textInPrompt === true, "--prompt-file: the prompt from a UTF-8 file, linted the same");
  ok(cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--bogus").status === 2 && cli(clip, clip, "--attempt", "1", "--spec", JSON.stringify(spec)).status === 2 && cli(clip, "--attempt", "1", "--attempt", "2", "--spec", JSON.stringify(spec)).status === 2 && cli(clip, "--attempt", "1", "--spec", JSON.stringify(spec), "--prompt", "x", "--prompt-file", pf).status === 2, "unknown options, two files, an option twice, --prompt with --prompt-file: exit 2");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : "\nall blind-judge checks passed");
process.exit(failures ? 1 : 0);
