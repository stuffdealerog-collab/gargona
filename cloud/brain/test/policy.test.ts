import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKED_FIELDS, creatorWords, decideCloudTool, FAST_TOOLSET, isAbsolutePath, NEVER_TOOL, pathAllowed, ROUTINE_TOOLSET, urlsIn } from "../src/policy.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const scope = (roots?: string[], urls: string[] = [], writeRoots?: string[]) => ({ roots, writeRoots, urls: new Set(urls) });
const MCP_FILES = ["server.ts", "studio-tools.ts", "research-tools.ts"].map((f) => path.join(repo, "src", "mcp", f));

/** End index (exclusive) of the string literal starting at s[i] ("..." or a template with ${...}). */
function skipString(s: string, i: number): number {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (q === "`" && s[j] === "$" && s[j + 1] === "{") j = skipBraces(s, j + 1) - 1;
    else if (s[j] === q) return j + 1;
  }
  throw new Error(`unterminated string at ${i}`);
}

/** End index (exclusive) of the {...} starting at s[i], skipping strings. */
function skipBraces(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '"' || c === "'" || c === "`") j = skipString(s, j) - 1;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return j + 1;
  }
  throw new Error(`unbalanced braces at ${i}`);
}

/** The zod shape source of each registered tool: T("name", "description", { shape }, handler). */
function registrations(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of MCP_FILES) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bT\(\s*"([a-z_]+)"\s*,\s*/g)) {
      let i = skipString(src, m.index! + m[0].length);
      while (/[\s,]/.test(src[i])) i++;
      if (src[i] !== "{") throw new Error(`${m[1]}: shape is not an object literal`);
      let shape = src.slice(i, skipBraces(src, i));
      // Spread shapes declared in the same file (`...shotShape`).
      for (const sp of shape.matchAll(/\.\.\.(\w+)/g)) {
        const decl = src.search(new RegExp(`const ${sp[1]}\\s*=\\s*\\{`));
        if (decl >= 0) shape += src.slice(src.indexOf("{", decl), skipBraces(src, src.indexOf("{", decl)));
      }
      out.set(m[1], shape);
    }
  }
  return out;
}

describe("tool policy", () => {
  it("NEVER_TOOL is the same pattern as the desktop Brain's (src/main/brain.ts)", () => {
    const src = fs.readFileSync(path.join(repo, "src", "main", "brain.ts"), "utf8");
    const m = src.match(/const NEVER_TOOL =\s*\/(.+)\/i;/);
    assert.ok(m, "NEVER_TOOL found in src/main/brain.ts");
    assert.equal(NEVER_TOOL.source, m![1]);
    assert.equal(NEVER_TOOL.flags, "i");
  });

  it("every tool in the Fast and routine toolsets is a registered Gargona MCP tool and none is a NEVER_TOOL", () => {
    const reg = registrations();
    for (const name of [...FAST_TOOLSET, ...ROUTINE_TOOLSET]) {
      assert.ok(reg.has(name), `${name} is registered with T("${name}", ...) in src/mcp`);
      assert.ok(!NEVER_TOOL.test(name), `${name} does not match NEVER_TOOL`);
    }
    assert.deepEqual([...FAST_TOOLSET], [...FAST_TOOLSET].sort());
    for (const name of ROUTINE_TOOLSET) assert.ok(FAST_TOOLSET.includes(name), `${name} (routine) is also in the Fast toolset`);
  });

  it("every path, URL, folder and free-params field of a Fast tool is checked", () => {
    const reg = registrations();
    const missing: string[] = [];
    for (const name of FAST_TOOLSET) {
      const shape = reg.get(name)!;
      const rules = CHECKED_FIELDS[name] || [];
      const covered = (key: string, kind?: string) => rules.some((r) => (r.field === key || r.field.endsWith(`[].${key}`)) && (!kind || r.kind === kind));
      for (const k of shape.matchAll(/([A-Za-z_]\w*)\s*:\s*z\./g)) {
        if (/path|url|dir/i.test(k[1]) && !covered(k[1])) missing.push(`${name}.${k[1]}`);
      }
      // Free JSON that can hold strings (a record of numbers, like effect params, cannot name a file).
      for (const k of shape.matchAll(/([A-Za-z_]\w*)\s*:\s*z\.record\(\s*z\.string\(\)\s*,\s*z\.(?!number\(|boolean\()/g)) if (!covered(k[1], "params")) missing.push(`${name}.${k[1]} (free params)`);
    }
    assert.deepEqual(missing, [], "add these to CHECKED_FIELDS in src/policy.ts");
    for (const name of Object.keys(CHECKED_FIELDS)) assert.ok(FAST_TOOLSET.includes(name), `${name} is a Fast tool`);
  });

  it("keeps YouTube download, Telegram, raw FFmpeg and the editor window out of the cloud", () => {
    for (const name of ["youtube_watch", "youtube_search", "youtube_transcript", "telegram_channel", "tools_ffmpeg", "tools_ffprobe", "editor_screenshot", "project_open", "heads_list", "web_research"]) {
      assert.equal(decideCloudTool(name, {}, scope(), FAST_TOOLSET).allow, false, name);
    }
  });

  it("denies destructive and publishing names even if a toolset listed them", () => {
    for (const name of ["project_delete", "video_publish", "send_message", "billing_portal", "api_keys_list"]) {
      const d = decideCloudTool(name, {}, scope(), [name]);
      assert.equal(d.allow, false, name);
    }
  });
});

describe("file paths", () => {
  const roots = ["C:\\Users\\Creator\\Videos\\Shoot"];

  it("absolute paths inside the roots (Windows paths case-insensitive, .. resolved)", () => {
    assert.equal(pathAllowed("C:\\Users\\creator\\videos\\shoot\\a.mp4", roots), true);
    assert.equal(pathAllowed("c:/users/creator/videos/shoot/sub/b.mov", roots), true);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot2\\a.mp4", roots), false);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot\\..\\..\\secret.mp4", roots), false);
    assert.equal(pathAllowed("C:\\x.mp4", undefined), false);
    assert.equal(pathAllowed("/home/creator/x.mp4", ["/home/creator"]), true);
    assert.equal(pathAllowed("/etc/passwd", ["/home/creator"]), false);
    assert.equal(pathAllowed("\\\\nas\\media\\shoot\\a.mp4", ["\\\\NAS\\Media"]), true, "UNC inside a UNC root");
  });

  it("refuses every path that is not plainly absolute: relative, root-relative, drive-relative, ~, file:, device paths", () => {
    for (const p of ["renders/out.mp4", "a.mp4", "..\\out.mp4", "\\Windows\\System32\\config\\SAM", "\\Users\\Creator\\Videos\\Shoot\\a.mp4", "C:secret.mp4", "C:..\\x", "file:///C:/Users/Creator/Videos/Shoot/a.mp4", "~/x.mp4", "~\\x", "\\\\?\\C:\\Users\\Creator\\Videos\\Shoot\\a.mp4", "\\\\.\\C:\\x", "//?/C:/x", ""]) {
      assert.equal(isAbsolutePath(p) && pathAllowed(p, roots), false, JSON.stringify(p));
      const d = decideCloudTool("media_import", { paths: [p || " "] }, scope(roots), FAST_TOOLSET);
      if (p) assert.equal(d.allow, false, JSON.stringify(p));
    }
    assert.match((decideCloudTool("media_import", { paths: ["renders/a.mp4"] }, scope(roots), FAST_TOOLSET) as { message: string }).message, /not an absolute path/);
  });

  it("refuses names ending in a dot or a space (Windows drops them, so the path is not what it says)", () => {
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot\\sub.\\a.mp4", roots), false);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot\\sub \\a.mp4", roots), false);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot\\...\\a.mp4", roots), false);
  });

  it("outputs only inside the folders the task may write to; the creator's footage is read-only", () => {
    const ws = "C:\\Users\\Creator\\.gargona\\workspace\\p1";
    const s = scope(roots, [], [ws]);
    assert.equal(decideCloudTool("export_start", { outputPath: `${ws}\\out.mp4` }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("export_start", { outputPath: "C:\\Users\\Creator\\Videos\\Shoot\\a.mp4" }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("motion_export", { outputPath: "D:\\out.mov" }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("project_save", { path: "C:\\Users\\Creator\\Videos\\Shoot\\p.gargona" }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("project_save", {}, s, FAST_TOOLSET).allow, true, "saving to the project's own path");
    assert.equal(decideCloudTool("media_import", { paths: [`${ws}\\gen.png`] }, s, FAST_TOOLSET).allow, true, "the workspace is readable too");
  });

  it("media_analyze_style: its video path and a compareTo path are checked, a Style DNA id passes", () => {
    const s = scope(roots);
    assert.equal(decideCloudTool("media_analyze_style", { path: "C:\\Users\\Creator\\Videos\\Shoot\\a.mp4" }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_analyze_style", { path: "C:\\Users\\Other\\private.mp4" }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: "dna_3f2a9c" }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: "C:\\Users\\Other\\dna.json" }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: "analysis.json" }, s, FAST_TOOLSET).allow, false);
  });

  it("motion params: every absolute path anywhere in them must be inside the folders (the composition may read it)", () => {
    const s = scope(roots);
    const inside = "C:\\Users\\Creator\\Videos\\Shoot\\logo.png";
    for (const tool of ["motion_create", "motion_update", "motion_from_template", "captions_generate"]) {
      assert.equal(decideCloudTool(tool, { params: { logo: inside, title: "Q: что дальше?", sep: "1/2" } }, s, FAST_TOOLSET).allow, true, tool);
      assert.equal(decideCloudTool(tool, { params: { slides: [{ img: "C:\\Users\\Other\\secret.png" }] } }, s, FAST_TOOLSET).allow, false, tool);
      assert.equal(decideCloudTool(tool, { params: { a: { b: { c: "/etc/passwd" } } } }, s, FAST_TOOLSET).allow, false, tool);
      assert.equal(decideCloudTool(tool, { params: { u: "\\\\server\\share\\x.png" } }, s, FAST_TOOLSET).allow, false, tool);
    }
    let deep: unknown = "x";
    for (let i = 0; i < 40; i++) deep = [deep];
    assert.equal(decideCloudTool("motion_create", { params: { deep } }, s, FAST_TOOLSET).allow, false, "too deep to check");
  });

  it("refs_add and brand_set paths", () => {
    assert.equal(decideCloudTool("refs_add", { items: [{ path: "C:\\Users\\Creator\\Videos\\Shoot\\ref.png" }] }, scope(roots), FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("refs_add", { items: [{ path: "ref.png" }] }, scope(roots), FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("brand_set", { logoPath: "C:\\logo.png" }, scope(roots), FAST_TOOLSET).allow, false);
  });
});

describe("web addresses", () => {
  it("only the creator's, plus data: URLs", () => {
    const s = scope(undefined, urlsIn("Сделай как тут: https://example.com/ref.mp4, и музыку https://cdn.example.org/a.mp3."));
    assert.equal(decideCloudTool("media_import_url", { urls: ["https://example.com/ref.mp4"] }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_import_url", { urls: ["https://cdn.example.org/a.mp3"] }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_import_url", { urls: ["https://other.example/x"] }, s, FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("media_import_url", { urls: ["data:image/png;base64,AAAA"] }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("refs_add", { items: [{ url: "https://other.example/x" }] }, s, FAST_TOOLSET).allow, false);
  });

  it("addresses in the editor's <editor_context> block are not the creator's", () => {
    const text = "Поставь музыку https://example.com/a.mp3\n\n<editor_context>\nproject: https://evil.example/x.mp3\n</editor_context>";
    assert.deepEqual(urlsIn(text), ["https://example.com/a.mp3"]);
    assert.ok(!creatorWords("a <editor_context>unterminated https://evil.example/y").includes("evil"));
  });
});
