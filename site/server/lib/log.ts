/**
 * Tiny structured logger. Never log secrets, tokens, raw webhook bodies or card data.
 *
 * As a second line of defence (24 §4.13: whoever reads `docker logs` must not collect secrets) every
 * line goes through `redact()`: configured secret values (bot token, webhook secrets, provider keys)
 * and anything that looks like one — a bot token, a Bearer token, `deviceCode=`/`token=` in a URL,
 * a licence key — is replaced, and meta fields named like secrets are dropped to «[redacted]».
 */
export type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export const REDACTED = "[redacted]";

/** Meta keys whose values are never written. */
const SECRET_KEY = /(secret|token|password|passwd|authorization|cookie|api[-_]?key|signature|device[-_]?code|refresh|private|credential)/i;

const PATTERNS: Array<[RegExp, string]> = [
  // Telegram bot token: <bot id>:<35 chars>
  [/(?<![0-9])\d{6,12}:[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])/g, REDACTED],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  // secrets in query strings and form bodies
  [/([?&;](?:deviceCode|device_code|token|code|state|secret|key|api_key|password)=)[^&\s"'#]+/gi, `$1${REDACTED}`],
  // Telegram webhook secret header and provider key headers written as text
  [/(x-telegram-bot-api-secret-token|x-api-key)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, `$1$2${REDACTED}`],
  // licence keys GRG-XXXX-XXXX-XXXX (only the last four may appear, as in the admin list)
  [/\bGRG-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-([A-HJ-NP-Z2-9]{4})\b/gi, "GRG-••••-••••-$1"],
];

export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join(REDACTED);
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

function scrubMeta(value: unknown, depth = 0): unknown {
  if (depth > 4 || value == null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrubMeta(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? REDACTED : scrubMeta(v, depth + 1);
  return out;
}

export interface LoggerOptions {
  /** Exact secret values to cut from every line (from the config). */
  secrets?: readonly (string | null | undefined)[];
}

export function createLogger(level: Level = "info", sink: (line: string) => void = (l) => console.log(l), opts: LoggerOptions = {}): Logger {
  const min = ORDER[level];
  const secrets = (opts.secrets ?? []).filter((s): s is string => typeof s === "string" && s.length >= 6);
  const write = (lvl: Level, msg: string, meta?: Record<string, unknown>) => {
    if (ORDER[lvl] < min) return;
    const time = new Date().toISOString();
    const extra = meta && Object.keys(meta).length ? ` ${JSON.stringify(scrubMeta(meta))}` : "";
    sink(redact(`${time} ${lvl.toUpperCase().padEnd(5)} ${msg}${extra}`, secrets));
  };
  return {
    debug: (m, x) => write("debug", m, x),
    info: (m, x) => write("info", m, x),
    warn: (m, x) => write("warn", m, x),
    error: (m, x) => write("error", m, x),
  };
}

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
