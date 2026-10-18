/**
 * К0b sign-in to the admin (Obsidian «24 Кабинет» §4.10): a passkey (userVerification required) or one recovery
 * code, which turns on the 72-hour quarantine. The admin session lives 12 hours and ends after 30 idle minutes.
 * Also the one-time setup links that run on the site host with the cabinet (Telegram) session: the owner's first
 * setup (#bootstrap=…, ten recovery codes shown once) and a «support» helper's invitation (#invite=…).
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api, ApiError } from "../../lib/api.ts";
import { createPasskey, getPasskeyAssertion, isPasskeyCancel, passkeysSupported } from "../../lib/webauthn.ts";
import type { AdminBootstrapResult, AdminSessionView, PasskeyCreationOptions, PasskeyRequestOptions } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";

/** A one-time token from the URL fragment (never sent to a server by the browser), read once, then stripped. */
const fragmentTokens: Record<string, string | null | undefined> = {};
export function fragmentToken(name: "bootstrap" | "invite"): string | null {
  if (typeof window === "undefined") return null;
  if (fragmentTokens[name] === undefined) {
    const m = new RegExp(`(?:^#|&)${name}=([A-Za-z0-9_-]{20,100})`).exec(window.location.hash);
    fragmentTokens[name] = m ? m[1] : null;
    if (m) {
      try {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      } catch {
        /* the token still works from memory */
      }
    }
  }
  return fragmentTokens[name] ?? null;
}

/** `elsewhere`: this host has no admin (404 — with ADMIN_URL the admin answers only on admin.<domain>). */
export type SessionState = { status: "loading" } | { status: "out" } | { status: "elsewhere" } | { status: "in"; session: AdminSessionView };

export function useAdminSession(): [SessionState, () => Promise<void>, (s: AdminSessionView | null) => void] {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const reload = useCallback(async () => {
    try {
      setState({ status: "in", session: await api<AdminSessionView>("/api/admin/session") });
    } catch (err) {
      setState(err instanceof ApiError && err.status === 404 ? { status: "elsewhere" } : { status: "out" });
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const set = useCallback((s: AdminSessionView | null) => setState(s ? { status: "in", session: s } : { status: "out" }), []);
  return [state, reload, set];
}

export function AdminLogin({ onIn }: { onIn: (s: AdminSessionView) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [cancelled, setCancelled] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");

  const signIn = async () => {
    setBusy(true);
    setError(null);
    setCancelled(false);
    try {
      const options = await api<PasskeyRequestOptions>("/api/admin/login/options", { method: "POST" });
      const credential = await getPasskeyAssertion(options);
      onIn(await api<AdminSessionView>("/api/admin/login/verify", { json: { credential } }));
    } catch (err) {
      if (isPasskeyCancel(err)) setCancelled(true);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  const recover = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onIn(await api<AdminSessionView>("/api/admin/login/recovery", { json: { code } }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("adminx.login.title")}>
      <p className="m-muted">{t("adminx.login.lead")}</p>
      {!passkeysSupported() && <Notice tone="warn">{t("owner.sheet.unsupported")}</Notice>}
      {cancelled && <Notice tone="info">{t("owner.sheet.cancelled")}</Notice>}
      <div className="m-actions">
        <button type="button" className="btn btn--primary btn--m" disabled={busy} aria-busy={busy} onClick={() => void signIn()}>
          {t("adminx.login.passkey")}
        </button>
        <button type="button" className="btn btn--ghost btn--m" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>
          {t("adminx.login.noKey")}
        </button>
      </div>
      {showCode && (
        <form className="m-stack-s" onSubmit={(e) => void recover(e)}>
          <Notice tone="warn">{t("adminx.recovery.warn")}</Notice>
          <label className="field">
            <span className="field__label">{t("adminx.recovery.code")}</span>
            <input className="input m-mono" autoComplete="off" spellCheck={false} maxLength={20} value={code} placeholder="XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} />
          </label>
          <div className="m-actions">
            <button type="submit" className="btn btn--danger btn--m" disabled={busy || code.replace(/[\s-]/g, "").length < 12}>
              {t("adminx.recovery.go")}
            </button>
          </div>
        </form>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

/**
 * /admin on the site host when the admin has its own address (ADMIN_URL): no sign-in here (its API answers 404) —
 * the way to admin.<domain>. The address comes from /api/admin/setup, which needs the cabinet session.
 */
export function AdminElsewhere() {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    api<SetupView>("/api/admin/setup").then((s) => setUrl(s.adminUrl), () => undefined);
  }, []);
  return (
    <Card title={t("adminx.elsewhere.title")}>
      <p className="m-muted">{t("adminx.elsewhere.lead")}</p>
      {url ? (
        <div className="m-actions">
          <a className="btn btn--primary btn--m" href={url}>
            {t("adminx.setup.open")}
          </a>
          <span className="m-mono m-meta">{url}</span>
        </div>
      ) : (
        <p className="m-meta">{t("adminx.elsewhere.unknown")}</p>
      )}
    </Card>
  );
}

/** Who is signed in, until when; sign-out; the quarantine; the one new key a recovery session may add. */
export function SessionBar({ session, onChange }: { session: AdminSessionView; onChange: (s: AdminSessionView | null) => void }) {
  const { t, fmt } = useI18n();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const logout = async () => {
    await api("/api/admin/logout", { method: "POST" }).catch(() => undefined);
    onChange(null);
  };
  const addKey = async () => {
    setBusy(true);
    setError(null);
    try {
      const options = await api<PasskeyCreationOptions>("/api/admin/recovery/passkey/options", { method: "POST" });
      const credential = await createPasskey(options);
      await api("/api/admin/recovery/passkey/register", { json: { credential, label: t("owner.label.main") } });
      onChange(await api<AdminSessionView>("/api/admin/session"));
    } catch (err) {
      if (!isPasskeyCancel(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="m-stack-s">
      <div className="a-sessionbar">
        <span>
          {t(session.role === "owner" ? "adminx.role.owner" : "adminx.role.support")} · {session.displayName || `#${session.userId}`} ·{" "}
          {t(session.via === "recovery" ? "adminx.via.recovery" : "adminx.via.passkey")}
        </span>
        <span className="m-meta">{t("adminx.session.until", { time: fmt.time(session.expiresAt), idle: fmt.time(session.idleExpiresAt) })}</span>
        <button type="button" className="btn btn--ghost btn--s" onClick={() => void logout()}>
          {t("adminx.logout")}
        </button>
      </div>
      {session.quarantineUntil && <Notice tone="warn">{t("adminx.quarantine", { date: fmt.dateTime(session.quarantineUntil) })}</Notice>}
      {session.canAddRecoveryPasskey && (
        <Card title={t("adminx.recovery.keyTitle")}>
          <p className="m-muted">{t("adminx.recovery.keyLead")}</p>
          <button type="button" className="btn btn--primary btn--m" disabled={busy} onClick={() => void addKey()}>
            {t("owner.add")}
          </button>
        </Card>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

/** Ten recovery codes, shown once: to paper, offline. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n();
  const download = () => {
    const blob = new Blob([`Gargona — коды восстановления админки\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gargona-recovery-codes.txt";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Card title={t("adminx.codes.title")}>
      <Notice tone="warn">{t("adminx.codes.warn")}</Notice>
      <ol className="a-codes m-mono">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="m-actions">
        <button type="button" className="btn btn--ghost btn--m" onClick={download}>
          {t("adminx.codes.download")}
        </button>
        <button type="button" className="btn btn--primary btn--m" onClick={onDone}>
          {t("adminx.codes.saved")}
        </button>
      </div>
    </Card>
  );
}

interface SetupView {
  telegramAdmin: boolean;
  ownerExists: boolean;
  isOwner: boolean;
  role: "owner" | "support" | null;
  adminUrl: string;
  quarantineUntil: string | null;
  closed: boolean;
  rp: { id: string };
}

/** The first setup or a helper's invitation (site host, cabinet session): register a passkey with the one-time link. */
export function SetupFlow({ kind, token }: { kind: "bootstrap" | "invite"; token: string }) {
  const { t, tp, fmt } = useI18n();
  const [setup, setSetup] = useState<SetupView | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [registered, setRegistered] = useState(0);
  const [codes, setCodes] = useState<string[] | null>(null);

  useEffect(() => {
    api<SetupView>("/api/admin/setup").then(setSetup, (err) => (err instanceof ApiError && err.status === 401 ? setNeedLogin(true) : setError(err)));
  }, []);

  const register = async () => {
    setBusy(true);
    setError(null);
    try {
      const options = await api<PasskeyCreationOptions>(`/api/admin/${kind === "bootstrap" ? "owner/bootstrap" : "staff/invite"}/options`, { json: { token } });
      const credential = await createPasskey(options);
      const res = await api<AdminBootstrapResult | { ok: true }>(`/api/admin/${kind === "bootstrap" ? "owner/bootstrap" : "staff/invite"}/register`, { json: { token, credential, label: label || null } });
      setRegistered((n) => n + 1);
      setLabel("");
      if ("recoveryCodes" in res && res.recoveryCodes) setCodes(res.recoveryCodes);
    } catch (err) {
      if (!isPasskeyCancel(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (needLogin) return <Notice tone="warn">{t("adminx.setup.login")}</Notice>;
  if (!setup && !error) return <Slit label={t("common.loading")} />;
  return (
    <div className="m-stack">
      {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}
      <Card title={t(kind === "bootstrap" ? "owner.bootstrap.title" : "adminx.invite.title")}>
        <p className="m-muted">{t(kind === "bootstrap" ? "owner.bootstrap.lead" : "adminx.invite.lead")}</p>
        {setup?.quarantineUntil && <Notice tone="warn">{t("adminx.quarantine", { date: fmt.dateTime(setup.quarantineUntil) })}</Notice>}
        <label className="field">
          <span className="field__label">{t("owner.label")}</span>
          <input className="input" maxLength={40} value={label} placeholder={registered ? t("owner.label.spare") : t("owner.label.main")} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {registered > 0 && <Notice tone="ok">{tp("owner.bootstrap.done", registered)}</Notice>}
        <div className="m-actions">
          <button type="button" className="btn btn--primary btn--m" disabled={busy || (kind === "invite" && registered > 0)} aria-busy={busy} onClick={() => void register()}>
            {registered ? t("owner.bootstrap.again") : t("owner.bootstrap.go")}
          </button>
          {registered > 0 && setup && (
            <a className="btn btn--secondary btn--m" href={setup.adminUrl}>
              {t("adminx.setup.open")}
            </a>
          )}
        </div>
      </Card>
      <ErrorNote error={error} />
    </div>
  );
}
