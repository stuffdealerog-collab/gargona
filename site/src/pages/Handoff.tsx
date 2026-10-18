/**
 * /h/<code> — from a linked desktop into the cabinet (24 §3.2, К1 criteria 1–2). Opening the page signs nobody in:
 * it asks «Войти как … (компьютер "…") и открыть …?» and waits for the button. When another account is signed in in
 * this browser, both are shown and staying is the default; switching is an explicit choice the server also demands.
 * A used or expired link (60 s, once) leads to the sign-in. The server sends this page with Referrer-Policy:
 * no-referrer, and the code never leaves it except to our own API.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { okina } from "../components/Okina.tsx";
import { useI18n } from "../i18n/index.tsx";
import type { TextKey } from "../i18n/types.ts";
import { api, ApiError } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import "./focus.css";

interface HandoffView {
  account: { displayName: string; telegram: string | null };
  device: { name: string };
  next: string;
  expiresAt: string;
  signedIn: "none" | "same" | "other";
  current: { displayName: string } | null;
}

/** The section the link opens, by its path. */
function sectionKey(next: string): TextKey {
  const p = next.split(/[?#]/)[0];
  if (p.startsWith("/app/billing") || p.startsWith("/app/payments") || p.startsWith("/checkout")) return "handoff.section.billing";
  if (p.startsWith("/app/devices")) return "handoff.section.devices";
  if (p.startsWith("/founders")) return "handoff.section.founders";
  if (p.startsWith("/pricing")) return "handoff.section.pricing";
  return "handoff.section.app";
}

export default function Handoff() {
  const { code = "" } = useParams();
  const { t } = useI18n();
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [view, setView] = useState<HandoffView | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<HandoffView>(`/api/handoff/${encodeURIComponent(code)}`).then(setView, (e) => {
      if (e instanceof ApiError && e.code === "handoff_invalid") setGone(true);
      else setError(e);
    });
  }, [code]);

  const go = async (switchAccount: boolean) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: true; next: string }>(`/api/handoff/${encodeURIComponent(code)}`, { json: switchAccount ? { switch: true } : {} });
      await refresh();
      navigate(r.next, { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.code === "handoff_invalid") setGone(true);
      else setError(e);
      setBusy(false);
    }
  };

  if (gone) {
    return (
      <div className="f-page">
        <header className="f-head">
          <h1 className="f-title">{okina(t("handoff.title"))}</h1>
          <p className="f-sub">{t("handoff.gone")}</p>
        </header>
        <div className="f-actions">
          <Link className="btn btn--primary btn--xl btn--block" to="/login">
            {t("handoff.login")}
          </Link>
        </div>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="f-page">
        {error ? <ErrorNote error={error} /> : <Slit label={t("common.loading")} />}
      </div>
    );
  }
  const name = view.account.telegram ? `@${view.account.telegram}` : view.account.displayName;
  const section = t(sectionKey(view.next));
  return (
    <div className="f-page">
      <header className="f-head">
        <h1 className="f-title">{okina(t("handoff.title"))}</h1>
        <p className="f-sub">{t("handoff.ask", { name, device: view.device.name, section })}</p>
      </header>
      {view.signedIn === "other" && view.current ? (
        <section className="f-card">
          <Notice tone="warn">{t("handoff.other", { current: view.current.displayName, name })}</Notice>
          <div className="f-actions">
            <button type="button" className="btn btn--primary btn--xl btn--block" onClick={() => navigate("/app", { replace: true })} disabled={busy}>
              {t("handoff.stay", { current: view.current.displayName })}
            </button>
            <button type="button" className="btn btn--secondary btn--xl btn--block" onClick={() => void go(true)} disabled={busy} aria-busy={busy}>
              {t("handoff.switch", { name })}
            </button>
          </div>
        </section>
      ) : (
        <div className="f-actions">
          <button type="button" className="btn btn--primary btn--xl btn--block" onClick={() => void go(false)} disabled={busy} aria-busy={busy}>
            {t("handoff.go")}
          </button>
        </div>
      )}
      <p className="f-legal">{t("handoff.limited")}</p>
      <ErrorNote error={error} />
    </div>
  );
}
