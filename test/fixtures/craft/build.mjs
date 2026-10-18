// Shared by test/craft-*.mjs: the compiled craft module (dist/main/craft), built from src/craft when
// it is missing or older than its sources. The main build compiles it too once tsconfig.main.json
// includes "src/craft"; until then src/craft/tsconfig.json builds it into the same place.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "..", "..", "..");
const require = createRequire(import.meta.url);

function newest(dir, ext) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(p, ext));
    else if (e.name.endsWith(ext)) t = Math.max(t, fs.statSync(p).mtimeMs);
  }
  return t;
}

/** require() of a compiled craft module, e.g. loadCraft("core/index.js"). */
export function loadCraft(rel = "core/index.js") {
  const src = path.join(root, "src", "craft");
  const out = path.join(root, "dist", "main", "craft");
  const stale = !fs.existsSync(path.join(out, rel)) || newest(src, ".ts") > newest(out, ".js");
  if (stale) {
    const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
    const r = spawnSync(process.execPath, [tsc, "-p", path.join(src, "tsconfig.json")], { cwd: root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`building src/craft failed:\n${r.stdout}${r.stderr}`);
  }
  return require(path.join(out, rel));
}
