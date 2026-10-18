/**
 * Entry point: `node server/index.ts` (Node 24 runs TypeScript directly).
 * Loads .env, opens SQLite in DATA_DIR, creates keys on first start, serves /api and dist/.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp, createDeps } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { startJobs } from "./jobs.ts";
import { createStaticSite } from "./static.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

let config;
try {
  config = loadConfig(process.env, root);
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const deps = await createDeps({ config });
// dist/ = the SPA (vite build); dist-ssr/ = the prerender of the public pages (npm run build:ssr)
const staticSite = createStaticSite(path.join(root, "dist"), { prerenderFile: path.join(root, "dist-ssr", "entry-prerender.js") });
const app = createApp(deps, staticSite);
// the owner's daily anchor and summary, the hourly activation digest, delayed cap raises (server/jobs.ts)
const stopJobs = startJobs(deps);

const server = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
  deps.log.info(`Gargona site listening on http://${info.address}:${info.port}`, {
    env: config.NODE_ENV,
    publicUrl: config.PUBLIC_URL,
    spa: staticSite.available ? "dist/" : "not built (use the Vite dev server)",
    providers: deps.providers.enabled().map((p) => p.id),
    auth: {
      telegramOidc: config.telegramOidcEnabled,
      telegramBot: config.telegramBotEnabled,
      email: config.emailLoginEnabled ? deps.mailer.mode : false,
      mock: config.MOCK_AUTH,
    },
  });
});

const shutdown = (signal: string) => {
  deps.log.info(`${signal}: shutting down`);
  stopJobs();
  server.close(() => {
    deps.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
