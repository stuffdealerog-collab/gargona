// React state for the licence: the current status (with main-process pushes), the Telegram device
// link with its polling loop, and key redemption. All three take the injected LicenseClient.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deriveLicenseView, toLicenseError, type LicenseView } from "./model";
import type { DeviceLink, LicenseClient, LicenseErrorShape, LicenseStatus } from "./types";

// ── status ──

export interface LicenseState {
  /** null until the first status() answers */
  status: LicenseStatus | null;
  view: LicenseView | null;
  error: LicenseErrorShape | null;
  loading: boolean;
  refresh(): Promise<LicenseStatus | null>;
  /** set from a flow result (device link, key) without another round trip */
  set(status: LicenseStatus): void;
}

export function useLicenseStatus(client: LicenseClient, initial?: LicenseStatus | null): LicenseState {
  const [status, setStatus] = useState<LicenseStatus | null>(initial ?? null);
  const [error, setError] = useState<LicenseErrorShape | null>(null);
  const [loading, setLoading] = useState(!initial);
  const alive = useRef(true);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const s = await client.status();
      if (alive.current) {
        setStatus(s);
        setError(null);
      }
      return s;
    } catch (e) {
      if (alive.current) setError(toLicenseError(e));
      return null;
    } finally {
      if (alive.current) {
        setLoading(false);
        setNow(Date.now());
      }
    }
  }, [client]);

  useEffect(() => {
    alive.current = true;
    if (!initial) void refresh();
    const off = client.subscribe?.((s) => {
      setStatus(s);
      setNow(Date.now());
    });
    // days left change at midnight-ish: re-derive every 10 minutes
    const tick = window.setInterval(() => setNow(Date.now()), 600_000);
    return () => {
      alive.current = false;
      off?.();
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const view = useMemo(() => (status ? deriveLicenseView(status, now) : null), [status, now]);
  const set = useCallback((s: LicenseStatus) => {
    setStatus(s);
    setNow(Date.now());
  }, []);
  return { status, view, error, loading, refresh, set };
}

// ── Telegram device link ──

export type LinkPhase =
  | "idle" // not started
  | "starting" // POST /api/device/start in flight
  | "waiting" // code shown, polling
  | "expired" // the code's TTL passed (or the user cancelled in the bot)
  | "error" // could not get a code (offline, server)
  | "done"; // the bot confirmed; `result` holds the status (may be device_limit)

export interface DeviceLinkState {
  phase: LinkPhase;
  link: DeviceLink | null;
  /** ms until the code expires (ticks every second while waiting) */
  remaining: number;
  error: LicenseErrorShape | null;
  /** polling hit the network but keeps retrying */
  retrying: boolean;
  result: LicenseStatus | null;
  start(): void;
  stop(): void;
}

const DEFAULT_TTL = 10 * 60_000;
const DEFAULT_INTERVAL = 3;
const MAX_BACKOFF = 30;

export function useDeviceLink(client: LicenseClient, opts: { auto?: boolean; onLinked?: (s: LicenseStatus) => void } = {}): DeviceLinkState {
  const { auto = true } = opts;
  const [phase, setPhase] = useState<LinkPhase>("idle");
  const [link, setLink] = useState<DeviceLink | null>(null);
  const [error, setError] = useState<LicenseErrorShape | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState<LicenseStatus | null>(null);
  const [remaining, setRemaining] = useState(0);
  const gen = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const ticker = useRef<number | undefined>(undefined);
  const onLinked = useRef(opts.onLinked);
  onLinked.current = opts.onLinked;

  const clear = () => {
    window.clearTimeout(timer.current);
    window.clearInterval(ticker.current);
  };

  const stop = useCallback(() => {
    gen.current++;
    clear();
  }, []);

  const start = useCallback(() => {
    const my = ++gen.current;
    clear();
    setPhase("starting");
    setError(null);
    setRetrying(false);
    setResult(null);
    void (async () => {
      let l: DeviceLink;
      try {
        l = await client.startDeviceLink();
      } catch (e) {
        if (my !== gen.current) return;
        setError(toLicenseError(e));
        setPhase("error");
        return;
      }
      if (my !== gen.current) return;
      const expiresAt = l.expiresAt ? Date.parse(l.expiresAt) : Date.now() + DEFAULT_TTL;
      let interval = Math.max(1, l.interval ?? DEFAULT_INTERVAL);
      let failures = 0;
      setLink(l);
      setPhase("waiting");
      setRemaining(Math.max(0, expiresAt - Date.now()));
      ticker.current = window.setInterval(() => {
        if (my !== gen.current) return;
        const left = Math.max(0, expiresAt - Date.now());
        setRemaining(left);
        if (left <= 0) {
          clear();
          setPhase("expired");
          setError({ code: "code_expired" });
        }
      }, 1000);
      const tick = async () => {
        if (my !== gen.current) return;
        if (Date.now() >= expiresAt) return;
        try {
          const s = await client.poll();
          if (my !== gen.current) return;
          failures = 0;
          setRetrying(false);
          if (s) {
            clear();
            setResult(s);
            setPhase("done");
            onLinked.current?.(s);
            return;
          }
        } catch (e) {
          if (my !== gen.current) return;
          const err = toLicenseError(e);
          if (err.code === "code_expired" || err.code === "denied") {
            clear();
            setError(err);
            setPhase("expired");
            return;
          }
          if (err.code === "device_limit") {
            clear();
            setError(err);
            setPhase("done");
            return;
          }
          if (err.code === "rate_limited") interval = Math.min(MAX_BACKOFF, Math.max(interval + 2, err.retryAfter ?? 0));
          else {
            failures++;
            if (failures >= 2) setRetrying(true);
            interval = Math.min(MAX_BACKOFF, interval * 1.5);
          }
        }
        timer.current = window.setTimeout(tick, interval * 1000);
      };
      timer.current = window.setTimeout(tick, interval * 1000);
    })();
  }, [client]);

  useEffect(() => {
    if (auto) start();
    return () => {
      gen.current++;
      clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  return { phase, link, remaining, error, retrying, result, start, stop };
}

// ── key ──

export interface KeyRedeemState {
  busy: boolean;
  error: LicenseErrorShape | null;
  /** increments on each failed attempt (drives the shake) */
  attempt: number;
  submit(fullKey: string): Promise<LicenseStatus | null>;
  reset(): void;
}

export function useKeyRedeem(client: LicenseClient, opts: { onRedeemed?: (s: LicenseStatus) => void } = {}): KeyRedeemState {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LicenseErrorShape | null>(null);
  const [attempt, setAttempt] = useState(0);
  const onRedeemed = useRef(opts.onRedeemed);
  onRedeemed.current = opts.onRedeemed;
  const submit = useCallback(
    async (key: string) => {
      setBusy(true);
      setError(null);
      try {
        const s = await client.redeemKey(key);
        if (s.kind === "device_limit") {
          setError({ code: "device_limit", devices: s.devices ?? undefined });
          setAttempt((a) => a + 1);
        }
        onRedeemed.current?.(s);
        return s;
      } catch (e) {
        setError(toLicenseError(e));
        setAttempt((a) => a + 1);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client],
  );
  const reset = useCallback(() => setError(null), []);
  return { busy, error, attempt, submit, reset };
}
