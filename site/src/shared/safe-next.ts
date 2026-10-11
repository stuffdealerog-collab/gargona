/**
 * Post-login redirect target (`?next=`): a same-site path only. Used by the server (stored `next`
 * of OAuth / bot / email sign-ins) and by the SPA (Login page), so both refuse the same inputs:
 * absolute URLs, protocol-relative `//host`, backslashes (`/\host` is `//host` to browsers),
 * control characters and whitespace (`/%09/host`), overly long values.
 * Isomorphic module.
 */
export function safeNext(next: unknown, fallback = "/app"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 300) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u0020\u007f]/.test(next)) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  // the decoded form must not turn into something a browser or router reads as another origin
  // eslint-disable-next-line no-control-regex
  if (decoded.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decoded)) return fallback;
  try {
    const u = new URL(next, "http://self.invalid");
    if (u.origin !== "http://self.invalid") return fallback;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return fallback;
  }
}
