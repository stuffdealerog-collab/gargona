#!/usr/bin/env node
// Registers the Gargona MCP bridge in Claude Desktop (classic and Microsoft Store builds) and in
// Claude Code. Uses the same compiled code as the editor's "Connect to Claude Desktop" button.
//   node scripts/install-claude-desktop.mjs            register
//   node scripts/install-claude-desktop.mjs --status   print where it is registered
// The key follows the flavour of this checkout (install.ts bridgeKey): "gargona", or "gargona-qa" for QA.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const compiled = path.join(appRoot, "dist", "main", "main", "install.js");
const serverJs = path.join(appRoot, "dist", "main", "mcp", "server.js");
if (!fs.existsSync(compiled) || !fs.existsSync(serverJs)) {
  console.error(`Build first (missing ${!fs.existsSync(compiled) ? compiled : serverJs}). Run: npm run build`);
  process.exit(1);
}
const inst = require(compiled);
const key = typeof inst.bridgeKey === "function" ? inst.bridgeKey(appRoot) : "gargona";

if (process.argv.includes("--status")) {
  const s = inst.installStatus(appRoot);
  for (const l of s.locations) console.log(`${l.registered ? "registered " : "missing    "} ${l.kind.padEnd(7)} ${l.path}`);
  console.log(`Claude Code: ${s.claudeCodeInstalled ? `registered "${key}"` : "not registered"}`);
  process.exit(s.desktopInstalled ? 0 : 2);
}

const r = inst.installClaudeDesktop(appRoot);
for (const p of r.written) console.log(`Claude Desktop: registered "${key}" in ${p}`);
for (const e of r.errors) console.error(`Claude Desktop: ${e}`);
if (r.backup) console.log(`Backup: ${r.backup}`);
console.log(r.claudeCode);
if (r.skills?.length) console.log(`Claude skills: ${r.skills.join(", ")} -> ~/.claude/skills`);
if (!r.ok) process.exit(1);
console.log(r.claudeRunning ? "\nClaude Desktop is running: restart it so it loads Gargona (install.ps1 does this, or use the Brain panel's “Restart Claude Desktop”)." : `\nStart Claude Desktop: Gargona will be available as the “${key}” connector.`);
