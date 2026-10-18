// Headless tests of the asset layer (E2.1): stable asset ids, de-duplication by content, reference
// counting, the resolver (moved project folder, moved media folder, relink), the gargona://asset handler,
// compositions by asset URL (absolute paths refused), schema 1 -> 2 migration on open, gc.
//   node test/assets.mjs          headless (part of npm test)
//   node test/assets.mjs --app    also a private Gargona instance (test/lib/drive.mjs, own GARGONA_HOME):
//                                 a composition loads a project picture through gargona://asset in the
//                                 offscreen render and in the live viewer; Gargona's data folder is 403;
//                                 a relink is never answered from the render cache
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine, normalizeProject } = require(path.join(root, "dist/main/engine/engine.js"));
const A = require(path.join(root, "dist/main/engine/assets.js"));
const { handleAssetRequest } = require(path.join(root, "dist/main/main/asset-protocol.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-assets-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fwd = (p) => p.replace(/\\/g, "/");
const motionUrl = (p) => "gargona://motion/" + fwd(p).split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:");
const engines = [];
const newEngine = (name) => {
  const e = new Engine({ cacheDir: path.join(tmp, name, "cache") });
  e.templatesDir = path.join(root, "assets/motion/templates");
  engines.push(e);
  return e;
};
const FF = (await newEngine("probe").dispatch("editor.capabilities")).ffmpeg.ffmpeg;
const png = (file, color = "0x00ff00", size = "64x64") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=${size}`, "-frames:v", "1", file]);
  return file;
};
/** Rename a folder, retrying while background probes still hold a file in it (Windows). */
const moveDir = async (from, to) => {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (i > 40) throw e;
      await sleep(250);
    }
  }
};
const body = async (res) => Buffer.from(await res.arrayBuffer());

try {
  // ---------------------------------------------------------------- pure helpers
  {
    const big = path.join(tmp, "big.bin");
    fs.writeFileSync(big, crypto.randomBytes(3 * 1024 * 1024 + 123));
    const bigCopy = path.join(tmp, "big-copy.bin");
    fs.copyFileSync(big, bigCopy);
    const longer = path.join(tmp, "big-longer.bin");
    fs.writeFileSync(longer, Buffer.concat([fs.readFileSync(big), Buffer.from([1])]));
    const small = path.join(tmp, "small.txt");
    fs.writeFileSync(small, "hello asset");
    const small2 = path.join(tmp, "small2.txt");
    fs.writeFileSync(small2, "hello assft");
    const [c1, c2, c3, s1, s2] = await Promise.all([big, bigCopy, longer, small, small2].map((f) => A.contentIdOf(f)));
    ok(/^c1:[0-9a-f]{32}$/.test(c1.contentId) && c1.contentId === c2.contentId && c1.size === 3 * 1024 * 1024 + 123, `content id: the same bytes under another name give the same id (${c1.contentId})`);
    ok(c1.contentId !== c3.contentId && s1.contentId !== s2.contentId, "content id: another size, or one byte changed in a small file, gives another id");
    // Over 1 MiB the id sees 16 samples: a byte changed between two samples keeps the id, the bytes tell them apart.
    const sampled = path.join(tmp, "sampled-a.bin");
    const sampledB = path.join(tmp, "sampled-b.bin");
    const bytes = crypto.randomBytes(3 * 1024 * 1024);
    fs.writeFileSync(sampled, bytes);
    bytes[64 * 1024 + 1000] ^= 0xff;
    fs.writeFileSync(sampledB, bytes);
    const [sa, sb] = await Promise.all([A.contentIdOf(sampled), A.contentIdOf(sampledB)]);
    ok(sa.contentId === sb.contentId && !(await A.sameBytes(sampled, sampledB)) && (await A.sameBytes(big, bigCopy)) && !(await A.sameContent(sampled, sampledB, sa.size)), "two big files that agree in every sample have one content id; sameBytes/sameContent tell them apart");

    ok(A.localPathOf("gargona://file/" + encodeURIComponent("C:/x/y.png")) === "C:/x/y.png" && A.localPathOf("gargona://motion/C:/Users/x%20y/c%231.png") === "C:/Users/x y/c#1.png", "localPathOf reads gargona://file and gargona://motion URLs");
    ok(A.localPathOf("C:\\nope\\demo") === "C:\\nope\\demo" && A.localPathOf("C:\\nope\\demo", { exists: true }) === null && A.localPathOf("/r/videos", { exists: true }) === null, "localPathOf: a bare path that names no file is text when existence is asked for");
    ok(A.localPathOf("https://e.x/a.png") === null && A.localPathOf("gargona://asset/as_1") === null && A.localPathOf("./rel.png") === null, "localPathOf ignores URLs, asset URLs and relative paths");
    const html = `<img src="gargona://file/${encodeURIComponent("C:/gone/a.png")}"><script>const p = ${JSON.stringify(small)}; const t = "C:\\\\Users\\\\demo\\\\project";</script>`;
    const hits = A.pathsInHtml(html);
    ok(hits.length === 2 && hits[0].path === "C:/gone/a.png" && hits[1].path === small && html.slice(hits[1].start, hits[1].end) === JSON.stringify(small).slice(1, -1), `pathsInHtml: URL forms always, quoted paths of existing files (JS escapes read), display text skipped (${hits.map((h) => h.path).join(" | ")})`);
    ok(A.assetIdFromUrl("gargona://asset/as_0123456789abcdef/logo.png") === "as_0123456789abcdef" && A.assetIdFromUrl("gargona://asset/../x") === null && A.assetIdFromUrl("gargona://file/x") === null, "assetIdFromUrl takes the id, refuses anything else");
    ok(A.relOf(path.join(tmp, "a", "b.png"), tmp) === "a/b.png" && A.relOf(path.join(os.tmpdir(), "x.png"), tmp) === undefined, "relOf: inside the folder only, with / separators");
  }

  // ---------------------------------------------------------------- ids, de-duplication, references
  const e = newEngine("main");
  const d = (m, q = {}, ctx = { source: "claude" }) => e.dispatch(m, q, ctx);
  const proj = path.join(tmp, "Main", "Main.gargona");
  await d("project.new", { name: "Main", width: 640, height: 360, fps: 30 });
  await d("project.save", { path: proj });
  ok(e.project.schema === 2 && Array.isArray(e.project.assets), "a new project is schema 2 with an asset table");

  const talk = path.join(here, "media", "talk.mp4");
  const [tm] = await d("media.import", { paths: [talk] });
  const ta = e.assets.get(tm.assetId);
  ok(/^as_[0-9a-f]{16}$/.test(tm.assetId || "") && ta && ta.path === talk && /^c1:/.test(ta.contentId || "") && ta.size === fs.statSync(talk).size && !ta.managed && !ta.rel, `import gives the media an asset with its content id (${tm.assetId}, ${ta?.contentId})`);
  ok(/asset=as_/.test(await d("project.summary")), "the summary shows asset ids to Claude");

  const copy = path.join(tmp, "copies", "talk-copy.mp4");
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.copyFileSync(talk, copy);
  const dupe = await d("media.import", { paths: [copy], report: true });
  ok(dupe.added[0].id === tm.id && dupe.deduplicated?.[0]?.mediaId === tm.id && e.project.media.length === 1 && (e.assets.get(tm.assetId).alt || []).includes(copy), "a copy under another name is the same media; its path is remembered as another place of the asset");
  const bars = path.join(here, "media", "bars_noaudio.mp4");
  const twinA = path.join(tmp, "copies", "bars-a.mp4");
  const twinB = path.join(tmp, "copies", "bars-b.mp4");
  fs.copyFileSync(bars, twinA);
  fs.copyFileSync(bars, twinB);
  const pair = await d("media.import", { paths: [twinA, twinB] });
  ok(pair.length === 2 && pair[0].id === pair[1].id && e.project.media.length === 2, "two copies in one import are one media");
  const undone = e.project.assets.length;
  await d("history.undo");
  ok(e.project.media.length === 1 && e.project.assets.length === undone - 1, "undoing an import removes its asset too (one undo step)");
  await d("history.redo");

  // de-duplication never merges different files: two long WAVs of silence that differ between the samples
  const wavA = path.join(tmp, "wav", "silence-a.wav");
  fs.mkdirSync(path.dirname(wavA), { recursive: true });
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "20", "-c:a", "pcm_s16le", wavA]);
  const wavB = path.join(tmp, "wav", "silence-b.wav");
  const wavBytes = fs.readFileSync(wavA);
  wavBytes[64 * 1024 + 5000] ^= 0x01;
  fs.writeFileSync(wavB, wavBytes);
  const wavC = path.join(tmp, "wav", "silence-a-copy.wav");
  fs.copyFileSync(wavA, wavC);
  const sameIds = (await A.contentIdOf(wavA)).contentId === (await A.contentIdOf(wavB)).contentId;
  const wavs = await d("media.import", { paths: [wavA, wavB] });
  const wavCopy = await d("media.import", { paths: [wavC] });
  const wavB2 = path.join(tmp, "wav", "silence-b-later.wav");
  const laterBytes = fs.readFileSync(wavA);
  laterBytes[64 * 1024 + 7000] ^= 0x01;
  fs.writeFileSync(wavB2, laterBytes);
  const wavLater = await d("media.import", { paths: [wavB2] });
  ok(sameIds && wavs.length === 2 && wavs[0].id !== wavs[1].id && wavCopy[0].id === wavs[0].id && wavLater[0].id !== wavs[0].id && wavLater[0].id !== wavs[1].id, "files over 1 MiB with the same sampled content id are compared byte by byte: different files stay separate media (in one import and later), a real copy is the same media");
  for (const m of [...wavs, ...wavLater]) await d("media.remove", { mediaId: m.id });

  // the original went away: importing a copy keeps the media and its asset, and the copy becomes its file
  const orig = png(path.join(tmp, "moving", "orig.png"), "0x336699", "48x48");
  const [om] = await d("media.import", { paths: [orig] });
  const origCopy = path.join(tmp, "moving", "orig-copy.png");
  fs.copyFileSync(orig, origCopy);
  fs.rmSync(orig);
  const back = await d("media.import", { paths: [origCopy], report: true });
  ok(back.added[0].id === om.id && e.media(om.id).assetId === om.assetId && e.media(om.id).path === origCopy && e.assets.get(om.assetId).path === origCopy && e.project.assets.filter((a) => a.path === origCopy).length === 1, `a copy imported after the original is gone takes its place: same media, same asset id, media.path is the copy (${e.media(om.id).assetId} ${e.media(om.id).path})`);
  await d("media.remove", { mediaId: om.id });

  const logo = png(path.join(tmp, "brand", "logo.png"), "0xff0000");
  const reg = await d("assets.register", { paths: [logo] });
  ok(reg.length === 1 && reg[0].url === `gargona://asset/${reg[0].assetId}` && !reg[0].duplicate, `assets.register gives a file its asset URL (${reg[0].url})`);
  const logoCopy = path.join(tmp, "brand", "logo-copy.png");
  fs.copyFileSync(logo, logoCopy);
  const reg2 = await d("assets.register", { paths: [logoCopy] });
  ok(reg2[0].assetId === reg[0].assetId && reg2[0].duplicate, "registering a copy gives the same asset (duplicate: true)");

  // reference counting: media, a reference, the brand logo, and a composition that loads the logo
  await d("refs.add", { items: [{ path: talk, role: "pacing" }] });
  await d("brand.set", { logoPath: logo });
  const comp = await d("motion.create", { name: "Logo sting", duration: 2, preview: false, html: `<img src="${reg[0].url}" style="position:absolute;inset:0">` });
  const refs = e.assets.refCounts();
  ok(refs.get(tm.assetId) === 2 && refs.get(reg[0].assetId) === 2 && refs.get(comp.media.assetId) === 1, `refCounts: media + reference, brand + composition URL, the composition file (${refs.get(tm.assetId)}, ${refs.get(reg[0].assetId)}, ${refs.get(comp.media.assetId)})`);
  ok(e.project.references[0].assetId === tm.assetId && e.project.brand.logoAssetId === reg[0].assetId, "references and the brand logo carry the asset of their path");
  const listed = await d("assets.list");
  ok(listed.find((x) => x.id === reg[0].assetId)?.refs === 2 && listed.every((x) => x.url.startsWith("gargona://asset/") && typeof x.exists === "boolean"), "assets.list shows references, URL and whether the file is there");
  const ca = e.assets.get(comp.media.assetId);
  ok(ca.managed && ca.rel === `Main.assets/motion/${path.basename(comp.media.path)}`, `a composition is a managed asset inside the project folder (rel ${ca.rel})`);
  const got = await d("motion.get", { mediaId: comp.media.id });
  ok(got.assetId === comp.media.assetId && got.assets?.[0]?.id === reg[0].assetId && got.assets[0].exists, "motion.get lists the assets a composition loads");

  // the brand logo's file went away: registering a copy keeps the brand's asset id and moves its path
  const mark = png(path.join(tmp, "brand2", "mark.png"), "0x00aa55");
  await d("brand.set", { logoPath: mark });
  const markId = e.project.brand.logoAssetId;
  await e.assets.idle(); // content ids are filled in the background
  const markCopy = path.join(tmp, "brand2", "mark-copy.png");
  fs.copyFileSync(mark, markCopy);
  fs.rmSync(mark);
  const reg3 = await d("assets.register", { paths: [markCopy] });
  ok(reg3[0].assetId === markId && e.project.brand.logoAssetId === markId && e.project.brand.logoPath === markCopy && e.assets.get(markId).path === markCopy, `assets.register of a copy after the logo file is gone: the brand keeps its asset id and names the copy (${e.project.brand.logoAssetId} ${e.project.brand.logoPath})`);
  // safety net: an asset moved away from a dead path (without the fields being synced) is followed by the next edit
  const markThird = path.join(tmp, "brand2", "mark-3.png");
  fs.copyFileSync(markCopy, markThird);
  fs.rmSync(markCopy);
  e.assets.repoint(e.assets.get(markId), markThird, true);
  await d("markers.add", { time: 0.25, label: "after the move" });
  ok(e.project.brand.logoAssetId === markId && e.project.brand.logoPath === markThird, "a field naming the place its asset left follows the asset (no new asset for the dead path)");
  await d("brand.set", { logoPath: path.join(tmp, "brand2", "typo.png") });
  ok(e.project.brand.logoAssetId !== markId && e.project.brand.logoPath === path.join(tmp, "brand2", "typo.png"), "a field set to another missing file on purpose keeps that path (it gets its own asset)");
  await d("history.undo");

  // whatever writes a path (research results go straight into the project) gets an asset after the edit
  const sheet = png(path.join(tmp, "research", "sheet-1.png"), "0x0000ff");
  e.project.references.push({ id: "direct", kind: "file", path: sheet, sheets: [sheet], addedBy: "claude", addedAt: Date.now() });
  await d("markers.add", { time: 0.5, label: "after research" });
  const direct = e.project.references.find((r) => r.id === "direct");
  ok(direct.assetId && direct.sheetAssetIds?.[0] === direct.assetId && e.assets.get(direct.assetId).path === sheet, "a path written outside the asset commands gets its asset with the next edit");
  const mod = e.project.modifiedAt;
  await d("markers.add", { time: 0.5, label: "x" });
  await d("history.undo");
  const before = JSON.stringify(e.project);
  await d("selection.set", { clipIds: [] });
  ok(JSON.stringify(e.project) === before && e.project.modifiedAt >= mod, "adopt is idempotent: a consistent project is left as it was");

  // ---------------------------------------------------------------- compositions: absolute paths refused
  const refused = await d("motion.create", { name: "Bad", preview: false, html: `<img src="${motionUrl(logo)}">` }).catch((x) => x);
  ok(refused instanceof Error && /absolute path/.test(refused.message) && refused.message.includes(reg[0].url), `motion.create refuses a file URL and names the asset URL to use (${String(refused.message).slice(0, 120)}…)`);
  const refusedParam = await d("motion.create", { name: "Bad param", preview: false, html: "<div></div>", params: { photo: sheet } }).catch((x) => x);
  ok(refusedParam instanceof Error && /params\.photo/.test(refusedParam.message), "motion.create refuses an absolute path in params");
  const refusedQuoted = await d("motion.create", { name: "Bad quoted", preview: false, html: `<script>const f = ${JSON.stringify(sheet)};</script>` }).catch((x) => x);
  ok(refusedQuoted instanceof Error, "motion.create refuses a quoted path of an existing file in a script");
  const text = await d("motion.create", { name: "Terminal", preview: false, html: `<pre>C:\\Users\\demo\\project&gt; npm run build</pre><script>const shown = "C:\\\\Users\\\\demo\\\\secret.txt";</script>` });
  ok(text.media.kind === "motion", "a path typed as text (no such file) is fine");
  process.env.GARGONA_LEGACY_MOTION_PATHS = "1";
  const legacy = await d("motion.create", { name: "Legacy", preview: false, html: `<img src="${motionUrl(logo)}">` });
  delete process.env.GARGONA_LEGACY_MOTION_PATHS;
  ok(legacy.media.kind === "motion", "GARGONA_LEGACY_MOTION_PATHS=1 lets the file-policy tests write old compositions");
  const colour = await d("motion.update", { mediaId: legacy.media.id, params: { color: "#ff0" }, preview: false });
  ok(colour.media.motion.version === 2, "an old composition's path does not block an unrelated update");
  const badEdit = await d("motion.update", { mediaId: comp.media.id, preview: false, edits: [{ find: reg[0].url, replace: motionUrl(logo) }] }).catch((x) => x);
  ok(badEdit instanceof Error && /motion\.update/.test(badEdit.message), "motion.update refuses a path an edit brings in");
  const v1 = comp.media.path;
  const up = await d("motion.update", { mediaId: comp.media.id, preview: false, edits: [{ find: "inset:0", replace: "inset:10px" }] });
  ok(up.media.assetId === comp.media.assetId && e.assets.get(up.media.assetId).path === up.media.path && up.media.path !== v1, "a new version keeps the composition's asset id; the asset follows the new file");
  await d("history.undo");
  ok(e.assets.get(comp.media.assetId).path === v1 && e.media(comp.media.id).path === v1, "undo brings the asset back to the previous version's file");
  const tpl = await d("motion.fromTemplate", { template: "logo-reveal", params: { logo: logoCopy }, preview: false });
  ok(tpl.media.motion.params.logo === reg[0].url, `a template's file param becomes the asset URL (${tpl.media.motion.params.logo})`);
  const newLogo = png(path.join(tmp, "brand", "logo-new.png"), "0x0000ff");
  const tplUp = await d("motion.update", { mediaId: tpl.media.id, params: { logo: newLogo }, preview: false });
  const newLogoAsset = e.assets.byPath(newLogo);
  ok(newLogoAsset && tplUp.media.motion.params.logo === `gargona://asset/${newLogoAsset.id}`, `motion.update of a template takes a new file param like motion.fromTemplate: it becomes an asset URL (${tplUp.media.motion.params.logo})`);
  const notTpl = await d("motion.update", { mediaId: comp.media.id, params: { photo: newLogo }, preview: false }).catch((x) => x);
  ok(notTpl instanceof Error && /params\.photo/.test(notTpl.message), "a composition that is not a template still refuses a file path in params");

  // a composition file written outside motion_create (Pro mode writes files) follows the same rule
  const proHtml = path.join(tmp, "pro", "comp.html");
  fs.mkdirSync(path.dirname(proHtml), { recursive: true });
  const proSrc = `<img src="${motionUrl(logo)}" style="position:absolute;inset:0">`;
  fs.writeFileSync(proHtml, proSrc);
  const proRefused = await d("media.import", { paths: [proHtml] }).catch((x) => x);
  ok(proRefused instanceof Error && /^media\.import: a composition must not name files by absolute path/.test(proRefused.message) && proRefused.message.includes(reg[0].url), "media.import refuses Claude's composition file with an absolute path (no way around motion_create's rule)");
  const [proM] = await e.dispatch("media.import", { paths: [proHtml] }, { source: "ui" });
  const proNow = fs.readFileSync(proM.path, "utf8");
  ok(proM.kind === "motion" && proM.motion.version === 2 && proM.path.startsWith(path.join(tmp, "Main", "Main.assets", "motion")) && proNow.includes(reg[0].url) && !proNow.includes("gargona://motion/") && fs.readFileSync(proHtml, "utf8") === proSrc && e.assets.get(proM.assetId).managed, `the creator's older composition file is imported migrated: a new version in the asset folder names the asset URL, their file is untouched (${path.basename(proM.path)})`);
  await d("media.remove", { mediaId: proM.id });

  // ---------------------------------------------------------------- gargona://asset
  const req = (u, init) => new Request(u, init);
  const resolve = (id) => e.assets.resolve(id);
  const r200 = handleAssetRequest(new URL(reg[0].url), req(reg[0].url), resolve);
  const logoBytes = fs.readFileSync(logo);
  ok(r200.status === 200 && r200.headers.get("content-type") === "image/png" && r200.headers.get("access-control-allow-origin") === "*" && (await body(r200)).equals(logoBytes), "gargona://asset/<id> serves the file (PNG, CORS for opaque-origin compositions)");
  const named = handleAssetRequest(new URL(`${reg[0].url}/logo.png`), req(`${reg[0].url}/logo.png`), resolve);
  ok(named.status === 200, "a file name after the id is allowed (loaders that want an extension)");
  const vid = `gargona://asset/${tm.assetId}`;
  const r206 = handleAssetRequest(new URL(vid), req(vid, { headers: { range: "bytes=100-199" } }), resolve);
  ok(r206.status === 206 && r206.headers.get("content-range") === `bytes 100-199/${fs.statSync(talk).size}` && (await body(r206)).equals(fs.readFileSync(talk).subarray(100, 200)), "range requests (video seek) are answered with 206");
  const r404 = handleAssetRequest(new URL("gargona://asset/as_0000000000000000"), req("gargona://asset/as_0000000000000000"), resolve);
  const r400 = handleAssetRequest(new URL("gargona://asset/%2e%2e"), req("gargona://asset/%2e%2e"), resolve);
  const r403 = handleAssetRequest(new URL(reg[0].url), req(reg[0].url), resolve, { allow: () => false });
  const r405 = handleAssetRequest(new URL(reg[0].url), req(reg[0].url, { method: "POST", body: "x" }), resolve);
  const rNull = handleAssetRequest(new URL("gargona://lib/runtime.js"), req("gargona://lib/runtime.js"), resolve);
  ok(r404.status === 404 && r400.status === 400 && r403.status === 403 && r405.status === 405 && rNull === null, `unknown asset 404, bad id 400, refused file 403, POST 405, other hosts not handled (${r404.status} ${r400.status} ${r403.status} ${r405.status} ${rNull})`);
  const rHead = handleAssetRequest(new URL(reg[0].url), req(reg[0].url, { method: "HEAD" }), resolve);
  const rOpt = handleAssetRequest(new URL(reg[0].url), req(reg[0].url, { method: "OPTIONS" }), resolve);
  const r416 = handleAssetRequest(new URL(vid), req(vid, { headers: { range: "bytes=999999999-" } }), resolve);
  ok(rHead.status === 200 && rHead.headers.get("content-length") === String(logoBytes.length) && (await body(rHead)).length === 0 && rOpt.status === 204 && /GET/.test(rOpt.headers.get("access-control-allow-methods") || "") && r416.status === 416 && r416.headers.get("content-range") === `bytes */${fs.statSync(talk).size}`, `HEAD gives the headers only, OPTIONS 204 (CORS preflight), a range past the end 416 (${rHead.status} ${rOpt.status} ${r416.status})`);
  const compUrl = `gargona://asset/${comp.media.assetId}`;
  const rDoc = handleAssetRequest(new URL(compUrl), req(compUrl), resolve);
  ok(rDoc.status === 200 && /^sandbox;.*default-src 'none'/.test(rDoc.headers.get("content-security-policy") || "") && !r200.headers.get("content-security-policy"), `an HTML (or SVG) asset opened as a page is sandboxed with nothing to load; a picture has no such header (${rDoc.headers.get("content-security-policy")})`);
  e.motionHost = { render: async () => "", frames: async () => [] };
  ok(typeof e.motionHost.resolveAsset === "function" && e.motionHost.resolveAsset(reg[0].assetId) === logo, "the engine hands its motion host the resolver for gargona://asset");

  // ---------------------------------------------------------------- cloud generation lands as an asset; the project folder moves
  const gen = png(path.join(tmp, "gen-src.png"), "0xffff00", "96x54");
  const cloud = await d("media.importUrl", { url: `data:image/png;base64,${fs.readFileSync(gen).toString("base64")}`, name: "generation" });
  const ga = e.assets.get(cloud.added[0].assetId);
  ok(ga.managed && /^Main\.assets\/downloads\/generation-/.test(ga.rel || "") && /^c1:/.test(ga.contentId || ""), `a generation imported from a URL is a managed asset with a relative place and a content id (rel ${ga.rel})`);
  const footage = path.join(tmp, "Main", "footage", "clip.mp4");
  fs.mkdirSync(path.dirname(footage), { recursive: true });
  fs.copyFileSync(path.join(here, "media", "speech.mp4"), footage);
  const [fm] = await d("media.import", { paths: [footage] });
  await d("project.save", {});
  const savedJson = JSON.parse(fs.readFileSync(proj, "utf8"));
  ok(savedJson.schema === 2 && savedJson.assets.length >= 5 && savedJson.media.every((m) => typeof m.path === "string" && m.assetId), "the saved file is schema 2: asset table, every media with path (older versions read it) and asset id");
  await d("project.new", { name: "elsewhere" }); // let go of the folder
  await sleep(300);
  const moved = path.join(tmp, "Moved Main");
  await moveDir(path.join(tmp, "Main"), moved);
  const reopened = await d("project.open", { path: path.join(moved, "Main.gargona") });
  const fm2 = e.media(fm.id);
  const gm2 = e.media(cloud.added[0].id);
  const cm2 = e.media(comp.media.id);
  ok(fm2.path === path.join(moved, "footage", "clip.mp4") && gm2.path.startsWith(path.join(moved, "Main.assets", "downloads")) && cm2.path.startsWith(path.join(moved, "Main.assets", "motion")) && fs.existsSync(cm2.path), `after the project folder moved, footage, generation and composition are found by their relative place (${fm2.path})`);
  ok(fm2.assetId === fm.assetId && reopened.assetReport?.moved >= 3 && !reopened.assetReport.missing.length, `asset ids survive; the open reports what moved (${reopened.assetReport?.moved})`);
  ok(handleAssetRequest(new URL(cloud.added[0].assetId ? `gargona://asset/${cloud.added[0].assetId}` : "gargona://asset/x"), req("gargona://asset/x"), resolve).status === 200, "a composition still opens the generation by gargona://asset after the move");

  // ---------------------------------------------------------------- the media folder moved on its own
  const ext = path.join(tmp, "ext-media");
  const extFile = path.join(ext, "interview.mp4");
  const extB = path.join(ext, "score.mp3");
  fs.mkdirSync(ext, { recursive: true });
  fs.copyFileSync(path.join(here, "media", "speech.mp4"), extFile);
  fs.copyFileSync(path.join(here, "media", "music.mp3"), extB);
  fs.appendFileSync(extFile, Buffer.from("x")); // not a copy of clip.mp4
  const [im, bm] = await d("media.import", { paths: [extFile, extB] });
  await d("project.save", {});
  await d("project.new", { name: "elsewhere" });
  await sleep(300);
  const ext2 = path.join(tmp, "ext-media-new");
  await moveDir(ext, ext2);
  const lost = await d("project.open", { path: path.join(moved, "Main.gargona") });
  ok(lost.assetReport?.missing.some((x) => x.id === im.assetId) && /Missing files \(\d+\)/.test(await d("project.summary")), "files that moved elsewhere are reported missing (and in the summary for Claude)");
  const relinked = await d("assets.relink", { folder: ext2 });
  ok(relinked.relinked.length === 2 && !relinked.missing.length && e.media(im.id).path === path.join(ext2, "interview.mp4") && e.media(bm.id).path === path.join(ext2, "score.mp3"), `assets.relink { folder } finds them by name, size and content and repoints the media (${JSON.stringify(relinked)})`);
  await d("history.undo");
  const wrong = await d("assets.relink", { mediaId: im.id, path: path.join(ext2, "score.mp3") }).catch((x) => x);
  ok(wrong instanceof Error && /not the same file/.test(wrong.message), "relinking to a different file is refused");
  const one = await d("assets.relink", { mediaId: im.id, path: path.join(ext2, "interview.mp4") });
  ok(one.relinked.length === 2 && e.media(bm.id).path === path.join(ext2, "score.mp3"), "relinking one file brings the others of the same folder along");

  // a same-named file is not taken silently when nothing can confirm it (old file: no size recorded)
  const nm = path.join(tmp, "Names");
  fs.mkdirSync(path.join(nm, "stuff"), { recursive: true });
  fs.copyFileSync(path.join(here, "media", "music.mp3"), path.join(nm, "stuff", "clip.mp4"));
  const nmFile = path.join(nm, "Names.gargona");
  fs.writeFileSync(nmFile, JSON.stringify({ id: "names00001", name: "Names", width: 640, height: 360, fps: 30, media: [{ id: "m-gone", path: path.join(tmp, "nowhere-else", "clip.mp4"), name: "clip.mp4", duration: 4, width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: true, kind: "av" }], tracks: [], markers: [], modifiedAt: 1 }));
  const nmOpen = await d("project.open", { path: nmFile });
  ok(nmOpen.assetReport?.missing.length === 1 && e.media("m-gone").path === path.join(tmp, "nowhere-else", "clip.mp4"), "an unrelated clip.mp4 in the project folder is not taken for a missing file of unknown size");
  const nmRelink = await d("assets.relink", { folder: path.join(nm, "stuff") });
  ok(nmRelink.relinked.length === 1 && e.media("m-gone").path === path.join(nm, "stuff", "clip.mp4"), "in a folder the creator points at, the name is enough");

  // ---------------------------------------------------------------- schema 1 -> 2 on open
  const leg = path.join(tmp, "Legacy");
  const legAssets = path.join(leg, "Old.assets", "motion");
  fs.mkdirSync(legAssets, { recursive: true });
  const legLogo = png(path.join(leg, "logo.png"), "0x00ff00");
  const outside = png(path.join(tmp, "outside", "pic.png"), "0x123456");
  const missing = path.join(tmp, "outside", "gone.png");
  const missingParam = path.join(tmp, "outside", "gone-photo.png");
  const compFile = path.join(legAssets, "title-aaaaaaaaaaaa.v1.html");
  const oldHtml = `<img id="a" src="gargona://file/${encodeURIComponent(fwd(outside))}"><img src="${motionUrl(missing)}"><script>const L = ${JSON.stringify(legLogo)}; document.getElementById("a").dataset.l = gargona.asset(L);</script>`;
  fs.writeFileSync(compFile, oldHtml);
  const legacyProject = {
    id: "legacy00001",
    name: "Old",
    width: 640,
    height: 360,
    fps: 30,
    media: [
      { id: "m-talk", path: talk, name: "talk.mp4", duration: 10, width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: true, kind: "av" },
      { id: "m-title", path: compFile, name: "Title", duration: 3, width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: false, kind: "motion", motion: { transparent: true, params: { logo: legLogo, color: "#fff", photo: missingParam }, version: 1 } },
    ],
    tracks: [{ id: "v1", kind: "video", name: "V1", muted: false, locked: false, clips: [{ id: "c1", kind: "video", name: "Title", mediaId: "m-title", start: 0, duration: 3, inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [] }] }],
    markers: [],
    modifiedAt: 1,
    references: [{ id: "r1", kind: "image", path: outside, addedBy: "user", addedAt: 1 }],
    brand: { logoPath: legLogo },
  };
  const legFile = path.join(leg, "Old.gargona");
  fs.writeFileSync(legFile, JSON.stringify(legacyProject, null, 2));
  const op = await d("project.open", { path: legFile });
  const lp = e.project;
  let title = e.media("m-title");
  const logoAsset = e.assets.byPath(legLogo);
  const newHtml = fs.readFileSync(title.path, "utf8");
  ok(lp.schema === 2 && lp.media.every((m) => m.assetId) && lp.references[0].assetId && lp.brand.logoAssetId === logoAsset?.id, "a schema 1 project opens as schema 2: media, references and the brand logo have assets");
  ok(title.motion.version === 2 && /\.v2\.html$/.test(title.path) && fs.readFileSync(compFile, "utf8") === oldHtml, "its composition is migrated into a new version file (the old one is untouched)");
  ok(!newHtml.includes("gargona://file/") && newHtml.includes(`gargona://asset/${e.assets.byPath(outside).id}`) && newHtml.includes(`const L = "gargona://asset/${logoAsset.id}"`) && title.motion.params.logo === `gargona://asset/${logoAsset.id}` && title.motion.params.color === "#fff", "file URLs, quoted paths and file params became gargona://asset URLs");
  ok(newHtml.includes(motionUrl(missing)) && op.assetReport?.check?.[0]?.paths.includes(fwd(missing)) && /Compositions still naming files/.test(await d("project.summary")), "a path to a missing file is left as it was and listed to check");
  ok(title.motion.params.photo === missingParam && op.assetReport.check[0].paths.includes(missingParam), "a param naming a missing file is left as it was and listed too");
  ok(/assets_check/.test(await d("project.summary")) && !/assets\.check|assets\.relink/.test(await d("project.summary")), "the summary names the MCP tools Claude calls (assets_check), not engine commands");
  await d("project.save", {});
  const reopenedLeg = await d("project.open", { path: legFile });
  title = e.media("m-title");
  ok(title.motion.version === 2 && reopenedLeg.assetReport?.check?.some((c) => c.mediaId === "m-title" && c.paths.includes(missingParam) && c.paths.includes(fwd(missing))) && /Compositions still naming files/.test(await d("project.summary")), "saved as schema 2 after a partial migration: the next open still lists what is left to check");
  await d("motion.update", { mediaId: "m-title", preview: false, params: { photo: "" }, edits: [{ find: motionUrl(missing), replace: "./gone.png" }] });
  ok(!/Compositions still naming files/.test(await d("project.summary")), "once the composition no longer names it, the summary stops listing it");
  ok(e.assets.get(title.assetId).path === title.path && e.assets.refCounts().get(logoAsset.id) === 2, "the composition's asset follows the migrated file; the logo is counted once for the brand and once for the composition (HTML and params)");
  await d("project.save", {});
  const saved = JSON.parse(fs.readFileSync(legFile, "utf8"));
  const again = normalizeProject(saved);
  ok(saved.schema === 2 && again.media.map((m) => m.assetId).join() === lp.media.map((m) => m.assetId).join() && again.assets.length === saved.assets.length, "saved as schema 2; reading it again keeps every id");
  const sneaky = normalizeProject({ ...saved, assets: saved.assets.map((a, i) => (i === 0 ? { ...a, rel: "a/../../../outside.txt" } : i === 1 ? { ...a, rel: "C:/x.png" } : i === 2 ? { ...a, path: "relative/x.png", alt: ["also/relative.png", talk] } : a)) });
  ok(sneaky.assets[0].rel === undefined && sneaky.assets[1].rel === undefined, "a relative place that would leave the project folder is dropped when the file is read");
  ok(sneaky.assets[2].path === undefined && sneaky.assets[2].alt.length === 1 && sneaky.assets[2].alt[0] === talk, "relative path and alternates are dropped when the file is read (they would resolve against the app folder)");
  const newer = normalizeProject({ ...saved, schema: 3 });
  const newerFile = path.join(leg, "Old (newer version).gargona");
  fs.writeFileSync(newerFile, JSON.stringify({ ...saved, schema: 3 }));
  const newerOpen = await d("project.open", { path: newerFile });
  ok(newer.schema === 3 && e.project.schema === 3 && /newer Gargona/.test(newerOpen.warning || ""), "a file written by a newer schema keeps its number (never downgraded) and the open warns");
  // An older version opened and saved the file: it keeps media/reference fields but drops schema and the table.
  const { schema: _s, assets: _t, ...older } = saved;
  const olderFile = path.join(leg, "Old (older version).gargona");
  fs.writeFileSync(olderFile, JSON.stringify(older));
  await d("project.open", { path: olderFile });
  ok(e.project.media.map((m) => m.assetId).join() === saved.media.map((m) => m.assetId).join() && e.project.references[0].assetId === saved.references[0].assetId && e.project.assets.every((a) => a.path && fs.existsSync(a.path)), "a file saved by a version before the asset layer keeps its asset ids (records rebuilt from the paths)");
  await d("project.open", { path: legFile });
  const pathless = normalizeProject({ ...saved, media: saved.media.map(({ path: _p, ...m }) => m) });
  ok(pathless.media.length === saved.media.length && pathless.media[0].path === saved.assets.find((a) => a.id === saved.media[0].assetId).path, "a file with media by asset id only (no path) still loads: the path comes from the asset");
  await e.assets.idle();
  ok(e.project.assets.filter((a) => a.path && fs.existsSync(a.path)).every((a) => /^c1:/.test(a.contentId || "")), "content ids of migrated assets are filled in the background");
  const reopen = await d("project.open", { path: legFile });
  ok(!reopen.assetReport?.migrated?.length && e.media("m-title").motion.version === 3, "a schema 2 project is not migrated again");

  // ---------------------------------------------------------------- gc
  const gproj = path.join(tmp, "Gc", "Gc.gargona");
  await d("project.new", { name: "Gc" });
  await d("project.save", { path: gproj });
  const genB = png(path.join(tmp, "gen-b.png"), "0x00ffff", "40x40");
  const dl = await d("media.importUrl", { url: `data:image/png;base64,${fs.readFileSync(genB).toString("base64")}`, name: "dl" });
  const extKeep = path.join(tmp, "gc-ext.png");
  png(extKeep, "0xff00ff", "40x40");
  const [km] = await d("media.import", { paths: [extKeep] });
  // a file the creator put into the asset folder themselves is theirs: managed only where Gargona writes
  const own = png(path.join(tmp, "Gc", "Gc.assets", "mine", "own.png"), "0x445566", "40x40");
  const [ownM] = await e.dispatch("media.import", { paths: [own] }, { source: "ui" });
  ok(!e.assets.get(ownM.assetId).managed && e.assets.get(dl.added[0].assetId).managed, "a file the creator put into <name>.assets is not managed; a download Gargona wrote is");
  const ffOut = await d("tools.ffmpeg", { args: ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x112233:s=32x32", "-frames:v", "1", "ff-out.png"], import: true });
  const ffM = e.media(ffOut.imported[0].id);
  ok(e.assets.get(ffM.assetId).managed && ffM.path.startsWith(path.join(tmp, "Gc", "Gc.assets")), `an FFmpeg output Gargona wrote and imported is managed (${path.basename(ffM.path)})`);
  const dlFile = dl.added[0].path;
  const ffFile = ffM.path;
  await d("media.remove", { mediaId: dl.added[0].id });
  await d("media.remove", { mediaId: km.id });
  await d("media.remove", { mediaId: ownM.id });
  await d("media.remove", { mediaId: ffM.id });
  const gc1 = await d("assets.gc", { files: true });
  ok(gc1.removed.length === 0 && fs.existsSync(dlFile), "gc keeps assets an undo step can bring back");
  await d("project.save", {});
  await d("project.open", { path: gproj });
  ok(e.assets.get(dl.added[0].assetId) && !e.assets.get(km.assetId), "on open, unreferenced records are dropped, except managed ones (gc may still delete their files)");
  const gc2 = await d("assets.gc", { files: true });
  ok(gc2.removed.some((x) => x.id === dl.added[0].assetId) && gc2.deletedFiles.includes(dlFile) && !fs.existsSync(dlFile) && gc2.deletedFiles.includes(ffFile) && fs.existsSync(extKeep) && fs.existsSync(own), "gc { files } deletes managed files nothing uses (download, FFmpeg output); the creator's own files are never deleted, not even inside the asset folder");

  // ---------------------------------------------------------------- a composition that cannot be read keeps what it names
  const uproj = path.join(tmp, "Unread", "Unread.gargona");
  await d("project.new", { name: "Unread" });
  await d("project.save", { path: uproj });
  const umark = png(path.join(tmp, "Unread", "brand", "mark.png"), "0xabcdef", "40x40");
  const [ur] = await d("assets.register", { paths: [umark] });
  const uc = await d("motion.create", { name: "Uses mark", preview: false, html: `<img src="${ur.url}">` });
  await d("project.save", {});
  const ucFile = e.media(uc.media.id).path;
  await d("project.new", { name: "elsewhere" });
  fs.renameSync(ucFile, ucFile + ".away");
  const uopen = await d("project.open", { path: uproj });
  ok(e.assets.get(ur.assetId) && uopen.assetReport?.missing.some((x) => x.id === uc.media.assetId), "a composition whose file is gone at open: what only it names (a registered logo) keeps its record");
  const gcBlind = await d("assets.gc", { files: true });
  ok(gcBlind.skipped && /cannot be read/.test(gcBlind.skipped) && !gcBlind.removed.length && e.assets.get(ur.assetId) && fs.existsSync(umark), `gc refuses to run while a composition cannot be read, and says why (${String(gcBlind.skipped).slice(0, 80)}…)`);
  fs.renameSync(ucFile + ".away", ucFile);
  ok(handleAssetRequest(new URL(ur.url), req(ur.url), resolve).status === 200, "once the composition is back, its gargona://asset URL answers again");
  // an older version of a composition in the undo history keeps what it names; a record nothing names goes
  const junk = png(path.join(tmp, "Unread", "junk.png"), "0x0f0f0f", "40x40");
  const [jr] = await d("assets.register", { paths: [junk] });
  await d("motion.update", { mediaId: uc.media.id, preview: false, edits: [{ find: ur.url, replace: "data:," }] });
  const gcHist = await d("assets.gc", { files: true });
  ok(!gcHist.skipped && !gcHist.removed.some((x) => x.id === ur.assetId) && e.assets.get(ur.assetId) && gcHist.removed.some((x) => x.id === jr.assetId) && fs.existsSync(junk), `gc keeps an asset that only a composition version an undo can bring back names; it removes a record nothing names (its own record in an undo step does not count), never the creator's file (${gcHist.removed.map((x) => x.name).join(", ")})`);
  await d("history.undo"); // the gc
  await d("history.undo"); // the edit
  ok(e.assets.get(jr.assetId) && fs.readFileSync(e.media(uc.media.id).path, "utf8").includes(ur.url) && handleAssetRequest(new URL(ur.url), req(ur.url), resolve).status === 200, "undo brings the gc'd record back, then the old version, which loads the kept asset again");

  // ---------------------------------------------------------------- a composition found through its asset
  await d("project.new", { name: "Stale" });
  const stale = await d("motion.create", { name: "Stale", preview: false, html: "<div>v1</div>" });
  const sm = e.media(stale.media.id);
  const elsewhereDir = path.join(tmp, "comp-copy");
  fs.mkdirSync(elsewhereDir, { recursive: true });
  const elsewhere = path.join(elsewhereDir, "stale.html");
  fs.copyFileSync(sm.path, elsewhere);
  e.assets.get(sm.assetId).alt = [elsewhere]; // the same content was seen there
  fs.rmSync(sm.path);
  const sGet = await d("motion.get", { mediaId: sm.id });
  const sUp = await d("motion.update", { mediaId: sm.id, preview: false, edits: [{ find: "v1", replace: "v2" }] });
  ok(sGet.path === elsewhere && path.dirname(sUp.media.path) === elsewhereDir && fs.readFileSync(sUp.media.path, "utf8").includes("v2") && e.assets.get(sm.assetId).path === sUp.media.path, `motion.update reads the composition where motion.get finds it (its asset) when its path is stale (${path.basename(sUp.media.path)})`);

  // ---------------------------------------------------------------- cost of adopt on a big project
  await d("project.new", { name: "Big" });
  for (let i = 0; i < 400; i++) e.project.media.push({ id: `fake${i}`, path: path.join(tmp, "nowhere", `f${i}.mp4`), name: `f${i}.mp4`, duration: 1, width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: false, kind: "av" });
  await d("markers.add", { time: 0 });
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) await d("markers.add", { time: i });
  const per = (performance.now() - t0) / 20;
  ok(e.project.assets.length === 400 && per < 40, `an edit on a project with 400 media stays fast (${per.toFixed(1)} ms per edit, snapshot included)`);
} catch (err) {
  console.error(err);
  fails++;
}

// ---------------------------------------------------------------- the app: gargona://asset in a real composition
if (process.argv.includes("--app")) {
  const { launch } = await import(pathToFileURL(path.join(here, "lib", "drive.mjs")).href);
  // The stand-in Claude CLI: the instance's Brain probes never start a real Claude Code process.
  const g = await launch({ start: "workspace", lang: "en", env: { GARGONA_CLAUDE: path.join(here, "chat-fake-claude.mjs") } });
  const pixel = (file, x, y) => [...spawnSync(FF, ["-v", "error", "-i", file, "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-frames:v", "1", "-f", "rawvideo", "-"]).stdout.subarray(0, 3)];
  const near = (a, b, tol = 40) => a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= tol);
  try {
    await g.rpc("project.new", { name: "Assets app", width: 320, height: 180, fps: 30 });
    const pic = png(path.join(tmp, "app", "green.png"), "0x00ff00", "320x180");
    const [r] = await g.rpc("assets.register", { paths: [pic] });
    const c = await g.rpc("motion.create", { name: "Asset probe", duration: 1, preview: false, transparent: false, background: "#000000", html: `<img src="${r.url}" style="position:absolute;left:0;top:0;width:100%;height:100%">` });
    const f = await g.rpc("motion.look", { mediaId: c.media.id, times: [0.5], over: "black", maxWidth: 320 });
    ok(near(pixel(f[0].path, 160, 90), [0, 255, 0]), `app: an offscreen render loads the project picture through gargona://asset (${pixel(f[0].path, 160, 90)})${f[0].error ? ` error: ${f[0].error.split("\n")[0]}` : ""}`);
    const st = await g.eval(`fetch(${JSON.stringify(r.url)}).then((x) => x.status + " " + x.headers.get("access-control-allow-origin"), (e) => "error " + e.message)`);
    ok(st === "200 *", `app: the live viewer's session serves gargona://asset too (${st})`);
    const nf = await g.eval(`fetch("gargona://asset/as_0000000000000000").then((x) => x.status, (e) => "error " + e.message)`);
    ok(nf === 404, `app: an id that is not an asset of the open project is 404 (${nf})`);
    const refusedApp = await g.rpc("motion.create", { html: `<img src="gargona://file/${encodeURIComponent(pic)}">`, preview: false }).catch((x) => x);
    ok(refusedApp instanceof Error && /gargona:\/\/asset/.test(refusedApp.message), "app: motion.create refuses an absolute path and points to gargona://asset");
    // The real chain MotionHost.handleAsset -> denied(): a file of Gargona's own data folder (outside its
    // workspace and cache) is never served, even when it was registered as an asset.
    const secret = path.join(g.home, "assets-test-secret.txt");
    fs.writeFileSync(secret, "not for compositions");
    const [sr] = await g.rpc("assets.register", { paths: [secret] });
    const st403 = await g.eval(`fetch(${JSON.stringify(sr.url)}).then((x) => x.status, (e) => "error " + e.message)`);
    ok(st403 === 403, `app: an asset inside Gargona's data folder (outside workspace and cache) is refused with 403 (${st403})`);
    const hd = await g.eval(`Promise.all([fetch(${JSON.stringify(r.url)}, { method: "HEAD" }).then((x) => x.status + " " + x.headers.get("content-length")), fetch(${JSON.stringify(r.url)}, { headers: { range: "bytes=0-9" } }).then((x) => x.status + " " + x.headers.get("content-range"))]).then((a) => a.join(" | "), (e) => "error " + e.message)`);
    ok(new RegExp(`^200 ${fs.statSync(pic).size} \\| 206 bytes 0-9/${fs.statSync(pic).size}$`).test(hd), `app: HEAD and range requests through the real protocol handler (${hd})`);
    // A relink keeps the asset URL but changes the pixels: renders (cached by content for export) must not
    // come from the cache. motion.export goes through MotionHost.render, the cached path.
    const e1 = await g.rpc("motion.export", { mediaId: c.media.id, outputPath: path.join(tmp, "app", "before.png") });
    const red = png(path.join(tmp, "app", "red.png"), "0xff0000", "320x180");
    await g.rpc("assets.relink", { assetId: r.assetId, path: red, force: true });
    const e2 = await g.rpc("motion.export", { mediaId: c.media.id, outputPath: path.join(tmp, "app", "after.png") });
    ok(near(pixel(e1.path, 160, 90), [0, 255, 0]) && near(pixel(e2.path, 160, 90), [255, 0, 0]), `app: after a relink the composition renders the new file, not the cached render (${pixel(e1.path, 160, 90)} -> ${pixel(e2.path, 160, 90)})`);
  } catch (err) {
    console.error(err);
    fails++;
  } finally {
    g.close();
  }
}

for (const x of engines) x.shutdown();
console.log(fails ? `\n${fails} ASSET CHECK(S) FAILED` : "\nALL ASSET TESTS PASSED");
console.log(`artifacts: ${tmp}`);
process.exit(fails ? 1 : 0);
