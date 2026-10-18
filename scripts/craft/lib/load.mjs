// The compiled craft module for the scripts a worker runs (check-generation, review-cost): dist/main/craft
// as built — never a compiler run at work time. A server without devDependencies has no tsc, and two
// workers compiling into the same dist race each other. Build first: `npm run build:main` (or
// `node node_modules/typescript/bin/tsc -p src/craft/tsconfig.json`). Tests build it through
// test/fixtures/craft/build.mjs before they spawn these scripts.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "..", "..", "..");
const require = createRequire(import.meta.url);
const dist = path.join(root, "dist", "main", "craft");

function newest(dir, ext) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(p, ext));
    else if (e.name.endsWith(ext)) t = Math.max(t, fs.statSync(p).mtimeMs);
  }
  return t;
}

export class CraftNotBuilt extends Error {}

let warned = false;
/** require() of a built craft module, e.g. loadBuilt("core/index.js"); CraftNotBuilt when it is missing. */
export function loadBuilt(rel = "core/index.js") {
  const file = path.join(dist, rel);
  if (!fs.existsSync(file)) throw new CraftNotBuilt(`the craft module is not built (${path.relative(root, file)} is missing): run \`npm run build:main\` or \`node node_modules/typescript/bin/tsc -p src/craft/tsconfig.json\` first`);
  // a checkout with sources newer than the build: say so, but do not compile here
  const src = path.join(root, "src", "craft");
  if (!warned && fs.existsSync(src)) {
    warned = true;
    try {
      if (newest(src, ".ts") > newest(dist, ".js")) process.stderr.write(`warning: dist/main/craft is older than src/craft — rebuild it (npm run build:main) for current rules\n`);
    } catch {
      // a listing that fails says nothing about the build
    }
  }
  return require(file);
}
