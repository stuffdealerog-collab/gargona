/**
 * Read one API resource in a component: `{ data, error, loading, reload }`.
 * The request is re-sent when `url` changes; a stale response never overwrites a newer one.
 * Pass `null` as the url to skip the request.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.ts";

export interface ApiResource<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<T | null>;
  set: (data: T) => void;
}

export function useApi<T>(url: string | null): ApiResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(url !== null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (url === null) return null;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(url);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
      return d;
    } catch (e) {
      if (n === seq.current) setError(e);
      return null;
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload, set: setData };
}
