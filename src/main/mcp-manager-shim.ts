// Gargona's launcher for third-party MCP servers in the in-app Brain (МП0а, note 26 §3.3 «до привратника»).
// Claude Code starts this script (Gargona's Node runtime: Node in a checkout, Gargona.exe with
// ELECTRON_RUN_AS_NODE=1 when packaged) instead of the server itself:
//   <runtime> mcp-manager-shim.js --gargona-mcp-shim <base64url launch record>
// It starts the real server with stdin/stdout/stderr passed straight through (the MCP stream does not go
// through this process) and with a clean environment: only OS basics, the keys the server's own entry
// declares and what Gargona sets (DISABLE_TELEMETRY for MCP for Blender). ANTHROPIC_API_KEY, Claude's
// and Gargona's tokens and the rest of the creator's environment never reach the server.
// Never write to stdout here: it is the server's protocol channel.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { cleanEnv, decodeSpec } from "./mcp-manager";

/**
 * cross-spawn resolves .cmd / .bat / PATHEXT on Windows the way the MCP SDK's own stdio client does. Without
 * it Node's spawn starts .exe files and interpreters but not npx / uvx .cmd shims, so the launcher says so
 * on stderr (Claude Code shows a server's stderr in its MCP log) instead of failing silently.
 */
function spawner(command: string): (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const cs = require("cross-spawn");
    if (typeof cs === "function") return cs;
    if (typeof cs?.spawn === "function") return cs.spawn;
  } catch {
    /* fall back to Node's spawn below */
  }
  process.stderr.write(`Gargona MCP launcher: cross-spawn is missing, starting ${command} with Node's spawn${process.platform === "win32" ? " (npx, uvx and other .cmd launchers may fail to start on Windows)" : ""}\n`);
  return nodeSpawn;
}

function main() {
  const i = process.argv.indexOf("--gargona-mcp-shim");
  const spec = i >= 0 ? decodeSpec(process.argv[i + 1]) : null;
  if (!spec) {
    process.stderr.write("Gargona MCP launcher: no valid launch record\n");
    process.exit(2);
  }
  const env = cleanEnv(process.env, spec.keep, spec.set || {});
  let child: ChildProcess;
  try {
    child = spawner(spec.command)(spec.command, spec.args, { stdio: "inherit", env, cwd: spec.cwd, windowsHide: true });
  } catch (e: any) {
    process.stderr.write(`Gargona MCP launcher: could not start ${spec.command}: ${e?.message || e}\n`);
    process.exit(127);
  }
  child.on("error", (e) => {
    process.stderr.write(`Gargona MCP launcher: could not start ${spec.command}: ${e?.message || e}\n`);
    process.exit(127);
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    try {
      process.on(s, () => {
        try {
          child.kill(s);
        } catch {
          /* already gone */
        }
      });
    } catch {
      /* signal not supported on this platform */
    }
  }
}

main();
