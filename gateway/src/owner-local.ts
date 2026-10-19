/**
 * The owner's local generator: `node gateway/src/owner-local.ts` (started by the desktop app, stream 5).
 *
 *   GATEWAY_OWNER_TOKEN       the bearer token of user "owner" (≥ 32 printable characters) — required
 *   GATEWAY_OWNER_DATA        folder for PGlite (<dir>/pglite) and cached outputs (<dir>/outputs) — required
 *   GATEWAY_PORT              0 (default): any free port, announced in the ready line
 *   GATEWAY_HOST              127.0.0.1 (default); anything not loopback is refused
 *   FAL_KEY                   fal's key: fal models only with it (never printed, logged or stored; removed
 *                             from this process's environment at start; afterwards held only by the fal
 *                             adapter's closure and the output redaction filter)
 *   GATEWAY_COMFYUI_URL       ComfyUI on the owner's GPU, loopback only (e.g. http://127.0.0.1:8188)
 *   GATEWAY_COMFYUI_DRY_RUN=1 print ComfyUI requests instead of sending them
 *   GATEWAY_OWNER_DAILY_USD   5 (default): the daily cap of provider spend, all providers together
 *   GATEWAY_OWNER_MOCK=1      mocks for every provider: no network, no key used
 *   GATEWAY_OWNER_GEO         UZ (default): the owner's country for routing (E6.5 still applies)
 *   GATEWAY_POLL_MIN_INTERVAL_MS 3000: GET /v1/jobs/:id asks the provider at most this often
 *   GATEWAY_INPUT_HASHLIST    the input hash list of uploads (moderation/hashes.ts), as on the server
 *
 * Uploads (POST /v1/uploads) are kept in GATEWAY_OWNER_DATA/uploads and reach fal as data URIs (≤ 5 MB):
 * fal cannot fetch from this loopback gateway.
 *
 * stdout carries exactly one line, {"gargonaGateway":"ready","port":N}; everything else goes to stderr,
 * with the token and the key cut out. The process exits when stdin closes (the app's pipe) or on
 * SIGINT/SIGTERM. A refused setting: a message on stderr and exit code 2, no ready line. One gateway per
 * GATEWAY_OWNER_DATA (<dir>/owner-local.lock): a second start on a folder in use is refused the same way.
 * GATEWAY_OWNER_FAL_URL and GATEWAY_OWNER_FAL_API_URL (loopback fakes of fal's queue and Platform APIs) are
 * test hooks, refused without GATEWAY_OWNER_TEST_HOOKS=1 (№425).
 *
 * With FAL_KEY: fal.any — any fal endpoint at fal's own price on the owner's key, with fal's catalogue,
 * schemas and estimates under /v1/owner/fal/* (owner/fal-any.ts, contract A5; the normal gateway has none).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createHttpsFetcher, type OutputFetcher } from "./check/download.ts";
import { createGateway, type Gateway } from "./gateway.ts";
import { createApp } from "./http/app.ts";
import { FalAnyService } from "./owner/fal-any.ts";
import {
  acquireOwnerLock,
  OWNER_POOL,
  OWNER_USER_ID,
  OwnerConfigError,
  ownerAdapters,
  ownerDailyGrant,
  ownerGatewayConfig,
  ownerOutputServer,
  ownerRegistry,
  parseOwnerEnv,
  type OwnerSettings,
} from "./owner/mode.ts";
import { isLoopbackHostname } from "./providers/comfyui.ts";
import { SpendLimits } from "./providers/limits.ts";
import type { SqlDb } from "./storage/db.ts";

export interface OwnerLocalOptions {
  env: NodeJS.ProcessEnv;
  /** Network of the adapters (tests pass a fake). */
  fetch?: typeof fetch;
  now?: () => number;
  /** Tests pass an in-memory database; default PGlite at GATEWAY_OWNER_DATA/pglite. */
  db?: SqlDb;
  /** Start the queue worker (default true; tests poll through GET /v1/jobs/:id instead). */
  worker?: boolean;
  /** Where the ComfyUI dry run prints (default stderr). */
  log?: (line: string) => void;
  /** Download of https results for /v1/jobs/:id/output/:n (default: the checked https fetcher). */
  fetcher?: OutputFetcher;
}

export interface OwnerLocal {
  port: number;
  settings: OwnerSettings;
  gw: Gateway;
  close(): Promise<void>;
}

export async function startOwnerLocal(o: OwnerLocalOptions): Promise<OwnerLocal> {
  const s = parseOwnerEnv(o.env);
  fs.mkdirSync(s.dataDir, { recursive: true });
  // Before the store opens: one owner gateway per data folder (PGlite is one process per directory).
  const releaseLock = acquireOwnerLock(s.dataDir);
  let gw: Gateway;
  let comfyui: ReturnType<typeof ownerAdapters>["comfyui"];
  const now = o.now ?? Date.now;
  try {
    const config = ownerGatewayConfig(s);
    const registry = ownerRegistry(s.registryDir, s.location);
    // The key goes from the environment straight into the fal adapter's closure; nothing else keeps it.
    const built = ownerAdapters(s, registry, { falKey: o.env.FAL_KEY, fetch: o.fetch, log: o.log });
    comfyui = built.comfyui;
    const limits = new SpendLimits({ [OWNER_POOL]: s.dailyUsd }, now, {}, { pool: OWNER_POOL });
    // fal.any counts against the same pool: its estimate is reserved like any fal job's (№412).
    const falAny = built.falPlatform ? new FalAnyService({ platform: built.falPlatform, creditUsd: registry.creditUsd, now }) : null;
    gw = await createGateway({ config, registry, adapters: built.adapters, limits, probe: null, now, fetch: o.fetch, falAny, ...(o.db ? { db: o.db } : {}) });
  } catch (e) {
    releaseLock();
    throw e;
  }
  let server: ReturnType<typeof serve> | null = null;
  try {
    const t = now();
    await gw.db.run(
      "INSERT INTO users (id, declared_country, declared_region, kyb_restricted, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT (id) DO NOTHING",
      [OWNER_USER_ID, s.location.country, s.location.region ?? null, t, t],
    );
    const grant = ownerDailyGrant(gw);
    await grant();
    const app = createApp(gw, {
      outputs: ownerOutputServer({ comfyui, outputsDir: path.join(s.dataDir, "outputs"), fetcher: o.fetcher ?? createHttpsFetcher({ maxBytes: 1024 * 1024 * 1024 }) }),
    });
    // A web page that rebinds its name to 127.0.0.1 still sends its own Host: only loopback names pass.
    const handler = async (req: Request): Promise<Response> => {
      if (!isLoopbackHostname(new URL(req.url).hostname)) return Response.json({ error: "forbidden_host", message: "the owner gateway answers loopback names only" }, { status: 403 });
      // A failed grant (the database busy at midnight) is logged and retried on the next request; reads still answer.
      await grant().catch((e: unknown) => console.error("[owner-local] the daily grant failed:", e instanceof Error ? e.message : e));
      return app.fetch(req);
    };
    if (o.worker !== false) await gw.startWorker();
    const port = await new Promise<number>((resolve, reject) => {
      server = serve({ fetch: handler, port: s.port, hostname: s.host }, (info) => resolve(info.port));
      server.once("error", reject);
    });
    let closing: Promise<void> | null = null;
    return {
      port,
      settings: s,
      gw,
      close() {
        closing ??= (async () => {
          const srv = server as (ReturnType<typeof serve> & { closeAllConnections?: () => void }) | null;
          if (srv) {
            await new Promise<void>((r) => {
              srv.close(() => r());
              srv.closeAllConnections?.();
            });
          }
          try {
            await gw.close();
          } finally {
            releaseLock();
          }
        })();
        return closing;
      },
    };
  } catch (e) {
    (server as ReturnType<typeof serve> | null)?.close();
    await gw.close().catch(() => undefined);
    releaseLock();
    throw e;
  }
}

/** Cut the secrets out of everything this process writes (stdout, stderr, console, uncaught errors). */
export function installRedaction(secrets: Array<string | null | undefined>): (text: string) => string {
  const list = secrets.filter((x): x is string => typeof x === "string" && x.length >= 4);
  const redact = (text: string) => list.reduce((t, sec) => t.split(sec).join("[redacted]"), text);
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream) as (chunk: unknown, ...rest: unknown[]) => boolean;
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      const text = typeof chunk === "string" ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : null;
      return write(text === null ? chunk : redact(text), ...rest);
    }) as typeof stream.write;
  }
  // stdout is the ready line's: every console line goes to stderr.
  console.log = console.error;
  console.info = console.error;
  return redact;
}

async function main(): Promise<void> {
  const redact = installRedaction([process.env.FAL_KEY?.trim(), process.env.GATEWAY_OWNER_TOKEN]);
  const fail = (e: unknown, code: number) => {
    process.stderr.write(redact(`[owner-local] ${e instanceof Error ? (e instanceof OwnerConfigError ? e.message : (e.stack ?? e.message)) : String(e)}\n`));
    process.exit(code);
  };
  process.on("uncaughtException", (e) => fail(e, 1));
  process.on("unhandledRejection", (e) => fail(e, 1));
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The key and the token stay in this process's memory only: no child process ever inherits them.
  delete process.env.FAL_KEY;
  delete process.env.GATEWAY_OWNER_TOKEN;
  let running: OwnerLocal;
  try {
    running = await startOwnerLocal({ env });
  } catch (e) {
    return fail(e, e instanceof OwnerConfigError ? 2 : 1);
  } finally {
    // The copy is not kept: from here on the key lives only in the fal adapter (and the output redaction).
    delete env.FAL_KEY;
  }
  const s = running.settings;
  process.stderr.write(
    `[owner-local] http://${s.host}:${running.port} · store: ${running.gw.db.dialect} · fal: ${s.mock ? "mock" : s.fal ? (s.falBaseUrl || s.falApiBaseUrl ? "test fake (GATEWAY_OWNER_TEST_HOOKS)" : "live, fal.any on") : "off"} · comfyui: ${s.mock ? "mock" : s.comfyui ? (s.comfyui.dryRun ? "dry run" : s.comfyui.url) : "off"} · daily cap $${s.dailyUsd}\n`,
  );
  process.stdout.write(`${JSON.stringify({ gargonaGateway: "ready", port: running.port })}\n`);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 15_000).unref();
    running.close().then(
      () => process.exit(0),
      (e: unknown) => fail(e, 1),
    );
  };
  process.stdin.on("end", stop);
  process.stdin.on("close", stop);
  process.stdin.on("error", stop);
  process.stdin.resume();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
