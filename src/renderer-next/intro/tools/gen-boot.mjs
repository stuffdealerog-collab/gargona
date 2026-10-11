// Regenerates the paste-ready boot intro (intro/boot-snippet.html) from intro/boot.ts, so the snippet in
// index.html and the playground replay share one source. Run from the repo root:
//   node src/renderer-next/intro/tools/gen-boot.mjs            (writes the snippet)
//   node src/renderer-next/intro/tools/gen-boot.mjs --check    (exit 1 if the file is stale)
//   node src/renderer-next/intro/tools/gen-boot.mjs --page out.html [--css path/to/bundle.css] [--attrs 'data-theme="light"']
//        (a standalone test page: the snippet alone, no JS, for frame captures)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.resolve(here, "..", "boot.ts");
const outFile = path.resolve(here, "..", "boot-snippet.html");
// next to this script, so bare imports (react) resolve from the repo node_modules
const tmp = path.join(here, `.gen-boot-${process.pid}.tmp.mjs`);

await build({
  input: entry,
  external: (id) => id === "react" || id.startsWith("react/") || id === "react-dom",
  output: { file: tmp, format: "esm" },
  logLevel: "silent",
});
const mod = await import(pathToFileURL(tmp).href);
fs.rmSync(tmp, { force: true });
const snippet = mod.bootIntroSnippet();

const args = process.argv.slice(2);
const flag = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes("--check")) {
  const cur = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
  if (cur !== snippet) {
    console.error("boot-snippet.html is stale: run node src/renderer-next/intro/tools/gen-boot.mjs");
    process.exit(1);
  }
  console.log("boot-snippet.html is up to date");
} else if (flag("--page")) {
  const page = path.resolve(flag("--page"));
  const css = flag("--css");
  const attrs = flag("--attrs") ?? 'lang="ru" data-theme="dark"';
  const link = css ? `<link rel="stylesheet" href="${path.relative(path.dirname(page), path.resolve(css)).replace(/\\/g, "/")}">` : "";
  fs.writeFileSync(
    page,
    `<!doctype html>\n<html ${attrs}>\n<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">${link}<title>boot intro</title></head>\n<body>\n${snippet}\n</body>\n</html>\n`,
  );
  console.log("wrote", page);
} else {
  fs.writeFileSync(outFile, snippet);
  console.log("wrote", outFile, `${(Buffer.byteLength(snippet) / 1024).toFixed(1)} KB`);
}
