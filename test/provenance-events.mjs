// Product events of the beta (E19.8): nothing without the creator's consent, an open catalogue, no
// content in events, local first (outbox / ack for an uploader), export and deletion on request, and
// Claude can neither consent nor send events.
//   node test/provenance-events.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const E = require(path.join(root, "dist/main/engine/events.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-events-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UI = { source: "ui" };
const CLAUDE = { source: "claude" };
const home = path.join(tmp, "home");
const dataDir = path.join(home, "data");
const evDir = path.join(dataDir, "events");
const read = () => (fs.existsSync(path.join(evDir, "events.jsonl")) ? fs.readFileSync(path.join(evDir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

try {
  // ------------------------------------------------------------------ catalogue and cleaning
  ok(E.cleanEvent("nope", {}) === null, "an event outside the catalogue is refused");
  const c1 = E.cleanEvent("motion.peak", { peak: "snake.strike", interrupted: true, ms: 312.456, text: "my secret prompt", path: "C:\\Users\\me\\video.mp4" });
  ok(c1.peak === "snake.strike" && c1.interrupted === true && c1.ms === 312 && c1.text === undefined && c1.path === undefined, `only catalogued props survive, numbers are rounded (${JSON.stringify(c1)})`);
  ok(E.cleanEvent("motion.peak", { peak: "Free text with spaces" }).peak === undefined, "an id prop never carries free text");
  ok(E.cleanEvent("task.done", { task: "4" }).task === undefined && E.cleanEvent("task.done", { task: "3" }).task === "3", "enum props take only listed values");

  // ------------------------------------------------------------------ nothing without consent
  const e = new Engine({ cacheDir: path.join(home, "cache") });
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  ok(e.events.dir === evDir, "events live in <home>/data/events");
  await d("project.new", { name: "No consent", width: 1080, height: 1920 });
  const t0 = await d("events.track", { name: "task.done", props: { task: "1", ms: 1000 } });
  e.events.flush();
  ok(t0.recorded === false && !fs.existsSync(evDir), "without consent nothing is recorded and nothing is written");
  const st0 = await d("events.status", {}, CLAUDE);
  ok(st0.recording === false && st0.consent === null && st0.asked === false, "telemetry is off by default (every region), and the creator has not been asked yet");
  const cat = await d("events.catalog", {}, CLAUDE);
  ok(cat.events.length === Object.keys(E.EVENT_CATALOG).length && cat.events.some((x) => x.name === "export.done" && Array.isArray(x.props.preset)), "the event list is open to read");

  // ------------------------------------------------------------------ Claude cannot consent or send
  for (const [m, q] of [["events.setConsent", { given: true }], ["events.track", { name: "task.done", props: { task: "1" } }], ["events.export", {}], ["events.delete", {}], ["events.outbox", {}], ["events.ack", { seq: 1 }]]) {
    let threw = "";
    try {
      await d(m, q, CLAUDE);
    } catch (err) {
      threw = err.message;
    }
    ok(/Claude cannot/.test(threw), `${m} is refused to Claude`);
  }
  ok(!(await d("events.status", {})).recording, "...and consent stays off");

  // ------------------------------------------------------------------ with consent
  const st1 = await d("events.setConsent", { given: true, region: "uz" });
  ok(st1.recording && st1.consent.region === "uz", "the creator's tick turns recording on");
  await d("project.new", { name: "Consent", width: 1080, height: 1920 });
  const [talk] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] }, CLAUDE);
  await d("timeline.addClip", { mediaId: talk.id, duration: 2 }, CLAUDE);
  await d("history.undo", {});
  await d("history.redo", {});
  const t1 = await d("events.track", { name: "motion.peak", props: { peak: "snake.strike", interrupted: false, ms: 420, prompt: "secret" } });
  let threw = "";
  try {
    await d("events.track", { name: "custom.free", props: {} });
  } catch (err) {
    threw = err.message;
  }
  ok(t1.recorded && /Unknown event/.test(threw), "catalogued events are recorded; others are refused");
  // The engine's own events cannot be sent from outside (review of s3): the UI sends only events marked ui.
  const seqBefore = (await d("events.status", {})).recorded;
  const refusals = [];
  for (const name of ["export.done", "media.imported", "session.end", "constructor", "toString", "__proto__"]) {
    try {
      await d("events.track", { name, props: { first: true } });
      refusals.push(`${name}: accepted`);
    } catch (err) {
      refusals.push(/recorded by Gargona itself|Unknown event/.test(err.message) ? "" : `${name}: ${err.message}`);
    }
  }
  ok(refusals.every((x) => !x) && (await d("events.status", {})).recorded === seqBefore, `events.track refuses engine events and prototype names without a crash${refusals.filter(Boolean).length ? ` (${refusals.filter(Boolean)})` : ""}`);
  ok(E.cleanEvent("constructor", {}) === null && E.cleanEvent("hasOwnProperty", {}) === null, "cleanEvent knows only the catalogue's own names");
  ok(cat.events.find((x) => x.name === "export.done").sentBy === "engine" && cat.events.find((x) => x.name === "task.done").sentBy === "ui", "the catalogue says who sends each event");
  ok(["fast.started", "fast.drafts", "fast.chosen", "fast.pro", "fast.stopped"].every((n) => cat.events.find((x) => x.name === n)?.sentBy === "engine") && Array.isArray(cat.events.find((x) => x.name === "export.done").props.mode), "Fast mode events (E10.1) are the engine's; export.done says the mode");
  // The interface's batch (latency samples, animation peaks): one IPC call, each item filtered like events.track.
  const before = (await d("events.status", {})).recorded;
  const many = await d("events.trackMany", { events: [{ name: "input.latency", props: { p95: 31.4, max: 70, lost: 0, samples: 120, during: "idle", note: "secret" } }, { name: "motion.peak", props: { peak: "snake.look", interrupted: true, ms: 180 } }, { name: "export.done", props: { first: true } }, { name: "nope" }, "junk"] });
  ok(many.recorded === 2 && many.refused === 3 && (await d("events.status", {})).recorded === before + 2, `events.trackMany records the interface's events and refuses the rest without failing (${JSON.stringify(many)})`);
  ok(/Claude cannot/.test((await d("events.trackMany", { events: [{ name: "task.done", props: { task: "1" } }] }, CLAUDE).catch((err) => err)).message), "...and is refused to Claude");
  const stUi = await d("events.status", {});
  ok(stUi.asked === true && stUi.uiEvents.includes("task.done") && !stUi.uiEvents.includes("export.done"), "events.status: consent was asked, and which events the interface may send");
  // A consent to an older catalogue counts as not asked: after a change of the catalogue the interface asks again.
  const oldHome = path.join(tmp, "old-consent");
  fs.mkdirSync(path.join(oldHome, "data", "events"), { recursive: true });
  fs.writeFileSync(path.join(oldHome, "data", "events", "state.json"), JSON.stringify({ v: 1, consent: { given: true, at: 1, version: E.EVENTS_VERSION - 1 } }));
  const eOld = new Engine({ cacheDir: path.join(oldHome, "cache") });
  const stOld = await eOld.dispatch("events.status", {}, UI);
  ok(stOld.asked === false && stOld.consent.version === E.EVENTS_VERSION - 1 && stOld.version === E.EVENTS_VERSION, "a consent to an older catalogue version counts as not asked (asked = consent.version === EVENTS_VERSION)");
  eOld.shutdown();
  let job = await d("export.start", { outputPath: path.join(tmp, "out.mp4"), preset: "fast", range: { start: 0, end: 1 } });
  while (job.status === "running") {
    await sleep(200);
    job = await d("export.status", { jobId: job.id });
  }
  job = await d("export.start", { outputPath: path.join(tmp, "out2.mp4"), preset: "fast", range: { start: 0, end: 1 } });
  while (job.status === "running") {
    await sleep(200);
    job = await d("export.status", { jobId: job.id });
  }
  e.shutdown();
  const ev = read();
  const names = ev.map((x) => x.name);
  ok(names[0] === "app.install" && names[1] === "consent.given", `first consent: app.install, consent.given (${names.slice(0, 2)})`);
  const created = ev.find((x) => x.name === "project.created");
  ok(created && created.props.format === "9:16", "project.created with its format only");
  const imp = ev.find((x) => x.name === "media.imported");
  ok(imp && imp.props.count === 1 && imp.props.kind === "av" && imp.props.origin === "imported" && imp.props.by === "claude", `media.imported: count, kind, origin, by (${JSON.stringify(imp?.props)})`);
  const exps = ev.filter((x) => x.name === "export.done");
  ok(exps.length === 2 && exps[0].props.first === true && exps[1].props.first === false && exps[0].props.preset === "fast" && exps[0].props.seconds === 1, "export.done: the first export is marked, then not");
  const end = ev.find((x) => x.name === "session.end");
  ok(end && end.props.stage === "exported" && end.props.undos === 1 && end.props.claudeCommands >= 2 && end.props.exports === 2, `session.end: how far the session got (${JSON.stringify(end?.props)})`);
  const text = fs.readFileSync(path.join(evDir, "events.jsonl"), "utf8");
  // (project names "Consent" and "No consent", the file talk.mp4, the prompt "secret", export paths)
  const leak = /talk\.mp4|secret|"Consent"|No consent|out\.mp4|Users|\\\\/.exec(text);
  ok(!leak, `no names, paths, prompts or texts in any event${leak ? ` (found "${leak[0]}")` : ""}`);
  ok(ev.every((x) => /^[0-9a-f]{16}$/.test(x.id) && Number.isInteger(x.at)) && new Set(ev.map((x) => x.id)).size === 1, "every event carries the same pseudonymous id and a time in seconds");
  ok(!e.activity.some((a) => a.method.startsWith("events.")), "events are not shown in the activity feed");

  // ------------------------------------------------------------------ a new session, outbox, export, deletion
  const e2 = new Engine({ cacheDir: path.join(home, "cache") });
  const d2 = (m, q, ctx = UI) => e2.dispatch(m, q, ctx);
  e2.events.flush();
  ok(read().some((x) => x.name === "app.session" && x.props.day === 0), "a new app session is an event (D1 / D7 return)");
  const box = await d2("events.outbox", { limit: 3 });
  ok(box.events.length === 3 && box.events[0].seq === 1, "the outbox hands out events in order");
  await d2("events.ack", { seq: box.events[2].seq });
  const box2 = await d2("events.outbox", {});
  ok(box2.events[0].seq === 4 && (await d2("events.status", {})).uploaded === 3, "ack moves the outbox on");
  const dump = await d2("events.export", {});
  ok(dump.events.length === read().length && dump.status.recording, "the creator can export everything recorded");
  const oldId = read()[0].id;
  const stateFile = path.join(evDir, "state.json");
  ok(JSON.parse(fs.readFileSync(stateFile, "utf8")).firstExportAt > 0, "the first export is remembered (export.done first:true only once)");
  const tDel = Date.now();
  const del = await d2("events.delete", {});
  const stDel = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  ok(stDel.firstExportAt === undefined && stDel.installedAt >= tDel, "after deletion nothing links the new id to the old one: its install day starts now, its first export is still to come");
  ok(del.removed > 0 && !fs.existsSync(path.join(evDir, "events.jsonl")), "deletion removes what is recorded here");
  const box3 = await d2("events.outbox", {});
  ok(box3.deleteRequests.includes(oldId), "...and leaves a deletion request for the server copy");
  await d2("events.track", { name: "camera.shot", props: { attempts: 3, ok: true } });
  e2.events.flush();
  const after = read();
  ok(after.length === 1 && after[0].id !== oldId && after[0].name === "camera.shot", "new events carry a new pseudonymous id");
  await d2("events.ack", { deleted: [oldId] });
  ok((await d2("events.status", {})).deleteRequests === 0, "the uploader confirms the server deletion");
  await d2("events.setConsent", { given: false });
  await d2("events.track", { name: "camera.shot", props: { attempts: 1 } });
  e2.events.flush();
  ok(read().length === 1 && !(await d2("events.status", {})).recording, "turning it off stops recording at once");
  e2.shutdown();

  // ------------------------------------------------------------------ ru_by: off until the creator's own tick
  const e3 = new Engine({ cacheDir: path.join(tmp, "ru", "cache") });
  ok(!(await e3.dispatch("events.status", {}, UI)).recording, "ru_by starts with telemetry off like everyone");
  const st3 = await e3.dispatch("events.setConsent", { given: true, region: "ru_by" }, UI);
  ok(st3.recording && st3.consent.region === "ru_by", "only the creator's own consent turns it on (the region is kept for the server)");
  e3.shutdown();
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\nevents tests passed");
process.exit(fails ? 1 : 0);
