// Which MCP clients the creator sees by name (note 27 U1): every real client keeps its own name in
// «через …» and in the Claude island — Claude Desktop, Claude Code, Cursor, Codex, any other — so another
// program's actions are never signed as plain «Claude». Only Gargona's own service clients stay out:
// its in-app Brain (shown as Claude itself), the GAZE pass, and the harnesses of tests and captures.

/** Names Gargona itself uses on the control server. */
const OWN = new Set(["gargona brain", "gaze", "ui drive"]);
/** Test and capture harnesses: «Packaging test», «Viewer frames test», «motion e2e», «motion sandbox»… */
const HARNESS = /(^|[\s_-])(tests?|e2e|sandbox|robust|harness)([\s_-]|$)/i;

/** True for Gargona's own service clients, whose names never show in the interface. */
export function isServiceClient(name: string | null | undefined): boolean {
  const n = String(name || "").trim();
  if (!n) return false;
  return OWN.has(n.toLowerCase()) || HARNESS.test(n);
}
