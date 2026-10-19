// Where a Спира keeps its journal and its cache (note 15 §9.1, §9.2, §16.4).
//
// Journal: one JSON line per event in <dir>/<runId>.jsonl, written and fsynced before the executor goes
// on, so after a crash it holds every finished instance and every paid call that went out. A torn last
// line (the crash came mid-write) is dropped on reading and cut off the file before the next line is
// written (a whole JSON line that only lost its line break gets it back), so a torn line never ends up in
// the middle; a damaged line anywhere else makes the run unreadable rather than half-read.
//
// Lock: <dir>/<runId>.lock (created exclusively, with the pid) while a runner executes the run, so two
// processes over the same folder never run one run twice. A lock whose process is gone, or that saw no
// journal line for STALE_LOCK_MS, is stale and taken over.
//
// Cache: one file per key in <dir>/<key>.json (written to a temp file and renamed, never half-written).
// Keys are made of content ids (executor.ts cacheKeyOf), so a file renamed or moved still hits, and a file
// changed in place misses.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { RESERVED_DEVICE } from "./kit";
import type { Item } from "./types";

export interface JournalEntry {
  ev: string;
  t: number;
  [k: string]: unknown;
}

export interface SpiraJournal {
  append(runId: string, e: JournalEntry): Promise<void>;
  /** null: no such run. */
  read(runId: string): Promise<JournalEntry[] | null>;
  /** Hold the run for this runner: the release, or null when another live process holds it. */
  lock?(runId: string): Promise<(() => Promise<void>) | null>;
}

/** A lock that saw no journal line this long is stale even when its pid is alive (a pid reused after a crash). */
export const STALE_LOCK_MS = 12 * 3600_000;

export interface SpiraCacheEntry {
  key: string;
  type: string;
  outputs: Record<string, Item[]>;
  /** What the result cost when it was made (a hit costs nothing). */
  credits: number;
  createdAt: number;
  model?: string;
  modelVersion?: string;
  provider?: string;
}

export interface SpiraCache {
  get(key: string): Promise<SpiraCacheEntry | undefined>;
  put(e: SpiraCacheEntry): Promise<void>;
  drop(key: string): Promise<void>;
}

const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CACHE_KEY = /^sc1-[a-f0-9]{64}$/;

function parseLines(text: string): JournalEntry[] {
  const lines = text.split("\n");
  const out: JournalEntry[] = [];
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    try {
      const e = JSON.parse(l);
      if (e && typeof e === "object" && typeof e.ev === "string") out.push(e);
    } catch (err) {
      // only the last line may be torn by a crash mid-write
      if (lines.slice(i + 1).some((x) => x.trim())) throw new Error(`the Spira journal is damaged at line ${i + 1}`);
    }
  });
  return out;
}

/**
 * A crash mid-write left the file without its final line break: cut the torn line off (back to the last
 * whole line), or, when the tail is a whole entry that only lost its break, give the break back. Opened
 * read-write without append: Windows does not truncate through an append handle.
 */
function repairTail(f: string): void {
  let fd: number;
  try {
    fd = fs.openSync(f, "r+");
  } catch (e: any) {
    if (e?.code === "ENOENT") return;
    throw e;
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (!size) return;
    const one = Buffer.alloc(1);
    fs.readSync(fd, one, 0, 1, size - 1);
    if (one[0] === 0x0a) return;
    const chunk = Buffer.alloc(64 * 1024);
    let cut = 0;
    for (let end = size; end > 0; ) {
      const start = Math.max(0, end - chunk.length);
      const n = fs.readSync(fd, chunk, 0, end - start, start);
      const i = chunk.subarray(0, n).lastIndexOf(0x0a);
      if (i >= 0) {
        cut = start + i + 1;
        break;
      }
      end = start;
    }
    const tail = Buffer.alloc(size - cut);
    fs.readSync(fd, tail, 0, tail.length, cut);
    let whole = false;
    try {
      const e = JSON.parse(tail.toString("utf8"));
      whole = !!e && typeof e === "object" && typeof e.ev === "string";
    } catch {}
    if (whole) fs.writeSync(fd, "\n", size);
    else fs.ftruncateSync(fd, cut);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === "EPERM";
  }
};

export function fileJournal(dir: string): SpiraJournal {
  const checked = (runId: string) => {
    if (!RUN_ID.test(runId) || RESERVED_DEVICE.test(runId)) throw new Error(`not a run id: ${runId}`);
    return runId;
  };
  const file = (runId: string) => path.join(dir, `${checked(runId)}.jsonl`);
  const lockFile = (runId: string) => path.join(dir, `${checked(runId)}.lock`);
  /** Locks this journal holds: run id → its token. */
  const held = new Map<string, string>();
  const ownLock = (f: string, token: string) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"))?.token === token;
    } catch {
      return false;
    }
  };
  const staleLock = (f: string): boolean => {
    let st: fs.Stats;
    try {
      st = fs.statSync(f);
    } catch {
      return true;
    }
    if (Date.now() - st.mtimeMs > STALE_LOCK_MS) return true;
    let pid: unknown;
    try {
      pid = JSON.parse(fs.readFileSync(f, "utf8"))?.pid;
    } catch {
      // being written right now, or junk: junk only once it is a few seconds old
      return Date.now() - st.mtimeMs > 10_000;
    }
    return !(typeof pid === "number" && Number.isInteger(pid) && pid > 0 && pidAlive(pid));
  };
  return {
    async append(runId, e) {
      fs.mkdirSync(dir, { recursive: true });
      const f = file(runId);
      repairTail(f);
      const fd = fs.openSync(f, "a");
      try {
        fs.writeSync(fd, `${JSON.stringify(e)}\n`);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (held.has(runId)) {
        const now = new Date();
        try {
          fs.utimesSync(lockFile(runId), now, now);
        } catch {}
      }
    },
    async lock(runId) {
      fs.mkdirSync(dir, { recursive: true });
      const f = lockFile(runId);
      for (let tries = 0; tries < 2; tries++) {
        let fd: number;
        try {
          fd = fs.openSync(f, "wx");
        } catch (e: any) {
          if (e?.code !== "EEXIST") throw e;
          if (!staleLock(f)) return null;
          try {
            fs.unlinkSync(f);
          } catch {}
          continue;
        }
        const token = crypto.randomBytes(12).toString("hex");
        try {
          fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        held.set(runId, token);
        return async () => {
          if (held.get(runId) !== token) return;
          held.delete(runId);
          if (ownLock(f, token))
            try {
              fs.unlinkSync(f);
            } catch {}
        };
      }
      return null;
    },
    async read(runId) {
      let text: string;
      try {
        text = fs.readFileSync(file(runId), "utf8");
      } catch (e: any) {
        if (e?.code === "ENOENT") return null;
        throw e;
      }
      return parseLines(text);
    },
  };
}

export function memoryJournal(): SpiraJournal & { runs: Map<string, JournalEntry[]> } {
  const runs = new Map<string, JournalEntry[]>();
  return {
    runs,
    async append(runId, e) {
      runs.set(runId, [...(runs.get(runId) ?? []), JSON.parse(JSON.stringify(e))]);
    },
    async read(runId) {
      const r = runs.get(runId);
      return r ? JSON.parse(JSON.stringify(r)) : null;
    },
  };
}

export function fileCache(dir: string): SpiraCache {
  const file = (key: string) => {
    if (!CACHE_KEY.test(key)) throw new Error(`not a cache key: ${key}`);
    return path.join(dir, `${key}.json`);
  };
  return {
    async get(key) {
      try {
        const e = JSON.parse(fs.readFileSync(file(key), "utf8"));
        return e && e.key === key && e.outputs && typeof e.outputs === "object" ? (e as SpiraCacheEntry) : undefined;
      } catch {
        return undefined;
      }
    },
    async put(e) {
      fs.mkdirSync(dir, { recursive: true });
      const f = file(e.key);
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(e));
      fs.renameSync(tmp, f);
    },
    async drop(key) {
      try {
        fs.unlinkSync(file(key));
      } catch {}
    },
  };
}

export function memoryCache(): SpiraCache & { entries: Map<string, SpiraCacheEntry> } {
  const entries = new Map<string, SpiraCacheEntry>();
  return {
    entries,
    async get(key) {
      const e = entries.get(key);
      return e ? JSON.parse(JSON.stringify(e)) : undefined;
    },
    async put(e) {
      entries.set(e.key, JSON.parse(JSON.stringify(e)));
    },
    async drop(key) {
      entries.delete(key);
    },
  };
}
