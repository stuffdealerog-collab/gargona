// Series check of README §3 p. 1: SHA-256 of files before the first and after the last run of a series
// must match. The operator names the files explicitly (there are no default paths); the files are only
// hashed, never copied or changed.
//
// This is the one place where the benchmark reads the owner's own files (~/.claude.json, the Claude
// Desktop config, ~/.claude/skills/gargona-*/SKILL.md) — by design, and therefore it does not go through
// assertSafePath. It is the OPERATOR's tool: agents never run it on the owner's files (tests hash files in
// a temp folder only). Links and folders are not followed: such an entry is recorded as null.
import fs from "node:fs";
import path from "node:path";
import { sha256FileSync } from "./files.mjs";

export function snapshot(files, now = new Date().toISOString()) {
  return {
    schema: "gargona.bench-snapshot/1",
    takenAt: now,
    files: Object.fromEntries(files.map((f) => {
      const p = path.resolve(f);
      let st = null;
      try {
        st = fs.lstatSync(p);
      } catch {
        /* absent: null */
      }
      return [p, st?.isFile() ? sha256FileSync(p) : null];
    })),
  };
}

export function compareSnapshots(before, after) {
  const keys = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].sort();
  const changed = keys.filter((k) => before.files[k] !== after.files[k]).map((k) => ({ file: k, before: before.files[k] ?? "(not listed)", after: after.files[k] ?? "(not listed)" }));
  return { same: changed.length === 0, changed };
}
