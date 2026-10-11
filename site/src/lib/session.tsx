/**
 * Signed-in member state from GET /api/me. `status` is loading → guest | member.
 * `error` keeps the last failure that was NOT "signed out" (network down, 5xx), so member pages can
 * show an offline state with a retry instead of sending a signed-in member to /login.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MeResponse } from "../shared/api-types.ts";
import { api, ApiError } from "./api.ts";

interface SessionValue {
  status: "loading" | "guest" | "member";
  me: MeResponse | null;
  /** Last /api/me failure other than 401; null after a successful read. */
  error: ApiError | null;
  /** Re-read /api/me (after login, payment, redeem…). */
  refresh: () => Promise<MeResponse | null>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [status, setStatus] = useState<SessionValue["status"]>("loading");
  const [error, setError] = useState<ApiError | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api<MeResponse>("/api/me");
      setMe(data);
      setStatus("member");
      setError(null);
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setMe(null);
        setStatus("guest");
        setError(null);
        return null;
      }
      setError(err instanceof ApiError ? err : new ApiError("unavailable", 0));
      setStatus((s) => (s === "loading" ? "guest" : s));
      return null;
    }
  }, []);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setMe(null);
    setStatus("guest");
    setError(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo(() => ({ status, me, error, refresh, logout }), [status, me, error, refresh, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession() outside <SessionProvider>");
  return v;
}
