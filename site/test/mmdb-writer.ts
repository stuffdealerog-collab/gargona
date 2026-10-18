/**
 * Test helper: writes a small MaxMind DB file (spec: maxmind.github.io/MaxMind-DB) so the reader in
 * server/lib/mmdb.ts is checked against the format itself, not against a downloaded database. An IPv6 tree; IPv4
 * networks live under ::/96 as in DB-IP and GeoLite2 files. Data values: maps, arrays, strings, unsigned ints,
 * booleans; repeated values go through pointers, like real files.
 */
import net from "node:net";

export type MmdbValue = string | number | boolean | MmdbValue[] | { [k: string]: MmdbValue };
type Value = MmdbValue;

function ctrl(type: number, size: number): Buffer {
  const head: number[] = [];
  const ext = type > 7;
  let sizeBits: number;
  const extra: number[] = [];
  if (size < 29) sizeBits = size;
  else if (size < 285) {
    sizeBits = 29;
    extra.push(size - 29);
  } else if (size < 65_821) {
    sizeBits = 30;
    const v = size - 285;
    extra.push(v >> 8, v & 0xff);
  } else {
    sizeBits = 31;
    const v = size - 65_821;
    extra.push((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  }
  head.push(((ext ? 0 : type) << 5) | sizeBits);
  if (ext) head.push(type - 7);
  return Buffer.from([...head, ...extra]);
}

function uintBytes(v: number): number[] {
  const out: number[] = [];
  let x = v;
  while (x > 0) {
    out.unshift(x % 256);
    x = Math.floor(x / 256);
  }
  return out;
}

class Encoder {
  private readonly parts: Buffer[] = [];
  private size = 0;
  private readonly strings = new Map<string, number>();

  private push(b: Buffer): number {
    const at = this.size;
    this.parts.push(b);
    this.size += b.length;
    return at;
  }

  /** A pointer (2-byte form) to an earlier offset of the section. */
  private pointer(to: number): Buffer {
    if (to < 2048) return Buffer.from([0x20 | (to >> 8), to & 0xff]);
    const v = to - 2048;
    return Buffer.from([0x28 | ((v >> 16) & 7), (v >> 8) & 0xff, v & 0xff]);
  }

  /** Append a value; returns its offset. Strings seen before are written as pointers. */
  write(v: Value): number {
    if (typeof v === "string") {
      const seen = this.strings.get(v);
      if (seen !== undefined) return this.push(this.pointer(seen));
      const b = Buffer.from(v, "utf8");
      const at = this.push(Buffer.concat([ctrl(2, b.length), b]));
      this.strings.set(v, at);
      return at;
    }
    if (typeof v === "boolean") return this.push(ctrl(14, v ? 1 : 0));
    if (typeof v === "number") {
      const bytes = uintBytes(v);
      return this.push(Buffer.concat([ctrl(bytes.length <= 2 ? 5 : bytes.length <= 4 ? 6 : 9, bytes.length), Buffer.from(bytes)]));
    }
    if (Array.isArray(v)) {
      const at = this.push(ctrl(11, v.length));
      for (const x of v) this.write(x);
      return at;
    }
    const entries = Object.entries(v);
    const at = this.push(ctrl(7, entries.length));
    for (const [k, x] of entries) {
      this.write(k);
      this.write(x);
    }
    return at;
  }

  bytes(): Buffer {
    return Buffer.concat(this.parts);
  }
}

interface TrieNode {
  kids: [TrieNode | number | null, TrieNode | number | null];
  id: number;
}

function networkBits(cidr: string): number[] {
  const [addr, lenStr] = cidr.split("/");
  const len = Number(lenStr);
  let bytes: number[];
  let prefix: number;
  if (net.isIPv4(addr)) {
    bytes = [...Array(12).fill(0), ...addr.split(".").map(Number)];
    prefix = 96 + len;
  } else {
    const full = new URL(`http://[${addr}]`).hostname.slice(1, -1);
    const [h, t] = full.split("::");
    const hs = h ? h.split(":") : [];
    const ts = t !== undefined ? (t ? t.split(":") : []) : [];
    const groups = [...hs, ...(t !== undefined ? Array(8 - hs.length - ts.length).fill("0") : []), ...ts];
    bytes = groups.flatMap((g) => {
      const v = parseInt(g || "0", 16);
      return [v >> 8, v & 0xff];
    });
    prefix = len;
  }
  const bits: number[] = [];
  for (let i = 0; i < prefix; i++) bits.push((bytes[i >> 3] >> (7 - (i & 7))) & 1);
  return bits;
}

/** A MaxMind DB file with `entries` (CIDR → data record). */
export function buildMmdb(entries: Array<{ network: string; data: Value }>, opts: { recordSize?: 24 | 28 | 32; databaseType?: string } = {}): Buffer {
  const recordSize = opts.recordSize ?? 24;
  const enc = new Encoder();
  const nodes: TrieNode[] = [];
  const newNode = (): TrieNode => {
    const n: TrieNode = { kids: [null, null], id: nodes.length };
    nodes.push(n);
    return n;
  };
  const root = newNode();
  for (const e of entries) {
    const dataAt = enc.write(e.data);
    const bits = networkBits(e.network);
    let n = root;
    for (let i = 0; i < bits.length - 1; i++) {
      const k = n.kids[bits[i]];
      if (k && typeof k === "object") n = k;
      else {
        const m = newNode();
        n.kids[bits[i]] = m;
        n = m;
      }
    }
    n.kids[bits[bits.length - 1]] = -1 - dataAt; // a data leaf, resolved below
  }
  const nodeCount = nodes.length;
  const recordValue = (k: TrieNode | number | null): number => (k === null ? nodeCount : typeof k === "object" ? k.id : nodeCount + 16 + (-1 - k));
  const nodeBytes = (recordSize * 2) / 8;
  const tree = Buffer.alloc(nodeCount * nodeBytes);
  for (const n of nodes) {
    const o = n.id * nodeBytes;
    const [l, r] = [recordValue(n.kids[0]), recordValue(n.kids[1])];
    if (recordSize === 24) {
      tree.writeUIntBE(l, o, 3);
      tree.writeUIntBE(r, o + 3, 3);
    } else if (recordSize === 28) {
      tree.writeUIntBE(l & 0xffffff, o, 3);
      tree[o + 3] = (((l >> 24) & 0x0f) << 4) | ((r >> 24) & 0x0f);
      tree.writeUIntBE(r & 0xffffff, o + 4, 3);
    } else {
      tree.writeUInt32BE(l, o);
      tree.writeUInt32BE(r, o + 4);
    }
  }
  const meta = new Encoder();
  meta.write({
    binary_format_major_version: 2,
    binary_format_minor_version: 0,
    build_epoch: 1_760_000_000,
    database_type: opts.databaseType ?? "Gargona-Test-Country",
    description: { en: "test database" },
    ip_version: 6,
    languages: ["en"],
    node_count: nodeCount,
    record_size: recordSize,
  });
  return Buffer.concat([tree, Buffer.alloc(16), enc.bytes(), Buffer.from([0xab, 0xcd, 0xef]), Buffer.from("MaxMind.com", "ascii"), meta.bytes()]);
}
