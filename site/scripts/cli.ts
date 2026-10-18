/** Shared bootstrap for CLI scripts: .env, config and deps against the real database. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDeps } from "../server/app.ts";
import { ConfigError, configSecrets, loadConfig } from "../server/config.ts";
import type { Deps } from "../server/deps.ts";
import { createLogger } from "../server/lib/log.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Load site/.env — except for scripts that tests spawn (NODE_ENV=test, or SITE_NO_ENV_FILE=1 for the ones
 * that run them as production): a developer's .env with a real bot token, SMTP or the alarm mailbox must never
 * reach them, or `npm test` would message the real owner. Tests build the child environment from scratch.
 */
export function loadDotEnv(): void {
  const envFile = path.join(ROOT, ".env");
  if (process.env.NODE_ENV === "test" || process.env.SITE_NO_ENV_FILE === "1") return;
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
}

export async function cliDeps(): Promise<Deps> {
  loadDotEnv();
  try {
    const config = loadConfig(process.env, ROOT);
    // the same secret filter as the server (К0-0): CLI output ends up in `docker compose logs` too
    return await createDeps({ config, log: createLogger("warn", undefined, { secrets: configSecrets(config) }) });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

/** Minimal `--name value` / `--flag` parser. */
export function args(argv = process.argv.slice(2)): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, v] = a.slice(2).split("=", 2);
    if (v !== undefined) out[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}
