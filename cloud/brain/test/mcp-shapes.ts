// Reads the zod shapes of Gargona's MCP tools from the desktop's sources (src/mcp/*.ts), so the cloud
// brain's policy can be checked against what the editor really registers: every T("name", "description",
// shape, handler) call, with its shape as source text (spreads and shapes held in a const of the same
// file resolved), and the exported name lists (FAST_TOOLS, CLOUD_TOOLS).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MCP_DIR = path.join(repo, "src", "mcp");

/** The desktop's MCP tool sources (empty when the repository is not around this package). */
export function mcpFiles(): string[] {
  return fs.existsSync(MCP_DIR) ? fs.readdirSync(MCP_DIR).filter((f) => f.endsWith(".ts")).map((f) => path.join(MCP_DIR, f)) : [];
}

/** End index (exclusive) of the string literal starting at s[i] ("..." or a template with ${...}). */
function skipString(s: string, i: number): number {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (q === "`" && s[j] === "$" && s[j + 1] === "{") j = skipBraces(s, j + 1) - 1;
    else if (s[j] === q) return j + 1;
  }
  throw new Error(`unterminated string at ${i}`);
}

/** End index (exclusive) of the {...} starting at s[i], skipping strings. */
function skipBraces(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '"' || c === "'" || c === "`") j = skipString(s, j) - 1;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return j + 1;
  }
  throw new Error(`unbalanced braces at ${i}`);
}

/** The object literal of `const <name> = { ... }` in the same file, or null. */
function constObject(src: string, name: string): string | null {
  const decl = src.search(new RegExp(`const ${name}\\s*=\\s*\\{`));
  if (decl < 0) return null;
  const at = src.indexOf("{", decl);
  return src.slice(at, skipBraces(src, at));
}

/** The zod shape source of each registered tool, by name, with the file it is in. */
export function registrations(): Map<string, { shape: string; file: string }> {
  const out = new Map<string, { shape: string; file: string }>();
  for (const file of mcpFiles()) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bT\(\s*"([a-z_]+)"\s*,\s*/g)) {
      let i = skipString(src, m.index! + m[0].length);
      while (/[\s,]/.test(src[i])) i++;
      let shape: string;
      if (src[i] === "{") shape = src.slice(i, skipBraces(src, i));
      else {
        // A shape held in a const of the same file: T("fast_draft_show", "…", draftRef, handler).
        const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))?.[0];
        const obj = id ? constObject(src, id) : null;
        if (!obj) throw new Error(`${m[1]}: shape is neither an object literal nor a const object of ${path.basename(file)}`);
        shape = obj;
      }
      // Spread shapes declared in the same file (`...shotShape`, `...placement`).
      for (const sp of shape.matchAll(/\.\.\.(\w+)/g)) {
        const obj = constObject(src, sp[1]);
        if (obj) shape += obj;
      }
      out.set(m[1], { shape, file: path.basename(file) });
    }
  }
  return out;
}

/** The strings of `export const <name> = [ ... ]` in the desktop's MCP sources, or null when absent. */
export function exportedList(name: string): string[] | null {
  for (const file of mcpFiles()) {
    const src = fs.readFileSync(file, "utf8");
    const m = new RegExp(`export const ${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src);
    if (m) return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  }
  return null;
}

/** Keys of a shape's source that hold a zod type (`key: z.`), nested objects included. */
export function shapeKeys(shape: string): string[] {
  return [...shape.matchAll(/([A-Za-z_]\w*)\s*:\s*z\./g)].map((k) => k[1]);
}

/**
 * Top-level keys of a shape's source (keys of nested z.object(...) left out). A shape with spreads is
 * the object literal followed by the spread objects (registrations()): each counts at its own top level.
 */
export function topLevelKeys(shape: string): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let i = 0; i < shape.length; i++) {
    const c = shape[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(shape, i) - 1;
      continue;
    }
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
    else if (depth === 1 && /[A-Za-z_]/.test(c) && !/[\w$.]/.test(shape[i - 1] ?? "")) {
      const m = /^([A-Za-z_]\w*)\s*:/.exec(shape.slice(i));
      if (m) out.push(m[1]);
      const id = /^[A-Za-z_]\w*/.exec(shape.slice(i))![0];
      i += id.length - 1;
    }
  }
  return out;
}

/**
 * The JSON Schemas of stream 1's Cloud head tools as the editor's MCP server lists them (zod 4's
 * toJSONSchema, draft-7, input side, as @modelcontextprotocol/sdk does), or null when the desktop's
 * sources or their zod are not around this package.
 */
export async function cloudToolSchemas(): Promise<Map<string, { description: string; inputSchema: Record<string, unknown> }> | null> {
  const file = path.join(MCP_DIR, "cloud-tools.ts");
  const zodPkg = path.join(repo, "node_modules", "zod", "package.json");
  if (!fs.existsSync(file) || !fs.existsSync(zodPkg)) return null;
  // The ESM entry the tools' own `import { z } from "zod"` resolves to: one zod instance for both.
  const entry = (JSON.parse(fs.readFileSync(zodPkg, "utf8")) as { exports: { ".": { import: string } } }).exports["."].import;
  const { z } = (await import(pathToFileURL(path.join(path.dirname(zodPkg), entry)).href)) as { z: any };
  const mod = (await import(pathToFileURL(file).href)) as { registerCloudTools: (T: (name: string, description: string, shape: Record<string, unknown>, handler: unknown) => void, rpc: unknown) => void };
  const out = new Map<string, { description: string; inputSchema: Record<string, unknown> }>();
  mod.registerCloudTools((name, description, shape) => {
    out.set(name, { description, inputSchema: z.toJSONSchema(z.object(shape), { target: "draft-7", io: "input" }) });
  }, async () => ({}));
  return out;
}
