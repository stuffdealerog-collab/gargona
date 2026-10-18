/**
 * A small reader of MaxMind DB files — the format of DB-IP Lite and GeoLite2 (spec: maxmind.github.io/MaxMind-DB).
 * It reads what the checkout rules need (R0.4, К1 criterion 11): the country of an address and its first
 * subdivision. No dependency: the server keeps its supply chain short, and the format is small.
 *
 * Layout: a binary search tree (node_count nodes of two records of record_size bits), 16 zero bytes, the data
 * section, then «\xAB\xCD\xEFMaxMind.com» and the metadata map. Walking the address bit by bit from node 0 ends at
 * node_count (no data) or at a record above it that points into the data section. IPv4 in an IPv6 tree lives
 * under ::/96.
 */
import net from "node:net";

export class MmdbError extends Error {}

const METADATA_MARKER = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from("MaxMind.com", "ascii")]);
/** The marker sits in the last 128 KiB of the file (spec). */
const METADATA_MAX = 128 * 1024;
const MAX_DEPTH = 32;

class Decoder {
  private readonly buf: Buffer;
  /** Pointers are offsets from here: the data section, or the metadata for the metadata map. */
  private readonly base: number;
  /** The decoder never reads past this offset. */
  private readonly end: number;

  constructor(buf: Buffer, base: number, end: number) {
    this.buf = buf;
    this.base = base;
    this.end = end;
  }

  private need(offset: number, n: number): void {
    if (offset < 0 || offset + n > this.end) throw new MmdbError("corrupt database: read past the section");
  }

  private uint(offset: number, size: number): number {
    this.need(offset, size);
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + this.buf[offset + i];
    return v;
  }

  decode(offset: number, depth = 0): { value: unknown; next: number } {
    if (depth > MAX_DEPTH) throw new MmdbError("corrupt database: nesting too deep");
    this.need(offset, 1);
    const ctrl = this.buf[offset++];
    let type = ctrl >> 5;
    if (type === 1) {
      // pointer: 1–4 more bytes, an offset from the section start; the value is read there
      const ss = (ctrl >> 3) & 3;
      const vvv = ctrl & 7;
      let p: number;
      if (ss === 0) p = vvv * 256 + this.uint(offset, 1);
      else if (ss === 1) p = vvv * 65_536 + this.uint(offset, 2) + 2048;
      else if (ss === 2) p = vvv * 16_777_216 + this.uint(offset, 3) + 526_336;
      else p = this.uint(offset, 4);
      return { value: this.decode(this.base + p, depth + 1).value, next: offset + ss + 1 };
    }
    if (type === 0) {
      this.need(offset, 1);
      type = 7 + this.buf[offset++];
    }
    let size = ctrl & 0x1f;
    if (size === 29) size = 29 + this.uint(offset++, 1);
    else if (size === 30) {
      size = 285 + this.uint(offset, 2);
      offset += 2;
    } else if (size === 31) {
      size = 65_821 + this.uint(offset, 3);
      offset += 3;
    }
    switch (type) {
      case 2: // UTF-8 string
        this.need(offset, size);
        return { value: this.buf.toString("utf8", offset, offset + size), next: offset + size };
      case 3: // double
        if (size !== 8) throw new MmdbError("corrupt database: double of the wrong size");
        this.need(offset, 8);
        return { value: this.buf.readDoubleBE(offset), next: offset + 8 };
      case 4: // bytes
        this.need(offset, size);
        return { value: Buffer.from(this.buf.subarray(offset, offset + size)), next: offset + size };
      case 5: // uint16
      case 6: // uint32
      case 9: // uint64
      case 10: // uint128 (only small values are read back as numbers; ids and epochs fit)
        if (size > 16) throw new MmdbError("corrupt database: integer too long");
        return { value: this.uint(offset, size), next: offset + size };
      case 8: {
        // int32
        if (size > 4) throw new MmdbError("corrupt database: int32 too long");
        const u = this.uint(offset, size);
        return { value: size === 4 && u >= 0x8000_0000 ? u - 0x1_0000_0000 : u, next: offset + size };
      }
      case 7: {
        // map: size pairs of a string key and a value
        const out: Record<string, unknown> = {};
        let at = offset;
        for (let i = 0; i < size; i++) {
          const k = this.decode(at, depth + 1);
          if (typeof k.value !== "string") throw new MmdbError("corrupt database: a map key is not a string");
          const v = this.decode(k.next, depth + 1);
          out[k.value] = v.value;
          at = v.next;
        }
        return { value: out, next: at };
      }
      case 11: {
        // array
        const out: unknown[] = [];
        let at = offset;
        for (let i = 0; i < size; i++) {
          const v = this.decode(at, depth + 1);
          out.push(v.value);
          at = v.next;
        }
        return { value: out, next: at };
      }
      case 14: // boolean: the size is the value
        return { value: size !== 0, next: offset };
      case 15: // float
        if (size !== 4) throw new MmdbError("corrupt database: float of the wrong size");
        this.need(offset, 4);
        return { value: this.buf.readFloatBE(offset), next: offset + 4 };
      default:
        throw new MmdbError(`corrupt database: unknown data type ${type}`);
    }
  }
}

export interface MmdbMetadata {
  node_count: number;
  record_size: number;
  ip_version: number;
  database_type: string;
  build_epoch: number | null;
}

export class MmdbReader {
  readonly metadata: MmdbMetadata;
  private readonly buf: Buffer;
  private readonly nodeCount: number;
  private readonly recordSize: 24 | 28 | 32;
  private readonly nodeBytes: number;
  private readonly treeSize: number;
  private readonly data: Decoder;
  private readonly ipv4Start: number;

  constructor(buf: Buffer) {
    this.buf = buf;
    const at = buf.lastIndexOf(METADATA_MARKER);
    if (at < 0 || buf.length - at > METADATA_MAX + METADATA_MARKER.length) throw new MmdbError("not a MaxMind DB file (no metadata)");
    const metaStart = at + METADATA_MARKER.length;
    const meta = new Decoder(buf, metaStart, buf.length).decode(metaStart).value as Record<string, unknown>;
    const int = (k: string) => (typeof meta?.[k] === "number" && Number.isSafeInteger(meta[k]) ? (meta[k] as number) : NaN);
    const nodeCount = int("node_count");
    const recordSize = int("record_size");
    const ipVersion = int("ip_version");
    if (!(nodeCount > 0) || ![24, 28, 32].includes(recordSize) || ![4, 6].includes(ipVersion)) throw new MmdbError("not a MaxMind DB file (bad metadata)");
    this.nodeCount = nodeCount;
    this.recordSize = recordSize as 24 | 28 | 32;
    this.nodeBytes = (recordSize * 2) / 8;
    this.treeSize = this.nodeBytes * nodeCount;
    if (this.treeSize + 16 > at) throw new MmdbError("corrupt database: the tree is larger than the file");
    this.data = new Decoder(buf, this.treeSize + 16, at);
    this.metadata = {
      node_count: nodeCount,
      record_size: recordSize,
      ip_version: ipVersion,
      database_type: typeof meta.database_type === "string" ? meta.database_type : "",
      build_epoch: Number.isFinite(int("build_epoch")) ? int("build_epoch") : null,
    };
    // IPv4 addresses of an IPv6 tree start under ::/96
    let node = 0;
    if (ipVersion === 6) for (let i = 0; i < 96 && node < nodeCount; i++) node = this.record(node, 0);
    this.ipv4Start = node;
  }

  private record(node: number, bit: 0 | 1): number {
    const o = node * this.nodeBytes;
    const b = this.buf;
    if (this.recordSize === 24) {
      const p = o + bit * 3;
      return b[p] * 65_536 + b[p + 1] * 256 + b[p + 2];
    }
    if (this.recordSize === 28) {
      return bit === 0
        ? ((b[o + 3] & 0xf0) >> 4) * 16_777_216 + b[o] * 65_536 + b[o + 1] * 256 + b[o + 2]
        : (b[o + 3] & 0x0f) * 16_777_216 + b[o + 4] * 65_536 + b[o + 5] * 256 + b[o + 6];
    }
    return b.readUInt32BE(o + bit * 4);
  }

  /** The data record of the network the address belongs to, or null (unknown address, not in the database). */
  lookup(ip: string): unknown {
    let addr = ip.trim();
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(addr);
    if (mapped) addr = mapped[1];
    const family = net.isIP(addr);
    if (!family) return null;
    let bytes: number[];
    let node: number;
    if (family === 4) {
      bytes = addr.split(".").map(Number);
      node = this.ipv4Start;
    } else {
      if (this.metadata.ip_version === 4) return null;
      bytes = ipv6Bytes(addr);
      node = 0;
    }
    for (let i = 0; i < bytes.length * 8 && node < this.nodeCount; i++) node = this.record(node, ((bytes[i >> 3] >> (7 - (i & 7))) & 1) as 0 | 1);
    if (node <= this.nodeCount) return null;
    return this.data.decode(this.treeSize + (node - this.nodeCount)).value;
  }
}

/** The 16 bytes of an IPv6 address (handles «::» and an embedded IPv4 tail). */
function ipv6Bytes(ip: string): number[] {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s = s.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const groups = [...h, ...(tail !== undefined ? Array(8 - h.length - t.length).fill("0") : []), ...t];
  const out: number[] = [];
  for (const g of groups) {
    const v = parseInt(g || "0", 16);
    out.push(v >> 8, v & 0xff);
  }
  return out;
}
