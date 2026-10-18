import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKED_FIELDS, creatorWords, decideCloudTool, FAST_TOOLSET, isAbsolutePath, NEVER_TOOL, pathAllowed, protectedReason, ROUTINE_TOOLSET, rootProblem, urlsIn, writeRootProblem } from "../src/policy.ts";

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

  it("absolute paths inside the roots (Windows paths case-insensitive)", () => {
    assert.equal(pathAllowed("C:\\Users\\creator\\videos\\shoot\\a.mp4", roots), true);
    assert.equal(pathAllowed("c:/users/creator/videos/shoot/sub/b.mov", roots), true);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot2\\a.mp4", roots), false);
    assert.equal(pathAllowed("C:\\Users\\Creator\\Videos\\Shoot\\..\\..\\secret.mp4", roots), false);
    assert.equal(pathAllowed("C:\\x.mp4", undefined), false);
    assert.equal(pathAllowed("/home/creator/videos/x.mp4", ["/home/creator/videos"]), true);
    assert.equal(pathAllowed("/etc/passwd", ["/home/creator/videos"]), false);
    assert.equal(pathAllowed("/home/creator/x.mp4", ["/home/creator"]), false, "a whole profile is never a root");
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

describe("path checks re-verified (sprint 2): every form Windows reads differently from how it is written", () => {
  const R = String.raw`C:\Users\Creator\Videos\Shoot`;
  const roots = [R];
  const ws = String.raw`C:\Users\Creator\.gargona\workspace\p1`;
  const s = scope(roots, [], [ws]);
  /** A path under the root, joined with backslashes. */
  const under = (...names: string[]) => [R, ...names].join("\\");
  /** Refused by the bare check and by every tool kind that takes a path (read, write, params, idOrPath). */
  const refused = (p: string) => {
    assert.equal(pathAllowed(p, [...roots, ws]), false, `pathAllowed ${JSON.stringify(p)}`);
    assert.equal(pathAllowed(p, [ws], { write: true }), false, `pathAllowed write ${JSON.stringify(p)}`);
    assert.equal(decideCloudTool("media_import", { paths: [p] }, s, FAST_TOOLSET).allow, false, `media_import ${JSON.stringify(p)}`);
    assert.equal(decideCloudTool("export_start", { outputPath: p }, s, FAST_TOOLSET).allow, false, `export_start ${JSON.stringify(p)}`);
    // Motion params grant only strings the engine treats as paths (motion-host ABS_PATH); the policy also looks past leading spaces.
    const granting = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/;
    assert.equal(decideCloudTool("motion_create", { params: { img: p } }, s, FAST_TOOLSET).allow, !(granting.test(p) || granting.test(p.trimStart())), `motion params ${JSON.stringify(p)}`);
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: p }, s, FAST_TOOLSET).allow, false, `compareTo ${JSON.stringify(p)}`);
  };

  it("control: plain paths inside the roots pass", () => {
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`${R}\day 1\a.mp4`] }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("export_start", { outputPath: String.raw`${ws}\renders\out.mp4` }, s, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`${R}\.\a.mp4`, String.raw`${R}\\a.mp4`, "C:/Users/Creator/Videos/Shoot/b.mp4"] }, s, FAST_TOOLSET).allow, true, "'.', doubled and forward separators");
    assert.equal(pathAllowed(String.raw`${R}\%2e%2e\a.mp4`, roots), true, "no URL decoding: %2e%2e is just a name inside the root");
  });

  it("drive-relative paths (C:foo) are refused: they resolve against the drive's current folder of the editor's process", () => {
    for (const p of ["C:foo", "C:foo\\a.mp4", "c:a.mp4", "C:..\\Users\\Creator\\Videos\\Shoot\\a.mp4", "C:.\\a.mp4", "C:", "D:Shoot/a.mp4"]) {
      assert.equal(isAbsolutePath(p), false, p);
      refused(p);
    }
    assert.match((decideCloudTool("media_import", { paths: ["C:foo"] }, s, FAST_TOOLSET) as { message: string }).message, /not an absolute path/);
  });

  it("~ prefixes are refused (shells expand them, Gargona does not); a folder literally named ~ inside a root is fine", () => {
    for (const p of ["~", "~/Videos/a.mp4", "~\\Videos\\a.mp4", "~creator/a.mp4", "~/../etc/passwd", "~1\\a.mp4"]) {
      assert.equal(isAbsolutePath(p), false, p);
      refused(p);
    }
    assert.equal(pathAllowed(String.raw`${R}\~\a.mp4`, roots), true);
    assert.equal(pathAllowed(String.raw`${R}\~tmp.mp4`, roots), true);
  });

  it("alternate data streams: any ':' inside a name is refused, also on the root itself and in POSIX paths", () => {
    for (const p of [
      String.raw`${R}\a.mp4:hidden`,
      String.raw`${R}\a.mp4::$DATA`,
      String.raw`${R}\a.mp4:hidden:$DATA`,
      String.raw`${R}\sub:stream\a.mp4`,
      String.raw`${R}\new::$INDEX_ALLOCATION`,
      String.raw`${R}\sub:$I30:$INDEX_ALLOCATION\a.mp4`,
      String.raw`${R}:hidden`,
      "C:\\Users\\Creator\\Videos\\Shoot:x\\a.mp4",
      "/home/creator/videos/a.mp4:x",
    ]) {
      assert.equal(isAbsolutePath(p), false, p);
      refused(p);
    }
    assert.equal(pathAllowed("/home/creator/videos/a.mp4:x", ["/home/creator/videos"]), false);
  });

  it("UNC paths pass only inside a UNC root on the same share; device and NT paths never", () => {
    const nas = String.raw`\\NAS\Media\Shoot`;
    assert.equal(pathAllowed(String.raw`\\nas\media\shoot\a.mp4`, [nas]), true, "same share, case-insensitive");
    assert.equal(pathAllowed("//nas/media/shoot/a.mp4", [nas]), true, "forward slashes");
    assert.equal(pathAllowed(String.raw`\\nas\media\other\a.mp4`, [nas]), false, "another folder of the share");
    assert.equal(pathAllowed(String.raw`\\nas2\media\shoot\a.mp4`, [nas]), false, "another server");
    assert.equal(pathAllowed(String.raw`\\NAS\Media\Shoot\..\..\x`, [nas]), false, "'..' on a share");
    assert.equal(pathAllowed(String.raw`\\nas\media\a.mp4`, [String.raw`\\NAS\Media`]), true, "a NAS media share can be a root as a whole");
    assert.equal(pathAllowed(String.raw`\\NAS\C$\Users\a.mp4`, [String.raw`\\NAS\C$`]), false, "an administrative share is a whole disk");
    // A drive root never covers a UNC path to the same disk (the admin share), and the other way round.
    refused(String.raw`\\localhost\C$\Users\Creator\Videos\Shoot\a.mp4`);
    refused(String.raw`\\127.0.0.1\c$\Users\Creator\Videos\Shoot\a.mp4`);
    assert.equal(pathAllowed(String.raw`${R}\a.mp4`, [nas]), false);
    // Somebody else's server (an SMB connection would also hand it the creator's NTLM hash).
    refused(String.raw`\\attacker.example\share\a.mp4`);
    for (const p of [
      String.raw`\\?\C:\Users\Creator\Videos\Shoot\a.mp4`,
      String.raw`\\.\C:\Users\Creator\Videos\Shoot\a.mp4`,
      "//?/C:/Users/Creator/Videos/Shoot/a.mp4",
      "//./C:/Users/Creator/Videos/Shoot/a.mp4",
      String.raw`\\?\UNC\NAS\Media\Shoot\a.mp4`,
      String.raw`\\.\pipe\gargona`,
      String.raw`\\.\COM1`,
      String.raw`\\??\C:\Users\Creator\Videos\Shoot\a.mp4`,
      String.raw`\??\C:\Users\Creator\Videos\Shoot\a.mp4`,
      String.raw`\\..\share\a.mp4`,
      String.raw`\\\NAS\Media\Shoot\a.mp4`,
    ]) {
      assert.equal(isAbsolutePath(p) && pathAllowed(p, [...roots, nas]), false, p);
      refused(p);
    }
  });

  it("an administrative share is its disk: every drive rule applies below it; ADMIN$, IPC$ and PRINT$ are refused", () => {
    // Review (sprint 2): these all passed before, below the share itself.
    for (const r of [
      String.raw`\\127.0.0.1\C$\Users\bob`,
      String.raw`\\localhost\C$\Users`,
      String.raw`\\localhost\c$\Windows`,
      String.raw`\\localhost\C$\Windows\System32`,
      String.raw`\\host\D$\Program Files\x`,
      String.raw`\\localhost\ADMIN$\x`,
      String.raw`\\localhost\IPC$\x`,
      String.raw`\\localhost\print$\x`,
      String.raw`\\localhost\C$`,
    ]) {
      assert.ok(rootProblem(r), r);
      assert.ok(writeRootProblem(r), r);
    }
    assert.equal(protectedReason(String.raw`\\localhost\C$\Windows\System32\drivers\etc\hosts`), "Windows");
    assert.equal(protectedReason(String.raw`\\localhost\C$\Program Files (x86)\x\a.exe`), "installed programs");
    assert.equal(protectedReason(String.raw`\\localhost\ADMIN$\System32\a.dll`), "an unplaceable path");
    assert.equal(isAbsolutePath(String.raw`\\localhost\IPC$\pipe`), false);
    assert.ok(writeRootProblem(String.raw`\\localhost\C$\Users\bob\Downloads`), "a shared folder of the profile, by the admin share too");
    assert.ok(writeRootProblem(String.raw`\\localhost\C$\Users\bob\OneDrive\Desktop`));
    // A project folder on an admin share is a root of its own: the same host and share only.
    const proj = String.raw`\\localhost\C$\Users\bob\Videos\Shoot`;
    assert.equal(rootProblem(proj), null);
    assert.equal(pathAllowed(String.raw`\\LOCALHOST\c$\users\bob\videos\shoot\a.mp4`, [proj]), true);
    assert.equal(pathAllowed(String.raw`\\otherhost\C$\Users\bob\Videos\Shoot\a.mp4`, [proj]), false, "another host's C$ is another disk");
    assert.equal(pathAllowed(String.raw`C:\Users\bob\Videos\Shoot\a.mp4`, [proj]), false, "a drive path is not the share's");
    // Inside a root on an admin share, the protected places stay closed.
    const s4 = scope([String.raw`\\localhost\C$\Projects`], [], [String.raw`\\localhost\C$\Projects\promo`]);
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`\\localhost\C$\Projects\promo\talk.mp4`] }, s4, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`\\localhost\C$\Projects\.git\config`] }, s4, FAST_TOOLSET).allow, false);
    // A hidden share that is no disk ("media$") cannot be a root as a whole; a folder in it can.
    assert.ok(rootProblem(String.raw`\\NAS\media$`));
    assert.equal(rootProblem(String.raw`\\NAS\media$\Shoot`), null);
  });

  it("Known Folder Move: Desktop, Documents and Pictures inside OneDrive are shared folders too, never write roots", () => {
    for (const r of [
      String.raw`C:\Users\Creator\OneDrive\Desktop`,
      String.raw`C:\Users\Creator\OneDrive\Documents`,
      String.raw`C:\Users\Creator\OneDrive - Contoso\Pictures`,
      String.raw`C:\Users\Creator\OneDrive\Рабочий стол`,
      String.raw`C:\Users\Creator\OneDrive - Contoso`,
      String.raw`C:\Users\Creator\OneDrive`,
      "/Users/creator/OneDrive/Documents",
    ]) {
      assert.ok(writeRootProblem(r), r);
      assert.equal(rootProblem(r), null, `${r} stays readable`);
    }
    assert.equal(writeRootProblem(String.raw`C:\Users\Creator\OneDrive\Desktop\promo`), null, "a project folder inside is fine");
    assert.equal(writeRootProblem(String.raw`C:\Users\Creator\OneDrive\Projects`), null);
    const s5 = scope([], [], [String.raw`C:\Users\Creator\OneDrive\Desktop`]);
    assert.equal(decideCloudTool("export_start", { outputPath: String.raw`C:\Users\Creator\OneDrive\Desktop\out.mp4` }, s5, FAST_TOOLSET).allow, false);
  });

  it("macOS's /private (the real /etc and /var), /var and /opt are the system; temporary folders and /var/home are not", () => {
    for (const p of ["/private/etc/hosts", "/PRIVATE/etc/sudoers", "/private/var/db/x", "/var/log/system.log", "/opt/homebrew/bin/x", "/etc/hosts"]) assert.equal(protectedReason(p), "the system", p);
    for (const p of ["/private/tmp/a.mp4", "/private/var/folders/ab/T/a.mp4", "/var/folders/ab/T/a.mp4", "/var/home/creator/Videos/a.mp4", "/tmp/a.mp4"]) assert.equal(protectedReason(p), null, p);
    assert.ok(rootProblem("/var/home/creator"), "Fedora Silverblue's profile");
    assert.ok(rootProblem("/var/home"));
    assert.equal(rootProblem("/var/home/creator/Videos"), null);
    assert.ok(writeRootProblem("/var/home/creator/Downloads"));
  });

  it("reserved device names are refused in any folder, with or without an extension", () => {
    for (const n of ["NUL", "nul", "CON", "con.txt", "PRN.mp4", "AUX", "COM1", "com9.wav", "LPT1", "lpt9.png", "CONIN$", "CONOUT$", "COM\u00b9", "nul .txt", "Con.tar.gz"]) {
      const p = under(n);
      assert.equal(isAbsolutePath(p), false, p);
      refused(p);
      refused(under(n, "a.mp4"));
    }
    assert.equal(pathAllowed(String.raw`${R}\console.mp4`, roots), true, "names that only start like a device are files");
    assert.equal(pathAllowed(String.raw`${R}\com10.mp4`, roots), true);
    assert.equal(pathAllowed(String.raw`${R}\nullish\a.mp4`, roots), true);
  });

  it("'..' is refused outright, even when it would land back inside the root", () => {
    for (const p of [
      String.raw`${R}\..\..\secret.mp4`,
      String.raw`${R}\day1\..\a.mp4`,
      String.raw`${R}\..\Shoot\a.mp4`,
      "C:/Users/Creator/Videos/Shoot/sub/../../x",
      String.raw`${R}\..`,
      "..\\a.mp4",
      "../a.mp4",
      "/home/creator/videos/link/../a.mp4",
      "/home/creator/videos/../../../etc/passwd",
    ]) {
      assert.equal(isAbsolutePath(p), false, p);
      refused(p);
    }
    assert.equal(pathAllowed("/home/creator/videos/link/../a.mp4", ["/home/creator/videos"]), false, "POSIX follows the link before '..': no text rule is safe");
    assert.equal(pathAllowed(String.raw`${R}\..a.mp4`, roots), true, "a name that starts with two dots is a name");
  });

  it("8.3 short aliases are refused: GIT~1 may be .git, PROGRA~1 Program Files", () => {
    for (const p of [String.raw`C:\Projects\promo\GIT~1\hooks\pre-commit`, String.raw`C:\PROGRA~1\app\a.exe`, String.raw`C:\Projects\promo\VSCODE~1\tasks.json`, String.raw`C:\Projects\promo\CLIP~12.MP4`]) {
      assert.equal(isAbsolutePath(p), false, p);
      assert.equal(decideCloudTool("export_start", { outputPath: p }, scope([], [], [String.raw`C:\Projects\promo`]), FAST_TOOLSET).allow, false, p);
    }
    for (const n of ["my~file.mp4", "~$draft.docx", "a~b~1x.mp4", "take~final.mov"]) assert.equal(pathAllowed(under(n), roots), true, n);
  });

  it("names Windows changes or cannot hold, and backslashes in POSIX paths", () => {
    for (const n of ["a.mp4.", "a.mp4 ", "a<b.mp4", "a>b", 'a"b', "a|b", "a?.mp4", "*.mp4", "a\u0001b", "tab\there"]) refused(under(n));
    refused(" C:\\Users\\Creator\\Videos\\Shoot\\a.mp4");
    refused("/home/creator/videos/..\\..\\x");
    assert.equal(pathAllowed("/home/creator/videos/..\\a.mp4", ["/home/creator/videos"]), false);
    assert.equal(pathAllowed("C:\\x\0.mp4", ["C:\\x"]), false);
  });

  it("letter case folds only where NTFS folds it the same way: never a Kelvin sign or a Turkish dotted I", () => {
    assert.equal(pathAllowed(String.raw`C:\Видео\Съёмка\a.mp4`, [String.raw`C:\видео\СЪЁМКА`]), true, "Cyrillic pairs fold");
    assert.equal(pathAllowed(String.raw`C:\Oʻzbek\Қўшиқ\a.mp4`, [String.raw`C:\oʻzbek\қўшиқ`]), true, "Uzbek Cyrillic and the ʻ letter");
    assert.equal(pathAllowed(String.raw`C:\Élan\a.mp4`, [String.raw`C:\élan`]), true, "Latin-1 pairs fold");
    assert.equal(pathAllowed("C:\\\u212Aino\\a.mp4", ["C:\\Kino"]), false, "Kelvin sign K is not K for NTFS");
    assert.equal(pathAllowed("C:\\Kino\\a.mp4", ["C:\\\u212Aino"]), false);
    assert.equal(pathAllowed("C:\\\u0130stanbul\\a.mp4", ["C:\\istanbul"]), false, "dotted capital I");
    assert.equal(pathAllowed("C:\\stra\u00DFe\\a.mp4", ["C:\\STRASSE"]), false, "ß is not SS for NTFS");
    assert.equal(pathAllowed("C:\\caf\u00e9\\a.mp4", ["C:\\cafe\u0301"]), false, "no Unicode normalization: NFC and NFD names differ on NTFS");
  });

  it("protected folders and secret files stay closed even inside a root", () => {
    const docs = String.raw`C:\Users\Creator\Documents`;
    const s2 = scope([docs, String.raw`C:\Projects\promo`], [], [String.raw`C:\Projects\promo`]);
    for (const p of [
      String.raw`C:\Users\Creator\Documents\PowerShell\Microsoft.PowerShell_profile.ps1`,
      String.raw`C:\Users\Creator\Documents\WindowsPowerShell\profile.ps1`,
      String.raw`C:\Projects\promo\.git\config`,
      String.raw`C:\Projects\promo\.vscode\tasks.json`,
      String.raw`C:\Projects\promo\.claude\settings.json`,
      String.raw`C:\Projects\promo\.env`,
      String.raw`C:\Projects\promo\.env.local`,
      String.raw`C:\Projects\promo\keys\server.pem`,
      String.raw`C:\Projects\promo\.mcp.json`,
    ]) {
      assert.ok(protectedReason(p), p);
      assert.equal(decideCloudTool("media_import", { paths: [p] }, s2, FAST_TOOLSET).allow, false, p);
      assert.equal(decideCloudTool("export_start", { outputPath: p }, s2, FAST_TOOLSET).allow, false, p);
    }
    assert.match((decideCloudTool("export_start", { outputPath: String.raw`C:\Projects\promo\.git\hooks\pre-commit` }, s2, FAST_TOOLSET) as { message: string }).message, /secrets folder/);
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargona\bridge.json`), "Gargona's own data");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargona\licence.json`), "Gargona's own data");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargona\workspace\p1\a.png`), null, "the workspace is open");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargona\cache\x.jpg`), null, "the caches are open");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\a.lnk`), "the Start menu and autostart");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\AppData\Roaming\Claude\claude_desktop_config.json`), "Claude Desktop's settings");
    assert.equal(protectedReason(String.raw`C:\Windows\System32\a.dll`), "Windows");
    assert.equal(protectedReason(String.raw`D:\Program Files (x86)\x\a.exe`), "installed programs");
    assert.equal(protectedReason("/Users/creator/Library/LaunchAgents/a.plist"), "autostart");
    assert.equal(protectedReason("/etc/hosts"), "the system");
    assert.equal(protectedReason(String.raw`C:\Projects\promo\talk.mp4`), null);
  });

  it("roots: a whole drive, share, profile or protected folder is never a root; shared profile folders are never write roots", () => {
    for (const r of ["C:\\", "D:/", String.raw`\\NAS\C$`, String.raw`\\NAS\ADMIN$`, "/", String.raw`C:\Users`, String.raw`C:\Users\Creator`, "/home/creator", "/Users/creator", "/root", String.raw`C:\Windows`, String.raw`C:\Users\Creator\.gargona`, String.raw`C:\Projects\promo\.git`, "C:foo", "~/Videos", String.raw`C:\a\..\b`]) {
      assert.ok(rootProblem(r), r);
      assert.equal(pathAllowed(r.replace(/[\\/]?$/, "/x.mp4"), [r]), false, r);
    }
    for (const r of [String.raw`C:\Users\Creator\Videos\Shoot`, String.raw`C:\Users\Creator\Downloads`, String.raw`C:\Users\Creator\.gargona\workspace\p1`, String.raw`D:\Projects\promo`, String.raw`\\NAS\Media\Shoot`, "/home/creator/videos"]) assert.equal(rootProblem(r), null, r);
    assert.ok(writeRootProblem(String.raw`C:\Users\Creator\Downloads`));
    assert.ok(writeRootProblem(String.raw`C:\Users\Creator\Desktop`));
    assert.ok(writeRootProblem("/Users/creator/Movies"));
    assert.equal(writeRootProblem(String.raw`C:\Users\Creator\Downloads\promo`), null, "a project folder inside Downloads is fine");
    // A shared folder given as a write root anyway: reads pass, writes do not.
    const s3 = scope([], [], [String.raw`C:\Users\Creator\Desktop`]);
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`C:\Users\Creator\Desktop\a.mp4`] }, s3, FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("export_start", { outputPath: String.raw`C:\Users\Creator\Desktop\out.mp4` }, s3, FAST_TOOLSET).allow, false);
    // A drive given as a root anyway grants nothing.
    assert.equal(decideCloudTool("media_import", { paths: ["C:\\a.mp4"] }, scope(["C:\\"]), FAST_TOOLSET).allow, false);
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
