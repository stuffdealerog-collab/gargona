/** Shared bootstrap for CLI scripts: .env, config and deps against the real database. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDeps } from "../server/app.ts";
import { ConfigError, loadConfig } from "../server/config.ts";
import type { Deps } from "../server/deps.ts";
import { createLogger } from "../server/lib/log.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function cliDeps(): Promise<Deps> {
  const envFile = path.join(ROOT, ".env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  try {
    const config = loadConfig(process.env, ROOT);
    return await createDeps({ config, log: createLogger("warn") });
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
