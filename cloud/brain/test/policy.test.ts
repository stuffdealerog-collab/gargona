import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { exportedList, registrations as mcpRegistrations, repo } from "./mcp-shapes.ts";
import { appRootProblem, CHECKED_FIELDS, CLOUD_HEAD_GENERATE, CLOUD_HEAD_TOOLSET, CREATIVE_TOOLSET, FAST_RUN_TOOLSET, creatorWords, decideCloudTool, denyKey, FAST_TOOLSET, isAbsolutePath, NEVER_TOOL, pathAllowed, protectedReason, ROUTINE_TOOLSET, rootProblem, urlsIn, writeRootProblem } from "../src/policy.ts";

const scope = (roots?: string[], urls: string[] = [], writeRoots?: string[]) => ({ roots, writeRoots, urls: new Set(urls) });

/**
 * Tools the policy knows before stream 1 registers them (sprint 5a: CLOUD_KINDS gained 3d; the
 * cloud_generate_3d tool is stream «cloud»'s handoff). Checked like the others once registered.
 */
const PENDING_TOOLS: ReadonlySet<string> = new Set(["cloud_generate_3d"]);

/** The zod shape source of each registered tool (test/mcp-shapes.ts). */
const registrations = (): Map<string, string> => new Map([...mcpRegistrations()].map(([name, r]) => [name, r.shape]));

describe("tool policy", () => {
  it("NEVER_TOOL is the same pattern as the desktop Brain's (src/main/brain.ts)", () => {
    const src = fs.readFileSync(path.join(repo, "src", "main", "brain.ts"), "utf8");
    const m = src.match(/const NEVER_TOOL =\s*\/(.+)\/i;/);
    assert.ok(m, "NEVER_TOOL found in src/main/brain.ts");
    assert.equal(NEVER_TOOL.source, m![1]);
    assert.equal(NEVER_TOOL.flags, "i");
  });

  it("every tool in the creative and routine toolsets is a registered Gargona MCP tool and none is a NEVER_TOOL", () => {
    const reg = registrations();
    for (const name of [...CREATIVE_TOOLSET, ...ROUTINE_TOOLSET]) {
      if (PENDING_TOOLS.has(name) && !reg.has(name)) continue;
      assert.ok(reg.has(name), `${name} is registered with T("${name}", ...) in src/mcp`);
      assert.ok(!NEVER_TOOL.test(name), `${name} does not match NEVER_TOOL`);
    }
    assert.deepEqual([...FAST_TOOLSET], [...FAST_TOOLSET].sort());
    assert.deepEqual([...FAST_RUN_TOOLSET], [...FAST_RUN_TOOLSET].sort());
    for (const name of ROUTINE_TOOLSET) assert.ok(FAST_TOOLSET.includes(name), `${name} (routine) is also in the Fast toolset`);
  });

  it("the Fast run and Cloud head toolsets are stream 1's lists (FAST_TOOLS, CLOUD_TOOLS and CLOUD_FAL_TOOLS in src/mcp)", (t) => {
    const fast = exportedList("FAST_TOOLS");
    const base = exportedList("CLOUD_TOOLS");
    if (!fast || !base) return t.skip("src/mcp does not export FAST_TOOLS and CLOUD_TOOLS");
    // fal.any's catalogue tools (owner-local only, contract A5) are registered apart: CLOUD_FAL_TOOLS.
    const cloud = [...base, ...(exportedList("CLOUD_FAL_TOOLS") ?? [])];
    assert.deepEqual([...fast].sort(), [...FAST_RUN_TOOLSET], "update FAST_RUN_TOOLSET in src/policy.ts");
    assert.deepEqual([...cloud].sort(), CLOUD_HEAD_TOOLSET.filter((n) => cloud.includes(n) || !PENDING_TOOLS.has(n)), "update CLOUD_HEAD_TOOLSET in src/policy.ts");
  });

  it("every path, URL, folder and free-params field of a creative tool is checked", () => {
    const reg = registrations();
    const missing: string[] = [];
    for (const name of [...FAST_TOOLSET, ...FAST_RUN_TOOLSET]) {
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
    for (const name of Object.keys(CHECKED_FIELDS)) assert.ok(CREATIVE_TOOLSET.includes(name), `${name} is a creative tool`);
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

describe("the Cloud head (E6.2): generations only within the credits the creator allowed", () => {
  const R = String.raw`C:\Users\Creator\Videos\Shoot`;
  const withCredits = (n?: number, urls: string[] = []) => ({ roots: [R], urls: new Set(urls), ...(n !== undefined ? { cloudCredits: n } : {}) });

  it("reads (models, balance, job) are free; a generation without an allowance is denied with a reason the brain can relay", () => {
    for (const name of ["cloud_models", "cloud_balance", "cloud_job"]) assert.equal(decideCloudTool(name, { jobId: "j1" }, withCredits(), CREATIVE_TOOLSET).allow, true, name);
    for (const name of CLOUD_HEAD_GENERATE) {
      const d = decideCloudTool(name, { model: "video.wan22.720p", prompt: "закат над Ташкентом" }, withCredits(), CREATIVE_TOOLSET);
      assert.equal(d.allow, false, name);
      assert.match((d as { message: string }).message, /has not allowed generations/);
      assert.equal(decideCloudTool(name, { model: "m", prompt: "p" }, withCredits(0), CREATIVE_TOOLSET).allow, false, `${name}: 0 credits`);
      assert.equal(decideCloudTool(name, { model: "m", prompt: "p" }, withCredits(200), CREATIVE_TOOLSET).allow, true, `${name}: 200 credits`);
    }
  });

  it("checked fields of an unexpected shape are refused, not skipped: lists at any level are opened, other containers deny", () => {
    // Review (sprint 3): `chain: [{ from }]` passed before, because a list where the path names an object was skipped.
    const s = withCredits(300);
    const gen = (extra: Record<string, unknown>) => decideCloudTool("cloud_generate_video", { model: "m", prompt: "p", ...extra }, s, CREATIVE_TOOLSET);
    const other = String.raw`C:\Users\Other\x.mp4`;
    for (const extra of [
      { chain: [{ from: other, frames: 4 }] },
      { chain: [[{ from: other }]] },
      { chain: other },
      { first_frame: { path: other } },
      { first_frame: [other] },
      { refs: [["m1", other]] },
      { keyframes: [[{ frame: 0, image: other }]] },
      { keyframes: [other] },
      { control_masks: { mask: other } },
    ]) assert.equal(gen(extra).allow, false, JSON.stringify(extra));
    assert.match((gen({ chain: other }) as { message: string }).message, /chain\.from has an unexpected shape/);
    assert.match((gen({ first_frame: { path: "m1" } }) as { message: string }).message, /first_frame has an unexpected shape/, "an object where a string goes, even without a path in it");
    let deep: unknown = "m1";
    for (let i = 0; i < 9; i++) deep = [deep];
    assert.equal(gen({ refs: deep }).allow, false, "lists nested too deep");
    // The schema's own shapes still pass, and an id inside a list where an object goes is checked like one.
    assert.equal(gen({ chain: { from: "m4", frames: 8 }, refs: ["m1", "m2"], keyframes: [{ frame: 0, image: "m5" }] }).allow, true);
    assert.equal(gen({ chain: [{ from: "m4" }] }).allow, true, "a list of objects with ids: opened and checked, nothing outside the project");
    assert.equal(decideCloudTool("refs_add", { items: ["C:\\x.png"] }, s, CREATIVE_TOOLSET).allow, false, "a string where an item object goes");
    assert.equal(decideCloudTool("timeline_add_clips", { items: [{ mediaId: "m1", style: { font: other } }] }, s, CREATIVE_TOOLSET).allow, false, "params keep their own check");
    assert.equal(decideCloudTool("timeline_add_clips", { items: [{ mediaId: "m1", style: { color: "#fff" } }] }, s, CREATIVE_TOOLSET).allow, true);
  });

  it("the policy needs an allowance and a model, nothing more: the running total at real prices is the app's (app-client.ts)", () => {
    // maxCredits is no input of stream 1's generate tools (the editor's MCP server strips unknown keys): the policy does not read it.
    assert.equal(decideCloudTool("cloud_generate_video", { model: "m", prompt: "p", maxCredits: 250 }, withCredits(200), CREATIVE_TOOLSET).allow, true);
    assert.equal(decideCloudTool("cloud_generate_video", { model: "m", prompt: "p" }, withCredits(1), CREATIVE_TOOLSET).allow, true);
  });

  it("a first frame or a reference is a media id or a file inside the project", () => {
    const s = withCredits(300);
    const gen = (extra: Record<string, unknown>) => decideCloudTool("cloud_generate_video", { model: "m", prompt: "p", ...extra }, s, CREATIVE_TOOLSET).allow;
    assert.equal(gen({ first_frame: "m1" }), true, "a media id");
    assert.equal(gen({ first_frame: `${R}\\frame.png` }), true, "a file inside the roots");
    assert.equal(gen({ first_frame: String.raw`C:\Users\Other\secret.png` }), false);
    assert.equal(gen({ refs: [String.raw`C:\Users\Creator\Videos\Shoot\.ſsh\x.png`] }), false, "look-alike letters");
    assert.equal(gen({ model: "" }), false, "a generation names its model");
  });

  it("the Cloud head is in the creative toolset only: routine tasks never see it, and no Cloud tool is a NEVER_TOOL", () => {
    for (const name of CLOUD_HEAD_TOOLSET) {
      assert.ok(CREATIVE_TOOLSET.includes(name), name);
      assert.ok(!ROUTINE_TOOLSET.includes(name), name);
      assert.ok(!NEVER_TOOL.test(name), name);
      assert.equal(decideCloudTool(name, {}, withCredits(100), ROUTINE_TOOLSET).allow, false, `${name} in a routine task`);
    }
    assert.deepEqual([...CREATIVE_TOOLSET], [...CREATIVE_TOOLSET].sort());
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

  it("OneDrive on macOS (Library/CloudStorage/OneDrive-Personal, OneDrive-<Org>) is OneDrive too; Library and AppData are no roots", () => {
    // Review (sprint 3): both passed appRootProblem and writeRootProblem before.
    for (const od of ["/Users/a/Library/CloudStorage/OneDrive-Personal", "/Users/a/Library/CloudStorage/OneDrive-Contoso", "/Users/a/Library/CloudStorage/OneDrive-Contoso Ltd"]) {
      assert.equal(appRootProblem(od), "OneDrive's own folder", od);
      assert.ok(writeRootProblem(od), od);
      assert.equal(rootProblem(od), null, `${od} stays readable for the gateway, as on Windows`);
      assert.ok(writeRootProblem(`${od}/Documents`), "Desktop & Documents kept in OneDrive");
      assert.equal(writeRootProblem(`${od}/Projects/promo`), null, "a project folder inside is fine");
      assert.equal(appRootProblem(`${od}/Projects/promo`, { write: true }), null);
    }
    for (const r of ["/Users/a/Library", "/Users/a/Library/CloudStorage", "/Users/a/Library/Application Support", String.raw`C:\Users\a\AppData`, String.raw`C:\Users\a\AppData\Local`, String.raw`C:\Users\a\AppData\Roaming`, String.raw`C:\Users\a\Application Data`, String.raw`C:\Users\a\Local Settings`]) {
      assert.match(rootProblem(r) ?? "", /settings folder/, r);
    }
    assert.equal(rootProblem("/Users/a/Library/CloudStorage/GoogleDrive-a@example.com/My Drive/promo"), null, "a project deeper inside is a root");
  });

  it("Windows's compatibility junctions lead to the same places: Documents and Settings is the profiles' folder, Startup is autostart whatever the way", () => {
    for (const r of [String.raw`C:\Documents and Settings`, String.raw`C:\Documents and Settings\bob`, String.raw`\\localhost\C$\Documents and Settings\bob`]) assert.match(rootProblem(r) ?? "", /profile/, r);
    assert.ok(writeRootProblem(String.raw`C:\Documents and Settings\bob\Downloads`));
    assert.ok(writeRootProblem(String.raw`C:\Users\bob\My Documents`));
    for (const p of [
      String.raw`C:\Users\bob\Start Menu\Programs\Startup\x.lnk`,
      String.raw`C:\Users\bob\Application Data\Microsoft\Windows\Start Menu\Programs\Startup\x.lnk`,
      String.raw`C:\Users\All Users\Microsoft\Windows\Start Menu\Programs\Startup\x.lnk`,
      String.raw`C:\Users\All Users\Microsoft\Windows\Start Menu\Programs\x.lnk`,
      String.raw`C:\Documents and Settings\bob\Start Menu\Programs\Startup\x.bat`,
    ]) assert.equal(protectedReason(p), "the Start menu and autostart", p);
    assert.equal(protectedReason(String.raw`C:\Users\bob\Application Data\Claude\claude_desktop_config.json`), "Claude Desktop's settings");
    assert.equal(protectedReason(String.raw`C:\Users\bob\My Documents\WindowsPowerShell\profile.ps1`), "PowerShell profiles");
    const s = scope([String.raw`C:\Users\bob\Videos\P`], [], [String.raw`C:\Users\bob\Videos\P`]);
    assert.equal(decideCloudTool("export_start", { outputPath: String.raw`C:\Users\bob\Videos\P\Start Menu\Programs\Startup\x.lnk` }, s, FAST_TOOLSET).allow, false, "inside a root too");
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

  it("look-alike letters (security review, sprint 3): .ſsh, .ＳＳＨ, Ｃredentials, id_rſa, Kelvin-sign and dotless-ı names stay protected by their wide keys", () => {
    const proj = String.raw`C:\Projects\promo`;
    const s6 = scope([proj], [], [proj]);
    // Review of the fix: a letter that reads as another letter cannot move a path, so it is no longer
    // refused as such; every one of these is still refused, because its key is a protected name.
    const lookalikes: Array<[string, string]> = [
      [String.raw`C:\Projects\promo\.ſsh\id_rsa`, "a secrets folder"], // ſ (long s) reads as "s"
      [String.raw`C:\Projects\promo\.ＳＳＨ\config`, "a secrets folder"], // fullwidth letters read as ASCII under NFKC
      [String.raw`C:\Projects\promo\Ｃredentials`, "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\keys\id_rſa`, "a secret or a shell profile"],
      ["C:\\Projects\\promo\\.\u212Aube\\config", "a secrets folder"], // Kelvin sign K reads as "k": .kube
      ["C:\\Projects\\promo\\\u212Aeys\\server.pem", "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\.gıt\hooks\pre-commit`, "a secrets folder"], // dotless ı upper-cases to "I": .git
      [String.raw`C:\Projects\promo\.gİt\config`, "a secrets folder"], // dotted capital İ lower-cases to "i" + a dot
      [String.raw`C:\Projects\promo\.ßh\id_ed25519`, "a secrets folder"], // ß folds to "ss": .ssh
      [String.raw`C:\Projects\promo\.vſcode\tasks.json`, "a tool's settings folder"],
      [String.raw`C:\Projects\promo\.claude\ſettings.json`, "a tool's settings folder"],
      [String.raw`C:\Projects\promo\.ｅｎｖ`, "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\.env.ｌｏｃａｌ`, "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\bridge.ｊｓｏｎ`, "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\İd_rsa`, "a secret or a shell profile"],
      [String.raw`C:\Wındows\System32\a.dll`, "Windows"],
      [String.raw`C:\Program Fıles\app\a.exe`, "installed programs"],
      ["/home/creator/videos/.ſsh/id_rsa", "a secrets folder"],
      ["/home/creator/videos/.ＳＳＨ", "a secrets folder"],
      ["/home/creator/videos/.\u212Aube/config", "a secrets folder"],
      ["/ＥＴＣ/passwd", "the system"],
    ];
    for (const [p, why] of lookalikes) {
      assert.equal(protectedReason(p), why, p);
      for (const [tool, input] of [
        ["media_import", { paths: [p] }],
        ["export_start", { outputPath: p }],
        ["motion_create", { params: { img: p } }],
        ["brand_set", { logoPath: p }],
        ["media_analyze_style", { mediaId: "m1", compareTo: p }],
      ] as const) {
        const roots = p.startsWith("/") ? ["/home/creator/videos", "/ＥＴＣ"] : [proj, String.raw`C:\Wındows`, String.raw`C:\Program Fıles\app`];
        const d = decideCloudTool(tool, input, scope(roots, [], roots), FAST_TOOLSET);
        assert.equal(d.allow, false, `${tool} ${p}`);
      }
      assert.equal(decideCloudTool("media_import", { paths: [p] }, s6, FAST_TOOLSET).allow, false, p);
    }
    // The same names in plain letters were already protected; these controls keep them so.
    for (const p of [String.raw`C:\Projects\promo\.ssh\id_rsa`, String.raw`C:\Projects\promo\credentials`, String.raw`C:\Projects\promo\.kube\config`, String.raw`C:\Projects\promo\.git\hooks\pre-commit`]) assert.ok(protectedReason(p), p);
    // As roots they are dropped by the same keys; a look-alike letter in a plain project folder is just a name.
    for (const r of ["C:\\Projects\\promo\\.ſsh", String.raw`C:\Users\Creator\.gıt`, String.raw`C:\Wındows`]) {
      assert.ok(rootProblem(r), r);
      assert.ok(writeRootProblem(r), r);
    }
    assert.equal(rootProblem("C:\\Projects\\\u212Aeys"), null, "a folder named with a Kelvin sign protects nothing");
    assert.equal(rootProblem(String.raw`C:\Users\Creator\Ｖideos`), null, "readable like Videos");
    assert.match(writeRootProblem(String.raw`C:\Users\Creator\Ｖideos`) ?? "", /shared folder/, "but by its key a shared folder of the profile");
    // "Inside this root" stays narrow: a look-alike never matches the plain name, either way round.
    assert.equal(pathAllowed("C:\\\u212Aino\\a.mp4", ["C:\\Kino"]), false);
    assert.equal(pathAllowed(String.raw`C:\Users\Creator\Ｖideos\Shoot\a.mp4`, [String.raw`C:\Users\Creator\Videos\Shoot`]), false);
    // Gargona's workspace opens up only under its plain name.
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargona\ｗorkspace\a.png`), "Gargona's own data");
    assert.equal(protectedReason(String.raw`C:\Users\Creator\.gargonа\workspace\a.png`), null, "a Cyrillic а is another folder, not Gargona's");
  });

  it("look-alike signs: dots, slashes, colons, spaces and tildes in another reading, best-fit separators and text-direction controls are refused outright", () => {
    // Shares, devices and short aliases are judged on their keys: refused as roots, as before.
    for (const r of [String.raw`\\localhost\Ｃ$\Users\bob`, String.raw`\\localhost\ADMİN$\x`, String.raw`\\localhost\ıpc$\pipe`, String.raw`C:\Users\Creator\ＯneDrive`, String.raw`C:\Program Fıles\app`, String.raw`C:\Wındows\System32`]) {
      assert.ok(appRootProblem(r), r);
      assert.ok(appRootProblem(r, { write: true }), r);
    }
    assert.equal(appRootProblem(String.raw`\\localhost\Ｃ$\Projects\promo`), "an administrative share", "a fullwidth C$ is still the disk's share");
    assert.equal(isAbsolutePath(String.raw`\\localhost\ADMİN$\x`), false);
    assert.equal(isAbsolutePath(String.raw`\\localhost\ıpc$\pipe`), false);
    const R = String.raw`C:\Users\Creator\Videos\Shoot`;
    for (const n of [
      "ＮＵＬ",
      "ｃｏｎ.txt",
      "ＣＯＭ1",
      "COM²",
      "GIT～1",
      "PROGRA～1",
      "GIT~１",
      "‥",
      "．．",
      "…",
      "a․mp4", // one dot leader
      "a／..／b",
      String.raw`..＼secret`,
      "a.mp4：hidden",
      "a.mp4\uFF1A$DATA",
      "a\u00A0b.mp4", // no-break space
      "½.mp4", // 1⁄2: a fraction slash
      "Don´t.mp3", // ´ is " ́" to NFKC
      // Best fit (WorstFit): ¥ and ₩ are the backslash of cp932 and cp949; ∕ ⁄ ∖ read as slashes, ∶ as a colon.
      "..¥secret",
      "a₩..₩b",
      "..∕..∕x",
      "a⁄b.mp4",
      "a∖b.mp4",
      "a∶b.mp4",
      "a꞉b.mp4",
      "aǀb.mp4",
      "a¦b.mp4",
      "a։b.mp4", // the Armenian full stop is ":" in a best-fit code page: an alternate data stream
      // A best-fit tilde that completes an 8.3 alias: "GIT̃1" is "GIT~1" (maybe .git) to an ANSI program.
      "GIT̃1",
      "PROGRA∼1",
      "GIT≈1",
      "GIT̃１",
      // Text-direction controls: an override turns "clip\u202Egnp.exe" into "clipexe.png" on screen.
      "clip\u202Egnp.exe",
      "\u2066x\u2069.mp4",
      "\u200Fx.mp4",
      "\u061Cx.mp4",
      // Names whose key is no plain name once invisible characters and marks are gone.
      "a.\u200B",
      "a \u200D",
      "\u200B",
      "\u00AD",
      ".\u200B.",
      "\u0301",
    ]) {
      const p = `${R}\\${n}`;
      assert.equal(isAbsolutePath(p), false, p);
      assert.equal(pathAllowed(p, [R]), false, p);
      assert.equal(decideCloudTool("export_start", { outputPath: p }, scope([], [], [R]), FAST_TOOLSET).allow, false, p);
    }
    // The review's probe: ..∕..∕x climbed out of the project in a best-fit reading.
    assert.equal(decideCloudTool("media_import", { paths: [String.raw`C:\Users\Creator\Videos\Proj\..∕..∕x`] }, scope([String.raw`C:\Users\Creator\Videos\Proj`]), FAST_TOOLSET).allow, false);
    const rlo = (decideCloudTool("media_import", { paths: [`${R}\\clip\u202Egnp.exe`] }, scope([R]), FAST_TOOLSET) as { message: string }).message;
    assert.match(rlo, /text-direction control/);
    assert.match(rlo, /clip<U\+202E>gnp\.exe/, "the refusal shows the name as stored, not as the override draws it");
    assert.doesNotMatch(rlo, /\p{Bidi_Control}/u);
    assert.equal(rootProblem(`${R}\\..∕x`), "a name with look-alike signs");
    // POSIX paths: the same rule (macOS volumes fold case and normalize names themselves).
    for (const p of ["/home/creator/videos/‥/x", "/home/creator/videos/a／b", "/home/creator/videos/a\u00A0b", "/home/creator/videos/\u202Ex", "/home/creator/videos/\u200B", "/home/creator/videos/.\u200B.", "/home/creator/videos/a¥b"]) {
      assert.equal(isAbsolutePath(p), false, p);
      assert.equal(pathAllowed(p, ["/home/creator/videos"]), false, p);
    }
    // An id field holding a fullwidth path is judged as the path its NFKC form names.
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: "Ｃ：＼Users＼Other＼dna.json" }, scope([R]), FAST_TOOLSET).allow, false);
    assert.equal(decideCloudTool("media_analyze_style", { mediaId: "m1", compareTo: "dna_3f2a9c" }, scope([R]), FAST_TOOLSET).allow, true, "a plain id still passes");
  });

  it("over the whole BMP: a character that passes never reads as structure, and every letter look-alike of .ssh, .git, Windows and Users stays protected", () => {
    const structure = /[\\/:.~\s"<>|?*\u0000-\u001f]/;
    const bad: string[] = [];
    for (let c = 0x80; c <= 0xffff; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const ch = String.fromCharCode(c);
      if (!isAbsolutePath(`C:\\proj\\x${ch}y`)) continue;
      const wide = denyKey(`x${ch}y`);
      if (wide !== `x${ch}y` && structure.test(wide.replace(/^x|y$/g, ""))) bad.push(`U+${c.toString(16)} → ${JSON.stringify(wide)}`);
    }
    assert.deepEqual(bad.slice(0, 10), []);
    // Measured best fits to a separator or a colon (Windows's converter, code pages 1250-1254, 932, 936, 949, 950, 437, 850, 866).
    for (const ch of ["¥", "₩", "⁄", "∕", "∖", "∶", "։", "／", "＼", "：", "．", "…", "\u3000", "\u2002"]) assert.equal(isAbsolutePath(`C:\\proj\\a${ch}b`), false, ch);
    const leaks: string[] = [];
    for (const [base, at] of [[".ssh", (n: string) => protectedReason(`C:\\proj\\${n}\\x`)], [".git", (n: string) => protectedReason(`C:\\proj\\${n}\\x`)], ["windows", (n: string) => protectedReason(`C:\\${n}\\x.dll`)], ["users", (n: string) => rootProblem(`C:\\${n}\\bob`)]] as const) {
      for (let i = 0; i < base.length; i++) {
        for (let c = 0x80; c <= 0xffff; c++) {
          if (c >= 0xd800 && c <= 0xdfff) continue;
          const ch = String.fromCharCode(c);
          if (denyKey(ch) !== base[i]) continue;
          const name = base.slice(0, i) + ch + base.slice(i + 1);
          if (!at(name)) leaks.push(name);
        }
      }
    }
    assert.deepEqual(leaks.slice(0, 10), []);
  });

  it("protected names are matched on wide keys: marks, soft hyphens and zero-width characters do not hide .ssh, .git or Windows", () => {
    const proj = String.raw`C:\Projects\promo`;
    for (const [p, why] of [
      ["C:\\Projects\\promo\\.s\u00ADsh\\id_rsa", "a secrets folder"], // soft hyphen
      ["C:\\Projects\\promo\\.ss\u200Bh\\id_rsa", "a secrets folder"], // zero-width space
      ["C:\\Projects\\promo\\.gi\u0301t\\config", "a secrets folder"], // combining acute (NFD)
      [String.raw`C:\Projects\promo\.gít\config`, "a secrets folder"], // precomposed í
      [String.raw`C:\Projects\promo\crédentials.json`, "a secret or a shell profile"],
      [String.raw`C:\Projects\promo\.énv`, "a secret or a shell profile"],
      [String.raw`C:\Wíndows\System32\a.dll`, "Windows"],
      [String.raw`C:\Users\Creator\.gargona\bridgé.json`, "Gargona's own data"],
      [String.raw`C:\Users\Creator\.gargona\wórkspace\a.png`, "Gargona's own data"], // the workspace exception needs its plain name
      ["/Users/creator/Library/LaunchAgénts/a.plist", "autostart"],
    ] as const) {
      assert.equal(isAbsolutePath(p), true, `${p} parses (no look-alike letter)`);
      assert.equal(protectedReason(p), why, p);
      assert.equal(decideCloudTool("media_import", { paths: [p] }, scope([proj, String.raw`C:\Users\Creator\.gargona\workspace\p1`]), FAST_TOOLSET).allow, false, p);
    }
    assert.ok(writeRootProblem("C:\\Users\\Creator\\Downloads\u00AD"), "a shared profile folder behind a soft hyphen");
    assert.ok(writeRootProblem("C:\\Users\\Creator\\OneDrive\\Рабочий стол".normalize("NFD")), "the OneDrive Desktop in NFD (й decomposed)");
    assert.ok(rootProblem("C:\\Üsers\\Creator"), "a profile behind a diaeresis");
    assert.equal(denyKey("ſ"), "s");
    assert.equal(denyKey("\u212A"), "k");
    assert.equal(denyKey("ı"), "i");
    assert.equal(denyKey("ＳＳＨ"), "ssh");
    assert.equal(denyKey("Straße"), "strasse");
    assert.equal(denyKey("Рабочий стол"), denyKey("рабочий стол".normalize("NFD")));
  });

  it("names creators really use still pass: Cyrillic, Uzbek, №, emoji, accents, NFD and other scripts' capitals", () => {
    const R = String.raw`C:\Users\Creator\Videos\Shoot`;
    for (const n of ["Урок №3.mp4", "Съёмка 2 — финал.mov", "Oʻzbekcha qoʻshiq.wav", "Қўшиқ.mp3", "«Интервью».mp4", "❤️ клип.mp4", "👨‍👩‍👧 семья.mp4", "Élan.png", "cafe\u0301.mp4", "Արամ.mp4", "Ảnh bìa.png", "Ənənə.mp4", "ÿ.mp4", "Ÿ.mp4", "Espan\u0303a.mp4", "“Цитата” — дубль 2.mp4", "до → после.mp4", "≈5 мин.mp4", "Mo\u0308tley.mp3"]) {
      const p = `${R}\\${n}`;
      assert.equal(isAbsolutePath(p), true, p);
      assert.equal(pathAllowed(p, [R]), true, p);
      assert.equal(decideCloudTool("media_import", { paths: [p] }, scope([R]), FAST_TOOLSET).allow, true, p);
    }
    assert.equal(rootProblem(String.raw`C:\Users\Creator\Videos\Съёмка №2`), null);
    assert.equal(pathAllowed(String.raw`C:\Users\Creator\Videos\Съёмка №2\a.mp4`, [String.raw`C:\Users\Creator\Videos\съёмка №2`]), true);
    // Review of the look-alike fix: letters that read as other letters (Turkic and Azerbaijani ı, German ß,
    // the Greek final sigma, ligatures, ™, µ, superscripts) pass; the protected names catch them on their keys.
    for (const n of ["λόγος.mp4", "Kırmızı.mp4", "Bakı.mp4", "Fuß.mp4", "Straße\\a.mp4", "ﬆart.mp4", "Brand™ promo.mp4", "µTone.wav", "x².mp4", "ǅemal.mp4", "İstanbul.mp4", "ＭＶ.mp4"]) {
      const p = `${R}\\${n}`;
      assert.equal(isAbsolutePath(p), true, p);
      assert.equal(pathAllowed(p, [R]), true, p);
      assert.equal(decideCloudTool("media_import", { paths: [p] }, scope([R]), FAST_TOOLSET).allow, true, p);
    }
    // A profile named in Azerbaijani, Turkish or Kazakh Latin: its project folders are roots, its files readable.
    const aydin = String.raw`C:\Users\Aydın\Videos\P`;
    assert.equal(rootProblem(aydin), null);
    assert.equal(appRootProblem(aydin, { write: true }), null);
    assert.equal(decideCloudTool("media_import", { paths: [`${aydin}\\a.mp4`] }, scope([aydin]), FAST_TOOLSET).allow, true);
    assert.equal(decideCloudTool("export_start", { outputPath: `${aydin}\\out.mp4` }, scope([], [], [aydin]), FAST_TOOLSET).allow, true);
    assert.ok(rootProblem(String.raw`C:\Users\Aydın`), "the profile itself is still no root");
    assert.equal(protectedReason(`${aydin}\\.gıt\\config`), "a secrets folder");
    assert.equal(protectedReason(`${aydin}\\.ßh\\id_rsa`), "a secrets folder");
    // Still refused: a sign that reads as structure (a no-break space is a space to NFKC).
    assert.equal(isAbsolutePath(`${R}\\a\u00A0b.mp4`), false);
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

describe("fal.any's free input (contract A5, the owner's local mode)", () => {
  it("every absolute path inside fal_input of any generate tool must be in the project; ids and plain values pass; the catalogue tools are free", () => {
    const R = String.raw`C:\Users\Creator\Videos\Shoot`;
    const s = { roots: [R], urls: new Set<string>(), cloudCredits: 200 };
    for (const tool of CLOUD_HEAD_GENERATE) {
      const gen = (fal_input: Record<string, unknown>) => decideCloudTool(tool, { model: "fal.any", prompt: "a fox", fal_endpoint: "fal-ai/flux/dev", fal_input }, s, CREATIVE_TOOLSET).allow;
      assert.equal(CHECKED_FIELDS[tool]?.some((r) => r.field === "fal_input" && r.kind === "params"), true, tool);
      assert.equal(gen({ image_url: "m12", num_images: 2, loras: [{ scale: 1 }] }), true, tool);
      assert.equal(gen({ image_url: String.raw`${R}\frame.png` }), true, `${tool}: a file inside the project`);
      assert.equal(gen({ image_url: String.raw`C:\Users\Other\frame.png` }), false, `${tool}: outside the project`);
      assert.equal(gen({ elements: [{ refs: [String.raw`D:\secret\a.png`] }] }), false, `${tool}: at any depth`);
    }
    for (const tool of ["cloud_fal_models", "cloud_fal_schema"]) {
      assert.ok(CLOUD_HEAD_TOOLSET.includes(tool), tool);
      assert.equal(decideCloudTool(tool, { q: "flux" }, { roots: [], urls: new Set<string>() }, CREATIVE_TOOLSET).allow, true, `${tool} spends nothing`);
    }
  });
});
