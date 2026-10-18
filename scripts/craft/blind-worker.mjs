// The blind judge's caller as a process on the gateway's server (plan 18 E1.3; step 2 of the worker protocol,
// src/craft/docs/generation-check.md): takes the checks that wait for the judge, sends each one's Messages API
// body (step 1's request.json, frames inside) to the API exactly as the gateway keeps it, and posts the reply
// back — or { unavailable: true } once when the API fails, times out or answers 429, when the request breaks
// the blind contract (no call), or when the gateway refuses the answer; nothing waiting is ever dropped. Module:
// src/craft/worker/blind-worker.ts (built into dist/main/craft; build first, nothing is compiled here).
//
//   GARGONA_JUDGE_TOKEN=… ANTHROPIC_API_KEY=… node scripts/craft/blind-worker.mjs
//     [--gateway <url>]   the gateway (default GARGONA_GATEWAY_URL or http://127.0.0.1:8790; https or loopback)
//     [--once]            one pass, then exit with its JSON line on stdout (default: a pass every --interval s)
//     [--dry-run]         list and read the checks, log what would be sent: no model call, no post, no key needed
//     [--limit N]         new checks judged per pass (1–100, default 10; the listing reads past the ones it holds)
//     [--interval S]      seconds between passes (default 30)
//     [--job <id>]        only this job, without the listing (repeatable; the owner's manual run)
//
// Environment (secrets only here — an option that looks like a secret is refused, so it never lands in a
// shell history or a process list): GARGONA_JUDGE_TOKEN (a judge-role bearer of the gateway's GATEWAY_TOKENS),
// ANTHROPIC_API_KEY (real money: only the owner sets it on the server), ANTHROPIC_BASE_URL (default
// https://api.anthropic.com), ANTHROPIC_BETA (an anthropic-beta header, when needed). Logs are JSON lines on
// stderr with the token and the key redacted.
//
// Exit codes: 0 ran (stopped by SIGINT or SIGTERM, or --once finished); 2 bad arguments or environment;
// 3 --once and the listing failed (the gateway is down or has no listing yet: use --job); 4 dist/main/craft is
// not built.
const usage = "usage: GARGONA_JUDGE_TOKEN=… ANTHROPIC_API_KEY=… node scripts/craft/blind-worker.mjs [--gateway url] [--once] [--dry-run] [--limit N] [--interval S] [--job id]…";
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
const WITH_VALUE = new Set(["--gateway", "--limit", "--interval", "--job"]);
const FLAGS = new Set(["--once", "--dry-run"]);
const opts = new Map();
const jobs = [];
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (/^--(api-?key|key|token|judge-token|secret)\b/i.test(a)) fail(`${a.split("=")[0]}: secrets come from the environment only (GARGONA_JUDGE_TOKEN, ANTHROPIC_API_KEY)`);
    if (WITH_VALUE.has(a)) {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      if (a === "--job") jobs.push(argv[++i]);
      else if (opts.has(a)) fail(`${a} given twice`);
      else opts.set(a, argv[++i]);
    } else if (FLAGS.has(a)) opts.set(a, true);
    else fail(`unknown argument ${JSON.stringify(a)}`);
  }
}
const num = (n, d, lo, hi) => {
  if (!opts.has(n)) return d;
  const v = Number(opts.get(n));
  if (!Number.isFinite(v) || v < lo || v > hi) fail(`${n}: a number from ${lo} to ${hi}`);
  return v;
};
const limit = num("--limit", 10, 1, 100);
const interval = num("--interval", 30, 1, 3600);

const { loadBuilt, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let mod;
try {
  mod = loadBuilt("worker/blind-worker.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  process.stdout.write(JSON.stringify({ error: { kind: "not-built", message: e.message } }) + "\n");
  process.exit(4);
}

const env = process.env;
const secrets = [env.GARGONA_JUDGE_TOKEN, env.ANTHROPIC_API_KEY];
let worker;
try {
  worker = new mod.BlindWorker({
    gatewayUrl: opts.get("--gateway") ?? env.GARGONA_GATEWAY_URL ?? "http://127.0.0.1:8790",
    judgeToken: env.GARGONA_JUDGE_TOKEN ?? "",
    apiKey: env.ANTHROPIC_API_KEY ?? null,
    apiBase: env.ANTHROPIC_BASE_URL || undefined,
    anthropicBeta: env.ANTHROPIC_BETA || null,
    limit,
    dryRun: opts.has("--dry-run"),
    jobs: jobs.length ? jobs : null,
    log: (line) => process.stderr.write(line + "\n"),
  });
} catch (e) {
  if (e instanceof mod.BlindWorkerConfigError) fail(mod.redact(e.message, secrets));
  throw e;
}

// The end comes by an empty event loop, never process.exit() after a fetch: on Windows an exit while fetch's
// keep-alive sockets are closing aborts Node (a libuv assertion, exit 0xC0000409). Pooled sockets close first.
const closeHttp = async () => {
  try {
    await globalThis[Symbol.for("undici.globalDispatcher.1")]?.close?.();
  } catch {
    // nothing pooled: the loop empties by itself
  }
};
if (opts.has("--once")) {
  const r = await worker.pass();
  process.stdout.write(mod.redact(JSON.stringify(r), secrets) + "\n");
  process.exitCode = r.error && !r.results.length ? 3 : 0;
  await closeHttp();
} else {
  const stop = new AbortController();
  process.on("SIGINT", () => stop.abort());
  process.on("SIGTERM", () => stop.abort());
  process.stderr.write(mod.redact(JSON.stringify({ worker: mod.BLIND_WORKER_VERSION, ev: "start", gateway: worker.gateway, api: worker.apiBase, dryRun: opts.has("--dry-run"), limit, interval }), secrets) + "\n");
  await worker.run({ intervalMs: interval * 1000, signal: stop.signal });
  await closeHttp();
}
