// Build-time product settings: which site licences come from, whether a licence is required, where
// updates are published, and the release channel. scripts/release.mjs writes build/product.json for a
// build and electron-builder copies it into the app root; a dev checkout reads build/product.json.
// Environment variables override the file (GARGONA_LICENSE_URL, GARGONA_LICENSE_REQUIRED, GARGONA_UPDATE_URL).
//
// Plain Node on purpose (no electron import): tests and the MCP bridge load it outside Electron.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ProductChannel = "stable" | "qa";

export interface Product {
  /** Origin of the Gargona site that issues licences, or null (dev: http://localhost:8787). */
  licenseUrl: string | null;
  /** Editing needs an active licence. */
  licenseRequired: boolean;
  /** Folder that holds latest.yml / qa.yml and the Core installer (electron-updater generic feed), or null: no updates. */
  updateUrl: string | null;
  channel: ProductChannel;
}

export const DEV_PRODUCT: Product = { licenseUrl: null, licenseRequired: false, updateUrl: null, channel: "stable" };

/** The app root (folder with package.json; resources/app.asar in a packaged build). */
export function appRootDir(): string {
  return path.resolve(__dirname, "..", "..", "..");
}

/**
 * Real-file twin of a path inside app.asar: files listed in asarUnpack (tools/, assets/, skills/,
 * scripts/) live in app.asar.unpacked, and only those paths work for other programs (Python,
 * PowerShell, FFmpeg). Paths outside an asar are returned unchanged.
 */
export function unpackedPath(p: string): string {
  return p.replace(/([\\/])app\.asar(?=$|[\\/])/i, "$1app.asar.unpacked");
}

const fileCache = new Map<string, Partial<Product> | null>();

function readFile(root: string): Partial<Product> | null {
  if (fileCache.has(root)) return fileCache.get(root)!;
  let v: Partial<Product> | null = null;
  for (const f of [path.join(root, "product.json"), path.join(root, "build", "product.json")]) {
    try {
      const j = JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
      if (j && typeof j === "object" && !Array.isArray(j)) {
        v = j;
        break;
      }
    } catch {
      /* missing or unreadable: next candidate */
    }
  }
  fileCache.set(root, v);
  return v;
}

const url = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : null;
};

/**
 * An API base the app appends paths to and sends a token with (the gateway, the licence server): http(s) with a host and
 * no user name, password, query or fragment ("https://u:p@host/?x" would carry them into every call).
 */
const apiBase = (v: unknown): string | null => {
  const s = url(v);
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!u.hostname || u.username || u.password || u.search || u.hash || s.includes("?") || s.includes("#")) return null;
  return s;
};

/** A packaged build (the app runs from resources/app.asar), not a developer checkout. */
export function isPackagedApp(root: string = appRootDir()): boolean {
  return /[\\/]app\.asar$/i.test(root) || /[\\/]app\.asar[\\/]/i.test(root);
}

/**
 * Normalised product settings: product.json (or build/product.json in dev), then environment overrides.
 * A packaged STABLE build ignores the overrides: what a customer runs is exactly what was built (a
 * GARGONA_LICENSE_REQUIRED=0 must not switch the subscription off, a GARGONA_UPDATE_URL must not point
 * updates elsewhere). Developer checkouts and the QA flavour keep them (tests, local feeds).
 */
export function product(root: string = appRootDir()): Product {
  const f = readFile(root) || {};
  const out: Product = {
    licenseUrl: apiBase(f.licenseUrl),
    licenseRequired: f.licenseRequired === true,
    updateUrl: url(f.updateUrl),
    channel: f.channel === "qa" ? "qa" : "stable",
  };
  const env = process.env;
  const locked = out.channel === "stable" && isPackagedApp(root);
  if (!locked) {
    if (env.GARGONA_LICENSE_URL !== undefined) out.licenseUrl = apiBase(env.GARGONA_LICENSE_URL);
    if (env.GARGONA_LICENSE_REQUIRED !== undefined && env.GARGONA_LICENSE_REQUIRED.trim() !== "") out.licenseRequired = env.GARGONA_LICENSE_REQUIRED.trim() === "1";
    if (env.GARGONA_UPDATE_URL !== undefined) out.updateUrl = url(env.GARGONA_UPDATE_URL);
  }
  // a licence server is only trusted over https (localhost excepted, for development)
  if (out.licenseUrl && locked && !/^https:\/\//i.test(out.licenseUrl)) out.licenseUrl = null;
  if (out.licenseUrl) out.licenseUrl = out.licenseUrl.replace(/\/+$/, "");
  if (out.updateUrl && !out.updateUrl.endsWith("/")) out.updateUrl += "/";
  return out;
}

/**
 * Base address of Gargona's cloud gateway (the Cloud head, E6.2; the cloud brain), or null: this build
 * has no cloud. product.json `gatewayUrl` (scripts/release.mjs --gateway-url writes it); the
 * GARGONA_GATEWAY_URL environment variable overrides it in a developer checkout and the QA flavour,
 * never in a packaged stable build, which also trusts only https. Kept apart from product() so the
 * Product shape stays what the licence and update code compare.
 */
export function gatewayUrl(root: string = appRootDir()): string | null {
  const f = (readFile(root) || {}) as Partial<Product> & { gatewayUrl?: unknown };
  let u = apiBase(f.gatewayUrl);
  const locked = f.channel !== "qa" && isPackagedApp(root);
  if (!locked && process.env.GARGONA_GATEWAY_URL !== undefined) u = apiBase(process.env.GARGONA_GATEWAY_URL);
  if (u && locked && !/^https:\/\//i.test(u)) u = null;
  return u ? u.replace(/\/+$/, "") : null;
}

/** Forget the cached product.json (tests). */
export function resetProductCache(): void {
  fileCache.clear();
}

/** Windows AppUserModelID / electron-builder appId of this flavour. */
export function appId(p: Product = product()): string {
  return p.channel === "qa" ? "com.artificium.gargona.qa" : "com.artificium.gargona";
}

/**
 * Data folder of a packaged flavour when GARGONA_HOME is not set: the QA flavour keeps everything in
 * ~/.gargona-qa, apart from a real Gargona and a developer's ~/.gargona (bridge.json, projects list,
 * licence). null: the default ~/.gargona.
 */
export function flavorHome(p: Product = product()): string | null {
  return p.channel === "qa" ? path.join(os.homedir(), ".gargona-qa") : null;
}
