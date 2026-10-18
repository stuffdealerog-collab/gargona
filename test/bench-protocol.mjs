// Benchmark tools (E3.3, docs/bench/README.md), dry: no Claude, no Gargona window, no network.
//   - path guards: the owner's ~/.claude, ~/.claude.json, ~/.gargona, Claude Desktop and the shell's
//     CLAUDE_CONFIG_DIR are refused by name, and through a junction; nothing is written, copied or
//     deleted through a link below a root the scripts own; context hazards above a run folder;
//   - profiles A/B/C from the repository template (+ overlay), gargona-* only in A and byte for byte,
//     junctions inside a profile refused (the fake ~/.claude/skills survives), verification against
//     bench/allowlist.json (links, CLAUDE.md and friends, settings keys and env);
//   - run folders: neutral id, work/ apart from the operator's files, exact prompt with the delivery
//     line (absolute path for A/C), run.json skeleton, launch script that is written and never run (with
//     % escaped), downloader check by PATH lookup, refusal inside a git work tree or the home folder;
//   - briefs.md parsing; final.mp4 measurements on synthetic media (FFmpeg, OS temp);
//   - blinding (re-encode, stripped metadata, unchanged duration and loudness, B05 join, key apart from
//     the raters' folder in any letter case, safe series names, no second blinding over a series) and
//     scoring (rubric §4: duplicates and missing votes keep G4 open), series snapshots, the CLI.
// Every profile and run folder lives in a fresh OS temp folder with a fake home for the guards. Every
// child process is started with windowsHide.
//   node test/bench-protocol.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertNoLinksBelow, assertSafePath, contextHazards, findOnPath, guardedFs } from "../bench/lib/safety.mjs";
import { globMatch, loadAllowlist, prepareProfiles, verifyProfile } from "../bench/lib/profiles.mjs";
import { cmdValue, planRun } from "../bench/lib/runplan.mjs";
import { deliveryLine, loadBriefs, parseBriefs } from "../bench/lib/briefs.mjs";
import { measure, parseEbur128, probe, soundEnding } from "../bench/lib/measure.mjs";
import { planBlinding, raterInstruction, runBlinding, SHEET_DIMENSIONS, transcodeArgs } from "../bench/lib/blind.mjs";
import { normaliseChoice, scoreMarkdown, scoreSeries, verdict } from "../bench/lib/score.mjs";
import { compareSnapshots, snapshot } from "../bench/lib/snapshot.mjs";
import { parseCsv, readJson, sha256FileSync, toCsv, writeJson } from "../bench/lib/files.mjs";
import { parseArgs } from "../bench/bench.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-bench-"));
const win = process.platform === "win32";
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const near = (a, b, eps) => a != null && b != null && Math.abs(a - b) <= eps;
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re ? re.test(e.message) : true;
  }
};
const ff = (args) => {
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
};
const listDirs = (p) => (fs.existsSync(p) ? fs.readdirSync(p).sort() : []);
const junction = (target, link) => fs.symlinkSync(target, link, "junction");

// A fake home: the guards are computed from it, so a mistake cannot reach the real one. contextStop ends
// the context walk at the temp folder (the real machine's folders above it are not the test's business).
const fakeHome = path.join(tmp, "home");
fs.mkdirSync(path.join(fakeHome, ".claude", "skills", "mine"), { recursive: true });
fs.mkdirSync(path.join(fakeHome, ".claude", "skills", "precious"), { recursive: true });
fs.writeFileSync(path.join(fakeHome, ".claude", "skills", "precious", "SKILL.md"), "the owner's own skill\n");
const precious = () => fs.existsSync(path.join(fakeHome, ".claude", "skills", "precious", "SKILL.md")) && listDirs(path.join(fakeHome, ".claude", "skills")).join() === "mine,precious";
const safety = { home: fakeHome, env: { APPDATA: path.join(fakeHome, "AppData", "Roaming"), LOCALAPPDATA: path.join(fakeHome, "AppData", "Local") }, contextStop: tmp };

try {
  // ---------------------------------------------------------------- guards
  const real = os.homedir();
  for (const p of [path.join(real, ".claude"), path.join(real, ".claude", "skills", "x"), path.join(real, ".claude.json"), path.join(real, ".gargona", "bridge.json"), real]) {
    ok(throws(() => assertSafePath(p, "t", { env: {} })), `refused by name: ${p.replace(real, "~")}`);
  }
  ok(throws(() => assertSafePath(path.join(process.env.APPDATA || path.join(real, "AppData", "Roaming"), "Claude", "claude_desktop_config.json"), "t", { env: process.env })), "refused: Claude Desktop config");
  ok(throws(() => assertSafePath(path.join(process.env.LOCALAPPDATA || path.join(real, "AppData", "Local"), "Packages", "Claude_pzs8sxrjxfjjc", "x"), "t", { env: process.env })), "refused: the Claude Desktop MSIX package folder");
  ok(throws(() => assertSafePath(path.join(tmp, "elsewhere", "A"), "t", { home: fakeHome, env: { CLAUDE_CONFIG_DIR: path.join(tmp, "elsewhere") } }), /CLAUDE_CONFIG_DIR/), "refused: the calling shell's CLAUDE_CONFIG_DIR");
  ok(throws(() => assertSafePath(path.parse(tmp).root, "t", safety), /drive root/), "refused: a drive root");
  ok(assertSafePath(path.join(tmp, "bench", "claude", "A"), "t", { env: {} }) === path.join(tmp, "bench", "claude", "A"), "a temp bench folder is accepted with the real home's guards");
  const linkParent = path.join(tmp, "linked");
  fs.mkdirSync(linkParent, { recursive: true });
  junction(path.join(fakeHome, ".claude"), path.join(linkParent, "claude"));
  ok(throws(() => assertSafePath(path.join(linkParent, "claude", "A"), "t", safety), /owner's Claude Code profile/), "refused: a junction that leads into the (fake) ~/.claude");
  const outside = path.join(tmp, "outside");
  fs.mkdirSync(path.join(outside, "keep"), { recursive: true });
  fs.writeFileSync(path.join(outside, "keep", "file.txt"), "keep");
  const owned = path.join(tmp, "owned");
  fs.mkdirSync(owned);
  junction(outside, path.join(owned, "via"));
  ok(throws(() => assertNoLinksBelow(owned, path.join(owned, "via", "keep", "file.txt")), /is a link/) && assertNoLinksBelow(owned, path.join(owned, "new", "x")) === path.join(owned, "new", "x"), "no links below a root: a junction component is refused, a path that does not exist yet is fine");
  const g = guardedFs(owned, { safety });
  ok(throws(() => g.removeTree(path.join(owned, "via", "keep"))) && throws(() => g.writeFile(path.join(owned, "via", "new.txt"), "x")) && fs.existsSync(path.join(outside, "keep", "file.txt")) && !fs.existsSync(path.join(outside, "new.txt")), "guarded writes and deletes never go through a junction");
  fs.mkdirSync(path.join(owned, "tree", "sub"), { recursive: true });
  junction(outside, path.join(owned, "tree", "sub", "link"));
  ok(throws(() => g.removeTree(path.join(owned, "tree")), /contains links/) && fs.existsSync(path.join(outside, "keep", "file.txt")) && fs.existsSync(path.join(owned, "tree", "sub")), "a tree with a link inside is not deleted at all");
  fs.writeFileSync(path.join(outside, "hard.txt"), "original");
  fs.linkSync(path.join(outside, "hard.txt"), path.join(owned, "hard.txt"));
  g.writeFile(path.join(owned, "hard.txt"), "new");
  ok(fs.readFileSync(path.join(outside, "hard.txt"), "utf8") === "original" && fs.readFileSync(path.join(owned, "hard.txt"), "utf8") === "new", "a hard-linked file is replaced, never written through");
  const repo = path.join(tmp, "repo");
  fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
  fs.writeFileSync(path.join(repo, "CLAUDE.md"), "notes");
  const hz = contextHazards(path.join(repo, "runs", "r1", "work"), { home: fakeHome, stopAt: tmp });
  ok(hz.some((h) => h.kind === ".git") && hz.some((h) => h.kind === "CLAUDE.md"), `context hazards: a git work tree and a CLAUDE.md above the run (${hz.map((h) => h.kind).join(", ")})`);
  ok(contextHazards(path.join(fakeHome, "runs", "r1"), { home: fakeHome, stopAt: tmp }).some((h) => h.kind === "home"), "context hazards: a run under the home folder");
  ok(contextHazards(path.join(tmp, "clean", "r1"), { home: fakeHome, stopAt: tmp }).length === 0, "context hazards: a clean data folder has none");
  const fakePath = path.join(tmp, "path-bin");
  fs.mkdirSync(fakePath);
  fs.writeFileSync(path.join(fakePath, win ? "yt-dlp.exe" : "yt-dlp"), "");
  ok(findOnPath("yt-dlp", { PATH: fakePath, PATHEXT: ".EXE" }) && !findOnPath("yt-dlp", { PATH: path.join(tmp, "nothing") }), "downloaders are found by PATH lookup, without running them");
  ok(globMatch("gargona-*", "gargona-sound") && globMatch("*memory*", "Claude-Memory") && !globMatch("tripo", "tripo-3d"), "glob patterns of the allowlist");

  // ---------------------------------------------------------------- allowlist
  const allow = loadAllowlist();
  ok(allow.environments.A.mcpServers.join() === "gargona" && allow.environments.B.mcpServers.length === 0 && allow.environments.C.mcpServers.join() === "gargona", "allowlist: MCP — A and C only gargona, B none (README §2.2)");
  ok(Object.values(allow.environments).every((e) => e.claudeAiConnectors === false) && allow.env.ENABLE_CLAUDEAI_MCP_SERVERS === "false", "allowlist: claude.ai connectors off everywhere");
  ok(allow.environments.A.userSkills && allow.environments.B.userSkills && !allow.environments.C.userSkills && allow.environments.A.gargonaSkills && !allow.environments.B.gargonaSkills, "allowlist: user skills A/B on, C off; gargona-* only in A");
  ok(["gargona-sound", "obsidian-notes", "task-observer", "agent-reach"].every((s) => allow.deny.skills.some((p) => globMatch(p, s))), "allowlist: Gargona guides, notes, observers and downloaders are denied as user skills");
  ok(["claude-in-chrome", "computer-use", "tripo", "chatgpt-image-bridge", "claude-mem", "obsidian"].every((s) => allow.deny.mcpServers.some((p) => globMatch(p, s))), "allowlist: browser, computer, generation, memory and notes servers are denied");
  ok(allow.sha256.startsWith("sha256:") && allow.downloaders.includes("yt-dlp") && allow.settings.allowedKeys.join() === "$schema,env,enabledPlugins,enableAllProjectMcpServers", "allowlist hash for the run log; downloader list; settings keys");

  // ---------------------------------------------------------------- profiles
  const skillsSrc = path.join(tmp, "build-skills");
  for (const n of ["gargona-director", "gargona-sound"]) {
    fs.mkdirSync(path.join(skillsSrc, n), { recursive: true });
    fs.writeFileSync(path.join(skillsSrc, n, "SKILL.md"), `---\nname: ${n}\n---\nv2 ${n}\n`);
  }
  const data = path.join(tmp, "data");
  const profilesRoot = path.join(data, "claude");
  const overlay = path.join(profilesRoot, "template");
  fs.mkdirSync(path.join(overlay, "skills", "my-writing"), { recursive: true });
  fs.writeFileSync(path.join(overlay, "skills", "my-writing", "SKILL.md"), "---\nname: my-writing\n---\nx\n");
  const testAllow = { ...allow, template: { skills: ["my-writing"], plugins: ["good-plugin@market"], hooksAllowed: false } };
  ok(throws(() => prepareProfiles({ skillsSrc, allowlist: testAllow, safety }), /profiles root is required/), "prepare needs an explicit profiles root (no default inside the repository)");
  ok(throws(() => prepareProfiles({ root: path.join(repo, "claude"), skillsSrc, allowlist: testAllow, safety }), /git work tree/), "a profiles root inside a git work tree is refused (the login would sit in the work tree)");
  const dry = prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, dryRun: true, safety });
  ok(dry.actions.length > 0 && !fs.existsSync(path.join(profilesRoot, "A")), "prepare --dry-run lists actions and writes nothing");
  const prep = prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety });
  ok(listDirs(path.join(profilesRoot, "A", "skills")).join() === "gargona-director,gargona-sound,my-writing", "A: overlay skills + gargona-* of the build");
  ok(listDirs(path.join(profilesRoot, "B", "skills")).join() === "my-writing" && listDirs(path.join(profilesRoot, "C", "skills")).length === 0, "B: overlay skills only; C: no skills");
  ok(sha256FileSync(path.join(profilesRoot, "A", "skills", "gargona-sound", "SKILL.md")) === sha256FileSync(path.join(skillsSrc, "gargona-sound", "SKILL.md")), "A: gargona-* byte for byte");
  ok(readJson(path.join(profilesRoot, "A", "settings.json")).env.ENABLE_CLAUDEAI_MCP_SERVERS === "false" && !fs.existsSync(path.join(profilesRoot, "A", ".claude.json")) && !fs.existsSync(path.join(profilesRoot, "A", ".credentials.json")), "settings from the template; no .claude.json and no credentials are created");
  ok(prep.profiles.A.manifest.gargonaSkills["gargona-sound"] && prep.profiles.A.manifest.allowlist === allow.sha256, "a manifest records the guide hashes and the allowlist hash");
  ok(precious(), "the (fake) home profile is untouched");
  for (const e of ["A", "B", "C"]) {
    const v = verifyProfile({ root: profilesRoot, env: e, allowlist: testAllow, skillsSrc, safety });
    ok(v.ok, `verify ${e}: ${v.ok ? "passes" : v.checks.filter((c) => !c.ok).map((c) => c.id + " " + c.detail).join("; ")}`);
  }
  // break B and A in every way the verifier must catch
  fs.mkdirSync(path.join(profilesRoot, "B", "skills", "gargona-director"), { recursive: true });
  fs.writeFileSync(path.join(profilesRoot, "B", "skills", "gargona-director", "SKILL.md"), "leak");
  const settingsB = readJson(path.join(profilesRoot, "B", "settings.json"));
  writeJson(path.join(profilesRoot, "B", "settings.json"), { ...settingsB, enabledPlugins: { "claude-mem@thedotmack": true }, hooks: { SessionStart: [] }, permissions: { allow: ["Bash(*)"] } });
  writeJson(path.join(profilesRoot, "B", ".claude.json"), { mcpServers: { gargona: { command: "node" } }, projects: { "C:/x": { mcpServers: { tripo: {} } } } });
  const vB = verifyProfile({ root: profilesRoot, env: "B", allowlist: testAllow, skillsSrc, safety });
  const failed = new Set(vB.checks.filter((c) => !c.ok).map((c) => c.id));
  ok(!vB.ok && ["no-gargona-skills", "plugins", "no-denied-plugins", "no-hooks", "no-owner-permissions", "no-profile-mcp-servers", "settings-keys"].every((c) => failed.has(c)), `verify B catches a leaked guide, a denied plugin, hooks, permissions and MCP servers (${[...failed].join(", ")})`);
  fs.writeFileSync(path.join(profilesRoot, "A", "skills", "gargona-sound", "SKILL.md"), "edited");
  const vA = verifyProfile({ root: profilesRoot, env: "A", allowlist: testAllow, skillsSrc, safety });
  ok(!vA.ok && vA.checks.some((c) => c.id === "gargona-skill-hash:gargona-sound" && !c.ok), "verify A catches a guide that differs from the build");
  // a re-run synchronises skills and keeps settings (plugins installed by the owner live there)
  prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety });
  ok(listDirs(path.join(profilesRoot, "B", "skills")).join() === "my-writing" && readJson(path.join(profilesRoot, "B", "settings.json")).enabledPlugins, "re-run: stray gargona-* removed from B, settings.json kept");
  ok(sha256FileSync(path.join(profilesRoot, "A", "skills", "gargona-sound", "SKILL.md")) === sha256FileSync(path.join(skillsSrc, "gargona-sound", "SKILL.md")), "re-run: A's guides restored from the build");
  writeJson(path.join(profilesRoot, "B", "settings.json"), settingsB);
  fs.rmSync(path.join(profilesRoot, "B", ".claude.json"));

  // junctions inside a profile: nothing is deleted or written through them (review, must fix 1)
  const skillsA = path.join(profilesRoot, "A", "skills");
  const savedA = path.join(tmp, "saved-A-skills");
  fs.renameSync(skillsA, savedA);
  junction(path.join(fakeHome, ".claude", "skills"), skillsA);
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety })) && precious() && !fs.existsSync(path.join(fakeHome, ".claude", "skills", "gargona-sound")), "A/skills as a junction to the (fake) ~/.claude/skills: prepare refuses; the owner's skills survive and nothing is written there");
  const vJ = verifyProfile({ root: profilesRoot, env: "A", allowlist: testAllow, skillsSrc, safety });
  ok(!vJ.ok && vJ.checks.some((c) => c.id === "no-links" && !c.ok) && precious(), "verify A reports the junction and reads nothing through it");
  fs.unlinkSync(skillsA);
  const elsewhere = path.join(tmp, "elsewhere-skills");
  fs.mkdirSync(path.join(elsewhere, "keep-me"), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, "keep-me", "SKILL.md"), "x");
  junction(elsewhere, skillsA);
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety }), /is a link/) && fs.existsSync(path.join(elsewhere, "keep-me", "SKILL.md")) && !fs.existsSync(path.join(elsewhere, "gargona-sound")), "A/skills as a junction to any other folder: refused by the link rule, that folder untouched");
  fs.unlinkSync(skillsA);
  fs.renameSync(savedA, skillsA);
  junction(path.join(fakeHome, ".claude", "skills", "precious"), path.join(profilesRoot, "B", "skills", "precious"));
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety }), /links/) && precious(), "B/skills/<skill> as a junction to the owner's skill: prepare refuses and deletes nothing through it");
  fs.mkdirSync(path.join(profilesRoot, "B", "skills", "gargona-director"));
  fs.unlinkSync(path.join(profilesRoot, "B", "skills", "precious"));
  junction(path.join(skillsSrc, "gargona-director"), path.join(profilesRoot, "B", "skills", "gargona-linked"));
  fs.writeFileSync(path.join(profilesRoot, "B", "CLAUDE.md"), "notes about Gargona");
  fs.mkdirSync(path.join(profilesRoot, "B", "agents"));
  const vL = verifyProfile({ root: profilesRoot, env: "B", allowlist: testAllow, skillsSrc, safety });
  const failedL = new Set(vL.checks.filter((c) => !c.ok).map((c) => c.id));
  ok(!vL.ok && ["skills-entries", "no-gargona-skills", "no-profile-extras"].every((c) => failedL.has(c)), `verify B catches a skill junction, CLAUDE.md and agents/ (${[...failedL].join(", ")})`);
  fs.unlinkSync(path.join(profilesRoot, "B", "skills", "gargona-linked"));
  fs.rmSync(path.join(profilesRoot, "B", "skills", "gargona-director"), { recursive: true });
  fs.rmSync(path.join(profilesRoot, "B", "CLAUDE.md"));
  fs.rmSync(path.join(profilesRoot, "B", "agents"), { recursive: true });
  writeJson(path.join(profilesRoot, "B", "settings.json"), { ...settingsB, model: "opus", statusLine: { type: "command", command: "x" }, env: { ...settingsB.env, ANTHROPIC_BASE_URL: "http://x" } });
  const vS = verifyProfile({ root: profilesRoot, env: "B", allowlist: testAllow, skillsSrc, safety });
  ok(!vS.ok && vS.checks.some((c) => c.id === "settings-keys" && !c.ok && /model/.test(c.detail) && /statusLine/.test(c.detail)) && vS.checks.some((c) => c.id === "settings-env" && !c.ok && /ANTHROPIC_BASE_URL/.test(c.detail)), "verify catches settings keys and env variables outside the allowlist");
  writeJson(path.join(profilesRoot, "B", "settings.json"), settingsB);
  ok(verifyProfile({ root: profilesRoot, env: "B", allowlist: testAllow, skillsSrc, safety }).ok, "B passes again once repaired");
  // overlay rules
  fs.mkdirSync(path.join(overlay, "skills", "gargona-old"), { recursive: true });
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety }), /must not contain gargona-old/), "an overlay with Gargona guides is refused");
  fs.rmSync(path.join(overlay, "skills", "gargona-old"), { recursive: true });
  fs.mkdirSync(path.join(overlay, "skills", "obsidian-notes"), { recursive: true });
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety }), /deny list/) && !fs.existsSync(path.join(profilesRoot, "B", "skills", "obsidian-notes")), "an overlay skill on the deny list is refused before anything is copied");
  fs.rmSync(path.join(overlay, "skills", "obsidian-notes"), { recursive: true });
  fs.mkdirSync(path.join(overlay, "skills", "extra-skill"), { recursive: true });
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: { ...testAllow, frozen: true }, safety }), /not in allowlist\.template\.skills/), "a frozen allowlist refuses overlay skills it does not list");
  ok(prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, dryRun: true, safety }).actions.some((a) => /extra-skill not in allowlist/.test(a)), "an unfrozen allowlist warns about them");
  fs.rmSync(path.join(overlay, "skills", "extra-skill"), { recursive: true });
  junction(path.join(fakeHome, ".claude", "skills", "mine"), path.join(overlay, "skills", "mine"));
  ok(throws(() => prepareProfiles({ root: profilesRoot, skillsSrc, allowlist: testAllow, safety }), /links/), "an overlay skill that is a link is refused, not skipped");
  fs.unlinkSync(path.join(overlay, "skills", "mine"));
  ok(throws(() => prepareProfiles({ root: path.join(fakeHome, ".claude", "bench"), skillsSrc, allowlist: testAllow, safety }), /never touches/), "a profiles root inside ~/.claude is refused");
  ok(throws(() => prepareProfiles({ root: profilesRoot, overlay: path.join(fakeHome, ".claude"), skillsSrc, allowlist: testAllow, safety }), /never touches/), "~/.claude as the overlay template is refused (no copying of the owner's profile)");
  ok(precious(), "after all of the above the (fake) ~/.claude/skills is exactly as it was");

  // ---------------------------------------------------------------- briefs
  const briefs = loadBriefs(path.join(root, "docs", "bench", "briefs.md"));
  const main = briefs.filter((b) => b.id.startsWith("B"));
  ok(main.length === 30 && briefs.filter((b) => b.group === "C").length === 5, `briefs.md: 30 briefs and 5 variant C briefs (${main.length}, ${briefs.length - main.length})`);
  ok(main.filter((b) => b.pilot).length === 10, "10 pilot briefs");
  ok(briefs.every((b) => b.format && b.prompt.length > 10), "every brief has a frame size and a prompt");
  ok(["А", "Б", "В", "Г"].every((gr) => main.some((b) => b.group === gr)) && main.find((b) => b.id === "B05").threeClips, "groups А–Г; B05 delivers three clips");
  ok(parseBriefs("### А. X\n\n**B99 · пилот · t**\n9:16, 1080×1920 · A1, M2\n> line 1\n> line 2\n")[0].prompt === "line 1\nline 2", "multi-line prompts are kept verbatim");
  ok(deliveryLine("A", "C:/runs/r1/work").includes("Экспортируй итог в C:/runs/r1/work/out/final.mp4") && deliveryLine("B", "C:/runs/r1/work") === "Сдай итог в out/final.mp4", "delivery lines of README §3 p. 2");

  // ---------------------------------------------------------------- run plan
  const srcPack = path.join(tmp, "pack");
  fs.mkdirSync(srcPack);
  fs.writeFileSync(path.join(srcPack, "A1.mp4"), "x");
  ok(throws(() => planRun({ briefId: "B01", env: "A", profilesRoot, allowlist: testAllow, safety }), /data folder is required/), "a run plan needs an explicit data folder (no default inside the repository)");
  const planDry = planRun({ briefId: "B01", env: "A", root: data, profilesRoot, allowlist: testAllow, dryRun: true, pathEnv: { PATH: path.join(tmp, "nothing") }, safety });
  ok(!fs.existsSync(planDry.runDir) && /^r[0-9a-f]{8}$/.test(planDry.runId), `run plan --dry-run writes nothing; the run id is neutral (${planDry.runId})`);
  const pA = planRun({ briefId: "B01", env: "A", root: data, profilesRoot, allowlist: testAllow, sources: srcPack, pathEnv: { PATH: fakePath, PATHEXT: ".EXE" }, safety });
  const runA = readJson(path.join(pA.runDir, "run.json"));
  const brief01 = briefs.find((b) => b.id === "B01");
  const typedA = runA.prompt.text.split("\n").at(-1).replace(/^Экспортируй итог в /, "");
  ok(runA.prompt.text.startsWith(brief01.prompt) && path.isAbsolute(typedA) && path.resolve(typedA) === path.join(pA.workDir, "out", "final.mp4"), `A: the brief verbatim plus a delivery line with the ABSOLUTE path of work/out (${typedA})`);
  ok(/^r[0-9a-f]{8}$/.test(path.basename(pA.runDir)) && !/B01|gargona-v2|claude-code/.test(path.relative(data, pA.workDir)), "the run folder names neither the brief nor the environment");
  ok(fs.readFileSync(path.join(pA.runDir, "prompt.txt"), "utf8").trim() === runA.prompt.text && runA.prompt.sha256.startsWith("sha256:"), "prompt.txt and its hash");
  ok(fs.existsSync(path.join(pA.workDir, "in", "A1.mp4")) && fs.existsSync(path.join(pA.workDir, "out")) && fs.existsSync(path.join(pA.runDir, "home")) && fs.existsSync(path.join(pA.runDir, "claude-standin")), "A: work/in with the sources, work/out, private GARGONA_HOME, empty Claude stand-in");
  ok(listDirs(pA.workDir).join() === "in,out", "the model's work folder holds only in/ and out/ (run.json, prompt and launch script stay outside)");
  ok(runA.env === "gargona-v2" && runA.envId === "A" && runA.briefId === "B01" && runA.config.claudeConfigDir === path.join(profilesRoot, "A") && runA.versions.allowlist === allow.sha256 && runA.config.mcpServersExpected.join() === "gargona", "run.json maps the neutral id to the brief and the environment; profile, allowlist hash, expected MCP");
  ok(runA.versions.guides["gargona-sound"] && runA.versions.profileSkills["gargona-sound"], "run.json: hashes of the guides and of the profile's gargona-* skills");
  ok(runA.config.downloaderOnPath["yt-dlp"] !== "not found" && pA.warnings.some((w) => /downloaders on PATH/.test(w)), "a downloader on PATH is reported (the run must not start)");
  ok(pA.warnings.some((w) => /names the benchmark/.test(w)), "a revealing word in the path the model sees is reported (the temp folder is called gargona-bench-…)");
  const launchA = fs.readFileSync(path.join(pA.runDir, "launch.cmd"), "utf8");
  ok(launchA.includes(`set "CLAUDE_CONFIG_DIR=${path.join(profilesRoot, "A")}"`) && launchA.includes("ENABLE_CLAUDEAI_MCP_SERVERS=false") && launchA.includes("GARGONA_HOME=") && launchA.includes("GARGONA_CLAUDE_CONFIG_DIR=") && launchA.includes("setlocal DisableDelayedExpansion"), "A: launch script sets the profile, connectors off, private home and stand-in; delayed expansion off");
  ok(!/^\s*claude\b/m.test(launchA) && !/--register-claude/.test(launchA.replace(/do not pass --register-claude/, "")), "A: the launch script does not start Claude directly and does not register Gargona with Claude");
  const pB = planRun({ briefId: "B05", env: "B", root: data, profilesRoot, allowlist: testAllow, pathEnv: { PATH: path.join(tmp, "nothing") }, safety });
  const runB = readJson(path.join(pB.runDir, "run.json"));
  const launchB = fs.readFileSync(path.join(pB.runDir, "launch.cmd"), "utf8");
  ok(/Сдай три клипа в out\/final-1\.mp4, out\/final-2\.mp4 и out\/final-3\.mp4$/.test(runB.prompt.text) && runB.deliverable.path.length === 3 && runB.deliverable.path[0] === "work/out/final-1.mp4", "B05 in B: relative three-clip delivery line, three deliverables under work/out");
  ok(launchB.includes(`cd /d "${pB.workDir}"`) && /claude --strict-mcp-config --mcp-config ".*mcp-empty\.json"/.test(launchB) && JSON.stringify(readJson(path.join(pB.runDir, "mcp-empty.json"))) === '{"mcpServers":{}}', "B: launch in work/ with --strict-mcp-config and an empty MCP list kept outside work/");
  ok(runB.config.gargonaHome === null && !fs.existsSync(path.join(pB.runDir, "home")), "B: no Gargona home");
  const pC5 = planRun({ briefId: "B05", env: "C", root: data, profilesRoot, allowlist: testAllow, dryRun: true, safety });
  const typedC = pC5.record.prompt.text.split("\n").at(-1).match(/в (.+?)\/out\/final-1\.mp4/)[1];
  ok(path.isAbsolute(typedC) && path.resolve(typedC) === pC5.workDir, "B05 in C: the three-clip line also uses the absolute work folder");
  ok(throws(() => planRun({ briefId: "C1", env: "B", root: data, profilesRoot, allowlist: testAllow, safety }), /environment A only/), "variant C briefs run in A only");
  ok(throws(() => planRun({ briefId: "B01", env: "A", root: data, runId: pA.runId, profilesRoot, allowlist: testAllow, safety }), /already exists/), "an existing run folder is never overwritten");
  ok(throws(() => planRun({ briefId: "B01", env: "A", root: data, runId: "../x", profilesRoot, allowlist: testAllow, safety }), /letters, digits/), "a run id cannot leave the data folder");
  ok(planRun({ briefId: "B01", env: "A", root: data, runId: "B01-gargona-v2-01", profilesRoot, allowlist: testAllow, dryRun: true, safety }).warnings.some((w) => /names the brief/.test(w)), "a revealing run id given by hand is reported");
  // context of the run folder (review, should fix 3)
  ok(throws(() => planRun({ briefId: "B01", env: "B", root: path.join(repo, "runs"), profilesRoot, allowlist: testAllow, dryRun: true, safety }), /context would reach the model/), "a data folder inside a git work tree with a CLAUDE.md is refused");
  const accepted = planRun({ briefId: "B01", env: "B", root: path.join(repo, "runs"), profilesRoot, allowlist: testAllow, dryRun: true, safety, acceptContext: true });
  ok(accepted.record.config.contextHazards.length >= 2 && accepted.record.deviations.length === 1 && accepted.warnings.some((w) => /context hazards accepted/.test(w)), "--accept-context plans anyway and logs the hazards in run.json (config and deviations)");
  ok(throws(() => planRun({ briefId: "B01", env: "B", root: path.join(fakeHome, "runs"), profilesRoot, allowlist: testAllow, dryRun: true, safety }), /home folder/), "a data folder under the home folder is refused");
  const pct = path.join(tmp, "da%PATH%ta");
  const pP = planRun({ briefId: "B16", env: "B", root: pct, profilesRoot, allowlist: testAllow, safety });
  const launchP = fs.readFileSync(path.join(pP.runDir, "launch.cmd"), "utf8");
  ok(launchP.includes("da%%PATH%%ta") && !/[^%]%PATH%[^%]/.test(launchP) && cmdValue("a%b!c") === "a%%b!c" && throws(() => cmdValue('a"b')), "launch.cmd: % is doubled in paths (no expansion), ! is literal with delayed expansion off");
  const linkedPack = path.join(tmp, "pack-linked");
  fs.mkdirSync(linkedPack);
  junction(path.join(fakeHome, ".claude"), path.join(linkedPack, "cfg"));
  ok(throws(() => planRun({ briefId: "B01", env: "B", root: data, profilesRoot, allowlist: testAllow, sources: linkedPack, safety }), /contain links/), "a source pack with links is refused before anything is written");

  // ---------------------------------------------------------------- measurements
  const media = path.join(tmp, "media");
  fs.mkdirSync(media);
  const cutsFile = path.join(media, "-cuts.mp4"); // a name that looks like an option
  ff(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=2", "-f", "lavfi", "-i", "color=c=red:size=320x180:rate=25:duration=1.6", "-f", "lavfi", "-i", "smptebars=size=320x180:rate=25:duration=2.4", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
    "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v];[3:a]afade=t=out:st=3.5:d=2.5[a]", "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-metadata", "comment=Made with Remotion", "file:" + cutsFile]);
  const m1 = await measure(cutsFile);
  ok(near(m1.durationS, 6, 0.1) && m1.width === 320 && m1.fps === 25 && m1.audio, "probe: duration, size, fps, audio");
  ok(m1.shots.count === 3 && near(m1.shots.cuts[0], 2, 0.1) && near(m1.shots.cuts[1], 3.6, 0.1) && near(m1.shots.medianS, 2, 0.15), `scene detection with the fixed threshold: cuts ${m1.shots.cuts.join(", ")}`);
  ok(m1.loudness.integratedLufs < -10 && m1.loudness.integratedLufs > -40 && m1.loudness.truePeakDbtp < 0 && m1.loudness.lraLu != null, `loudness: ${m1.loudness.integratedLufs} LUFS, LRA ${m1.loudness.lraLu}, TP ${m1.loudness.truePeakDbtp}`);
  ok(m1.loudness.ending.type === "fade", "a fade-out is recognised as 'fade'");
  ok(m1.signatureRisks.some((t) => /Remotion/.test(t.value)), "a revealing container tag is reported for the blinding check");
  ok(m1.ocr.status === "not_measured" && m1.sha256.startsWith("sha256:"), "OCR is reported as not measured, never guessed");
  const hard = path.join(media, "hard.mp4");
  ff(["-f", "lavfi", "-i", "color=c=blue:size=160x90:rate=25:duration=5", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=3.5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", hard]);
  const m2 = await measure(hard);
  ok(m2.loudness.ending.type === "cut" && near(m2.loudness.ending.silentTailS, 1.3, 0.4) && m2.shots.count === 1, `a hard stop with a silent tail: ${m2.loudness.ending.type}, tail ${m2.loudness.ending.silentTailS} s`);
  const mute = path.join(media, "mute.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25:duration=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", mute]);
  const m3 = await measure(mute);
  ok(m3.audio === false && m3.loudness === null, "no audio stream: no loudness");
  const e = parseEbur128("t: 0.1 TARGET:-23 LUFS M: -20.0 S:-120.7 I: -70.0 LUFS\nSummary:\n I: -18.5 LUFS\n LRA: 4.2 LU\n Peak: -1.5 dBFS");
  ok(e.frames.length === 1 && e.integratedLufs === -18.5 && e.lraLu === 4.2 && e.truePeakDbtp === -1.5, "ebur128 log parser");
  ok(soundEnding([], 5).type === "none", "silence: ending 'none'");

  // ---------------------------------------------------------------- blinding
  const clip = (name, color, dur, w = 320, h = 180, audio = true) => {
    const f = path.join(media, name);
    ff(["-f", "lavfi", "-i", `color=c=${color}:size=${w}x${h}:rate=30:duration=${dur}`, ...(audio ? ["-f", "lavfi", "-i", `sine=frequency=500:sample_rate=48000:duration=${dur}`] : []), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...(audio ? ["-c:a", "aac", "-shortest"] : []), "-metadata", "title=gargona export", f]);
    return f;
  };
  const g1 = clip("g1.mp4", "green", 2);
  const c1 = clip("c1.mp4", "orange", 2.4, 240, 240);
  const k1 = clip("k1.mp4", "purple", 1.2);
  const k2 = clip("k2.mp4", "navy", 1.5, 320, 180, false);
  const k3 = clip("k3.mp4", "gray", 1);
  const d1 = clip("d1.mp4", "yellow", 3);
  const pairsDoc = {
    series: "test",
    envs: ["gargona-v2", "claude-code"],
    pairs: [
      { brief: "B01", format: { width: 320, height: 180, fps: 30 }, runs: { "gargona-v2": g1, "claude-code": c1 } },
      { brief: "B05", format: { width: 320, height: 180, fps: 30 }, runs: { "gargona-v2": [k1, k2, k3], "claude-code": [k3, k1, k2] } },
      { brief: "B02", format: { width: 320, height: 180 }, runs: { "gargona-v2": d1, "claude-code": null } },
    ],
  };
  const plan = planBlinding({ pairsDoc, raters: ["R1", "R2", "R3"], seed: "s1", briefs, sideSeed: "t" });
  const plan2 = planBlinding({ pairsDoc, raters: ["R1", "R2", "R3"], seed: "s1", briefs, sideSeed: "t" });
  ok(JSON.stringify(plan.sheets) === JSON.stringify(plan2.sheets), "the same seed gives the same sheets");
  ok(Object.values(plan.sheets).every((s) => s.columns[4] === "q0_main" && SHEET_DIMENSIONS.every((d) => s.columns.includes(d))), "Q0 always first, all of Q1–Q7 present");
  const orders = new Set(Object.values(planBlinding({ pairsDoc, raters: ["R1", "R2", "R3", "R4", "R5", "R6"], seed: "s2", briefs }).sheets).map((s) => s.columns.join()));
  ok(orders.size > 1, "Q1–Q7 order differs between raters");
  ok(plan.pairs.length === 2 && plan.auto.p03.winner === "gargona-v2" && Object.values(plan.sheets).every((s) => s.rows.every((r) => r.pair !== "p03")), "a missing result: the brief is decided without rating, the pair is not shown");
  ok(throws(() => planBlinding({ pairsDoc, raters: ["Umid"], seed: 1 }), /R1…R6/), "raters are codes, not names");
  ok(["../escape", "a/b", "x..y", "C:\\keys"].every((s) => throws(() => planBlinding({ pairsDoc: { ...pairsDoc, series: s }, raters: ["R1"], seed: 1, briefs }), /letters, digits/)), "a series name cannot leave the key folder (it names the key file)");
  const planFromBrief = planBlinding({ pairsDoc: { pairs: [{ brief: "B01", runs: { "gargona-v2": "a", "claude-code": "b" } }] }, raters: ["R1"], seed: 1, briefs });
  ok(planFromBrief.pairs[0].format.width === 1080 && planFromBrief.pairs[0].format.height === 1920 && planFromBrief.pairs[0].format.fps === 30, "frame size from briefs.md, 30 fps by default");
  ok(transcodeArgs("a.mp4", "o.mp4", { width: 1080, height: 1920, fps: 30 }).join(" ").includes("-map_metadata -1") && transcodeArgs("a.mp4", "o.mp4", { width: 1080, height: 1920 }).includes("-crf"), "re-encode strips metadata, CRF 18");
  const outDir = path.join(tmp, "blind", "raters");
  const keyDir = path.join(tmp, "blind", "key");
  const dryRun = await runBlinding(plan, { outDir, keyDir, briefs, dryRun: true, safety });
  ok(dryRun.commands.length === 4 && !fs.existsSync(outDir) && !fs.existsSync(keyDir), "blind --dry-run returns the FFmpeg commands and writes nothing");
  ok(await runBlinding(plan, { outDir, keyDir: path.join(outDir, "key"), briefs, safety }).then(() => false, (er) => /must not be stored inside/.test(er.message)), "the key cannot be stored in the raters' folder");
  if (win) ok(await runBlinding(plan, { outDir, keyDir: path.join(outDir.toUpperCase(), "KEY"), briefs, safety }).then(() => false, (er) => /must not be stored inside/.test(er.message)), "…nor in the same folder written in other letter case (Windows)");
  const rubricText = fs.readFileSync(path.join(root, "docs", "bench", "rubric.md"), "utf8");
  const res = await runBlinding(plan, { outDir, keyDir, briefs, rubricText, safety });
  const bx = probe(path.join(outDir, "videos", "p01-x.mp4"));
  const xIsG = res.key.pairs.p01.x === "gargona-v2";
  ok(bx.video.width === 320 && bx.video.height === 180 && bx.video.fps === 30, "blinded: brief frame size and fps");
  ok(!bx.tags.some((t) => /gargona|remotion/i.test(t.value)) && !bx.tags.some((t) => t.key === "title"), "blinded: container metadata stripped");
  ok(near(bx.durationS, xIsG ? 2 : 2.4, 0.1), `blinded: duration unchanged (${bx.durationS})`);
  const lufsSrc = (await measure(xIsG ? g1 : c1)).loudness.integratedLufs;
  const lufsBlind = (await measure(path.join(outDir, "videos", "p01-x.mp4"))).loudness.integratedLufs;
  ok(near(lufsSrc, lufsBlind, 0.6), `blinded: loudness unchanged (${lufsSrc} → ${lufsBlind} LUFS)`);
  const joined = probe(path.join(outDir, "videos", "p02-x.mp4"));
  ok(near(joined.durationS, 1.2 + 1.5 + 1 + 2, 0.25) && joined.audio, `B05: three clips joined with 1 s black between (${joined.durationS} s), silent clip gets silence`);
  ok(fs.existsSync(path.join(keyDir, "key-test.json")) && !fs.readdirSync(outDir, { recursive: true }).some((f) => /key|blind-log/.test(String(f))), "the key and the log are only in the key folder");
  const log = readJson(path.join(keyDir, "blind-log-test.json"));
  ok(log.keySha256 === res.keySha256 && log.keySha256 === sha256FileSync(path.join(keyDir, "key-test.json")) && res.key.raters.join() === "R1,R2,R3", "the log holds the key's SHA-256; the key lists the raters");
  const keyBefore = sha256FileSync(path.join(keyDir, "key-test.json"));
  ok(await runBlinding(plan, { outDir: path.join(tmp, "blind", "raters-2"), keyDir, briefs, rubricText, safety }).then(() => false, (er) => /already exists/.test(er.message)) && sha256FileSync(path.join(keyDir, "key-test.json")) === keyBefore, "a second blinding of the same series never overwrites its key");
  ok(await runBlinding(plan, { outDir, keyDir: path.join(tmp, "blind", "key-2"), briefs, rubricText, safety }).then(() => false, (er) => /already exists/.test(er.message)), "…nor writes over the videos already handed out");
  const sheetR1 = parseCsv(fs.readFileSync(path.join(outDir, "sheets", "R1.csv"), "utf8"));
  ok(sheetR1.length === 2 && sheetR1.every((r) => r.rater === "R1" && ["X", "Y"].includes(r.shown_first) && r.q0_main === ""), "R1's sheet: two pairs, shown-first filled, answers empty");
  ok(fs.readFileSync(path.join(outDir, "sheets", "INSTRUCTION.md"), "utf8").includes("Главный вопрос") && raterInstruction(rubricText).startsWith("Вы оцениваете"), "the rater instruction is rubric §1 as is");
  ok(!fs.readFileSync(path.join(outDir, "sheets", "BRIEFS.md"), "utf8").match(/gargona-v2|claude-code/), "brief texts for raters name no environment");

  // ---------------------------------------------------------------- scoring
  ok(verdict(["X", "X", "Y"]) === "X" && verdict(["X", "Y"]) === "T" && verdict(["=", "=", "X"]) === "T" && verdict(["X", "X", "=", "=", "Y"]) === "X", "verdict: majority, equal votes, majority of 'equal'");
  ok(normaliseChoice("х") === "X" && normaliseChoice("равны") === "=" && normaliseChoice("maybe") === null, "choices typed in Cyrillic or words are understood");
  const key = { schema: "gargona.bench-key/1", series: "s", envs: ["gargona-v2", "claude-code"], pairs: {}, auto: {} };
  const rows = [];
  for (let i = 1; i <= 30; i++) {
    const p = `p${String(i).padStart(2, "0")}`;
    const gIsX = i % 2 === 0;
    key.pairs[p] = { brief: `B${String(i).padStart(2, "0")}`, x: gIsX ? "gargona-v2" : "claude-code", y: gIsX ? "claude-code" : "gargona-v2" };
    // briefs 1–20: Gargona wins; 21–25: Claude Code wins; 26–30: ties
    const gv = gIsX ? "X" : "Y";
    const cv = gIsX ? "Y" : "X";
    const q0 = i <= 20 ? [gv, gv, cv] : i <= 25 ? [cv, cv, gv] : ["=", "=", gv];
    q0.forEach((v, r) => rows.push({ rater: `R${r + 1}`, pair: p, brief: key.pairs[p].brief, lang_ok: r === 2 && i > 15 ? "no" : "yes", q0_main: v, q1_idea: v, q2_brief: "=", q3_edit: v, q4_motion: v, q5_type: v, q6_sound: v, q7_less_template: v, q8_defects_x: i === 1 ? "text_outside;audio_clip" : "", q8_defects_y: "", q9_confidence: r === 0 ? "3" : "2", q10_notes: "", shown_first: r === 0 ? "X" : "Y" }));
  }
  const vendi = { spec: "gargona.vendi/1", coverageParity: true, excluded: {}, groups: { "gargona-v2": { scores: { all: 9.1 } }, "claude-code": { scores: { all: 8.4 } } } };
  const s = scoreSeries({ key, rows, owner: "R1", vendi });
  ok(s.errors.length === 0 && s.score.W === 20 && s.score.L === 5 && s.score.T === 5, `W/L/T = ${s.score.W}/${s.score.L}/${s.score.T}`);
  ok(s.g4.pass === true && s.g4.lossesOk && s.g4.vendi.ok, "G4: L ≤ 6 and Vendi not lower → pass");
  ok(s.stage1.pass === true && near(s.stage1.pSignTest, 0.0494, 1e-4), "stage 1: W = 20 of 30 passes, p = 0,049");
  ok(scoreSeries({ key, rows }).g4.pass === null, "without a Vendi Score G4 stays open (null), never passes silently");
  ok(scoreSeries({ key, rows, vendi: { ...vendi, groups: { ...vendi.groups, "gargona-v2": { scores: { all: 8 } } } } }).g4.pass === false, "Vendi below Claude Code fails G4");
  const noParity = scoreSeries({ key, rows, vendi: { spec: vendi.spec, groups: vendi.groups } });
  ok(noParity.g4.pass === null && /coverageParity/.test(noParity.g4.note), "a Vendi report without equal feature coverage leaves G4 open");
  ok(scoreSeries({ key, rows, vendi: { ...vendi, spec: "gargona.vendi/0" } }).g4.pass === null, "a Vendi report of another spec leaves G4 open");
  const ten = { ...key, pairs: Object.fromEntries(Object.entries(key.pairs).slice(0, 10)) };
  const s10 = scoreSeries({ key: ten, rows: rows.filter((r) => r.pair in ten.pairs), vendi });
  ok(s10.score.n === 10 && s10.g4.applicable === false && s10.g4.pass === null && /defined for 30 briefs/.test(s10.g4.note) && /не применимо/.test(scoreMarkdown(s10)), "a 10-brief score (the pilot) never gets a G4 verdict: not applicable");
  ok(s.dimensions.q2_brief.T === 30 && s.dimensions.q1_idea.W === 20, "Q1–Q7 scored by the same rule");
  ok(s.defects["claude-code"].text_outside === 3 && s.defects["claude-code"].audio_clip === 3 && !s.defects["gargona-v2"].text_outside, "Q8 defects are unblinded to environments (three raters marked X of p01 = Claude Code)");
  const decidedVotes = rows.filter((r) => r.q0_main !== "=");
  const firstShare = decidedVotes.filter((r) => r.q0_main === r.shown_first).length / decidedVotes.length;
  ok(s.positionBias.votes === decidedVotes.length && near(s.positionBias.shownFirstShare, firstShare, 1e-12), `position bias: share of Q0 votes for the video shown first (${firstShare.toFixed(2)})`);
  ok(s.agreement.gwetAC1 != null && s.agreement.gwetAC1 < 1, `Gwet AC1 on Q0: ${s.agreement.gwetAC1.toFixed(2)}`);
  ok(s.sensitivity.withoutOwner && s.sensitivity.langOkOnly.W + s.sensitivity.langOkOnly.L + s.sensitivity.langOkOnly.T === 30 && s.byRater.R1, "sensitivity: without the owner, lang_ok only, per rater");
  const auto = { ...key, pairs: { ...key.pairs }, auto: { p31: { brief: "B31", missing: ["claude-code"], winner: "gargona-v2" } } };
  ok(scoreSeries({ key: auto, rows }).score.W === 21, "a missing result counts as a lost brief for its environment");
  const bad = scoreSeries({ key, rows: [...rows, { rater: "R1", pair: "p01", brief: "B01", q0_main: "X" }, { rater: "Bob", pair: "p99", brief: "B99", q0_main: "?" }, { rater: "R4", pair: "p02", brief: "B02", q0_main: "maybe", q8_defects_x: "ugly" }] });
  ok(bad.errors.some((x) => /duplicate/.test(x)) && bad.errors.some((x) => /not in the key/.test(x)) && bad.errors.some((x) => /q0_main/.test(x)) && bad.errors.some((x) => /unknown defect/.test(x)), "sheet errors: duplicates, unknown pairs, bad answers and codes");
  // integrity of G4 (review, must fix 4): a second copy of a sheet must not vote again
  const flip = (r) => ({ ...r, q0_main: r.q0_main === "X" ? "Y" : r.q0_main === "Y" ? "X" : r.q0_main });
  const copyR1 = rows.filter((r) => r.rater === "R1").map(flip);
  const dup = scoreSeries({ key, rows: [...rows, ...copyR1, ...copyR1], vendi });
  ok(dup.score.W === s.score.W && dup.score.L === s.score.L && dup.score.T === s.score.T && dup.errors.filter((x) => /duplicate/.test(x)).length === 60, `duplicated sheet rows do not change W/L/T (${dup.score.W}/${dup.score.L}/${dup.score.T})`);
  ok(dup.g4.pass === null && dup.stage1.pass === null && /sheet error/.test(dup.g4.note), "with sheet errors G4 and stage 1 stay open (null), never pass");
  const k1p = { schema: "gargona.bench-key/1", envs: ["gargona-v2", "claude-code"], pairs: { p01: { brief: "B01", x: "gargona-v2", y: "claude-code" } }, auto: {} };
  const tri = scoreSeries({ key: k1p, rows: [{ rater: "R1", pair: "p01", brief: "B01", q0_main: "Y" }, { rater: "R2", pair: "p01", brief: "B01", q0_main: "Y" }, ...Array.from({ length: 3 }, () => ({ rater: "R3", pair: "p01", brief: "B01", q0_main: "X" }))], vendi });
  ok(tri.score.L === 1 && tri.score.W === 0 && tri.g4.pass === null, "the reviewer's case (R1 = Y, R2 = Y, R3 = X three times): one vote per rater, the brief is lost, G4 open");
  const noVotes = scoreSeries({ key, rows: rows.filter((r) => r.pair !== "p27"), vendi });
  ok(noVotes.errors.some((x) => /p27 .*no valid Q0 vote from R1, R2, R3/.test(x)) && noVotes.g4.pass === null, "a shown pair without votes is an error, not a silent tie");
  const partial = scoreSeries({ key, rows: rows.filter((r) => !(r.pair === "p03" && r.rater === "R2")), vendi });
  ok(partial.errors.some((x) => /p03 .*from R2/.test(x)) && partial.g4.pass === null, "a pair with fewer votes than raters is an error");
  const withRaters = scoreSeries({ key: { ...key, raters: ["R1", "R2", "R3", "R4"] }, rows, vendi });
  ok(withRaters.errors.length === 30 && withRaters.errors.every((x) => /from R4/.test(x)) && withRaters.g4.pass === null, "a rater listed in the key without a sheet leaves every pair incomplete");
  ok(scoreSeries({ key, rows: [], vendi }).g4.pass === null && scoreSeries({ key, rows: [], vendi }).errors.some((x) => /no valid ratings/.test(x)), "no sheets at all: G4 open, not 30 ties");
  ok(scoreMarkdown(s).includes("| 20 | 5 | 5 | 30 | да | да |") && scoreMarkdown(dup).includes("| открыто | открыто |"), "Markdown summary for the G4 report");
  ok(throws(() => scoreSeries({ key, rows, primary: "gargona-v1" }), /compares/), "the environments must match the key");

  // ---------------------------------------------------------------- snapshot, CSV
  const sf = path.join(tmp, "series-file.json");
  fs.writeFileSync(sf, "{}");
  const before = snapshot([sf, path.join(tmp, "absent.json")]);
  const same = compareSnapshots(before, snapshot([sf, path.join(tmp, "absent.json")]));
  fs.writeFileSync(sf, '{"changed":true}');
  const diff = compareSnapshots(before, snapshot([sf, path.join(tmp, "absent.json")]));
  ok(same.same && !diff.same && diff.changed.length === 1, "series snapshot: unchanged files match, a changed file is reported");
  ok(snapshot([path.join(linkParent, "claude")]).files[path.join(linkParent, "claude")] === null, "series snapshot: a link is recorded as null, never followed");
  const csv = toCsv([{ a: 'x,"y"', b: "line\nbreak" }], ["a", "b"]);
  ok(JSON.stringify(parseCsv(csv)) === JSON.stringify([{ a: 'x,"y"', b: "line\nbreak" }]), "CSV round trip with quotes, commas and line breaks");

  // ---------------------------------------------------------------- CLI
  const pa = parseArgs(["measure", "--craft", "out/final.mp4", "--dry-run", "x", "--out", "m.json"]);
  ok(pa.pos.join() === "measure,out/final.mp4,x" && pa.opt.craft === true && pa.opt["dry-run"] === true && pa.opt.out === "m.json", "CLI flags: --craft and --dry-run never swallow the next argument");
  const cliEnv = { ...process.env, CLAUDE_CONFIG_DIR: "", GARGONA_BENCH_DATA: "" };
  const cli = (...args) => spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), ...args], { encoding: "utf8", env: cliEnv, windowsHide: true });
  const help = cli("help");
  ok(help.status === 0 && help.stdout.includes("profiles prepare") && help.stdout.includes("blind") && help.stdout.includes("GARGONA_BENCH_DATA"), "CLI help");
  const noData = cli("run", "plan", "--brief", "B16", "--env", "B", "--dry-run");
  ok(noData.status === 2 && /GARGONA_BENCH_DATA/.test(noData.stderr), "CLI run plan without a data folder fails with the hint (no default inside the repository)");
  const planCli = cli("run", "plan", "--brief", "B16", "--env", "B", "--data", path.join(tmp, "cli-data"), "--profiles", profilesRoot, "--accept-context", "--dry-run");
  ok(planCli.status === 0 && planCli.stdout.includes("Кинетическая типографика") && !fs.existsSync(path.join(tmp, "cli-data")), "CLI run plan --dry-run prints the prompt and writes nothing");
  const verCli = cli("profiles", "verify", "--env", "B", "--root", path.join(tmp, "no-profiles"));
  ok(verCli.status === 1 && /FAIL exists/.test(verCli.stdout), "CLI profiles verify exits 1 when the profile is missing");
  const unknown = cli("nope");
  ok(unknown.status === 2 && /unknown command/.test(unknown.stderr), "CLI rejects unknown commands");
  const mCli = cli("measure", "--json", hard);
  ok(mCli.status === 0 && JSON.parse(mCli.stdout).schema === "gargona.bench-measures/1", "CLI measure with a boolean flag before FILE measures the file (the flag does not eat it)");
  // a planned run, measured into its run.json with the templates' annotations, then Vendi over the runs
  const runsRoot = path.join(tmp, "cli-runs");
  const r1 = planRun({ briefId: "B16", env: "B", root: runsRoot, profilesRoot, allowlist: testAllow, safety });
  const r2 = planRun({ briefId: "B16", env: "A", root: runsRoot, profilesRoot, allowlist: testAllow, safety });
  fs.copyFileSync(cutsFile, path.join(r1.workDir, "out", "final.mp4"));
  fs.copyFileSync(hard, path.join(r2.workDir, "out", "final.mp4"));
  const tpl = (f) => path.join(root, "docs", "bench", "templates", f);
  const mr = cli("measure", "--run", r1.runDir, "--annotations", tpl("annotations.json"), "--motion", tpl("motion-elements.json"));
  const mr2 = cli("measure", "--run", r2.runDir, "--no-motion");
  const run1 = readJson(path.join(r1.runDir, "run.json"));
  const run2 = readJson(path.join(r2.runDir, "run.json"));
  ok(mr.status === 0 && mr2.status === 0 && run1.measures.shots.count === 3 && run1.signatures.spec === "gargona.vendi/1" && run1.deliverable.sha256 === run1.measures.sha256, "measure --run writes measures, signatures and the deliverable hash into run.json");
  ok(run1.signatures.edit.beatCuts != null && run1.signatures.motion.durationMedian > 0 && run1.signatures.sound.musicUnderSpeech === -14, "the annotation and motion templates feed the signatures");
  ok(run2.signatures.motion && run2.signatures.motion.durationMedian === null && !("beatCuts" in run2.signatures.edit), "--no-motion: motion measured as 'none'; unannotated features are absent (not measured), not null");
  // the operator's outcome: only "delivered" runs count; an annulled run with signatures stays out
  for (const [dir, run] of [[r1.runDir, run1], [r2.runDir, run2]]) writeJson(path.join(dir, "run.json"), { ...run, outcome: "delivered" });
  const r3 = planRun({ briefId: "B16", env: "B", root: runsRoot, profilesRoot, allowlist: testAllow, safety });
  writeJson(path.join(r3.runDir, "run.json"), { ...readJson(path.join(r3.runDir, "run.json")), signatures: run1.signatures, outcome: "annulled" });
  const vr = cli("vendi", "--runs", runsRoot);
  const vj = vr.status === 0 ? JSON.parse(vr.stdout) : null;
  ok(vj && vj.groups["claude-code"].n === 1 && vj.groups["gargona-v2"].n === 1 && vj.spec === "gargona.vendi/1" && vj.coverageParity === true, "vendi --runs groups the measured runs by environment");
  ok(new RegExp(`${r3.runId}: outcome annulled`).test(vr.stderr) && /series vendi/.test(vr.stderr), "vendi --runs leaves out runs whose outcome is not delivered and points to series vendi");
  ok(vj && vj.excluded.edit?.beatCuts?.measured === 1 && !vj.active.edit.includes("beatCuts") && vj.active.motion.length > 0 && /left out/.test(vr.stderr), "features annotated for one environment only are left out for both, and the CLI says so");
  const vr2 = cli("vendi", "--runs", runsRoot, "--env", "claude-code");
  ok(vr2.status === 0 && Object.keys(JSON.parse(vr2.stdout).groups).join() === "claude-code", "vendi --env filters the pool");
  const vfile = path.join(tmp, "vendi.json");
  writeJson(vfile, vj);
  const vc = cli("vendi-compare", "--previous", vfile, "--current", vfile, "--env", "gargona-v3");
  ok(vc.status === 2 && /no "all" score for gargona-v3/.test(vc.stderr), "vendi-compare with an unknown environment fails instead of passing");
  const vc2 = cli("vendi-compare", "--previous", vfile, "--current", vfile);
  ok(vc2.status === 0 && JSON.parse(vc2.stdout).pass === true, "vendi-compare of a report with itself passes");
  writeJson(vfile + ".other", { ...vj, active: { ...vj.active, edit: [] } });
  const vc3 = cli("vendi-compare", "--previous", vfile, "--current", vfile + ".other");
  ok(vc3.status === 2 && /different feature sets/.test(vc3.stderr), "vendi-compare refuses reports computed on different feature sets");
  const mapFile = path.join(tmp, "map.json");
  writeJson(mapFile, { schema: "gargona.anim-map/1", layers: [{ id: "t", role: "title", kind: "text" }], groups: [{ id: "g", method: "to", start: 0.5, duration: 1, ease: "expo.out" }], animations: [{ group: "g", layer: "t" }], eases: { "expo.out": { family: "expo", direction: "out", overshoot: false } } });
  const sg = cli("signatures", "--measures", path.join(tmp, "missing-measures.json"), "--anim-map", mapFile);
  ok(sg.status === 2 && /no such file|ENOENT/i.test(sg.stderr), "signatures with a missing measures file fails clearly");
  writeJson(path.join(tmp, "m.json"), { durationS: 20, audio: false, shots: { cuts: [5, 10] } });
  const sg2 = cli("signatures", "--measures", path.join(tmp, "m.json"), "--anim-map", `${mapFile}@10`, "--anim-map", mapFile);
  const sj = JSON.parse(sg2.stdout);
  ok(sg2.status === 0 && near(sj.motion.onsetGapMedian, 10, 1e-9) && sj.motion.easeFamilies.join() === "expo,expo", "several anim maps with offsets (map.json@10) are joined");
  const tplPairs = planBlinding({ pairsDoc: readJson(tpl("pairs.json")), raters: ["R1"], seed: 1, briefs });
  ok(tplPairs.pairs.length === 2 && tplPairs.auto.p02 && tplPairs.pairs.find((p) => p.brief === "B23").format.width === 1080, "the pairs.json template is a valid blinding input");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
