// `npm run dev`: the API (node --watch, :8787) and Vite (:5173, proxies /api) side by side.
// Ctrl+C stops both. Reads .env so both processes see the same PORT.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
else console.log("[dev] no .env found: using defaults (copy .env.example to .env to change them)");
process.env.MOCK_AUTH ??= "1";
process.env.MOCK_PAYMENTS ??= "1";

const colors = { api: "\x1b[35m", web: "\x1b[36m" };
const children = [];

function run(name, args) {
  const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  const prefix = `${colors[name]}[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = "";
    stream.on("data", (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) out.write(prefix + line + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => {
    console.log(`${prefix}exited (${code})`);
    stop(code ?? 0);
  });
  children.push(child);
}

// Windows: kill the whole tree (node --watch leaves its child running otherwise).
function killTree(child) {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) killTree(c);
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
process.on("SIGHUP", () => stop(0));
process.on("exit", () => children.forEach(killTree));

run("api", ["--watch", "server/index.ts"]);
run("web", [path.join(root, "node_modules", "vite", "bin", "vite.js")]);
