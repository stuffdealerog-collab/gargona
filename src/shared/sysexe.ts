// Windows system programs by absolute path. A bare name ("where", "powershell.exe") is searched in the
// current folder first and then on PATH, so a planted where.exe / powershell.exe in the user's profile or
// a project folder would run instead. Other platforms: the bare name (their PATH lookup has no cwd).
import path from "node:path";

/** System32 of this Windows (64-bit for the 64-bit Gargona). */
export function system32(): string {
  return path.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32");
}

/** `where`, `taskkill`, `tasklist`, `cmd`, `powershell` → their System32 path on Windows; other names unchanged. */
export function sysExe(name: "where" | "taskkill" | "tasklist" | "cmd" | "powershell"): string {
  if (process.platform !== "win32") return name === "where" ? "which" : name;
  if (name === "powershell") return path.join(system32(), "WindowsPowerShell", "v1.0", "powershell.exe");
  return path.join(system32(), `${name}.exe`);
}
