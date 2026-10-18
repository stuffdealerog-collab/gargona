// Headless tests of the project store: create in the projects root, recent list, autosave,
// atomic saves, recovery of never-saved work, thumbnails.   node test/projects.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { ProjectStore, registerProjects } = require(path.join(root, "dist/main/engine/projects.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-projects-"));
const home = path.join(tmp, "home");
const projectsRoot = path.join(tmp, "Projects");
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const engine = new Engine({ cacheDir: path.join(tmp, "cache") });
const store = new ProjectStore(engine, { home, root: projectsRoot });
store.delayMs = 300;
registerProjects(engine, store);
store.enableAutosave();
const d = (m, q) => engine.dispatch(m, q, { source: "ui" });

try {
  // create
  const p = await d("projects.create", { name: "Мой ролик", format: "9:16", brief: "Тизер студии" });
  ok(p.width === 1080 && p.height === 1920, `9:16 format → ${p.width}x${p.height}`);
  ok(p.path === path.join(projectsRoot, "Мой ролик", "Мой ролик.gargona") && fs.existsSync(p.path), `saved into its own folder (${p.path})`);
  ok(engine.project.storyboard?.brief === "Тизер студии", "brief stored in the storyboard");
  const p2 = await d("projects.create", { name: "Мой ролик" });
  ok(path.basename(path.dirname(p2.path)) === "Мой ролик 2", "duplicate names get a suffix");
  const bad = await d("projects.create", { name: 'a<b>:"c"/d?' });
  ok(fs.existsSync(bad.path) && !/[<>:"?]/.test(path.basename(bad.path)), `unsafe characters are cleaned (${path.basename(bad.path)})`);

  // list + recent order
  let list = await d("projects.list");
  ok(list.projects.length === 3 && list.projects[0].path === bad.path, `recent list newest first (${list.projects.map((x) => x.name).join(" | ")})`);
  ok(list.projects.every((x) => typeof x.duration === "number" && x.width > 0), "cards carry format and duration");
  ok(list.formats["9:16"] && list.formats["16:9"], "formats exposed for the new-project flow");

  // open the first project, edit → autosave
  await d("project.open", { path: p.path });
  const [bars] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  await d("timeline.addClip", { mediaId: bars.id });
  await sleep(1200);
  const onDisk = JSON.parse(fs.readFileSync(p.path, "utf8"));
  ok(onDisk.media.length === 1 && onDisk.tracks.some((t) => t.clips.length === 1), "autosave wrote the edit to disk");
  await sleep(200);
  list = await d("projects.list");
  const card = list.projects.find((x) => x.path === p.path);
  ok(card && card.clips === 1 && card.duration > 0 && card.current, `card updated (clips ${card?.clips}, current ${card?.current})`);
  ok(card && card.thumb && fs.existsSync(card.thumb), `thumbnail rendered (${card?.thumb})`);
  ok(!fs.readdirSync(path.dirname(p.path)).some((f) => f.endsWith(".tmp")), "no temp files left by atomic writes");

  // unsaved project → recovery copy
  await d("project.new", { name: "Черновик" });
  const [bars2] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  await d("timeline.addClip", { mediaId: bars2.id });
  const unsavedId = engine.project.id;
  await sleep(1200);
  ok(fs.existsSync(path.join(home, "autosave", `${unsavedId}.gargona`)), "never-saved work kept as a recovery copy");
  await d("project.open", { path: p2.path });
  list = await d("projects.list");
  ok(list.recovered.some((r) => r.id === unsavedId && r.name === "Черновик"), "recovered list shows it on the dashboard");
  const rec = await d("projects.recover", { id: unsavedId });
  ok(rec.name === "Черновик" && !rec.path && engine.project.tracks.some((t) => t.clips.length), "recover reopens the unsaved project");
  ok(engine.project.schema === 2 && engine.project.media.every((m) => m.assetId && engine.assets.resolve(m.assetId) === m.path), "the recovered project's media keep their assets");
  await d("project.save", { path: path.join(projectsRoot, "Черновик", "Черновик.gargona") });
  await sleep(200);
  ok(!fs.existsSync(path.join(home, "autosave", `${unsavedId}.gargona`)), "saving removes the recovery copy");

  // forget
  await d("projects.forget", { path: p2.path });
  const recent = JSON.parse(fs.readFileSync(path.join(home, "recent.json"), "utf8"));
  ok(!recent.some((r) => r.path === p2.path), "forget removes from recent (files untouched)");
  ok(fs.existsSync(p2.path), "forgotten project file still exists");

  // duplicate: the rights journal goes along marked «унаследовано — проверьте» (E2.6, revision 2.3)
  await d("project.open", { path: p.path });
  const [m] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
  await d("rights.set", { mediaId: m.id, fileOrigin: "author_sent", basis: "author_permission" });
  const dup = await d("project.duplicate", {});
  const copyRights = engine.project.rights || [];
  ok(dup.id !== p.id && engine.project.id === dup.id && copyRights.length === 1 && copyRights[0].inherited === true && copyRights[0].basis === "author_permission", "a duplicated project's rights lines are marked inherited");
  const row = (await d("rights.list", {})).rows.find((r) => r.mediaId === m.id) ?? (await d("rights.list", { all: true })).rows.find((r) => r.mediaId === m.id);
  ok(row?.status === "inherited", "...and the window shows them as inherited until the person sets them again");
  await d("rights.set", { mediaId: m.id, scope: "YouTube, monetised" });
  ok(!engine.project.rights[0].inherited, "setting the line again clears the mark");
} catch (e) {
  console.error(e);
  fails++;
}
engine.shutdown();
console.log(fails ? `\n${fails} PROJECT CHECK(S) FAILED` : "\nALL PROJECT TESTS PASSED");
process.exit(fails ? 1 : 0);
