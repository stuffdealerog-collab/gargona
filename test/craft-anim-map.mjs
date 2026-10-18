// Animation map (gargona.anim-map/1, E5.1) of the motion runtime, headless: private offscreen Electron
// windows through scripts/craft/anim-map.mjs (no app instance, a temporary profile, no network).
// Two sample compositions with known motion (test/fixtures/craft/compositions/*.html):
//  - every layer, property, start, duration, easing and value matches what the code wrote;
//  - per-frame layer boxes agree with the map's own prediction (valueAt) and show text leaving the frame;
//  - taking a map changes nothing the composition shows; scrubbing back after a root tween ended works.
//   node test/craft-anim-map.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { loadCraft, root } from "./fixtures/craft/build.mjs";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const require = createRequire(import.meta.url);
const electron = require("electron");
const craft = loadCraft();
const comps = path.join(root, "test", "fixtures", "craft", "compositions");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-map-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const near = (a, b, tol = 1e-3) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tol;

function run(file, args) {
  const out = path.join(tmp, `${path.basename(file, ".html")}-${Math.random().toString(36).slice(2, 8)}.json`);
  const env = electronEnv();
  const r = spawnSync(electron, [path.join(root, "scripts", "craft", "anim-map.mjs"), path.isAbsolute(file) ? file : path.join(comps, file), "--duration", "4", ...args, "--out", out], { env: assertOffscreen(env), encoding: "utf8", timeout: 120000 });
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`anim-map ${file} failed (${r.status}):\n${r.stderr}`);
  if (/composition error/.test(r.stderr || "")) console.log(`  ${file}: ${r.stderr.trim()}`);
  return JSON.parse(fs.readFileSync(out, "utf8"));
}

try {
  // ---------------------------------------------------------------- basic.html
  const m = run("basic.html", ["--frames", "10", "--glyphs"]);
  const problems = craft.validateAnimMap(m);
  ok(problems.length === 0, `basic: map is a valid ${craft.ANIM_MAP_SCHEMA}${problems.length ? `: ${problems.slice(0, 5).join("; ")}` : ""}`);
  ok(m.engines.gsap && m.engines.waapi, `basic: engines seen (gsap ${m.engines.gsap}, waapi)`);
  const layer = (id) => m.layers.find((l) => l.id === id);
  const anims = (l, prop) => m.animations.filter((a) => a.layer === l && (!prop || a.property === prop));
  const title = layer("title");
  ok(title && title.contract && title.name === "Заголовок" && title.role === "title" && title.kind === "text" && title.edit.join() === "x,y,opacity,text", "basic: contract layer title with name, role, kind and data-edit");
  ok(title && title.font && /Inter/.test(title.font.family) && title.font.size === 64, `basic: title font recorded (${title && JSON.stringify(title.font)})`);
  const [ty] = anims("title", "y");
  const [to] = anims("title", "opacity");
  ok(ty && near(ty.start, 0.2) && near(ty.duration, 0.8) && ty.ease === "expo.out" && near(ty.from, 120) && near(ty.to, 0) && ty.unit === "px", "basic: title y 120 → 0 px, 0.2 s + 0.8 s, expo.out");
  ok(to && near(to.from, 0) && near(to.to, 1) && to.group === ty.group, "basic: title opacity 0 → 1 in the same tween");
  const g = m.groups.find((x) => x.id === ty.group);
  ok(g && g.method === "from" && g.declared && g.declared.y === 120 && g.declared.ease === "expo.out" && g.timeline === "tl0", "basic: the tween's method and the vars the code wrote (instrumented call)");
  const cards = ["card-1", "card-2", "card-3"].map((id) => anims(id, "x")[0]);
  ok(cards.every(Boolean) && cards.every((a, i) => near(a.start, 0.5 + i * 0.1) && near(a.from, -300) && near(a.to, 0) && a.ease === "power2.out"), "basic: staggered cards x −300 → 0 at 0.5 / 0.6 / 0.7 s");
  const cg = cards[0] && m.groups.find((x) => x.id === cards[0].group);
  ok(cg && cg.stagger && cg.method === "fromTo" && cg.declaredFrom && cg.declaredFrom.x === -300 && cards.every((a) => a.group === cg.id), "basic: one fromTo group with stagger and the declared from-vars");
  ok(cg && g && g.call < cg.call, "basic: call order follows the code");
  const [badge] = anims("#badge", "rotate");
  ok(badge && !layer("#badge").contract && near(badge.start, 1) && near(badge.from, 0) && near(badge.to, 90) && badge.unit === "deg" && badge.ease === "back.out(1.7)", "basic: root-level tween (no contract) rotate 0 → 90 deg from 1 s, back.out");
  ok(m.eases["back.out(1.7)"]?.overshoot === true && m.eases["expo.out"]?.overshoot === false, "basic: eases sampled, overshoot flagged");
  const [pulse] = anims("#pulse");
  ok(pulse && pulse.engine === "css" && pulse.property === "transform" && near(pulse.start, 0.5) && near(pulse.duration, 1) && pulse.repeat === 1 && near(pulse.end, 2.5) && pulse.ease === "ease-in-out", "basic: CSS animation in the same schema (transform, 0.5 s delay, 2 iterations, ease-in-out)");
  const counter = m.animations.find((a) => m.layers.find((l) => l.id === a.layer)?.kind === "object");
  ok(counter && counter.property === "value" && near(counter.from, 0) && near(counter.to, 100) && counter.ease === "none", "basic: plain object (counter) value 0 → 100");
  const [tail] = anims("#tail", "x");
  ok(tail && near(tail.start, 2) && near(tail.to, 1500), "basic: #tail x → 1500 from the label time");
  ok(m.labels.some((l) => l.name === "outro" && near(l.time, 2)) && m.events.some((e) => e.kind === "call" && near(e.time, 2.5)), "basic: label outro at 2 s and a call at 2.5 s");
  ok(m.timelines[0]?.paused && m.timelines[0]?.clock?.driver === "composition" && m.timelines[0].clock.scale === 1 && m.timelines[0].clock.offset === 0, "basic: paused timeline driven by onFrame → identity clock");
  ok(m.animations.every((a) => /^anim:.+:\d+$/.test(a.key)) && ty.key === "anim:title:0" && cards[1].key === "anim:card-2:0", "basic: override keys anim:<layer>:<k>");
  // per-frame boxes
  const f = m.frames;
  ok(f && f.fps === 10 && f.times.length === 41, `basic: 41 frames at 10 fps (${f && f.times.length})`);
  const at = (id, t) => f.boxes[id][f.times.findIndex((x) => Math.abs(x - t) < 1e-6)];
  ok(at("title", 0)[4] === 0 && near(at("title", 1)[1], 100, 0.5) && at("title", 1)[4] === 1, "basic: title box: invisible at 0 s, settled at y 100 by 1 s");
  // The map predicts the render: title top = 100 + y(t), from the map's own ease samples.
  const predicted = 100 + craft.valueAt(m, ty, 0.6);
  ok(near(at("title", 0.6)[1], predicted, 1.5), `basic: box at 0.6 s matches the map's prediction (${at("title", 0.6)[1]} vs ${predicted.toFixed(1)})`);
  const tailEnd = at("#tail", 3);
  ok(tailEnd && tailEnd[0] + tailEnd[2] > m.composition.width && tailEnd[0] > 2600, `basic: #tail box leaves the frame at 3 s (x ${tailEnd && tailEnd[0]})`);
  const gl = f.glyphs && f.glyphs.title && f.glyphs.title[20];
  ok(gl && gl.chars === "Gargonacraft" && gl.rects.length === 12 * 4 && gl.rects[0] >= 100, `basic: glyph boxes of the title (${gl && gl.chars})`);
  const motion = craft.layerMotion(m, "card-1");
  ok(motion.some((x) => x.speed > 100) && near(motion[motion.length - 1].speed, 0), "basic: layer speeds from boxes (moving, then still)");

  // ---------------------------------------------------------------- advanced.html
  const a = run("advanced.html", ["--frames", "5"]);
  const p2 = craft.validateAnimMap(a);
  ok(p2.length === 0, `advanced: valid map${p2.length ? `: ${p2.slice(0, 5).join("; ")}` : ""}`);
  const A = (l, prop) => a.animations.filter((x) => x.layer === l && (!prop || x.property === prop));
  const chars = A("headline", "y");
  ok(chars.length === 11 && chars.every((x, i) => near(x.start, 0.2 + i * 0.05) && near(x.from, 40) && near(x.to, 0)), `advanced: SplitText chars (${chars.length}) stay in one layer, staggered 0.05 s`);
  ok(a.targets.filter((t) => t.layer === "headline" && t.part).length === 11 && new Set(chars.map((x) => x.group)).size === 1, "advanced: chars are parts of the headline layer, one group");
  const [cx] = A("#dot", "attr:cx");
  ok(cx && near(cx.from, 20) && near(cx.to, 180) && a.layers.find((l) => l.id === "#dot").kind === "svg", "advanced: SVG attr cx 20 → 180");
  const [blink] = A("#blink", "opacity");
  ok(blink && blink.repeat === 3 && blink.yoyo && near(blink.end, 1.5) && near(blink.to, 0.2), "advanced: repeat 3 + yoyo, ends at 1.5 s");
  const kf = A("#kf", "x");
  ok(kf.length === 2 && near(kf[0].to, 200) && near(kf[1].start, 0.5) && near(kf[1].to, 100) && a.groups.find((x) => x.id === kf[0].group).keyframes, "advanced: keyframes as two segments of one group");
  const [fast] = A("#fast", "x");
  ok(fast && near(fast.start, 1) && near(fast.duration, 0.5) && near(fast.to, 400), "advanced: nested timeline with timeScale 2 → 0.5 s in composition time");
  const over = A("#over", "x");
  ok(over.length === 2 && over[0].overlap && near(over[0].to, 500) && near(over[1].from, 250) && near(over[1].to, 100), "advanced: overlapping tweens: overlap flagged, declared end kept, the later one starts where the first was");
  const [setme] = A("#setme", "opacity");
  ok(setme && setme.duration === 0 && near(setme.from, 1) && near(setme.to, 0.5) && a.groups.find((x) => x.id === setme.group).method === "set", "advanced: set → zero-duration entry with the value before and after");
  const [typed] = A("#typed", "text");
  ok(typed && typed.from === "" && typed.to === "Hello", "advanced: TextPlugin text '' → 'Hello'");
  const [late] = A("#late", "y");
  ok(late && near(late.start, 2.5) && near(late.duration, 1) && near(late.to, 200) && !late.offClock, "advanced: paused tween driven with an offset → composition time 2.5 s");
  ok(!a.warnings.length, `advanced: no warnings (${a.warnings.join("; ")})`);
  const calls = a.groups.filter((x) => x.engine === "gsap" && x.call !== null).map((x) => x.call).sort((p, q) => p - q);
  ok(calls[0] === 0 && calls.every((c, i) => c === i), "advanced: call numbers count the code's calls only (no internal stagger tweens)");

  // ---------------------------------------------------------------- motion metrics by code (full review)
  const quietFull = craft.reviewAnimMap(m, { mode: "full", createdAt: "2026-10-18T00:00:00.000Z" });
  const styleCodes = (r) => r.findings.map((f) => f.code.split(".")[0]).filter((c) => /^M(1|2|3|10|14)$/.test(c));
  ok(craft.validateReport(quietFull).ok && !styleCodes(quietFull).length, `basic: a full review finds no template motion (${styleCodes(quietFull).join(", ") || "none"})`);
  ok(quietFull.metrics.find((x) => x.id === "motion.key-moves")?.value >= 4, "basic: motion metrics attached to the report");
  const tm = run("template-like.html", ["--frames", "10", "--duration", "4"]);
  const full = craft.reviewAnimMap(tm, { mode: "full", createdAt: "2026-10-18T00:00:00.000Z" });
  const got = new Set(styleCodes(full));
  ok(craft.validateReport(full).ok && ["M1", "M2", "M3", "M10", "M14"].every((c) => got.has(c)), `template-like: М1, М2, М3, М10, М14 found (${[...got].join(", ")})`);
  ok(full.findings.filter((f) => /^M(1|2|3|10|14)\./.test(f.code)).every((f) => f.severity === "minor") && full.gates[0].status === "pass", "template-like: style findings stay minor and leave the defects gate alone");
  const defectsOnly = craft.reviewAnimMap(tm, {});
  ok(defectsOnly.mode === "defects-only" && !styleCodes(defectsOnly).length, "the default review is defects only (17 §7 p. 3)");
  const m14 = full.findings.find((f) => f.code === "M14.text-too-short" && f.layers?.[0] === "title");
  ok(m14 && m14.time[1] - m14.time[0] < 1.7, `template-like: the title is shown ${m14 && (m14.time[1] - m14.time[0]).toFixed(1)} s, under the 1.7 s it needs`);

  // ---------------------------------------------------------------- look: М4 tells and М11 strobing by code
  const lk = run("look.html", ["--frames", "10", "--duration", "3"]);
  ok(craft.validateAnimMap(lk).length === 0 && lk.look && lk.look.ground.color === "#0b0d14" && lk.look.ground.luminance < 0.01 && lk.look.times.length === 5, `look: the ground of the composition, sampled at 5 times (${lk.look && lk.look.ground.color})`);
  const lkL = (id) => lk.layers.find((l) => l.id === id)?.look;
  ok(lkL("glass")?.backdrop === 20 && lkL("glass")?.translucent && lkL("title")?.glow === 32 && lkL("fly")?.glow === 0, "look: frosted glass (backdrop 20 px, see-through) and a coloured glow (32 px) on the layers that have them");
  const blobDecor = (lk.look.decor || []).find((d) => d.selector === "#blob");
  ok(blobDecor && blobDecor.look.radial === 1 && blobDecor.look.round && blobDecor.look.blur === 60, "look: a blurred radial blob that is not a layer is found as decoration");
  const lkFull = craft.reviewAnimMap(lk, { mode: "full", createdAt: "2026-10-18T00:00:00.000Z" });
  const m4 = lkFull.findings.find((f) => f.code === "M4.glass-glow");
  ok(craft.validateReport(lkFull).ok && m4 && m4.severity === "question" && !m4.fixes.some((x) => x.auto) && /тёмный фон/.test(m4.evidence.measured) && /свечение/.test(m4.evidence.measured) && /по центру/.test(m4.evidence.measured) && /капля/.test(m4.evidence.measured), `М4: dark ground, glow, centred glass and a blob together are asked as a question (${m4 && m4.evidence.measured})`);
  const m11 = lkFull.findings.filter((f) => f.code === "M11.strobing");
  ok(m11.length === 1 && m11[0].layers[0] === "fly" && m11[0].severity === "major" && m11[0].time[0] >= 0.5 && m11[0].time[1] <= 0.8, `М11: only the card that crosses 1500 px in 0.3 s strobes (${m11.map((f) => f.evidence.measured).join("; ")}); the blurred and the slow one do not`);
  const lkDef = craft.reviewAnimMap(lk, { createdAt: "2026-10-18T00:00:00.000Z" });
  ok(!lkDef.findings.some((f) => /^M(4|11)\./.test(f.code)) && lkDef.skipped.some((s) => s.code === "M11.strobing" && s.reason === "not-implemented"), "the default review leaves М4 (style) and М11 by code (no shutter blur in the runtime yet) to the full review, and says so");
  ok(lkFull.metrics.find((x) => x.id === "motion.look-tells")?.value === 4, "metric motion.look-tells = 4");
  ok(!quietFull.findings.some((f) => f.code.startsWith("M4")), "basic: no М4 on a transparent overlay without glow or glass");

  // ---------------------------------------------------------------- text without the contract
  // the counter's text is written by onUpdate of a root tween: sampled frames must show it
  const cnt = m.layers.find((l) => l.id === "#count");
  const cntAt = (t) => f.glyphs?.["#count"]?.[f.times.findIndex((x) => Math.abs(x - t) < 1e-6)]?.chars;
  ok(cnt && cnt.kind === "text" && !cnt.contract, "basic: the counter's text is a layer although nothing animates the element itself");
  ok(cntAt(0.5) === "33" && cntAt(1) === "67" && cntAt(2) === "100", `basic: sampled glyphs show the text onUpdate wrote at that time (${cntAt(0.5)}, ${cntAt(1)}, ${cntAt(2)})`);
  const tx = run("text.html", ["--width", "1080", "--height", "1920", "--frames", "10", "--glyphs", "--duration", "3"]);
  ok(craft.validateAnimMap(tx).length === 0, `text: valid map${craft.validateAnimMap(tx).length ? `: ${craft.validateAnimMap(tx).slice(0, 3).join("; ")}` : ""}`);
  const h1 = tx.layers.find((l) => l.tag === "h1");
  ok(h1 && h1.kind === "text" && !h1.contract && h1.text === "Static headline" && tx.frames.boxes[h1.id].every(Boolean), "text: a static <h1> without id or contract is a text layer with a box on every frame");
  const capL = tx.layers.find((l) => l.id === "#cap");
  const capBoxes = capL && tx.frames.boxes["#cap"];
  ok(capL && capL.kind === "text" && capBoxes && capBoxes[0] === null && capBoxes[4] === null && capBoxes[6] && capBoxes[25], "text: captions an onFrame writes from 0.5 s become a layer then (no box before)");
  ok(tx.frames.glyphs["#cap"][25]?.chars === "Bugunbizmontajqilamiz", `text: the words are measured as they are written (${tx.frames.glyphs["#cap"][25]?.chars})`);
  ok(!tx.layers.some((l) => l.id === "#empty" || l.tag === "script" || l.tag === "style") && tx.layers.some((l) => l.tag === "text" && l.kind === "text"), "text: no layer for scripts, styles or empty elements; SVG <text> is text");
  const txr = craft.reviewAnimMap(tx, { createdAt: "2026-10-18T00:00:00.000Z" });
  const m8 = txr.findings.find((x) => x.code === "M8.text-outside-frame");
  const n1 = txr.findings.find((x) => x.code === "N1.text-under-ui");
  ok(craft.validateReport(txr).ok && m8 && m8.layers[0] === h1.id && /Static headline/.test(m8.evidence.measured), `text: М8 finds the static headline past the edge (${m8 && m8.evidence.measured})`);
  ok(n1 && n1.layers[0] === "#cap" && n1.time[0] >= 0.45, `text: Н1 finds the unmarked captions under the interface from 0.5 s (${n1 && n1.evidence.measured})`);
  // no text the map can see: М8 and Н1 are not passed, they are skipped
  const blank = craft.reviewAnimMap({ ...tx, layers: tx.layers.filter((l) => l.kind !== "text") }, { createdAt: "2026-10-18T00:00:00.000Z" });
  ok(["M8.text-outside-frame", "N1.caption-under-ui"].every((c) => blank.skipped.some((s) => s.code === c && s.reason === "no-input")) && !blank.engine.detectors.some((d) => d.id.startsWith("M8") || d.id.startsWith("N1")), "a map without visible text skips М8 and Н1 (no input) instead of passing them");

  // ---------------------------------------------------------------- the layer tree (a shipped template)
  // lower-third: #panel holds the name #n and the role #r; findings on the panel would repeat theirs
  const ltFile = path.join(root, "assets", "motion", "templates", "lower-third.html");
  const ltMeta = JSON.parse(/<script type="application\/json" id="gargona-template">([\s\S]*?)<\/script>/.exec(fs.readFileSync(ltFile, "utf8"))[1]);
  const ltParams = Object.fromEntries(Object.entries(ltMeta.params || {}).map(([k, v]) => [k, v.default]));
  const lt = run(ltFile, ["--width", "1080", "--height", "1920", "--frames", "10", "--glyphs", "--duration", String(ltMeta.duration || 5), "--params", JSON.stringify(ltParams)]);
  const ltL = (id) => lt.layers.find((l) => l.id === id);
  ok(craft.validateAnimMap(lt).length === 0 && ltL("#n")?.parent === "#panel" && ltL("#r")?.parent === "#panel" && ltL("#panel")?.parent !== "#n", "lower-third: the map carries the layer tree (#n and #r inside #panel)");
  const ltr = craft.reviewAnimMap(lt, { createdAt: "2026-10-18T00:00:00.000Z" });
  const onPanel = ltr.findings.filter((x) => x.layers?.[0] === "#panel");
  const onKids = ltr.findings.filter((x) => ["#n", "#r"].includes(x.layers?.[0]));
  ok(craft.validateReport(ltr).ok && !onPanel.some((p) => onKids.some((k) => k.code === p.code && k.time[0] < p.time[1] && p.time[0] < k.time[1])), `lower-third: a finding on the panel is not repeated where the name or the role has its own (${onKids.length} on #n/#r, ${onPanel.length} on #panel)`);

  // ---------------------------------------------------------------- runtime edge cases
  const edge = run("edge.html", [
    "--eval",
    `(async () => {
      const kids = () => gsap.globalTimeline.getChildren(false, true, false).length;
      await __gargonaSeek(0.1);
      const start = kids();
      for (let i = 0; i < 300; i++) await __gargonaSeek(((i * 7919) % 400) / 100);
      const after = kids();
      await __gargonaSeek(2);
      const x2 = gsap.getProperty("#dot", "x");
      const map = await gargona.animMap({ frames: { fps: 2 } });
      // a seek asked for while the map holds the page resolves once that frame is done
      const pending = gargona.animMap({ frames: { fps: 4 } });
      await new Promise((r) => setTimeout(r, 30));
      await __gargonaSeek(3.3);
      const done = window.__frameDone;
      await pending;
      return { start, after, x2, warnings: map.warnings, eased: map.animations.filter((a) => a.layer === "#eased"), done };
    })()`,
  ]);
  ok(edge.after <= edge.start + 2, `gsap.set on every frame does not pile up on the root timeline (${edge.start} → ${edge.after} children after 300 seeks)`);
  ok(edge.x2 === 400, `a frame is still drawn right after the clean-up (dot at ${edge.x2} px at 2 s)`);
  ok(edge.warnings.some((w) => /unevenly/.test(w)) && edge.eased.length && edge.eased.every((a) => a.offClock), "a timeline driven through an ease has no straight clock: warned, its times marked as its own");
  ok(edge.done === 3.3, `a seek during the animation map resolves after its frame (onFrame done at ${edge.done})`);

  // ---------------------------------------------------------------- no interference
  const probe = await run("basic.html", [
    "--eval",
    `(async () => {
      const rot = () => Math.round(gsap.getProperty("#badge", "rotation") * 100) / 100;
      const boxes = () => JSON.stringify(gargona.layerBoxes().layers.map((l) => [l.id, l.box]));
      await __gargonaSeek(1.25);
      const before = { rot: rot(), boxes: boxes(), count: document.getElementById("count").textContent };
      const map = await gargona.animMap({ frames: { fps: 5 } });
      const after = { rot: rot(), boxes: boxes(), count: document.getElementById("count").textContent };
      await __gargonaSeek(3.2);
      await __gargonaSeek(1.25);
      const back = { rot: rot(), boxes: boxes(), count: document.getElementById("count").textContent };
      return { before, after, back, time: gargona.time, mapTime: map.time, n: map.animations.length };
    })()`,
  ]);
  ok(probe.before.boxes === probe.after.boxes && probe.before.rot === probe.after.rot && probe.before.count === probe.after.count, "taking a map leaves the shown frame exactly as it was");
  ok(near(probe.time, 1.25) && near(probe.mapTime, 1.25) && probe.n === m.animations.length, "the composition is back at its time; the map from 1.25 s equals the map from 0 s");
  ok(probe.back.rot === probe.before.rot && probe.back.count === probe.before.count && probe.back.boxes === probe.before.boxes, `scrubbing back after root tweens ended shows the same frame (rotation ${probe.back.rot} = ${probe.before.rot})`);
} catch (e) {
  ok(false, e.message);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nall animation-map checks passed");
process.exit(failures ? 1 : 0);
