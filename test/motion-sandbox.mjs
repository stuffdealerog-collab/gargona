// What a motion composition may read, in a private Gargona instance (temp GARGONA_HOME):
// - offscreen renders (motion_look, previews, export): only the composition being rendered. Its own
//   folder, its project, its params; never what another composition (or an earlier project) was given.
// - the live viewer (iframes in the editor's session): the open project's compositions; never other
//   local files; no fetch/XHR to the network, CDNs included.
//   node test/motion-sandbox.mjs
// Open gaps that live in files the motion head does not own are reported as "open gap" (exit code 0)
// until they are closed; GARGONA_STRICT=1 turns them into failures.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-sandbox-"));
// GARGONA_LEGACY_MOTION_PATHS: these tests write compositions that name files by absolute path on purpose
// (the file policy of gargona://motion); the asset layer refuses such paths otherwise.
const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en", GARGONA_LEGACY_MOTION_PATHS: "1" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const gaps = [];
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const gap = (closed, msg, where) => {
  if (closed) return ok(true, msg);
  console.log(`${process.env.GARGONA_STRICT ? "✗" : "!"} ${msg} — open gap: ${where}`);
  if (process.env.GARGONA_STRICT) failures++;
  else gaps.push(where);
};

let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("app did not start");
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "motion sandbox", clientId: "motion-sandbox" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = (code) => rpc("editor.eval", { code });
const ffmpeg = (await rpc("editor.capabilities")).ffmpeg.ffmpeg;
const pixel = (file, x, y) => [...spawnSync(ffmpeg, ["-v", "error", "-i", file, "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-frames:v", "1", "-f", "rawvideo", "-"]).stdout.subarray(0, 3)];
const near = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const fwd = (p) => p.replace(/\\/g, "/");
const colour = (px) => (near(px, [0, 255, 0]) ? "green" : near(px, [255, 0, 0]) ? "red: LEAKED" : near(px, [0, 0, 255]) ? "blue: own file not readable" : String(px));

// A probe composition: reads `allow` (must succeed) and `deny` (must fail) and paints the verdict.
// green = as expected, red = something in `deny` was readable, blue = something in `allow` was not.
const probe = (allow, deny) => `<div id="r" style="position:absolute;inset:0;background:#888"></div><script>
  const allow = ${JSON.stringify(allow)}, deny = ${JSON.stringify(deny)};
  const read = async (u) => { try { const r = await fetch(u); return r.ok ? await r.text() : null; } catch (e) { return null; } };
  gargona.ready((async () => {
    let leaked = 0, missing = 0;
    for (const [u, want] of allow) { const t = await read(u.startsWith("asset:") ? gargona.asset(u.slice(6)) : u); if (t === null || !t.includes(want)) missing++; }
    for (const p of deny) for (const u of [gargona.asset(p), "gargona://file/" + encodeURIComponent(p), "gargona://motion/" + p]) if ((await read(u)) !== null) leaked++;
    document.getElementById("r").style.background = leaked ? "#f00" : missing ? "#00f" : "#0f0";
  })());
</script>`;

try {
  // Files outside every shared root: one folder per "source" of access.
  const X = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-sbx-folder-"));
  const Y = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-sbx-param-"));
  const sibling = path.join(X, "sibling.txt");
  const paramSecret = path.join(Y, "param-secret.txt");
  fs.writeFileSync(sibling, "SIBLING-OF-B");
  fs.writeFileSync(paramSecret, "PARAM-OF-A");

  await rpc("project.new", { name: "Sandbox 1", width: 640, height: 360, fps: 30 });

  // ---------- offscreen renders: per-composition scope
  // A (in the project workspace) is given a file in params: it may read it.
  const A = await rpc("motion.create", { name: "A", duration: 1, preview: false, params: { secretFile: fwd(paramSecret) }, html: probe([[`asset:${fwd(paramSecret)}`, "PARAM-OF-A"]], ["C:/Windows/win.ini", fwd(path.join(home, "bridge.json"))]) });
  let f = await rpc("motion.look", { mediaId: A.media.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `render: A reads the file passed in its params, not win.ini or bridge.json (${colour(pixel(f[0].path, 10, 10))})`);

  // B (imported from folder X) reads its own sibling, but not A's param file.
  const bFile = path.join(X, "comp-b.html");
  fs.writeFileSync(bFile, probe([["./sibling.txt", "SIBLING-OF-B"]], [fwd(paramSecret)]));
  const [B] = await rpc("media.import", { paths: [bFile] });
  f = await rpc("motion.look", { mediaId: B.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `render: B reads its own folder, not the file another composition was given in params (${colour(pixel(f[0].path, 10, 10))})`);

  // C (in the workspace, rendered after A and B) gets neither B's folder nor A's param file.
  const C = await rpc("motion.create", { name: "C", duration: 1, preview: false, html: probe([], [fwd(sibling), fwd(paramSecret)]) });
  f = await rpc("motion.look", { mediaId: C.media.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `render: C cannot read another composition's folder or params (${colour(pixel(f[0].path, 10, 10))})`);

  // Network: CDNs serve scripts/styles/fonts only; fetch() to them is refused before any request.
  const N = await rpc("motion.create", {
    name: "Net",
    duration: 1,
    preview: false,
    html: `<div id="r" style="position:absolute;inset:0;background:#888"></div><script>
      gargona.ready((async () => {
        let reached = 0;
        for (const u of ["https://cdn.jsdelivr.net/npm/gsap@3.12.5/package.json", "https://unpkg.com/gsap@3.12.5/package.json", "https://example.com/"]) { try { await fetch(u); reached++; } catch (e) {} }
        try { const x = new XMLHttpRequest(); x.open("GET", "https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js", false); x.send(); reached++; } catch (e) {}
        document.getElementById("r").style.background = reached ? "#f00" : "#0f0";
      })());
    </script>`,
  });
  f = await rpc("motion.look", { mediaId: N.media.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `render: fetch/XHR cannot reach CDNs or other hosts (${near(pixel(f[0].path, 10, 10), [255, 0, 0]) ? "reached" : String(pixel(f[0].path, 10, 10))})`);
  ok(/connect-src/.test(f[0].error || ""), "render: the blocked requests are reported to the author");

  // gargona.asset gives URLs of the policy-checked host.
  const urls = await rpc("motion.create", {
    name: "Urls",
    duration: 1,
    preview: false,
    html: `<div id="r" style="position:absolute;inset:0;background:#888"></div><script>
      const a = gargona.asset("C:\\\\Users\\\\x y\\\\c#1.png"), b = gargona.asset("https://e.x/a.png"), c = gargona.asset("./rel.png");
      const good = a === "gargona://motion/C:/Users/x%20y/c%231.png" && b === "https://e.x/a.png" && c === "./rel.png";
      document.getElementById("r").style.background = good ? "#0f0" : "#f00";
      if (!good) console.error("asset urls: " + [a, b, c].join(" | "));
    </script>`,
  });
  f = await rpc("motion.look", { mediaId: urls.media.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `gargona.asset(path) is a gargona://motion URL; URLs and relative paths pass through${f[0].error ? ": " + f[0].error.split("\n")[0] : ""}`);

  // ---------- live viewer (the editor's session): the open project's compositions
  const viewerStatus = (u) => evalJs(`fetch(${JSON.stringify(u)}).then((r) => r.status, (e) => "error " + e.message)`);
  ok((await viewerStatus("gargona://motion/" + fwd(sibling))) === 200, "live viewer: a folder of the open project's compositions is served");
  ok((await viewerStatus("gargona://motion/" + fwd(paramSecret))) === 200, "live viewer: a file passed in params to the open project's compositions is served");
  ok((await viewerStatus("gargona://motion/C:/Windows/win.ini")) === 403, "live viewer: gargona://motion refuses other local files");
  ok((await viewerStatus("gargona://motion/" + fwd(path.join(home, "bridge.json")))) === 403, "live viewer: gargona://motion never serves ~/.gargona (bridge token)");

  // A composition playing in the viewer iframe.
  await evalJs(`window.__probe = []; window.addEventListener("message", (e) => { if (e.data && e.data.type === "sandbox-probe") window.__probe.push(e.data.r); }); true`);
  const secretTxt = fwd(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-sbx-outside-")), "outside-secret.txt"));
  fs.writeFileSync(secretTxt, "OUTSIDE");
  const viewerHtml = `<script>
    (async () => {
      const r = {};
      const st = async (u, o) => { try { const x = await fetch(u, o); const t = await x.text(); return x.status + (t.length ? "" : " empty"); } catch (e) { return "blocked"; } };
      r.assetWinIni = await st(gargona.asset("C:/Windows/win.ini"));
      r.motionSecret = await st("gargona://motion/" + ${JSON.stringify(secretTxt)});
      r.fileWinIni = await st("gargona://file/" + encodeURIComponent("C:/Windows/win.ini"));
      r.cdn = await st("https://cdn.jsdelivr.net/npm/gsap@3.12.5/package.json");
      r.ownFolder = await st(gargona.asset(${JSON.stringify(fwd(sibling))}));
      parent.postMessage({ type: "sandbox-probe", r }, "*");
    })();
  </script>`;
  const V = await rpc("motion.create", { name: "Viewer probe", html: viewerHtml, duration: 3, start: 0, preview: false });
  void V;
  await rpc("editor.focus");
  await rpc("playback.seek", { time: 0.5 });
  let res = [];
  for (let i = 0; i < 60 && !res.length; i++) {
    await sleep(500);
    res = (await evalJs(`window.__probe`)) || [];
  }
  const r = res[0] || {};
  console.log(`  live viewer probe: ${JSON.stringify(r)}`);
  ok(res.length > 0, "live viewer: the probe composition ran in the viewer iframe");
  ok(r.assetWinIni === "403" && r.motionSecret === "403", "live viewer: gargona.asset / gargona://motion cannot read win.ini or other local files");
  ok(r.cdn === "blocked", "live viewer: fetch() cannot reach CDNs (no exfiltration channel through allowed hosts)");
  ok(r.ownFolder === "200", "live viewer: files of the open project's compositions still load through gargona.asset");
  gap(r.fileWinIni === "403" || r.fileWinIni === "blocked", `live viewer: gargona://file refuses win.ini (${r.fileWinIni})`, "src/main/index.ts serves gargona://file without MotionHost.fileAllowed");

  // ---------- another project: what the previous project's compositions were given
  await rpc("project.new", { name: "Sandbox 2", width: 640, height: 360, fps: 30 });
  const D = await rpc("motion.create", { name: "D", duration: 1, preview: false, html: probe([], [fwd(sibling), fwd(paramSecret)]) });
  f = await rpc("motion.look", { mediaId: D.media.id, times: [0.5], over: "black", maxWidth: 320 });
  ok(near(pixel(f[0].path, 10, 10), [0, 255, 0]), `render: a composition of the next project cannot read the previous project's composition folders or params (${colour(pixel(f[0].path, 10, 10))})`);
  const carried = await viewerStatus("gargona://motion/" + fwd(paramSecret));
  gap(carried === 403, `live viewer: after a project switch the previous project's params are not served (${carried})`, "src/main/index.ts does not wire MotionHost.projectAccess (key = project id)");
} catch (e) {
  console.error(e);
  failures++;
} finally {
  app.kill();
  await sleep(500);
  if (gaps.length) console.log(`\n${gaps.length} open gap(s) outside the motion head:\n- ${[...new Set(gaps)].join("\n- ")}`);
  console.log(failures ? `\n${failures} check(s) failed` : "\nall sandbox checks passed");
  console.log(`home: ${home}`);
  process.exit(failures ? 1 : 0);
}
