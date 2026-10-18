/**
 * Gateway server: `npm start` (GATEWAY_DEV=1 for local tokens). Listens on 127.0.0.1 by default; in
 * production it sits behind Caddy, which terminates TLS and sets the geo headers.
 *
 * The queue worker (GATEWAY_WORKER=1, default) polls submitted jobs server-side and runs the sweeps:
 * stale jobs every 5 minutes, expired credits hourly, interrupted brain tasks, old queue rows. With
 * several processes, the periodic jobs are singletons in the queue: each runs once per period; a failing
 * run is logged and retried, never dropped (queue/handlers.ts).
 */
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { createGateway } from "./gateway.ts";
import { createApp } from "./http/app.ts";

const config = loadConfig();
if (config.providersMode === "live") {
  console.warn("[gateway] GATEWAY_PROVIDERS=live: requests go to real providers and spend money (daily limits apply)");
}
if (config.brain.mode === "live") {
  console.warn("[gateway] GATEWAY_BRAIN=live: cloud-brain tasks go to Anthropic's API and spend money (caps: GATEWAY_BRAIN_*, spend limits of provider anthropic)");
}
const gw = await createGateway({ config });
const app = createApp(gw);
if (config.worker) await gw.startWorker();

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(
    `[gateway] http://${config.host}:${info.port} · store: ${gw.db.dialect} · providers: ${config.providersMode} · brain: ${gw.brain ? "on" : "off"} · licence auth: ${config.licence ? "on" : "off"} · tokens: ${config.tokens.size}`,
  );
});

const stop = () => {
  server.close(() => {
    gw.close().finally(() => process.exit(0));
  });
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
