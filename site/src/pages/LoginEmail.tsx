/**
 * /login/email?token=…: confirm the magic link with a button (mail scanners cannot use up the link).
 * Before the click the page says which account the link signs into (masked address) and warns when
 * the link was requested in another browser: someone may send you a link to their own account.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorNote, Notice } from "../components/Feedback.tsx";
import { IconMail } from "../components/Icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import type { EmailPeekResponse } from "../shared/api-types.ts";
import { safeNext } from "../shared/safe-next.ts";
import "./focus.css";
import { okina } from "../components/Okina.tsx";

export default function LoginEmail() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [peek, setPeek] = useState<EmailPeekResponse | null>(null);
  const token = params.get("token") ?? "";
  const dead = error instanceof ApiError && (error.code === "magic_link_invalid" || error.code === "magic_link_expired");

  useEffect(() => {
    if (!token) return;
    const ctl = new AbortController();
    api<EmailPeekResponse>(`/api/auth/email/peek?token=${encodeURIComponent(token)}`, { signal: ctl.signal }).then(setPeek, (e) => {
      if ((e as Error)?.name !== "AbortError") setError(e);
    });
    return () => ctl.abort();
  }, [token]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: true; next: string }>("/api/auth/email/verify", { json: { token } });
      await refresh();
      navigate(safeNext(r.next), { replace: true });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <div className="f-page">
      <header className="f-head">
        <span className="f-icon" aria-hidden="true">
          <IconMail size={24} />
        </span>
        <h1 className="f-title">{okina(t("login.email.confirmTitle"))}</h1>
        <p className="f-sub">{peek ? t("login.email.confirmAs", { email: peek.email }) : t("login.email.confirmText")}</p>
      </header>
      <section className="f-card">
        {peek && !peek.sameBrowser && <Notice tone="warn">{t("login.email.otherBrowser")}</Notice>}
        <button type="button" className="btn btn--primary btn--xl btn--block" onClick={confirm} disabled={!token || busy || dead} aria-busy={busy}>
          {t("login.email.confirm")}
        </button>
        <ErrorNote error={error} />
        {error != null && (
          <Link className="btn btn--ghost btn--block" to="/login">
            {t("login.title")}
          </Link>
        )}
      </section>
    </div>
  );
}
