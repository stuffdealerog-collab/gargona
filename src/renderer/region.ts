// The region profile in the editor (note 23 R1.1, §3.2): "ru_by" when the licence, the server's /api/region
// or the creator's own answer says Russia or Belarus, else "std". It never switches a feature off (owner's
// decision 18.10: Russia without feature limits): it orders the brain paths in the wizard (Claude kept,
// without «рекомендуем»), puts text (б) on Gargona's cloud brain, keeps the product-events question from
// opening by itself (telemetry off by default, 23 §3.9) and asks for the acknowledgement (R0.6).
//
//   region.status  {}           → {region: "std" | "ru_by" | null, country?: string | null}   /api/region (stream 1)
//   region.declare {country}    → {ok, region?}                                           the creator's answer (stream 1)
// Both are optional here: an app without them keeps the answer in a local flag and the licence's word.
import { useSyncExternalStore } from "react";
import { countryCode, type AckStatus, type RegionProfile } from "../renderer-next/region";
import { getBrain } from "./brain";
import { flag, setFlag } from "./shell/nav";

/** The creator's answer to «Где вы сейчас находитесь?» (two letters), kept on this computer. */
export const COUNTRY_FLAG = "gargona.country";
/** The creator picked Gargona's cloud brain on the brain step ("cloud"). */
export const BRAIN_FLAG = "gargona.brainMode";

let profile: RegionProfile | null = null;
const listeners = new Set<() => void>();

export function getRegion(): RegionProfile | null {
  return profile;
}
export function setRegion(p: RegionProfile | null): void {
  if (p === profile) return;
  profile = p;
  listeners.forEach((l) => l());
}
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
export function useRegion(): RegionProfile | null {
  return useSyncExternalStore(subscribe, getRegion, getRegion);
}

async function rpcOr<T>(method: string, params?: unknown): Promise<T | null> {
  try {
    const r = await window.gargona.rpc(method, params);
    return r && !r.error ? (r.result as T) : null;
  } catch {
    return null;
  }
}

export function savedCountry(): string | null {
  return countryCode(flag(COUNTRY_FLAG));
}

/** The creator's answer: kept here, and told to the app when it has region.declare. */
export async function declareCountry(country: string): Promise<void> {
  const c = countryCode(country);
  if (!c) return;
  setFlag(COUNTRY_FLAG, c);
  await rpcOr("region.declare", { country: c });
}

/**
 * The server's word (/api/region through the app), or null without it. The boot waits for it at most
 * `waitMs`: an offline or slow network never holds the first screen (the licence and the answer still count).
 */
export async function serverRegion(waitMs = 1500): Promise<RegionProfile | null> {
  const r = await Promise.race([rpcOr<{ region?: unknown }>("region.status", {}), new Promise<null>((res) => window.setTimeout(() => res(null), waitMs))]);
  return r?.region === "ru_by" ? "ru_by" : r?.region === "std" ? "std" : null;
}

/** Tests: an app that cannot read the acknowledgement's status (window.__gargonaRegion.mockAck). */
let ackMock: ((country: string | null) => Promise<AckStatus | null>) | null = null;

/** license.ackStatus in the interface language. */
export async function ackStatus(country: string | null, locale: string): Promise<AckStatus | null> {
  if (ackMock) return ackMock(country);
  return rpcOr<AckStatus>("license.ackStatus", { locale, ...(country ? { country } : {}) });
}

export async function acknowledge(a: { version: string; sha256: string; locale: string; country: string | null }): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await window.gargona.rpc("license.acknowledge", a);
    return r && !r.error ? { ok: true } : { ok: false, error: r?.error || "—" };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * The creator chose Gargona's cloud brain on the brain step: the app is asked first (brain.setMode), and only
 * its yes is kept here. A refusal (no cloud brain in this build, no Brain running) clears the flag and throws,
 * so the brain step takes the choice back.
 */
export async function chooseCloudBrain(): Promise<void> {
  let r: { result?: any; error?: string } | null;
  try {
    r = await window.gargona.rpc("brain.setMode", { mode: "cloud" });
  } catch (e: any) {
    r = { error: String(e?.message || e) };
  }
  if (!r || r.error || r.result?.ok === false) {
    setFlag(BRAIN_FLAG, null);
    throw new Error(r?.error || "the cloud brain was not chosen");
  }
  setFlag(BRAIN_FLAG, "cloud");
}
/**
 * The brain the creator chose: the main process's mode (brain.status().mode, which follows every setMode)
 * wins; the local flag only speaks until the main process has answered once.
 */
export function brainChoice(): "cloud" | null {
  const m = getBrain().mode;
  if (m) return m === "cloud" ? "cloud" : null;
  return flag(BRAIN_FLAG) === "cloud" ? "cloud" : null;
}

// Tests read and set the profile in an unpacked build (a packaged one never installs the hook).
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaRegion = {
    get: getRegion,
    set: setRegion,
    chooseCloudBrain,
    brainChoice,
    mockAck: (fn: typeof ackMock) => {
      ackMock = fn;
    },
  };
