/**
 * Gateway server: `npm start` (GATEWAY_DEV=1 for local tokens). Listens on 127.0.0.1 by default; in
 * production it sits behind Caddy, which terminates TLS and sets the geo headers.
 */
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { createGateway } from "./gateway.ts";
import { createApp } from "./http/app.ts";

const config = loadConfig();
if (config.providersMode === "live") {
  console.warn("[gateway] GATEWAY_PROVIDERS=live: requests go to real providers and spend money (daily limits apply)");
}
const gw = await createGateway({ config });
const app = createApp(gw);

// Expired credits hourly; jobs stuck by a crash or a silent provider every 5 minutes.
let tick = 0;
const sweep = setInterval(() => {
  gw.jobs.sweepStale().catch((e: unknown) => console.error("[gateway] stale-job sweep failed", e));
  if (tick++ % 12 === 0) gw.ledger.expireDue().catch((e: unknown) => console.error("[gateway] expiry sweep failed", e));
}, 300_000);
sweep.unref();

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`[gateway] http://${config.host}:${info.port} · providers: ${config.providersMode} · tokens: ${config.tokens.size}`);
});

const stop = () => {
  clearInterval(sweep);
  server.close(() => {
    gw.close().finally(() => process.exit(0));
  });
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
