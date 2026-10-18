// Text files people bring from their own machines: Windows PowerShell 5 writes `>` redirections as UTF-16LE
// with a BOM, Notepad may add a UTF-8 BOM. The craft scripts read JSON and JSON lines through this.
import fs from "node:fs";

/** A file (or stdin for 0) as text: UTF-16LE/BE with a BOM decoded, a UTF-8 BOM dropped. */
export function readText(file) {
  const b = fs.readFileSync(file);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString("utf16le");
  if (b[0] === 0xfe && b[1] === 0xff) {
    const le = Buffer.from(b.subarray(2));
    for (let i = 0; i + 1 < le.length; i += 2) [le[i], le[i + 1]] = [le[i + 1], le[i]];
    return le.toString("utf16le");
  }
  const s = b.toString("utf8");
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
