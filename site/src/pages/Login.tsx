/**
 * /login — no passwords (DESIGN.md §8.2). Telegram Login (OIDC + PKCE redirect) when configured,
 * sign-in through the bot (deep link + QR + polling) when the bot is configured, the optional email
 * magic link, and in development the MOCK_AUTH test user. Only configured methods are shown.
 * `?next=/path` returns there after sign-in; `?error=<code>` shows a translated error.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconMail, IconSend } from "../components/Icons.tsx";
import { Mark } from "../components/Mark.tsx";
import { IconCode } from "../components/member/icons.tsx";
import { Qr } from "../components/Qr.tsx";
import { Rich, useI18n } from "../i18n/index.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import { useSession } from "../lib/session.tsx";
import { isErrorCode } from "../shared/errors.ts";
import type { BotLoginPollResponse, BotLoginStartResponse } from "../shared/api-types.ts";
import { safeNext } from "../shared/safe-next.ts";
import "./focus.css";
import { okina } from "../components/Okina.tsx";

export default function Login() {
  const { t, locale } = useI18n();
  const config = useConfig();
  const { status, refresh } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const urlError = params.get("error");

  const done = async () => {
    await refresh();
    navigate(next, { replace: true });
  };

  if (status === "member") return <Navigate to={next} replace />;
  const auth = config?.auth;
  const dev = config != null && config.env !== "production";
  const none = config && !auth?.telegramOidc && !auth?.telegramBot && !auth?.email && !auth?.mock;
  const backHint = next.startsWith("/checkout")
    ? t("signin.back.checkout")
    : next.startsWith("/activate")
      ? t("signin.back.activate")
      : null;
  // one primary per surface: Telegram if present, else the bot, else email
  const primary = auth?.telegramOidc ? "oidc" : auth?.telegramBot ? "bot" : "email";

  return (
    <div className="f-page">
      <header className="f-head">
        <span className="f-mark" aria-hidden="true">
          <Mark size={40} />
        </span>
        <h1 className="f-title">{okina(t("login.title"))}</h1>
        <p className="f-sub">{t("login.sub")}</p>
        {backHint && <p className="f-hint">{backHint}</p>}
      </header>

      {urlError && <ErrorNote error={new ApiError(isErrorCode(urlError) ? urlError : "auth_failed", 400)} />}
      {!config && <Slit label={t("common.loading")} />}
      {none && <Notice tone="warn">{t("login.unavailable")}</Notice>}

      {(auth?.telegramOidc || auth?.telegramBot || auth?.email) && (
        <section className="f-card" aria-label={t("login.title")}>
          {auth?.telegramOidc && (
            <div className="f-method">
              <a className="btn btn--primary btn--xl btn--block" href={`/api/auth/telegram/start?next=${encodeURIComponent(next)}`}>
                <IconSend size={18} />
                {t("login.telegram")}
              </a>
              <p className="f-meta">{t("login.telegramHint")}</p>
            </div>
          )}
          {auth?.telegramBot && (
            <>
              {auth.telegramOidc && <Divider />}
              <BotLogin next={next} onDone={done} primary={primary === "bot"} />
            </>
          )}
          {auth?.email && (
            <>
              {(auth.telegramOidc || auth.telegramBot) && <Divider />}
              <EmailLogin next={next} locale={locale} primary={primary === "email"} devHint={dev} />
            </>
          )}
        </section>
      )}

      {auth?.mock && <MockLogin next={next} onDone={done} telegramOff={!auth.telegramOidc && !auth.telegramBot} />}

      <p className="f-legal">
        <Rich
          text={t("signin.legal")}
          tags={{ offer: (s) => <Link to="/legal/offer">{s}</Link>, privacy: (s) => <Link to="/legal/privacy">{s}</Link> }}
        />
      </p>
    </div>
  );
}

function Divider() {
  const { t } = useI18n();
  return (
    <div className="f-or" role="separator">
      <span>{t("common.or")}</span>
    </div>
  );
}

function BotLogin({ next, onDone, primary }: { next: string; onDone: () => void; primary: boolean }) {
  const { t } = useI18n();
  const [flow, setFlow] = useState<BotLoginStartResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setFlow(await api<BotLoginStartResponse>("/api/auth/telegram-bot/start", { json: { next } }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!flow) return;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await api<BotLoginPollResponse>("/api/auth/telegram-bot/poll", { json: { token: flow.pollToken } });
        if (stopped) return;
        if (r.status === "approved") return onDoneRef.current();
        timer.current = window.setTimeout(tick, flow.interval * 1000);
      } catch (e) {
        if (!stopped) {
          setError(e);
          setFlow(null);
        }
      }
    };
    timer.current = window.setTimeout(tick, flow.interval * 1000);
    return () => {
      stopped = true;
      window.clearTimeout(timer.current);
    };
  }, [flow]);

  return (
    <div className="f-method">
      {!flow ? (
        <button type="button" className={`btn ${primary ? "btn--primary" : "btn--secondary"} btn--xl btn--block`} onClick={start} aria-busy={busy} disabled={busy}>
          <IconSend size={18} />
          {t("login.bot")}
        </button>
      ) : (
        <div className="f-bot">
          <ol className="f-steps">
            <li>{t("login.bot.step1")}</li>
            <li>{t("login.bot.step2")}</li>
          </ol>
          <a className="btn btn--primary btn--xl btn--block" href={flow.deepLink} target="_blank" rel="noopener noreferrer">
            <IconSend size={18} />
            {t("login.bot.open")}
          </a>
          <div className="f-qr">
            <Qr value={flow.deepLink} size={132} label={t("login.bot.qr")} />
            <p className="f-meta">{t("login.bot.qr")}</p>
          </div>
          <div className="f-wait" aria-live="polite">
            <span>{t("login.bot.waiting")}</span>
            <Slit label={t("login.bot.waiting")} />
          </div>
        </div>
      )}
      <ErrorNote error={error} />
      {error != null && !flow && (
        <button type="button" className="btn btn--ghost" onClick={start}>
          {t("login.bot.restart")}
        </button>
      )}
    </div>
  );
}

function EmailLogin({ next, locale, primary, devHint }: { next: string; locale: string; primary: boolean; devHint: boolean }) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ email: string; mode: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: true; mode: string }>("/api/auth/email/start", { json: { email, next, locale } });
      setSent({ email, mode: r.mode });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <div className="f-method">
        <Notice tone="ok">{t("login.email.sent", { email: sent.email })}</Notice>
        {sent.mode === "console" && devHint && <p className="f-meta">{t("login.email.devHint")}</p>}
      </div>
    );

  return (
    <form className="f-method" onSubmit={submit} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="login-email">
          {t("login.email.label")}
        </label>
        <input
          id="login-email"
          className="input"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          placeholder={t("login.email.placeholder")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-email-error" : undefined}
        />
        <ErrorNote error={error} id="login-email-error" />
      </div>
      <button type="submit" className={`btn ${primary ? "btn--primary" : "btn--secondary"} btn--xl btn--block`} aria-busy={busy} disabled={busy || !email}>
        <IconMail size={18} />
        {t("login.email.send")}
      </button>
    </form>
  );
}

function MockLogin({ next, onDone, telegramOff }: { next: string; onDone: () => void; telegramOff: boolean }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/mock", { json: { name: name || undefined, next } });
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <section className="f-dev" aria-labelledby="dev-title">
      <p className="f-dev__tag">
        <IconCode size={14} />
        <span id="dev-title">{t("signin.dev")}</span>
      </p>
      <form className="f-method" onSubmit={submit}>
        <div className="field">
          <label className="field__label" htmlFor="mock-name">
            {t("login.mock.name")}
          </label>
          <input id="mock-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <button type="submit" className="btn btn--secondary btn--xl btn--block" aria-busy={busy} disabled={busy}>
          {t("login.mock")}
        </button>
        <p className="f-meta">{t("login.mock.hint")}</p>
        {telegramOff && <p className="f-meta">{t("signin.devTelegramOff")}</p>}
        <ErrorNote error={error} />
      </form>
    </section>
  );
}
