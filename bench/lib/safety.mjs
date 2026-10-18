// Path guards of the benchmark scripts. The scripts build Claude profiles from a template in the
// repository; they never read, copy or write the owner's own Claude or Gargona configuration:
// ~/.claude, ~/.claude.json, ~/.gargona, Claude Desktop (%APPDATA%\Claude, the MSIX package folders)
// and whatever CLAUDE_CONFIG_DIR points at in the calling shell.
//
//   - assertSafePath: by name before the file system is touched, then once more through the links of
//     the nearest existing ancestor;
//   - assertNoLinksBelow / guardedFs: under a root the scripts own (the profiles, a run folder) every
//     write, copy and delete first checks each existing path component below that root with lstat — a
//     symbolic link or a junction anywhere below the root refuses the operation, so nothing is ever
//     written or deleted through a link — and that the real path is the root's real path plus the same
//     relative path;
//   - contextHazards: what Claude Code would pick up from the folders above a run (a git work tree,
//     CLAUDE.md files, .claude folders, the home folder).
//
// The one exception is `snapshot` (README §3 p. 1): it hashes the files the operator names, which are the
// owner's files by design; it only reads them and never copies or changes them (snapshot.mjs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const win = process.platform === "win32";
/** Resolved path in a comparable form (lower case on Windows, where paths are case-insensitive). */
export const norm = (p) => {
  const r = path.resolve(p);
  return win ? r.toLowerCase() : r;
};
/** True when `p` is `root` or inside it (case-insensitive on Windows). */
export const inside = (p, root) => {
  const a = norm(p);
  const b = norm(root);
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};

/** Roots the benchmark must never touch. `home` and `env` are injectable for tests. */
export function protectedRoots({ home = os.homedir(), env = process.env } = {}) {
  const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const roots = [
    { path: path.join(home, ".claude"), why: "the owner's Claude Code profile" },
    { path: path.join(home, ".claude.json"), why: "the owner's Claude Code config" },
    { path: path.join(home, ".gargona"), why: "the owner's Gargona data" },
    { path: path.join(roaming, "Claude"), why: "the owner's Claude Desktop config" },
    { path: path.join(local, "AnthropicClaude"), why: "the owner's Claude Desktop install" },
    { path: path.join(home, "Library", "Application Support", "Claude"), why: "Claude Desktop (macOS)" },
    { path: path.join(home, ".config", "Claude"), why: "Claude Desktop (Linux)" },
  ];
  const active = env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim();
  if (active) roots.push({ path: path.resolve(active), why: "CLAUDE_CONFIG_DIR of the calling shell (may be the owner's profile)" });
  return { roots, home: path.resolve(home), packages: path.join(local, "Packages") };
}

/** Real path of the nearest existing ancestor of `p`, plus the part that does not exist yet. */
function realOfNearest(p) {
  let cur = path.resolve(p);
  while (!fs.existsSync(cur)) {
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    cur = up;
  }
  return path.join(fs.realpathSync.native(cur), path.relative(cur, path.resolve(p)));
}

/**
 * Throws when `p` is (or is inside) a protected root, is the home folder itself or a drive root, or is
 * a Claude MSIX package folder. Then follows junctions and symlinks of the nearest existing ancestor
 * and checks again, so a link inside the bench folder cannot lead into a protected one.
 */
export function assertSafePath(p, what = "path", opts = {}) {
  const { roots, home, packages } = protectedRoots(opts);
  const check = (candidate) => {
    const r = path.resolve(candidate);
    if (norm(r) === norm(home)) throw new Error(`${what}: refusing the home folder itself (${r})`);
    if (norm(r) === norm(path.parse(r).root)) throw new Error(`${what}: refusing a drive root (${r})`);
    for (const root of roots) if (inside(r, root.path)) throw new Error(`${what}: ${r} is ${root.why}; the benchmark never touches it`);
    if (inside(r, packages) && /^claude_/i.test(path.relative(packages, r).split(path.sep)[0] ?? "")) throw new Error(`${what}: ${r} is a Claude Desktop package folder`);
  };
  check(p);
  const real = realOfNearest(p);
  if (norm(real) !== norm(p)) check(real);
  return path.resolve(p);
}

/**
 * Throws when `target` is outside `root`, or when any existing path component strictly below `root`
 * (the target itself included) is a symbolic link or a junction (lstat), or when the real path of the
 * nearest existing component is not the root's real path plus the same relative path (other reparse
 * points). Returns the resolved target.
 */
export function assertNoLinksBelow(root, target, what = "path") {
  const r = path.resolve(root);
  const t = path.resolve(target);
  if (!inside(t, r)) throw new Error(`${what}: ${t} is outside ${r}`);
  const rel = path.relative(r, t);
  let cur = r;
  let last = fs.existsSync(r) ? r : null;
  for (const part of rel ? rel.split(path.sep) : []) {
    cur = path.join(cur, part);
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch (e) {
      if (e.code === "ENOENT") break;
      throw e;
    }
    if (st.isSymbolicLink()) throw new Error(`${what}: ${cur} is a link (symbolic link or junction); the benchmark never reads, writes or deletes through links — remove it by hand`);
    last = cur;
  }
  if (last) {
    const want = path.join(fs.realpathSync.native(r), path.relative(r, last));
    const have = fs.realpathSync.native(last);
    if (norm(want) !== norm(have)) throw new Error(`${what}: ${last} resolves to ${have}, not ${want} (a link or reparse point below ${r})`);
  }
  return t;
}

/** Entries of a folder with their lstat type: "dir", "file", "link" or "other" (never followed). */
export function lentries(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().map((name) => {
    const st = fs.lstatSync(path.join(dir, name));
    return { name, type: st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other" };
  });
}

/** Every link (or non-file, non-folder entry) in a tree, without following any link. */
export function linksInTree(dir) {
  const found = [];
  const walk = (d) => {
    for (const e of lentries(d)) {
      const p = path.join(d, e.name);
      if (e.type === "link" || e.type === "other") found.push(p);
      else if (e.type === "dir") walk(p);
    }
  };
  const st = fs.existsSync(dir) ? fs.lstatSync(dir) : null;
  if (st?.isSymbolicLink()) return [dir];
  if (st?.isDirectory()) walk(dir);
  return found;
}

/**
 * File operations confined to `root`: each one passes assertSafePath (protected roots, by name and real
 * path) and assertNoLinksBelow(root) first. Files are never overwritten in place: an existing file is
 * unlinked and a new one created exclusively, so a hard link into someone else's file is not written
 * through. A tree is deleted only after a full lstat pass found no link in it.
 */
export function guardedFs(root, { safety = {}, what = "path" } = {}) {
  const R = assertSafePath(root, what, safety);
  const guard = (p, w = what) => {
    assertSafePath(p, w, safety);
    return assertNoLinksBelow(R, p, w);
  };
  const dropFile = (p) => {
    if (!fs.existsSync(p) && !isLink(p)) return;
    const st = fs.lstatSync(p);
    if (!st.isFile()) throw new Error(`${what}: ${p} exists and is not a regular file`);
    fs.unlinkSync(p);
  };
  return {
    root: R,
    guard,
    mkdir(p) {
      guard(p);
      fs.mkdirSync(p, { recursive: true });
      return guard(p);
    },
    writeFile(p, data) {
      guard(p);
      dropFile(p);
      fs.writeFileSync(p, data, { flag: "wx" });
    },
    writeJson(p, value) {
      this.mkdir(path.dirname(p));
      this.writeFile(p, JSON.stringify(value, null, 2) + "\n");
    },
    copyFile(src, dst) {
      guard(dst);
      dropFile(dst);
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    },
    removeTree(p) {
      guard(p);
      if (!fs.existsSync(p)) return;
      const links = linksInTree(p);
      if (links.length) throw new Error(`${what}: refusing to delete ${p}: it contains links (${links.join(", ")}); remove them by hand`);
      const rm = (d) => {
        for (const e of lentries(d)) {
          const q = path.join(d, e.name);
          if (e.type === "dir") rm(q);
          else fs.unlinkSync(q);
        }
        fs.rmdirSync(d);
      };
      if (fs.lstatSync(p).isDirectory()) rm(p);
      else fs.unlinkSync(p);
    },
  };
}

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** What Claude Code would load from the folders above a run: CLAUDE.md files of every parent, and the
 * git status of a work tree. */
export const CONTEXT_MARKERS = [".git", "CLAUDE.md", "CLAUDE.local.md", ".claude"];

/**
 * Hazards of a folder's context, from the folder up to the drive root: `.git`, `CLAUDE.md`,
 * `CLAUDE.local.md` or `.claude` in any of them, and the home folder as an ancestor (its CLAUDE.md files
 * and the owner's ~/.claude are never inspected — being under the home folder is the hazard). `stopAt`
 * (tests) ends the walk before that folder. Returns [{ kind, path }].
 */
export function contextHazards(dir, { home = os.homedir(), stopAt = null, markers = CONTEXT_MARKERS, homeIsHazard = true } = {}) {
  const homes = [...new Set([home, os.homedir()].map((h) => norm(h)))];
  const hazards = [];
  let cur = path.resolve(dir);
  for (;;) {
    if (stopAt && norm(cur) === norm(stopAt)) break;
    if (homes.includes(norm(cur))) {
      if (homeIsHazard) hazards.push({ kind: "home", path: cur });
    } else {
      for (const m of markers) if (fs.existsSync(path.join(cur, m)) || isLink(path.join(cur, m))) hazards.push({ kind: m, path: path.join(cur, m) });
    }
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return hazards;
}

/** Look a program up on PATH without running it (README §2.3: no downloader on the run's PATH). */
export function findOnPath(name, env = process.env) {
  const dirs = (env.PATH || env.Path || "").split(path.delimiter).filter(Boolean);
  const exts = win ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").map((e) => e.toLowerCase()).concat([""]) : [""];
  for (const d of dirs) {
    for (const e of exts) {
      const f = path.join(d, name + e);
      try {
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}
