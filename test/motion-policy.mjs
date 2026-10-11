// Unit check of the motion head's file policy (no Electron window needed; runs in plain Node against
// the compiled dist/main/main/motion-host.js). What one composition is given never leaks to another:
// offscreen renders see only the composition being rendered, the live viewer only the open project's
// compositions, and the registry resets when the app reports another project (projectAccess().key).
//   npx tsc -p tsconfig.main.json && node test/motion-policy.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-policy-"));
process.env.GARGONA_HOME = home;
const require = createRequire(import.meta.url);
const { MotionHost } = require(path.join(root, "dist", "main", "main", "motion-host.js"));

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const tmp = (prefix, files) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const [n, body] of Object.entries(files)) fs.writeFileSync(path.join(d, n), body);
  return d;
};
const spec = (file, params = {}) => ({ file, width: 640, height: 360, fps: 30, duration: 1, params, transparent: true, version: 1 });

const host = new MotionHost(root);
const X = tmp("gargona-pol-x-", { "b.html": "<p>b</p>", "sibling.txt": "x" });
const Y = tmp("gargona-pol-y-", { "logo.png": "y" });
const ws = path.join(home, "workspace", "p1", "motion");
fs.mkdirSync(ws, { recursive: true });
fs.writeFileSync(path.join(ws, "a.v1.html"), "<p>a</p>");
fs.writeFileSync(path.join(ws, "c.v1.html"), "<p>c</p>");
fs.writeFileSync(path.join(home, "bridge.json"), "{}");
const A = spec(path.join(ws, "a.v1.html"), { logo: path.join(Y, "logo.png"), nested: { list: [path.join(home, "bridge.json")] } });
const B = spec(path.join(X, "b.html"));
const C = spec(path.join(ws, "c.v1.html"));

// ---------- offscreen renders: only the composition being rendered
const sA = host.scopeOf(A);
const sB = host.scopeOf(B);
const sC = host.scopeOf(C);
ok(host.allowedFor(path.join(Y, "logo.png"), [sA]), "render: A reads the file passed in its params");
ok(!host.allowedFor(path.join(Y, "logo.png"), [sC]), "render: C does not read A's params");
ok(host.allowedFor(path.join(X, "sibling.txt"), [sB]), "render: B reads its own folder");
ok(!host.allowedFor(path.join(X, "sibling.txt"), [sA]) && !host.allowedFor(path.join(X, "sibling.txt"), [sC]), "render: A and C do not read B's folder");
ok(!host.allowedFor(path.join(home, "bridge.json"), [sA]), "render: ~/.gargona/bridge.json stays refused even when passed in params");
ok(!host.allowedFor("C:/Windows/win.ini", [sA, sB, sC]), "render: win.ini is refused");
ok(host.allowedFor(path.join(home, "workspace", "p2", "img.png"), []), "render: the workspace and the cache are shared roots");
const atHome = host.scopeOf(spec(path.join(os.homedir(), "x.html")));
ok(!atHome.dirs.length, "a composition saved straight in the user folder does not open that folder");

// ---------- live viewer: the open project's registered compositions
host.register(A);
host.register(B);
ok(host.fileAllowed(path.join(Y, "logo.png")) && host.fileAllowed(path.join(X, "sibling.txt")), "viewer: folders and params of the open project's compositions");
ok(!host.fileAllowed("C:/Windows/win.ini") && !host.fileAllowed(path.join(home, "bridge.json")), "viewer: other files are refused");
const doc = await host.handle(new URL("gargona://motion/C:/Windows/win.ini"), new Request("gargona://motion/C:/Windows/win.ini"));
ok(doc.status === 403, `viewer: gargona://motion answers 403 for win.ini (${doc.status})`);
const own = await host.handle(new URL("gargona://motion/" + path.join(X, "sibling.txt").replace(/\\/g, "/")), new Request("gargona://motion/x"));
ok(own.status === 200, `viewer: gargona://motion serves a registered composition's folder (${own.status})`);

// ---------- the app reports the open project: switching projects forgets the previous one
let key = "p1";
const media = path.join(tmp("gargona-pol-media-", { "clip.mp4": "m" }), "clip.mp4");
const assets = tmp("gargona-pol-assets-", { "gen.png": "g" });
host.projectAccess = () => ({ key, files: [media], dirs: [assets] });
ok(host.fileAllowed(path.join(Y, "logo.png")), "viewer: wiring the project keeps what it registered so far");
ok(host.fileAllowed(media) && host.fileAllowed(path.join(assets, "gen.png")), "viewer: project media and asset folders from projectAccess are readable");
key = "p2";
ok(!host.fileAllowed(path.join(Y, "logo.png")) && !host.fileAllowed(path.join(X, "sibling.txt")), "viewer: after a project switch the previous project's folders and params are refused");
host.register(C);
ok(host.fileAllowed(path.join(ws, "c.v1.html")) && !host.fileAllowed(path.join(X, "sibling.txt")), "viewer: the new project's compositions register as usual");

// ---------- the registry is bounded
key = undefined;
for (let i = 0; i < 300; i++) host.register(spec(path.join(ws, `n${i}.html`)));
ok(host.comps.size <= 256, `the registry is bounded (${host.comps.size})`);

console.log(failures ? `\n${failures} check(s) failed` : "\nall policy checks passed");
process.exit(failures ? 1 : 0);
