// Locations shared by the editor (Electron main), the MCP bridge and the installers.
//
// Everything lives under ~/.gargona on purpose: the Microsoft Store (MSIX) build of Claude Desktop
// virtualizes %APPDATA% / %LOCALAPPDATA% for every process it starts, including our MCP bridge and
// any editor the bridge launches. A bridge.json written under %APPDATA% by an editor started from a
// desktop shortcut would be invisible to a bridge started by Claude Desktop (and vice versa), and the
// bridge would launch a second, empty editor. The user profile root is not virtualized.
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

let migrated = false;

export function gargonaHome(): string {
  const override = process.env.GARGONA_HOME;
  const dir = override && override.trim() ? override : path.join(os.homedir(), ".gargona");
  if (!migrated && !override) {
    migrated = true;
    // One-time move of data from the previous product name.
    const legacy = path.join(os.homedir(), ".fablecut");
    try {
      if (!fs.existsSync(dir) && fs.existsSync(legacy)) fs.renameSync(legacy, dir);
    } catch {
      /* in use: start fresh */
    }
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore: callers surface the error when they write */
  }
  return dir;
}

export function bridgeFilePath(): string {
  return path.join(gargonaHome(), "bridge.json");
}

export function dataDir(): string {
  return path.join(gargonaHome(), "data");
}

export function cacheDir(): string {
  return path.join(gargonaHome(), "cache");
}

/** Workspace for files the studio creates (motion compositions, downloads, renders). */
export function workspaceDir(...parts: string[]): string {
  const d = path.join(gargonaHome(), "workspace", ...parts);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
