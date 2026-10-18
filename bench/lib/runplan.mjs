// Run folders of the benchmark (README §3). A plan creates <data>/<run-id>/ in the benchmark data folder
// (GARGONA_BENCH_DATA: outside the repository and outside the home folder):
//
//   <run-id>/work/in, work/out   what the model works in (B: its cwd), nothing else
//   <run-id>/home, claude-standin (A, C) the private GARGONA_HOME and the empty stand-in for Claude Desktop
//   <run-id>/run.json, prompt.txt, launch.cmd, mcp-empty.json   the operator's files, outside work/
//
// The run id is neutral (r + 8 random hex digits): the brief and the environment are in run.json, not in a
// path the model sees. The folders above the run are checked for what Claude Code would load (a git work
// tree, CLAUDE.md, .claude, the home folder); a hazard refuses the plan unless the operator accepts it,
// and then it is logged. The scripts never start Claude, Gargona or any other program: every run spends
// the owner's subscription and starts only after his "yes" with a count (README, first paragraph).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assertSafePath, contextHazards, findOnPath, guardedFs, linksInTree } from "./safety.mjs";
import { sha256FileSync } from "./files.mjs";
import { deliveryLine, loadBriefs, promptHash } from "./briefs.mjs";
import { gargonaSkills, loadAllowlist, repoRoot, verifyProfile } from "./profiles.mjs";

const rel = (p) => path.relative(repoRoot, p).replaceAll("\\", "/");
const slash = (p) => p.replaceAll("\\", "/");
/** Words that would tell the model it is being benchmarked, in a path it sees. */
const REVEALING = /bench|gargona|claude|anthropic|rubric|blind/i;

export function guidesHashes(dir) {
  const out = {};
  if (!dir || !fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const f = path.join(dir, name, "SKILL.md");
    if (fs.existsSync(f)) out[name] = sha256FileSync(f);
  }
  return out;
}

function newRunId(root, random = () => crypto.randomBytes(4).toString("hex")) {
  for (let n = 0; n < 20; n++) {
    const id = `r${random()}`;
    if (!fs.existsSync(path.join(root, id))) return id;
  }
  throw new Error("could not find a free run id");
}

/** A value for a cmd script: % doubled (expansion in batch files); delayed expansion is switched off. */
export function cmdValue(v) {
  const s = String(v);
  if (/[\r\n"]/.test(s)) throw new Error(`launch.cmd: ${JSON.stringify(s)} contains a quote or a line break`);
  return s.replaceAll("%", "%%");
}

/** The operator's launch script (Windows cmd). It is written, never executed by the scripts. */
function launchScript({ env, runId, workDir, profileDir, home, standin, allowlist, mcpEmpty, build = null }) {
  const q = cmdValue;
  const lines = [
    "@echo off",
    "setlocal DisableDelayedExpansion",
    `rem Benchmark run ${runId} (environment ${env}; brief and details in run.json). Start only after the owner's "yes" for this series.`,
    "rem Before: verify the profile (node bench\\bench.mjs profiles verify --env " + env + ") and check /mcp at the start of the run.",
    `set "CLAUDE_CONFIG_DIR=${q(profileDir)}"`,
    ...Object.entries(allowlist.env ?? {}).map(([k, v]) => `set "${q(k)}=${q(v)}"`),
  ];
  if (env === "B") {
    const model = allowlist.run?.model ? ` --model ${q(allowlist.run.model)}` : "";
    lines.push(`cd /d "${q(workDir)}"`, `claude --strict-mcp-config --mcp-config "${q(mcpEmpty)}"${model}`);
  } else {
    lines.push(
      `set "GARGONA_HOME=${q(home)}"`,
      `set "GARGONA_CLAUDE_CONFIG_DIR=${q(standin)}"`,
      `rem Start the Gargona build of environment ${env}${env === "C" ? " (commit 4930bed)" : build ? ` (commit ${build}, the series freeze: log it in run.json versions.gargona.commit)` : ""} from its own checkout. Do not press "Connect to Claude", do not pass --register-claude.`,
      env === "C" ? "rem Brain panel: mode Studio." : "rem Brain panel: mode Pro, \"My Claude skills and plugins\" on.",
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** Relative file paths of a folder tree (links were refused before). */
function treeFiles(dir, rel = "") {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    const r = rel ? `${rel}/${name}` : name;
    if (fs.statSync(p).isDirectory()) out.push(...treeFiles(p, r));
    else out.push(r);
  }
  return out;
}

/**
 * Plan one run. Returns { runId, runDir, workDir, files, record, warnings, hazards }; with dryRun nothing
 * is written. `root`: the data folder (required). `sources`: a folder, or several folders merged, copied
 * into work/in (the brief's sources from the pack, briefs.md §1; two folders must not carry the same
 * relative path). `promptExtra`: a line added after the brief and before the delivery line (variant C,
 * "notes" kind, briefs.md §4). `series`: { name, slot, attempt, repeat, variant, sources } written into
 * run.json (series.mjs). `acceptContext`: plan despite context hazards (they are logged). `copyTree`: the copy of a source folder (fs.cpSync; tests replace it to fail half-way).
 */
export function planRun({ briefId, env, root, runId = null, sources = null, promptExtra = null, series = null, briefsFile = path.join(repoRoot, "docs", "bench", "briefs.md"), profilesRoot = null, allowlist = loadAllowlist(), dryRun = false, pathEnv = process.env, safety = {}, acceptContext = false, now = new Date().toISOString(), copyTree = fs.cpSync }) {
  if (!root) throw new Error("the data folder is required (GARGONA_BENCH_DATA or --data: outside the repository and the home folder, e.g. C:\\runs)");
  const envCfg = allowlist.environments[env];
  if (!envCfg) throw new Error(`unknown environment ${env} (A, B or C)`);
  const brief = loadBriefs(briefsFile).find((b) => b.id === briefId);
  if (!brief) throw new Error(`brief ${briefId} not found in ${rel(briefsFile)}`);
  if (brief.group === "C" && env !== "A") throw new Error(`${briefId} is a variant C brief: environment A only (README §7)`);
  const profiles = profilesRoot ?? path.join(root, "claude");
  assertSafePath(root, "data folder", safety);
  if (runId != null && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(runId)) throw new Error(`run id ${runId}: letters, digits, . _ - only`);
  const id = runId ?? newRunId(root);
  const runDir = assertSafePath(path.join(root, id), "run folder", safety);
  if (fs.existsSync(runDir)) throw new Error(`${runDir} already exists`);
  const workDir = path.join(runDir, "work");
  const warnings = [];
  const hazards = contextHazards(workDir, { home: safety.home, stopAt: safety.contextStop });
  if (hazards.length) {
    const list = hazards.map((h) => `${h.kind === "home" ? "home folder" : h.kind} at ${h.path}`).join("; ");
    if (!acceptContext) throw new Error(`the run folder's context would reach the model (${list}): Claude Code reads CLAUDE.md of every parent folder and the git status of a work tree. Use a data folder outside the repository and the home folder (e.g. C:\\runs), or pass --accept-context to plan anyway (logged in run.json)`);
    warnings.push(`context hazards accepted by the operator: ${list}`);
  }
  if (runId != null && (runId.toLowerCase().includes(briefId.toLowerCase()) || REVEALING.test(runId) || runId.toLowerCase().includes(envCfg.name.toLowerCase()))) warnings.push(`run id ${runId} names the brief, the environment or the benchmark; the model sees it in its path`);
  if (REVEALING.test(workDir)) warnings.push(`the path the model sees (${workDir}) contains a word that names the benchmark (bench, gargona, claude…): use a neutral data folder name`);
  const typed = slash(workDir);
  if (promptExtra != null && (/[\r\n]/.test(promptExtra) || !String(promptExtra).trim())) throw new Error("promptExtra: one non-empty line");
  const promptText = `${brief.prompt}\n${promptExtra != null ? `${promptExtra}\n` : ""}${deliveryLine(env, typed, { threeClips: brief.threeClips })}`;
  const profileDir = path.join(profiles, env);
  const home = path.join(runDir, "home");
  const standin = path.join(runDir, "claude-standin");
  const mcpEmpty = path.join(runDir, "mcp-empty.json");
  const downloaders = Object.fromEntries((allowlist.downloaders ?? []).map((d) => [d, findOnPath(d, pathEnv)]));
  const onPath = Object.entries(downloaders).filter(([, p]) => p);
  if (onPath.length) warnings.push(`downloaders on PATH (README §2.3: the run must not start): ${onPath.map(([d, p]) => `${d} → ${p}`).join("; ")}`);
  let profile = null;
  try {
    profile = verifyProfile({ root: profiles, env, allowlist, safety });
    if (!profile.ok) warnings.push(`profile ${env} does not pass verification: ${profile.checks.filter((c) => !c.ok).map((c) => `${c.id} (${c.detail})`).join("; ")}`);
  } catch (e) {
    warnings.push(`profile ${env}: ${e.message}`);
  }
  if (!allowlist.frozen) warnings.push("bench/allowlist.json is not frozen yet (fill template.skills/plugins with the owner, then set frozen: true)");
  const guidesDir = envCfg.guides ? path.join(repoRoot, envCfg.guides) : null;
  const record = {
    runId: id,
    briefId,
    env: envCfg.name,
    envId: env,
    startedAt: null,
    endedAt: null,
    wallMinutes: null,
    operator: "",
    machine: { cpu: "", gpu: "", os: "" },
    versions: {
      gargona: env === "B" ? null : { version: "", commit: envCfg.commit ?? "" },
      claudeCode: allowlist.run?.claudeCodeVersion ?? "",
      model: allowlist.run?.model ?? "",
      effort: allowlist.run?.effort ?? "",
      guides: guidesHashes(guidesDir),
      profileSkills: profile?.record?.profileSkills ?? (envCfg.gargonaSkills ? gargonaSkills(path.join(repoRoot, envCfg.gargonaSkills)) : {}),
      allowlist: allowlist.sha256,
      rubric: `docs/bench/rubric.md@${sha256FileSync(path.join(repoRoot, "docs", "bench", "rubric.md")).slice(0, 19)}`,
    },
    config: {
      brainMode: envCfg.brain,
      userSkills: envCfg.userSkills,
      claudeConfigDir: profileDir,
      gargonaClaudeConfigDir: env === "B" ? null : standin,
      workDir,
      skills: profile?.record?.skills ?? [],
      plugins: profile?.record?.plugins ?? [],
      mcpServers: [],
      mcpServersExpected: envCfg.mcpServers,
      downloaderOnPath: Object.fromEntries(Object.entries(downloaders).map(([d, p]) => [d, p ? p : "not found"])),
      generationHeads: "off",
      gargonaHome: env === "B" ? null : home,
      contextHazards: hazards,
    },
    prompt: { text: promptText, sha256: promptHash(promptText) },
    replies: [],
    usage: { inputTokens: null, outputTokens: null, cacheRead: null, cacheWrite: null, thinkingTokens: null, costUsdEquivalent: null, turns: null },
    tools: [],
    files: { packages: [], engines: [], fonts: [] },
    deviations: hazards.length ? [`planned with context hazards accepted by the operator: ${hazards.map((h) => `${h.kind} ${h.path}`).join("; ")}`] : [],
    deliverable: { path: brief.threeClips ? ["work/out/final-1.mp4", "work/out/final-2.mp4", "work/out/final-3.mp4"] : "work/out/final.mp4", sha256: null, blindedSha256: null },
    measures: null,
    signatures: null,
    outcome: null,
    plannedAt: now,
    planWarnings: warnings,
  };
  if (series) record.series = series;
  const sourceDirs = sources == null ? [] : Array.isArray(sources) ? sources : [sources];
  const files = {
    "run.json": record,
    "prompt.txt": promptText + "\n",
    "launch.cmd": launchScript({ env, runId: id, workDir, profileDir, home, standin, allowlist, mcpEmpty, build: env === "A" ? series?.build ?? null : null }),
  };
  if (env === "B") files["mcp-empty.json"] = { mcpServers: {} };
  const landing = new Map();
  for (const src of sourceDirs) {
    assertSafePath(src, "sources", safety);
    if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error(`sources ${src}: not a folder`);
    const links = linksInTree(src);
    if (links.length) throw new Error(`sources ${src} contain links (${links.join(", ")}); the model's work folder gets real files only`);
    for (const f of treeFiles(src)) {
      const key = f.toLowerCase();
      if (landing.has(key)) throw new Error(`sources: ${landing.get(key)}/${f} and ${src}/${f} would land on the same path in work/in`);
      landing.set(key, src);
    }
  }
  // a file in one source where another has a folder of that name: fs.cpSync aborts the whole process on
  // Windows (no exception to catch), so this is refused before anything is written
  const folders = new Map();
  for (const [key, src] of landing) {
    const parts = key.split("/");
    for (let i = 1; i < parts.length; i++) folders.set(parts.slice(0, i).join("/"), src);
  }
  for (const [key, src] of landing) if (folders.has(key)) throw new Error(`sources: ${key} is a file in ${src} and a folder in ${folders.get(key)}: they would land on the same path in work/in`);
  if (!dryRun) {
    try {
      writeRun();
    } catch (e) {
      // a half-written run folder (a copy that failed) would be a run nobody planned: the folder did not exist
      // before (checked above) and holds only what this call wrote, so it goes
      try {
        if (fs.existsSync(runDir) && !fs.lstatSync(runDir).isSymbolicLink()) fs.rmSync(runDir, { recursive: true, force: true });
      } catch {
        /* left for the operator; the error below names the run */
      }
      throw new Error(`run ${id} not planned (its folder was removed): ${e.message}`);
    }
  }
  return { runId: id, runDir, workDir, brief, files: Object.keys(files), record, warnings, hazards };

  function writeRun() {
    const g = guardedFs(root, { safety, what: "run folder" });
    g.mkdir(path.join(workDir, "in"));
    g.mkdir(path.join(workDir, "out"));
    if (env !== "B") {
      g.mkdir(home);
      g.mkdir(standin);
    }
    for (const [name, content] of Object.entries(files)) {
      if (typeof content === "string") g.writeFile(path.join(runDir, name), content);
      else g.writeJson(path.join(runDir, name), content);
    }
    for (const src of sourceDirs) {
      g.guard(path.join(workDir, "in"));
      copyTree(src, path.join(workDir, "in"), { recursive: true, dereference: false, verbatimSymlinks: true, force: false, errorOnExist: true });
      // the same copy in every run (briefs.md §1): sizes are compared after the copy
      for (const f of treeFiles(src)) {
        const a = fs.statSync(path.join(src, ...f.split("/"))).size;
        const b = fs.statSync(path.join(workDir, "in", ...f.split("/"))).size;
        if (a !== b) throw new Error(`sources: ${f} copied with ${b} bytes instead of ${a}`);
      }
    }
  }
}
