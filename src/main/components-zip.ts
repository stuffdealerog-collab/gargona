// Minimal ZIP reader for Settings › Components: lists the central directory and extracts chosen
// entries (stored or deflated, ZIP64 aware), checking every file's CRC-32 and size. No dependencies:
// FFmpeg and uv ship as .zip, and only a few files of each archive are needed.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ComponentError, cancelled } from "./components-net";

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
  isDir: boolean;
  encrypted: boolean;
}

const bad = (why: string) => new ComponentError("failed", `broken archive: ${why}`);

async function readAt(fh: fs.promises.FileHandle, pos: number, len: number): Promise<Buffer> {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  if (bytesRead !== len) throw bad("unexpected end of file");
  return b;
}

const u64 = (b: Buffer, o: number) => {
  const v = b.readBigUInt64LE(o);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw bad("entry too large");
  return Number(v);
};

/** Every entry of the archive (central directory order). */
export async function listZip(file: string): Promise<ZipEntry[]> {
  const fh = await fs.promises.open(file, "r");
  try {
    const size = (await fh.stat()).size;
    if (size < 22) throw bad("too small");
    const tailLen = Math.min(size, 22 + 65535);
    const tail = await readAt(fh, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw bad("no end of central directory (not a zip?)");
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      // ZIP64: the locator sits right before the classic record.
      const locPos = size - tailLen + eocd - 20;
      if (locPos < 0) throw bad("ZIP64 locator missing");
      const loc = await readAt(fh, locPos, 20);
      if (loc.readUInt32LE(0) !== 0x07064b50) throw bad("ZIP64 locator missing");
      const rec = await readAt(fh, u64(loc, 8), 56);
      if (rec.readUInt32LE(0) !== 0x06064b50) throw bad("ZIP64 record missing");
      count = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }
    if (cdOffset + cdSize > size) throw bad("central directory out of range");
    const cd = await readAt(fh, cdOffset, cdSize);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw bad("bad central directory entry");
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      let compressedSize = cd.readUInt32LE(p + 20);
      let uncompressed = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const nameBuf = cd.subarray(p + 46, p + 46 + nameLen);
      const name = (flags & 0x800 ? nameBuf.toString("utf8") : nameBuf.toString("latin1")).replace(/\\/g, "/");
      // ZIP64 extra field: the 0xffffffff values follow in a fixed order.
      let x = p + 46 + nameLen;
      const xEnd = x + extraLen;
      while (x + 4 <= xEnd) {
        const id = cd.readUInt16LE(x);
        const len = cd.readUInt16LE(x + 2);
        if (id === 0x0001) {
          let q = x + 4;
          if (uncompressed === 0xffffffff) (uncompressed = u64(cd, q)), (q += 8);
          if (compressedSize === 0xffffffff) (compressedSize = u64(cd, q)), (q += 8);
          if (offset === 0xffffffff) offset = u64(cd, q);
        }
        x += 4 + len;
      }
      out.push({ name, method, crc, compressedSize, size: uncompressed, offset, isDir: name.endsWith("/"), encrypted: !!(flags & 1) });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** True for a safe relative entry name (no absolute paths, drive letters or ".."). */
export function safeEntryName(name: string): boolean {
  if (!name || name.startsWith("/") || /^[a-z]:/i.test(name) || name.includes("\0")) return false;
  return !name.split("/").some((s) => s === "..");
}

/**
 * Extract entries to the given destination files. `onProgress` gets uncompressed bytes written so far
 * and the total of the chosen entries.
 */
export async function extractZip(file: string, items: { entry: ZipEntry; dest: string }[], o: { signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void } = {}): Promise<void> {
  const total = items.reduce((a, i) => a + i.entry.size, 0);
  let done = 0;
  const fh = await fs.promises.open(file, "r");
  let dataStarts: number[];
  try {
    dataStarts = [];
    for (const { entry } of items) {
      if (!safeEntryName(entry.name)) throw bad(`unsafe entry name ${entry.name}`);
      if (entry.encrypted) throw new ComponentError("unsupported", `encrypted archive entry ${entry.name}`);
      if (entry.method !== 0 && entry.method !== 8) throw new ComponentError("unsupported", `compression method ${entry.method} (${entry.name})`);
      const lh = await readAt(fh, entry.offset, 30);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw bad(`bad local header for ${entry.name}`);
      dataStarts.push(entry.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28));
    }
  } finally {
    await fh.close();
  }
  for (let i = 0; i < items.length; i++) {
    const { entry, dest } = items[i];
    if (o.signal?.aborted) throw cancelled();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (entry.isDir) {
      fs.mkdirSync(dest, { recursive: true });
      continue;
    }
    let crc = 0;
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        crc = zlib.crc32(chunk, crc);
        size += chunk.length;
        done += chunk.length;
        o.onProgress?.(done, total);
        cb(null, chunk);
      },
    });
    if (!entry.compressedSize) {
      if (entry.size) throw bad(`${entry.name} has no data`);
      fs.writeFileSync(dest, Buffer.alloc(0));
      continue;
    }
    const src = fs.createReadStream(file, { start: dataStarts[i], end: dataStarts[i] + entry.compressedSize - 1, highWaterMark: 1 << 20 });
    const out = fs.createWriteStream(dest);
    try {
      if (entry.method === 8) await pipeline(src, zlib.createInflateRaw(), meter, out, { signal: o.signal });
      else await pipeline(src, meter, out, { signal: o.signal });
    } catch (e: any) {
      if (o.signal?.aborted) throw cancelled();
      if (e instanceof ComponentError) throw e;
      if (e?.code === "ENOSPC") throw new ComponentError("disk", "not enough disk space");
      throw bad(`${entry.name}: ${e?.message || e}`);
    }
    if (size !== entry.size || crc >>> 0 !== entry.crc >>> 0) throw bad(`${entry.name} failed its CRC check`);
  }
}
