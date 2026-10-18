/**
 * IP networks for the admin allowlist (24 §4.13: /admin and /api/admin/* only from the WireGuard
 * tunnel). Lists are "10.66.66.0/24 fd00:66::/64 203.0.113.7" — CIDRs or single addresses separated
 * by spaces, never commas: Caddy reads the same ADMIN_ALLOWED_NETS for its `remote_ip` matcher, which
 * takes spaces only, and a comma there breaks the whole Caddy config (the site goes down).
 * IPv4-mapped IPv6 addresses (::ffff:10.66.66.2, what a dual-stack socket reports) match IPv4 nets.
 */
import net from "node:net";

export interface NetList {
  readonly entries: readonly string[];
  has(ip: string): boolean;
}

/** Strip brackets, a zone id and the ::ffff: prefix of an IPv4-mapped address. */
export function normalizeIp(raw: string): string {
  let ip = raw.trim().replace(/^\[|\]$/g, "");
  const zone = ip.indexOf("%");
  if (zone > 0) ip = ip.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  return mapped ? mapped[1] : ip;
}

/** Throws on an entry that is not an address or CIDR, and on commas (config errors must be loud). */
export function parseNetList(input: string | readonly string[]): NetList {
  if (typeof input === "string" && input.includes(",")) {
    throw new Error(`separate the entries with spaces, not commas: Caddy reads the same list (remote_ip) — "${input.replace(/\s*,\s*/g, " ").trim()}"`);
  }
  const items = (typeof input === "string" ? input.split(/\s+/) : [...input]).map((s) => s.trim()).filter(Boolean);
  const list = new net.BlockList();
  const entries: string[] = [];
  for (const item of items) {
    const [addrRaw, prefixRaw, extra] = item.split("/");
    const addr = normalizeIp(addrRaw ?? "");
    const family = net.isIP(addr);
    if (!family || extra !== undefined) throw new Error(`not an IP address or CIDR: ${item}`);
    const type = family === 4 ? "ipv4" : "ipv6";
    const max = family === 4 ? 32 : 128;
    const prefix = prefixRaw === undefined ? max : Number(prefixRaw);
    if (!/^\d{1,3}$/.test(prefixRaw ?? String(max)) || prefix > max) throw new Error(`bad prefix length: ${item}`);
    list.addSubnet(addr, prefix, type);
    entries.push(`${addr}/${prefix}`);
  }
  return {
    entries,
    has(ip: string) {
      const a = normalizeIp(ip);
      const family = net.isIP(a);
      if (!family) return false;
      return list.check(a, family === 4 ? "ipv4" : "ipv6");
    },
  };
}

export function isLoopbackIp(ip: string): boolean {
  const a = normalizeIp(ip);
  return a === "::1" || /^127(\.\d{1,3}){3}$/.test(a);
}
