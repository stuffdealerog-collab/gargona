/**
 * Run the tests on another store:
 *   node scripts/test-store.ts pglite      every suite on Postgres (PGlite, in-process): npm run test:pg
 *   node scripts/test-store.ts pg-server   the concurrency tests on a real Postgres server: npm run test:pg-server
 *                                          (GATEWAY_TEST_PG_URL, GATEWAY_PG_BIN, or binaries found on this machine:
 *                                          see test/lib/pg-local.ts findPostgresBin; a throwaway server, no window)
 */
import { spawn } from "node:child_process";

const store = process.argv[2];
const runs: Record<string, { files: string; env: Record<string, string> }> = {
  pglite: { files: "test/**/*.test.ts", env: { GATEWAY_TEST_STORE: "pglite" } },
  "pg-server": { files: "test/pg-server.test.ts", env: { GATEWAY_PG_AUTO: "1" } },
};
const run = runs[store ?? ""];
if (!run) {
  console.error("usage: node scripts/test-store.ts pglite | pg-server");
  process.exit(2);
}
const child = spawn(process.execPath, ["--test", "--test-concurrency=1", run.files], {
  stdio: "inherit",
  windowsHide: true,
  env: { ...process.env, ...run.env },
});
child.on("exit", (code) => process.exit(code ?? 1));
