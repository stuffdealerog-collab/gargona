/**
 * A throwaway local Postgres server for test/pg-server.test.ts: initdb into a fresh temp folder,
 * postgres on a free loopback port (trust auth, no fsync), stopped and deleted afterwards. Started
 * with windowsHide and piped stdio (no console window ever appears); only the processes started
 * here are stopped. GATEWAY_PG_BIN names a Postgres bin folder (an installation, or the binaries of
 * the @embedded-postgres/<platform> npm package: <package>/native/bin).
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface LocalPostgres {
  url: string;
  stop(): Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });

const hasServerBinaries = (dir: string) => ["initdb", "postgres", "pg_ctl"].every((n) => fs.existsSync(path.join(dir, process.platform === "win32" ? `${n}.exe` : n)));

/** Version folders under `root`, newest first ("17", "16", "9.6" …). */
const versionDirs = (root: string): string[] => {
  try {
    return fs
      .readdirSync(root)
      .filter((d) => /^(postgresql@)?\d+(\.\d+)?$/.test(d))
      .sort((a, b) => parseFloat(b.replace("postgresql@", "")) - parseFloat(a.replace("postgresql@", "")));
  } catch {
    return [];
  }
};

/**
 * A Postgres bin folder on this machine, for `npm run test:pg-server` without setup: GATEWAY_PG_BIN;
 * `pg_config --bindir` on PATH; the usual installation folders (Windows installer, Debian/Ubuntu
 * packages, Homebrew, Postgres.app); the @embedded-postgres/<platform> npm package if installed.
 * Null when none is found (the caller says how to get one).
 */
export function findPostgresBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates: string[] = [];
  if (env.GATEWAY_PG_BIN) candidates.push(env.GATEWAY_PG_BIN);
  const cfg = spawnSync("pg_config", ["--bindir"], { windowsHide: true, encoding: "utf8", timeout: 10_000 });
  if (cfg.status === 0 && cfg.stdout.trim()) candidates.push(cfg.stdout.trim());
  if (process.platform === "win32") {
    for (const pf of [env.ProgramFiles, env["ProgramFiles(x86)"], "C:\\Program Files"].filter(Boolean) as string[]) {
      const root = path.join(pf, "PostgreSQL");
      for (const v of versionDirs(root)) candidates.push(path.join(root, v, "bin"));
    }
  } else {
    for (const v of versionDirs("/usr/lib/postgresql")) candidates.push(path.join("/usr/lib/postgresql", v, "bin"));
    for (const root of ["/opt/homebrew/opt", "/usr/local/opt"]) for (const v of versionDirs(root)) candidates.push(path.join(root, v, "bin"));
    candidates.push("/opt/homebrew/opt/postgresql/bin", "/usr/local/opt/postgresql/bin", "/Applications/Postgres.app/Contents/Versions/latest/bin", "/usr/local/pgsql/bin", "/usr/bin");
  }
  const pkg = `@embedded-postgres/${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
  candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "node_modules", pkg, "native", "bin"));
  return candidates.find(hasServerBinaries) ?? null;
}

export async function startLocalPostgres(binDir: string): Promise<LocalPostgres> {
  const exe = (name: string) => path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);
  for (const n of ["initdb", "postgres", "pg_ctl"]) if (!fs.existsSync(exe(n))) throw new Error(`${exe(n)} not found (GATEWAY_PG_BIN)`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-pg-"));
  const data = path.join(root, "data");
  // initdb would create the folder itself, walking up through parents it may not stat (C:\Windows\TEMP).
  fs.mkdirSync(data);
  const init = spawnSync(exe("initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-locale", "--no-sync"], { windowsHide: true, encoding: "utf8", timeout: 180_000 });
  if (init.status !== 0) throw new Error(`initdb failed (${init.status}): ${(init.stderr || init.stdout || String(init.error)).slice(0, 1000)}`);
  const port = await freePort();
  const proc = spawn(
    exe("postgres"),
    ["-D", data, "-p", String(port), "-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories=", "-c", "max_connections=80", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  proc.stdout!.on("data", (d) => (log += String(d)));
  proc.stderr!.on("data", (d) => (log += String(d)));
  const deadline = Date.now() + 60_000;
  while (!/ready to accept connections/.test(log)) {
    if (proc.exitCode !== null) throw new Error(`postgres exited (${proc.exitCode}): ${log.slice(-1000)}`);
    if (Date.now() > deadline) {
      proc.kill();
      throw new Error(`postgres did not start: ${log.slice(-1000)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    async stop() {
      spawnSync(exe("pg_ctl"), ["stop", "-D", data, "-m", "fast", "-w", "-t", "30"], { windowsHide: true, timeout: 60_000 });
      if (proc.exitCode === null) {
        proc.kill();
        await new Promise((r) => {
          const t = setTimeout(r, 10_000);
          proc.once("exit", () => {
            clearTimeout(t);
            r(null);
          });
        });
      }
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
