/**
 * /activate?code=K7Q2MX — confirm linking the desktop app (the app shows this link and the code,
 * DESIGN.md §5.13). Signed out → sign in and come back with the same code. The device (name,
 * system, version) is shown before confirming, as a phishing guard. Success: the member card flips
 * in and the app activates by itself on its next poll.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconAlert, IconMonitor } from "../components/Icons.tsx";
import { MemberCard } from "../components/member/MemberCard.tsx";
import { IconClock } from "../components/member/icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import { useSession } from "../lib/session.tsx";
import { formatUserCode, normalizeUserCode } from "../shared/codes.ts";
import type { DeviceLookupResponse, EntitlementView } from "../shared/api-types.ts";
import { entKind, planName, platformLabel, shortDate } from "./app/model.ts";
import "./focus.css";
import { okina } from "../components/Okina.tsx";

export default function Activate() {
  const { t, tp, fmt } = useI18n();
  const { status, me, refresh } = useSession();
  const config = useConfig();
  const [params, setParams] = useSearchParams();
  const urlCode = normalizeUserCode(params.get("code") ?? "");
  const [code, setCode] = useState(() => formatUserCode(params.get("code") ?? ""));
  const [device, setDevice] = useState<DeviceLookupResponse | null>(null);
  const [result, setResult] = useState<{ kind: "done"; ent: EntitlementView } | { kind: "denied" } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const lookup = useCallback(async (raw: string) => {
    const c = normalizeUserCode(raw);
    setError(null);
    setDevice(null);
    if (!c) return;
    setBusy(true);
    try {
      setDevice(await api<DeviceLookupResponse>(`/api/device/lookup?code=${c}`));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (status === "member" && urlCode) void lookup(urlCode);
  }, [status, urlCode, lookup]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeUserCode(code);
    if (!c) return;
    if (c === urlCode) void lookup(c);
    else setParams({ code: c }, { replace: true });
  };

  const decide = async (approve: boolean) => {
    if (!device) return;
    setBusy(true);
    setError(null);
    try {
      if (approve) {
        const r = await api<{ ok: true; deviceName: string; entitlement: EntitlementView }>("/api/device/confirm", { json: { code: device.userCode } });
        setResult({ kind: "done", ent: r.entitlement });
      } else {
        await api("/api/device/deny", { json: { code: device.userCode } });
        setResult({ kind: "denied" });
      }
      void refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setResult(null);
    setDevice(null);
    setError(null);
    setCode("");
    setParams({}, { replace: true });
  };

  const here = `/activate${urlCode ? `?code=${urlCode}` : ""}`;
  const limitHit = error instanceof ApiError && error.code === "device_limit";

  // ── success ─────────────────────────────────────────────────────────────────
  if (status === "member" && result?.kind === "done" && me) {
    const kind = entKind(result.ent);
    return (
      <div className="f-page f-page--wide">
        <header className="f-head">
          <h1 className="f-title">{okina(t("device.done.title"))}</h1>
          <p className="f-sub">{t("activate.done")}</p>
        </header>
        <div className="f-success">
          <MemberCard me={{ ...me, entitlement: result.ent }} config={config} flip />
          {kind === "none" || kind === "expired" ? (
            <Notice tone="warn">{t("device.done.noAccess")}</Notice>
          ) : (
            <p className="f-ent">
              {kind === "trial"
                ? t("device.done.trial", { days: tp("plural.days", result.ent.daysLeft) })
                : t("device.done.ok", { plan: planName(t, result.ent), date: shortDate(fmt, result.ent.periodEnd) })}
            </p>
          )}
          <div className="f-actions">
            <Link className="btn btn--primary btn--xl" to={kind === "none" || kind === "expired" ? "/pricing" : "/app"}>
              {kind === "none" || kind === "expired" ? t("app.buy") : t("device.toDashboard")}
            </Link>
            <Link className="btn btn--secondary btn--xl" to="/app/devices">
              {t("device.done.devices")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="f-page">
      <header className="f-head">
        <span className="f-icon" aria-hidden="true">
          <IconMonitor size={24} />
        </span>
        <h1 className="f-title">{okina(t("activate.title"))}</h1>
        <p className="f-sub">{t("activate.sub")}</p>
      </header>

      {status === "loading" && <Slit label={t("common.loading")} />}

      {status === "guest" && (
        <section className="f-card">
          {urlCode && (
            <div className="f-code-block">
              <p className="f-label">{t("device.codeShown")}</p>
              <p className="f-code">{formatUserCode(urlCode)}</p>
            </div>
          )}
          <p className="f-text">{t("activate.needLogin")}</p>
          <Link className="btn btn--primary btn--xl btn--block" to={`/login?next=${encodeURIComponent(here)}`}>
            {t("nav.login")}
          </Link>
        </section>
      )}

      {status === "member" && result?.kind === "denied" && (
        <section className="f-card">
          <Notice>{t("activate.denied")}</Notice>
          <p className="f-meta">{t("device.denied.hint")}</p>
          <button type="button" className="btn btn--ghost btn--block" onClick={restart}>
            {t("device.again")}
          </button>
        </section>
      )}

      {status === "member" && !result && (
        <section className="f-card">
          {!device && (
            <form className="f-method" onSubmit={submit}>
              <div className="field">
                <label className="field__label" htmlFor="device-code">
                  {t("activate.codeLabel")}
                </label>
                <input
                  id="device-code"
                  className="input input--code f-code-input"
                  value={code}
                  onChange={(e) => setCode(formatUserCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 7)))}
                  placeholder="K7Q-2MX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-invalid={error && !device ? true : undefined}
                  aria-describedby={error ? "device-code-error" : undefined}
                />
              </div>
              <button type="submit" className="btn btn--primary btn--xl btn--block" disabled={!normalizeUserCode(code) || busy} aria-busy={busy}>
                {t("activate.find")}
              </button>
            </form>
          )}

          {device && device.status === "pending" && (
            <div className="f-method">
              <div className="f-code-block">
                <p className="f-label">{t("device.codeShown")}</p>
                <p className="f-code">{formatUserCode(device.userCode)}</p>
              </div>
              <dl className="f-kv">
                <dt>{t("device.k.computer")}</dt>
                <dd>{device.deviceName}</dd>
                <dt>{t("device.k.system")}</dt>
                <dd>{platformLabel(device.platform)}</dd>
                <dt>{t("device.k.version")}</dt>
                <dd className="num">Gargona {device.appVersion}</dd>
              </dl>
              <p className="f-meta f-expires">
                <IconClock size={14} />
                {t("activate.expiresAt", { time: fmt.time(device.expiresAt) })}
              </p>
              <p className="f-warn">
                <IconAlert size={16} />
                <span>{t("activate.warning")}</span>
              </p>
              <p className="f-question">{t("activate.question")}</p>
              <div className="f-actions">
                <button type="button" className="btn btn--primary btn--xl" onClick={() => decide(true)} disabled={busy} aria-busy={busy}>
                  {t("activate.confirm")}
                </button>
                <button type="button" className="btn btn--secondary btn--xl" onClick={() => decide(false)} disabled={busy}>
                  {t("activate.deny")}
                </button>
              </div>
            </div>
          )}

          {device && device.status !== "pending" && (
            <div className="f-method">
              <Notice tone="warn">
                {device.status === "expired"
                  ? t("err.device_link_expired")
                  : device.status === "denied"
                    ? t("err.device_link_denied")
                    : t("err.device_link_used")}
              </Notice>
              <button type="button" className="btn btn--ghost btn--block" onClick={restart}>
                {t("device.again")}
              </button>
            </div>
          )}

          <ErrorNote error={error} id="device-code-error" />
          {limitHit && (
            <Link className="btn btn--secondary btn--block" to="/app/devices">
              {t("device.limit.action")}
            </Link>
          )}
          {error != null && !limitHit && device == null && urlCode && (
            <button type="button" className="btn btn--ghost btn--block" onClick={restart}>
              {t("device.again")}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
