// Claude profiles of the benchmark environments (README §2.1): one CLAUDE_CONFIG_DIR per environment,
// built from the template in the repository (bench/profiles/base) plus, optionally, the owner's overlay
// with the skills he chose (<profiles>/template/skills, made by hand, never by a script).
//
// The profiles live in the benchmark data folder (GARGONA_BENCH_DATA, outside the repository: after
// /login they hold the owner's login), never in the git work tree.
//
// What the scripts never do: read, copy or hash anything in ~/.claude, ~/.claude.json, ~/.gargona or the
// Claude Desktop folders (assertSafePath refuses them by name and by real path); read, write or delete
// through a symbolic link or a junction (every path component below the profiles root is checked with
// lstat first — guardedFs); copy credentials (/login is done by the owner inside each profile); copy
// plugins (installed anew per profile with /plugin, README §2.1).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNoLinksBelow, assertSafePath, contextHazards, guardedFs, lentries, linksInTree } from "./safety.mjs";
import { readJson, sha256FileSync } from "./files.mjs";

export const benchDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = path.resolve(benchDir, "..");
export const ENV_IDS = ["A", "B", "C"];
const MANIFEST = "bench-profile.json";
/** settings.json keys a profile may have unless the allowlist says otherwise (allowlist.settings.allowedKeys). */
export const DEFAULT_SETTINGS_KEYS = ["$schema", "env", "enabledPlugins", "enableAllProjectMcpServers"];
/** Entries Claude Code would load from a profile that `prepare` never creates (README §2.1). */
export const PROFILE_EXTRAS = ["CLAUDE.md", "CLAUDE.local.md", "agents", "commands", "output-styles", "rules", "settings.local.json"];

/** Glob with * only, case-insensitive (names of skills, plugins, MCP servers). */
export function globMatch(pattern, name) {
  const re = new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
  return re.test(name);
}
export const denied = (patterns, name) => (patterns ?? []).some((p) => globMatch(p, name));

export function loadAllowlist(file = path.join(benchDir, "allowlist.json")) {
  const a = readJson(file);
  if (a.schema !== "gargona.bench-allowlist/1") throw new Error(`${file}: not a gargona.bench-allowlist/1 file`);
  for (const id of ENV_IDS) if (!a.environments?.[id]) throw new Error(`${file}: environment ${id} is missing`);
  return { ...a, file, sha256: sha256FileSync(file) };
}

/**
 * Skill folders of a skills directory, read without following links: { dirs, links, files }. The
 * directory itself must not be reached through a link below `root`.
 */
function skillEntries(root, skillsDir, what) {
  assertNoLinksBelow(root, skillsDir, what);
  const es = lentries(skillsDir);
  return {
    dirs: es.filter((e) => e.type === "dir").map((e) => e.name),
    links: es.filter((e) => e.type === "link" || e.type === "other").map((e) => e.name),
    files: es.filter((e) => e.type === "file").map((e) => e.name),
  };
}

/** Gargona guides of the build under test: skills/<name>/SKILL.md → sha256 (links are refused). */
export function gargonaSkills(skillsSrc) {
  const out = {};
  if (!fs.existsSync(skillsSrc)) return out;
  const { dirs, links } = skillEntries(skillsSrc, skillsSrc, "build skills");
  const bad = links.filter((n) => n.startsWith("gargona-"));
  if (bad.length) throw new Error(`build skills ${skillsSrc}: ${bad.join(", ")} are links; guides are copied byte for byte from real files only`);
  for (const name of dirs) {
    const f = path.join(skillsSrc, name, "SKILL.md");
    if (name.startsWith("gargona-") && fs.existsSync(f) && fs.lstatSync(f).isFile()) out[name] = sha256FileSync(f);
  }
  return out;
}

/** Copy a source tree into the profile with guarded writes; a link anywhere in the source refuses it. */
function copyTree(from, to, g, dryRun) {
  const links = linksInTree(from);
  if (links.length) throw new Error(`${from}: links are not copied into a profile (${links.join(", ")})`);
  if (!dryRun) g.mkdir(to);
  for (const e of lentries(from)) {
    const s = path.join(from, e.name);
    const d = path.join(to, e.name);
    if (e.type === "dir") copyTree(s, d, g, dryRun);
    else if (e.type === "file" && !dryRun) g.copyFile(s, d);
  }
}

/**
 * Create or update the three profiles under `root` (the data folder's claude/).
 *  - new profile: settings.json from the base template; skills from the overlay (A, B: user skills on);
 *    in A also skills/gargona-* of the build (`skillsSrc`, byte for byte);
 *  - existing profile: settings.json is kept (plugins the owner installed live there); only the skills
 *    are synchronised (gargona-* replaced in A, removed elsewhere; overlay skills added).
 * Refuses: a root inside a git work tree; links anywhere below the root (nothing is deleted or written
 * through them) or in the overlay; overlay skills that are Gargona guides, on the deny list, or — once the
 * allowlist is frozen — not in allowlist.template.skills. Returns the list of actions; with dryRun nothing
 * is written.
 */
export function prepareProfiles({ root, base = path.join(benchDir, "profiles", "base"), overlay = null, skillsSrc = path.join(repoRoot, "skills"), allowlist = loadAllowlist(), dryRun = false, now = new Date().toISOString(), safety = {} } = {}) {
  if (!root) throw new Error("profiles root is required (the data folder's claude/, outside the repository)");
  const g = guardedFs(root, { safety, what: "profiles" });
  const git = contextHazards(root, { home: safety.home, stopAt: safety.contextStop, markers: [".git"], homeIsHazard: false });
  if (git.length) throw new Error(`profiles root ${g.root} is inside a git work tree (${git.map((h) => h.path).join(", ")}): after /login the profiles hold the owner's login — keep them in the data folder outside any repository`);
  assertSafePath(base, "base template", safety);
  const overlayDir = overlay ?? path.join(root, "template");
  assertSafePath(overlayDir, "overlay template", safety);
  if (!overlay) assertNoLinksBelow(root, overlayDir, "overlay template");
  const overlaySkillsDir = path.join(overlayDir, "skills");
  const ov = skillEntries(overlayDir, overlaySkillsDir, "overlay skills");
  if (ov.links.length) throw new Error(`overlay ${overlaySkillsDir}: ${ov.links.join(", ")} are links; put real copies of the skills there (README §2.1)`);
  const overlaySkills = ov.dirs;
  for (const s of overlaySkills) if (s.startsWith("gargona-")) throw new Error(`overlay ${overlaySkillsDir} must not contain ${s}: Gargona's own guides come from the build (README §2.1)`);
  const deniedHere = overlaySkills.filter((s) => denied(allowlist.deny?.skills, s));
  if (deniedHere.length) throw new Error(`overlay ${overlaySkillsDir}: ${deniedHere.join(", ")} are on the deny list of bench/allowlist.json (README §2.2)`);
  const allowed = allowlist.template?.skills ?? [];
  const notListed = overlaySkills.filter((s) => !allowed.includes(s));
  const actions = [];
  if (notListed.length && allowlist.frozen) throw new Error(`overlay ${overlaySkillsDir}: ${notListed.join(", ")} are not in allowlist.template.skills (the allowlist is frozen)`);
  if (notListed.length) actions.push(`warning: ${notListed.join(", ")} not in allowlist.template.skills yet — verify fails until the owner lists them`);
  for (const s of overlaySkills) {
    const links = linksInTree(path.join(overlaySkillsDir, s));
    if (links.length) throw new Error(`overlay skill ${s} contains links (${links.join(", ")}); put real files there`);
  }
  if (ov.files.length) actions.push(`note: files in ${overlaySkillsDir} are not skills and are not copied (${ov.files.join(", ")})`);
  const gargona = gargonaSkills(skillsSrc);
  const profiles = {};
  for (const id of ENV_IDS) {
    const env = allowlist.environments[id];
    const dir = g.guard(path.join(root, id), `profile ${id}`);
    const fresh = !fs.existsSync(dir);
    const skillsDir = path.join(dir, "skills");
    g.guard(skillsDir, `profile ${id} skills`);
    if (!dryRun) g.mkdir(skillsDir);
    if (fresh || !fs.existsSync(path.join(dir, "settings.json"))) {
      actions.push(`${id}: settings.json from ${path.relative(repoRoot, base)}`);
      if (!dryRun) g.copyFile(path.join(base, "settings.json"), path.join(dir, "settings.json"));
    }
    const here = skillEntries(root, skillsDir, `profile ${id} skills`);
    if (here.links.length) throw new Error(`profile ${id}: skills/${here.links.join(", skills/")} are links; nothing is deleted or written through a link — remove them by hand, then run prepare again`);
    for (const s of here.files) {
      actions.push(`${id}: remove skills/${s} (not a skill folder)`);
      if (!dryRun) g.removeTree(path.join(skillsDir, s));
    }
    for (const s of here.dirs) {
      const keep = env.userSkills ? overlaySkills.includes(s) : false;
      if (s.startsWith("gargona-") || !keep) {
        actions.push(`${id}: remove skills/${s}`);
        if (!dryRun) g.removeTree(path.join(skillsDir, s));
      }
    }
    if (env.userSkills) {
      for (const s of overlaySkills) {
        actions.push(`${id}: skills/${s} from the overlay`);
        if (!dryRun) g.removeTree(path.join(skillsDir, s));
        copyTree(path.join(overlaySkillsDir, s), path.join(skillsDir, s), g, dryRun);
      }
    }
    if (env.gargonaSkills) {
      for (const s of Object.keys(gargona)) {
        actions.push(`${id}: skills/${s} from ${path.relative(repoRoot, skillsSrc)} (${gargona[s].slice(0, 19)}…)`);
        if (!dryRun) g.removeTree(path.join(skillsDir, s));
        copyTree(path.join(skillsSrc, s), path.join(skillsDir, s), g, dryRun);
      }
    }
    const manifest = {
      schema: "gargona.bench-profile/1",
      env: id,
      name: env.name,
      updatedAt: now,
      base: path.relative(repoRoot, base).replaceAll("\\", "/"),
      overlaySkills: env.userSkills ? overlaySkills : [],
      gargonaSkills: env.gargonaSkills ? gargona : {},
      allowlist: allowlist.sha256,
      login: "done by the owner in this profile (claude → /login); no script copies credentials",
    };
    if (!dryRun) g.writeJson(path.join(dir, MANIFEST), manifest);
    profiles[id] = { dir, fresh, manifest };
  }
  return { actions, profiles };
}

/** Enabled plugins of a profile (settings.json enabledPlugins: { "name@marketplace": true }). */
function enabledPlugins(settings) {
  return Object.entries(settings?.enabledPlugins ?? {}).filter(([, v]) => v).map(([k]) => k).sort();
}

/** MCP servers configured in a profile's own .claude.json (user and project scope). */
function profileMcpServers(file) {
  const j = readJson(file);
  const names = Object.keys(j.mcpServers ?? {});
  for (const [proj, v] of Object.entries(j.projects ?? {})) for (const n of Object.keys(v?.mcpServers ?? {})) names.push(`${n} (project ${proj})`);
  return names.sort();
}

/**
 * Check one profile before a run (README §2.1, last item). Reads only the profile folder and the
 * build's skills, never through a link. Returns { ok, checks, record } — record goes into run.json
 * (versions.profileSkills, config.skills, config.plugins).
 */
export function verifyProfile({ root, env: id, allowlist = loadAllowlist(), skillsSrc = path.join(repoRoot, "skills"), buildSkills = null, safety = {} }) {
  if (!root) throw new Error("profiles root is required (the data folder's claude/)");
  const env = allowlist.environments[id];
  if (!env) throw new Error(`unknown environment ${id}`);
  const dir = assertSafePath(path.join(root, id), `profile ${id}`, safety);
  const checks = [];
  const check = (cid, ok, detail) => checks.push({ id: cid, ok: Boolean(ok), detail });
  try {
    assertNoLinksBelow(root, path.join(dir, "skills"), `profile ${id}`);
  } catch (e) {
    check("no-links", false, e.message);
    return { ok: false, checks, record: null };
  }
  if (!fs.existsSync(dir)) {
    check("exists", false, `${dir} does not exist: run "node bench/bench.mjs profiles prepare"`);
    return { ok: false, checks, record: null };
  }
  const top = lentries(dir);
  const extras = top.filter((e) => PROFILE_EXTRAS.some((x) => x.toLowerCase() === e.name.toLowerCase())).map((e) => e.name);
  check("no-profile-extras", extras.length === 0, extras.length ? `found ${extras.join(", ")}: Claude Code would load them (README §2.1: no CLAUDE.md, no own agents, commands, output styles or rules)` : "none");
  const linkedTop = top.filter((e) => e.type === "link" || e.type === "other").map((e) => e.name);
  check("no-links", linkedTop.length === 0, linkedTop.length ? `links in the profile: ${linkedTop.join(", ")}` : "none");
  const skillsDir = path.join(dir, "skills");
  const es = lentries(skillsDir);
  const badEntries = es.filter((e) => e.type !== "dir").map((e) => `${e.name} (${e.type})`);
  const nestedLinks = es.filter((e) => e.type === "dir").flatMap((e) => linksInTree(path.join(skillsDir, e.name)).map((p) => path.relative(skillsDir, p)));
  check("skills-entries", badEntries.length === 0 && nestedLinks.length === 0, badEntries.length || nestedLinks.length ? `every entry of skills/ must be a real folder without links: ${[...badEntries, ...nestedLinks.map((p) => `${p} (link)`)].join(", ")}` : "real folders only");
  const skills = es.filter((e) => e.type === "dir").map((e) => e.name);
  const allNames = es.map((e) => e.name);
  const gargonaHere = allNames.filter((s) => s.startsWith("gargona-"));
  const userHere = allNames.filter((s) => !s.startsWith("gargona-"));
  const expectedGargona = env.gargonaSkills ? (buildSkills ?? gargonaSkills(skillsSrc)) : {};
  const skillFile = (s) => {
    const f = path.join(skillsDir, s, "SKILL.md");
    return skills.includes(s) && fs.existsSync(f) && fs.lstatSync(f).isFile() ? sha256FileSync(f) : null;
  };
  const profileSkills = Object.fromEntries(gargonaHere.map((s) => [s, skillFile(s)]));
  if (env.gargonaSkills) {
    const want = Object.keys(expectedGargona).sort();
    check("gargona-skills-set", JSON.stringify(gargonaHere) === JSON.stringify(want), `profile has [${gargonaHere.join(", ")}], build has [${want.join(", ")}]`);
    for (const s of want) check(`gargona-skill-hash:${s}`, profileSkills[s] === expectedGargona[s], `${s}/SKILL.md ${profileSkills[s] ?? "missing"} vs build ${expectedGargona[s]}`);
  } else check("no-gargona-skills", gargonaHere.length === 0, gargonaHere.length ? `found ${gargonaHere.join(", ")}` : "none");
  const allowedUser = env.userSkills ? (allowlist.template?.skills ?? []) : [];
  check("user-skills", JSON.stringify(userHere) === JSON.stringify([...allowedUser].sort()), `profile has [${userHere.join(", ")}], allowlist has [${allowedUser.join(", ")}]`);
  const deniedSkills = userHere.filter((s) => denied(allowlist.deny?.skills, s));
  check("no-denied-skills", deniedSkills.length === 0, deniedSkills.length ? `denied: ${deniedSkills.join(", ")}` : "none");
  const settingsFile = path.join(dir, "settings.json");
  const settingsType = top.find((e) => e.name === "settings.json")?.type;
  const settings = settingsType === "file" ? readJson(settingsFile) : null;
  check("settings", settings != null, settings ? "settings.json present" : settingsType ? `settings.json is a ${settingsType}, not a file` : "settings.json missing");
  const allowedKeys = allowlist.settings?.allowedKeys ?? DEFAULT_SETTINGS_KEYS;
  const extraKeys = Object.keys(settings ?? {}).filter((k) => !allowedKeys.includes(k));
  check("settings-keys", extraKeys.length === 0, extraKeys.length ? `settings.json keys outside the allowlist (${allowedKeys.join(", ")}): ${extraKeys.join(", ")}` : `[${Object.keys(settings ?? {}).join(", ")}]`);
  const extraEnv = Object.keys(settings?.env ?? {}).filter((k) => !Object.hasOwn(allowlist.env ?? {}, k));
  check("settings-env", extraEnv.length === 0, extraEnv.length ? `settings.json env variables outside the allowlist: ${extraEnv.join(", ")}` : "only the allowlisted variables");
  const plugins = enabledPlugins(settings);
  const allowedPlugins = env.userSkills ? (allowlist.template?.plugins ?? []) : [];
  const extraPlugins = plugins.filter((p) => !allowedPlugins.includes(p));
  check("plugins", extraPlugins.length === 0, extraPlugins.length ? `not in the allowlist: ${extraPlugins.join(", ")}` : `[${plugins.join(", ")}]`);
  const deniedPlugins = plugins.filter((p) => denied(allowlist.deny?.plugins, p.split("@")[0]));
  check("no-denied-plugins", deniedPlugins.length === 0, deniedPlugins.length ? `denied: ${deniedPlugins.join(", ")}` : "none");
  const hooks = settings?.hooks && Object.keys(settings.hooks).length;
  check("no-hooks", !hooks || allowlist.template?.hooksAllowed, hooks ? `settings.json has hooks: ${Object.keys(settings.hooks).join(", ")}` : "none");
  check("no-owner-permissions", !settings?.permissions, settings?.permissions ? "settings.json has a permissions block (README §2.1: none)" : "none");
  for (const [k, v] of Object.entries(allowlist.env ?? {})) check(`env:${k}`, settings?.env?.[k] === v, `settings.json env ${k}=${settings?.env?.[k] ?? "(unset)"}, want ${v}`);
  const cjType = top.find((e) => e.name === ".claude.json")?.type;
  const mcp = cjType === "file" ? profileMcpServers(path.join(dir, ".claude.json")) : [];
  check("no-profile-mcp-servers", mcp.length === 0 && (!cjType || cjType === "file"), mcp.length ? `the profile's .claude.json has ${mcp.join(", ")}: MCP servers come only from the run (B: none; A/C: gargona from the app)` : cjType && cjType !== "file" ? `.claude.json is a ${cjType}` : "none");
  const ok = checks.every((c) => c.ok);
  return { ok, checks, record: { claudeConfigDir: dir, skills, plugins, profileSkills, allowlist: allowlist.sha256 } };
}
