// Quiet runner for agents: runs a command, keeps the full log on disk, prints only what matters.
//
//   node scripts/q.mjs npm test
//   node scripts/q.mjs "cd site && npm test"
//
// Prints the exit code, the duration, failure lines with a little context and the tail of the output;
// the full log path is printed so it can be grepped instead of re-running. Exit code is passed through.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
if (!args.length) {
  console.error("usage: node scripts/q.mjs <command...>");
  process.exit(2);
}
// One argument is a whole shell command ("cd site && npm test"). Several are argv words that the
// calling shell already unquoted, so quote the ones with spaces again (paths like "FABLE GAME").
const quote = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
const cmd = args.length === 1 ? args[0] : args.map(quote).join(" ");
const dir = path.join(os.tmpdir(), "gargona-q");
fs.mkdirSync(dir, { recursive: true });
const slug = cmd.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 48) || "cmd";
const logPath = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${slug}.log`);
const log = fs.createWriteStream(logPath);
const started = Date.now();

const FAIL = /(\bFAIL(ED)?\b|\bnot ok\b|✗|✘|×|\bAssertionError\b|\bError:|\bERR!|error TS\d+|\bTraceback\b|\bUnhandled\b|\bpanic\b|exit code [1-9])/i;
const MAX_FAIL_LINES = 60;
const TAIL_FAIL = 15;
const TAIL_OK = 5;

const lines = [];
let partial = "";
const take = (chunk) => {
  log.write(chunk);
  const text = partial + chunk.toString("utf8");
  const parts = text.split(/\r?\n/);
  partial = parts.pop();
  for (const l of parts) lines.push(l);
};

const child = spawn(cmd, { shell: true, windowsHide: true, env: process.env });
child.stdout.on("data", take);
child.stderr.on("data", take);
child.on("close", (code) => {
  if (partial) lines.push(partial);
  log.end();
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const ok = code === 0;
  console.log(`${ok ? "OK" : "FAILED"} (exit ${code}, ${secs}s, ${lines.length} lines) — ${cmd}`);
  if (lines.length <= 40) {
    // short output: show all of it, nothing to save
    for (const l of lines) console.log(l.slice(0, 400));
    console.log(`full log: ${logPath}`);
    process.exit(code ?? 1);
  }
  const tailFrom = lines.length - (ok ? TAIL_OK : TAIL_FAIL);
  if (!ok) {
    // failure lines with one line of context before and two after, de-duplicated
    const keep = new Set();
    lines.forEach((l, i) => {
      if (FAIL.test(l)) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j);
    });
    const picked = [...keep].filter((i) => i < tailFrom).sort((a, b) => a - b);
    if (picked.length) {
      console.log("--- failures ---");
      let last = -2;
      for (const i of picked.slice(0, MAX_FAIL_LINES)) {
        if (i !== last + 1) console.log("  ...");
        console.log(lines[i].slice(0, 400));
        last = i;
      }
      if (picked.length > MAX_FAIL_LINES) console.log(`  ... ${picked.length - MAX_FAIL_LINES} more failure lines in the log`);
    }
  }
  const tail = lines.slice(tailFrom).map((l) => l.slice(0, 400));
  if (tail.length) {
    console.log("--- tail ---");
    for (const l of tail) console.log(l);
  }
  console.log(`full log: ${logPath}`);
  process.exit(code ?? 1);
});
