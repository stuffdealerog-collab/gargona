/**
 * Cards of the member area, shared by Обзор and the section pages. Every action talks to the real
 * API; every string comes from the dictionaries. Islands: --bg-1, --r-l, hairline ring (§8.3).
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { isPaidPlanId, PLANS, PRICES_ARE_PLACEHOLDERS, type PaidPlanId } from "../../config/plans.ts";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { IconArrowUpRight, IconCheck, IconCopy, IconDownload, IconKey, IconMail, IconMonitor, IconSend, IconX } from "../../components/Icons.tsx";
import { ConfirmSheet } from "../../components/member/ConfirmSheet.tsx";
import { IconArrowRight, IconEye, IconEyeOff, IconPlus, IconRefresh } from "../../components/member/icons.tsx";
import { Ouroboros } from "../../components/member/Ouroboros.tsx";
import "../../components/member/segmented.css";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { useCurrency, usePrice } from "../../lib/pricing.ts";
import { useApi } from "../../lib/useApi.ts";
import { formatLicenceKeyInput, normalizeLicenceKey } from "../../shared/codes.ts";
import { countryOptions } from "../../shared/countries.ts";
import type {
  CancelPreview,
  DeviceView,
  EntitlementView,
  FoundersSeatView,
  MeResponse,
  PaymentView,
  PersonalKeyRevealResponse,
  PersonalKeyView,
  PublicConfig,
  ReleaseInfo,
  SubscriptionView,
} from "../../shared/api-types.ts";
import { entKind, kindTone, planName, platformLabel, ringFraction, shortDate, type EntKind } from "./model.ts";
import { okina } from "../../components/Okina.tsx";
import { CurrencySwitch } from "../../components/CurrencySwitch.tsx";

type T = ReturnType<typeof useI18n>["t"];

// ── card frame ────────────────────────────────────────────────────────────────

export function Card({
  id,
  title,
  aside,
  className = "",
  children,
}: {
  id?: string;
  title: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  // useId: titles are in Cyrillic too, so an id derived from the text (\W strips Cyrillic) collides
  const hid = `${useId()}-title`;
  return (
    <section id={id} className={`m-card ${className}`} aria-labelledby={hid}>
      <header className="m-card__head">
        <h2 id={hid} className="m-card__title">
          {title}
        </h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

function StatePill({ kind }: { kind: EntKind }) {
  const { t } = useI18n();
  const label =
    kind === "trial"
      ? t("member.state.trial")
      : kind === "active"
        ? t("member.state.active")
        : kind === "expiring"
          ? t("member.state.expiring")
          : kind === "grace"
            ? t("member.state.grace")
            : kind === "expired"
              ? t("member.state.expired")
              : t("member.state.none");
  const cls = kind === "active" || kind === "trial" ? "pill--ok" : kind === "expiring" || kind === "grace" ? "pill--warn" : kind === "expired" ? "pill--danger" : "";
  return <span className={`pill ${cls}`}>{label}</span>;
}

function sourceName(t: T, source: EntitlementView["source"] | SubscriptionView["provider"] | null): string {
  return source ? t(`provider.${source}`) : "";
}

// ── banners on Обзор ──────────────────────────────────────────────────────────

export function StatusBanners({ me }: { me: MeResponse }) {
  const { t, tp, fmt } = useI18n();
  const ent = me.entitlement;
  const kind = entKind(ent);
  // the desktop's one-hour session (24 §3.2): say what it cannot do before a button answers 403
  const handoff = me.session?.via === "handoff" ? <Notice>{t("handoff.limited")}</Notice> : null;
  if (handoff && kind !== "expiring" && kind !== "grace" && kind !== "expired") return handoff;
  const renewTo = ent.plan && isPaidPlanId(ent.plan) ? `/checkout/${ent.plan}` : "/pricing";
  const renew = (
    <Link className="m-banner__action" to={renewTo}>
      {t("member.banner.renew")}
      <IconArrowRight size={14} />
    </Link>
  );
  if (kind === "expiring")
    return (
      <Notice tone="warn">
        <span className="m-banner">
          <span>{t("app.expiringBanner", { days: tp("plural.days", ent.daysLeft) })}</span>
          {renew}
        </span>
      </Notice>
    );
  if (kind === "grace")
    return (
      <Notice tone="warn">
        <span className="m-banner">
          <span>{t("member.banner.grace", { days: tp("plural.days", ent.daysLeft) })}</span>
          {renew}
        </span>
      </Notice>
    );
  if (kind === "expired")
    return (
      <Notice tone="danger">
        <span className="m-banner">
          <span>{t("member.banner.expired", { date: shortDate(fmt, ent.validUntil ?? ent.periodEnd) })}</span>
          {renew}
        </span>
      </Notice>
    );
  return null;
}

// ── subscription ──────────────────────────────────────────────────────────────

export function SubscriptionCard({
  me,
  config,
  onChanged,
  className = "",
  large = false,
}: {
  me: MeResponse;
  config: PublicConfig | null;
  onChanged: () => void;
  className?: string;
  large?: boolean;
}) {
  const { t, tp, fmt } = useI18n();
  const ent = me.entitlement;
  const sub = me.subscription;
  const kind = entKind(ent);
  const tone = kindTone(kind);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [refundSent, setRefundSent] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "info"; text: string; href?: string } | null>(null);
  const founders = ent.source === "founders" ? (me.founders.find((s) => s.status === "paid" || s.status === "gift") ?? null) : null;
  const forever = founders?.series === "lifetime";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const until = shortDate(fmt, ent.periodEnd);
  const renewTo = ent.plan && isPaidPlanId(ent.plan) ? `/checkout/${ent.plan}` : "/pricing";

  let line: string;
  if (kind === "none") line = me.trialAvailable ? t("member.sub.none", { days: tp("plural.days", config?.trialDays ?? PLANS.trial.days) }) : t("member.sub.noneNoTrial");
  else if (kind === "expired") line = t("member.sub.expiredOn", { date: shortDate(fmt, ent.validUntil ?? ent.periodEnd) });
  else if (kind === "grace") line = t("ent.grace", { days: tp("plural.days", ent.daysLeft) });
  else if (forever) line = t("fcard.forever");
  else line = t("member.sub.until", { date: until });

  let meta: string | null = null;
  if (kind === "grace") {
    // the renewal date is already behind us: say what happened, never «renews on <past date>»
    if (sub?.provider && sub.provider !== "trial" && sub.provider !== "key" && (sub.status === "past_due" || ent.renews || sub.status === "active")) {
      meta = t("member.sub.chargeFailed", { date: until, provider: sourceName(t, sub.provider) });
    }
  } else if (kind !== "none" && kind !== "expired") {
    if (ent.renews && ent.periodEnd) meta = t("member.sub.renewsVia", { date: until, provider: sourceName(t, ent.source) });
    else if (ent.cancelAtPeriodEnd) meta = t("ent.canceled", { date: until });
    else if (ent.source && ent.tier !== "trial") meta = t("member.sub.oneOff", { source: sourceName(t, ent.source) });
  }

  const startTrial = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/trial/start", { method: "POST" });
      setNotice({ tone: "ok", text: t("checkout.trial.started", { days: tp("plural.days", config?.trialDays ?? PLANS.trial.days) }) });
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  // one screen before the cancel (24 §2.8): until when, what stays, the refund the rules allow with its amount
  const openCancel = async () => {
    setError(null);
    setRefundSent(false);
    try {
      setPreview(await api<CancelPreview>("/api/me/subscription/cancel-preview"));
      setConfirm(true);
    } catch (e) {
      setError(e);
    }
  };

  const askRefund = async (paymentId: number) => {
    await api("/api/me/refund", { json: { paymentId } });
    setRefundSent(true);
  };

  const resume = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: boolean; manageUrl?: string | null }>("/api/me/subscription/resume", { method: "POST" });
      if (!r.ok && r.manageUrl) {
        setNotice({ tone: "info", text: t("member.cancel.manage", { provider: sourceName(t, sub?.provider ?? ent.source) }), href: r.manageUrl });
        window.open(r.manageUrl, "_blank", "noopener,noreferrer");
      } else setNotice({ tone: "ok", text: t("sub.resumed") });
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const cancelRenewal = async () => {
    const r = await api<{ ok: boolean; manageUrl?: string | null }>("/api/me/subscription/cancel", { method: "POST" });
    if (!r.ok && r.manageUrl) {
      setNotice({ tone: "info", text: t("member.cancel.manage", { provider: sourceName(t, sub?.provider ?? ent.source) }), href: r.manageUrl });
      window.open(r.manageUrl, "_blank", "noopener,noreferrer");
    } else {
      setNotice({ tone: "ok", text: t("app.cancelDone") });
    }
    onChanged();
  };

  let actions: ReactNode;
  if (kind === "none") {
    actions = me.trialAvailable ? (
      <>
        <button type="button" className="btn btn--primary" onClick={startTrial} disabled={busy} aria-busy={busy}>
          {t("app.trial.start")}
        </button>
        <Link className="btn btn--secondary" to="/pricing">
          {t("member.sub.choose")}
        </Link>
      </>
    ) : (
      <Link className="btn btn--primary" to="/pricing">
        {t("app.buy")}
      </Link>
    );
  } else if (ent.tier === "trial" && kind !== "expired") {
    actions = (
      <Link className="btn btn--primary" to="/pricing">
        {t("member.sub.upgrade")}
      </Link>
    );
  } else if (kind === "active" && ent.renews) {
    actions = (
      <>
        <Link className="btn btn--secondary" to="/pricing">
          {t("app.change")}
        </Link>
        {sub?.canCancel && (
          <button type="button" className="btn btn--danger" onClick={() => void openCancel()}>
            {t("app.cancelRenewal")}
          </button>
        )}
        {sub?.manageUrl && !sub.canCancel && (
          <a className="btn btn--ghost" href={sub.manageUrl} target="_blank" rel="noopener noreferrer">
            {t("app.manageAt", { provider: sourceName(t, sub.provider) })}
            <IconArrowUpRight size={14} />
          </a>
        )}
      </>
    );
  } else {
    actions = (
      <>
        {kind === "active" && ent.cancelAtPeriodEnd && sub?.canCancel ? (
          <button type="button" className="btn btn--primary" onClick={() => void resume()} disabled={busy} aria-busy={busy}>
            {t("sub.resume")}
          </button>
        ) : founders ? null : (
          <Link className="btn btn--primary" to={renewTo}>
            {t("app.renew")}
          </Link>
        )}
        <Link className="btn btn--secondary" to="/pricing">
          {t("app.change")}
        </Link>
        {kind === "grace" && sub?.manageUrl && (
          <a className="btn btn--ghost" href={sub.manageUrl} target="_blank" rel="noopener noreferrer">
            {t("app.manageAt", { provider: sourceName(t, sub.provider) })}
            <IconArrowUpRight size={14} />
          </a>
        )}
      </>
    );
  }

  const ringSize = large ? 132 : 112;
  return (
    <Card id="subscription" title={t("app.subscription")} aside={kind === "none" ? undefined : <StatePill kind={kind} />} className={`m-sub m-sub--${tone} ${className}`}>
      <div className="m-sub__body">
        <Ouroboros
          size={ringSize}
          stroke={large ? 3.5 : 3}
          fraction={ringFraction(ent, config)}
          tone={tone}
          label={kind === "none" || kind === "expired" ? undefined : t("member.ring.label", { days: tp("plural.days", ent.daysLeft) })}
        >
          {kind === "none" ? (
            <span className="m-ring__dash" aria-hidden="true">
              —
            </span>
          ) : forever ? (
            <span className="m-ring__num" aria-hidden="true">
              ∞
            </span>
          ) : (
            <>
              <span className="m-ring__num" aria-hidden="true">
                {fmt.number(ent.daysLeft)}
              </span>
              <span className="m-ring__unit" aria-hidden="true">
                {tp("member.daysUnit", ent.daysLeft)}
              </span>
            </>
          )}
        </Ouroboros>
        <div className="m-sub__text">
          <p className="m-sub__plan">{okina(kind === "none" ? t("ent.none") : founders ? t(`plan.founders_${founders.series}`) : planName(t, ent))}</p>
          <p className="m-sub__line">{line}</p>
          {meta && <p className="m-meta">{meta}</p>}
        </div>
      </div>
      <div className="m-actions">{actions}</div>
      {notice && (
        <Notice tone={notice.tone}>
          {notice.text}
          {notice.href && (
            <>
              {" "}
              <a href={notice.href} target="_blank" rel="noopener noreferrer">
                {sourceName(t, sub?.provider ?? ent.source)}
              </a>
            </>
          )}
        </Notice>
      )}
      <ErrorNote error={error} />
      <ConfirmSheet
        open={confirm}
        title={t("cancel.title")}
        body={`${t("cancel.until", { date: shortDate(fmt, preview?.accessUntil ?? ent.periodEnd) })} ${t("cancel.keeps")}`}
        confirmLabel={t("cancel.confirm")}
        dismissLabel={t("member.cancel.keep")}
        danger
        onClose={() => setConfirm(false)}
        onConfirm={cancelRenewal}
      >
        {preview?.refund && (
          <RefundOfferLine offer={preview.refund} sent={refundSent || preview.refund.requested} text={t("cancel.refund", { amount: fmt.money(preview.refund.amountMinor, preview.refund.currency), date: shortDate(fmt, preview.refund.until) })} onAsk={askRefund} />
        )}
      </ConfirmSheet>
    </Card>
  );
}

/** A refund the rules allow, with its exact amount; the request goes to the owner, who refunds at the checkout. */
function RefundOfferLine({ offer, sent, text, onAsk }: { offer: { paymentId: number; amountMinor: number; currency: string }; sent: boolean; text: string; onAsk: (paymentId: number) => Promise<void> }) {
  const { t, fmt } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (sent) return <Notice tone="ok">{t("refund.sent")}</Notice>;
  return (
    <div className="m-refund">
      <p className="sheet__body">{text}</p>
      <button
        type="button"
        className="btn btn--secondary"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          onAsk(offer.paymentId).catch(setError).finally(() => setBusy(false));
        }}
      >
        {t("cancel.refund.do", { amount: fmt.money(offer.amountMinor, offer.currency) })}
      </button>
      <ErrorNote error={error} />
    </div>
  );
}

// ── Founders card (24 §2.11, К1 criteria 6, 8, 9) ─────────────────────────────

export function FoundersCard({ me, onChanged, className = "" }: { me: MeResponse; onChanged: () => void; className?: string }) {
  const { t, fmt } = useI18n();
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seats: FoundersSeatView[] = me.founders ?? [];
  if (!seats.length) return null;
  const ask = async (paymentId: number) => {
    setError(null);
    try {
      await api("/api/me/refund", { json: { paymentId } });
      setSent(paymentId);
      onChanged();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title={t("fcard.title")} className={`m-founders ${className}`}>
      <ul role="list" className="m-rows">
        {seats.map((s) => (
          <li key={`${s.series}-${s.number}`} className="m-row">
            <span className="m-row__main">
              <span className="m-row__title num">{s.series === "lifetime" ? t("fcard.lifetime", { number: s.number }) : t("fcard.year", { number: s.number })}</span>
              <span className="m-meta">{s.series === "lifetime" ? t("fcard.forever") : null}</span>
              {s.cloudUntil && <span className="m-meta">{t("fcard.cloud", { date: shortDate(fmt, s.cloudUntil) })}</span>}
            </span>
            {s.refund &&
              (s.refund.requested || sent === s.refund.paymentId ? (
                <span className="pill">{t("refund.requested")}</span>
              ) : (
                <button type="button" className="btn btn--ghost" onClick={() => void ask(s.refund!.paymentId)}>
                  {t("fcard.refund", { amount: fmt.money(s.refund.amountMinor, s.refund.currency), date: shortDate(fmt, s.refund.until) })}
                </button>
              ))}
          </li>
        ))}
      </ul>
      {seats.some((s) => s.portalUrl) && (
        <div className="m-actions">
          <a className="btn btn--ghost" href={seats.find((s) => s.portalUrl)!.portalUrl!} target="_blank" rel="noopener noreferrer">
            {t("fcard.portal")}
            <IconArrowUpRight size={14} />
          </a>
        </div>
      )}
      {sent != null && <Notice tone="ok">{t("refund.sent")}</Notice>}
      <ErrorNote error={error} />
    </Card>
  );
}

// ── app download ──────────────────────────────────────────────────────────────

export function AppCard({ config, className = "" }: { config: PublicConfig | null; className?: string }) {
  const { t, fmt } = useI18n();
  const rel = useApi<ReleaseInfo>("/api/release");
  const r = rel.data;
  return (
    <Card title={t("member.app.title")} className={className}>
      {!r && !rel.error && <Slit label={t("common.loading")} />}
      {r?.available && r.url ? (
        <div className="m-app">
          <p className="m-app__line">
            <span>{t("member.app.line", { version: r.version ?? "" })}</span>
            {r.sizeBytes ? <span className="m-meta num"> · {fmt.bytes(r.sizeBytes)}</span> : null}
          </p>
          <p className="m-meta">{t("download.requirements")}</p>
          <div className="m-actions">
            <a className="btn btn--secondary" href={r.url}>
              <IconDownload size={16} />
              {t("member.app.download")}
            </a>
            <Link className="btn btn--ghost" to="/app/download">
              {t("download.whatsNew")}
              <IconArrowRight size={14} />
            </Link>
          </div>
        </div>
      ) : (
        (r != null || rel.error != null) && (
          <div className="m-app">
            <p className="m-muted">{t("download.unavailable")}</p>
            <p className="m-meta">{t("download.requirements")}</p>
            {config?.channelUrl && (
              <div className="m-actions">
                <a className="btn btn--ghost" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
                  {t("footer.channel")}
                  <IconArrowUpRight size={14} />
                </a>
              </div>
            )}
          </div>
        )
      )}
    </Card>
  );
}

// ── devices ───────────────────────────────────────────────────────────────────

export function DevicesCard({
  me,
  onChanged,
  className = "",
  detailed = false,
}: {
  me: MeResponse;
  onChanged: () => void;
  className?: string;
  detailed?: boolean;
}) {
  const { t, fmt } = useI18n();
  const devices = useApi<DeviceView[]>("/api/me/devices");
  const [revoking, setRevoking] = useState<DeviceView | null>(null);
  const [done, setDone] = useState(false);
  const reload = devices.reload;
  const used = me.devices.used;
  useEffect(() => {
    void reload();
  }, [used, reload]);

  const full = me.devices.used >= me.devices.limit;
  const list = devices.data;
  const seen = (iso: string | null) => {
    if (!iso) return t("app.devices.never");
    if (Date.now() - Date.parse(iso) < 120_000) return t("member.devices.online");
    return t("app.devices.lastSeen", { time: fmt.relative(iso) });
  };
  return (
    <Card
      id="devices"
      title={t("app.devices.title", { used: me.devices.used, limit: me.devices.limit })}
      className={className}
      aside={
        <span className="m-slots" aria-hidden="true">
          {Array.from({ length: me.devices.limit }, (_, i) => (
            <span key={i} className={i < me.devices.used ? "m-slot m-slot--on" : "m-slot"} />
          ))}
        </span>
      }
    >
      {!list && !devices.error && <Slit label={t("common.loading")} />}
      {list && list.length === 0 && (
        <div className="m-empty">
          <IconMonitor size={22} />
          <p>{t("app.devices.empty")}</p>
          <p className="m-meta">{t("app.devices.linkHint")}</p>
        </div>
      )}
      {list && list.length > 0 && (
        <ul role="list" className="m-rows">
          {list.map((d) => (
            <li key={d.id} className={detailed ? "m-row m-row--device" : "m-row"}>
              <span className="m-row__icon">
                <IconMonitor size={18} />
              </span>
              <span className="m-row__main">
                <span className="m-row__title">{d.name}</span>
                {detailed ? (
                  <>
                    <span className="m-meta">{t("member.devices.meta", { platform: platformLabel(d.platform), version: d.appVersion })}</span>
                    <span className="m-meta">
                      {t("member.devices.linked", { date: shortDate(fmt, d.createdAt) })} · {seen(d.lastSeenAt)}
                    </span>
                    {d.relinkedAt && <span className="m-meta">{t("member.devices.relinked", { time: fmt.relative(d.relinkedAt) })}</span>}
                  </>
                ) : (
                  <span className="m-meta">
                    {platformLabel(d.platform)} · {seen(d.lastSeenAt)}
                  </span>
                )}
              </span>
              {detailed ? (
                <button type="button" className="btn btn--danger btn--m" onClick={() => setRevoking(d)}>
                  {t("app.devices.revoke")}
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn m-row__x"
                  aria-label={t("member.devices.revokeLabel", { name: d.name })}
                  title={t("app.devices.revoke")}
                  onClick={() => setRevoking(d)}
                >
                  <IconX size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {done && <Notice tone="ok">{t("app.devices.revoked")}</Notice>}
      {full && list && list.length > 0 && <p className="m-meta">{t("member.devices.full")}</p>}
      <ErrorNote error={devices.error} />
      {!detailed && (
        <div className="m-actions">
          <Link className="btn btn--secondary" to="/activate">
            <IconPlus size={16} />
            {t("app.devices.link")}
          </Link>
        </div>
      )}
      <ConfirmSheet
        open={revoking != null}
        title={t("member.devices.revokeTitle", { name: revoking?.name ?? "" })}
        body={t("member.devices.revokeBody")}
        confirmLabel={t("app.devices.revoke")}
        danger
        onClose={() => setRevoking(null)}
        onConfirm={async () => {
          if (!revoking) return;
          await api(`/api/me/devices/${encodeURIComponent(revoking.id)}`, { method: "DELETE" });
          setDone(true);
          onChanged();
          await reload();
        }}
      />
    </Card>
  );
}

// ── personal licence key ──────────────────────────────────────────────────────

export function KeyCard({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const meta = useApi<PersonalKeyView>("/api/me/key");
  const [key, setKey] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [rotate, setRotate] = useState(false);
  const [rotated, setRotated] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);

  const reveal = async (): Promise<string | null> => {
    if (key) return key;
    setBusy(true);
    setError(null);
    try {
      const r = await api<PersonalKeyRevealResponse>("/api/me/key/reveal", { method: "POST" });
      setKey(r.key);
      meta.set({ masked: r.masked, createdAt: r.createdAt });
      return r.key;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    if (visible) return setVisible(false);
    if (await reveal()) setVisible(true);
  };

  const copy = async () => {
    const k = await reveal();
    if (!k) return;
    try {
      await navigator.clipboard.writeText(k);
      setCopied(true);
    } catch {
      setVisible(true); // clipboard blocked: show it so it can be copied by hand
    }
  };

  const shown = visible && key ? key : (meta.data?.masked ?? "GRG-••••-••••-••••");
  return (
    <Card id="key" title={t("app.key.title")} className={`m-key ${className}`}>
      <div className="m-key__row">
        <div className="m-key__well">
          <IconKey size={18} />
          <code className="m-key__code" aria-label={t("member.key.label")} aria-live="polite">
            {shown}
          </code>
        </div>
        <div className="m-actions m-actions--tight">
          <button type="button" className="btn btn--secondary" onClick={toggle} disabled={busy} aria-busy={busy} aria-pressed={visible}>
            {visible ? <IconEyeOff size={16} /> : <IconEye size={16} />}
            {visible ? t("common.hide") : t("common.show")}
          </button>
          <button type="button" className="btn btn--secondary" onClick={copy} disabled={busy}>
            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            <span aria-live="polite">{copied ? t("common.copied") : t("common.copy")}</span>
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setRotate(true)}>
            <IconRefresh size={16} />
            {t("member.key.rotate")}
          </button>
        </div>
      </div>
      <p className="m-muted m-key__hint">{t("member.key.hint")}</p>
      {rotated && <Notice tone="ok">{t("member.key.rotated")}</Notice>}
      <ErrorNote error={error ?? meta.error} />
      <Link className="m-link" to="/app/billing#redeem">
        {t("member.key.redeemLink")}
        <IconArrowRight size={14} />
      </Link>
      <ConfirmSheet
        open={rotate}
        title={t("member.key.rotateTitle")}
        body={t("member.key.rotateBody")}
        confirmLabel={t("member.key.rotate")}
        onClose={() => setRotate(false)}
        onConfirm={async () => {
          const r = await api<PersonalKeyRevealResponse>("/api/me/key/rotate", { method: "POST" });
          setKey(r.key);
          setVisible(true);
          setRotated(true);
          meta.set({ masked: r.masked, createdAt: r.createdAt });
        }}
      />
    </Card>
  );
}

// ── payments ──────────────────────────────────────────────────────────────────

function statusClass(s: PaymentView["status"]) {
  return s === "paid" ? "pill--ok" : s === "failed" ? "pill--danger" : s === "refunded" ? "pill--warn" : "";
}

export function PaymentsCard({ className = "", limit }: { className?: string; limit?: number }) {
  const { t, fmt } = useI18n();
  const rows = useApi<PaymentView[]>("/api/me/payments");
  const list = rows.data ? (limit ? rows.data.slice(0, limit) : rows.data) : null;
  return (
    <Card
      id="payments"
      title={t("app.payments.title")}
      className={className}
      aside={
        limit && rows.data && rows.data.length > 0 ? (
          <Link className="m-link" to="/app/billing#history">
            {t("member.payments.all")}
            <IconArrowRight size={14} />
          </Link>
        ) : undefined
      }
    >
      {!list && !rows.error && <Slit label={t("common.loading")} />}
      {list && list.length === 0 && <p className="m-muted">{t("app.payments.empty")}</p>}
      {list && list.length > 0 && (
        <ul role="list" className="m-rows">
          {list.map((p) => (
            <li key={p.id} className="m-row m-row--pay">
              <span className="m-row__main">
                <span className="m-row__title">{p.plan ? t(`plan.${p.plan}`) : t(`provider.${p.provider}`)}</span>
                <span className="m-meta num">
                  {fmt.dateShort(p.paidAt ?? p.createdAt)} · {t(`provider.${p.provider}`)}
                </span>
              </span>
              <span className="m-row__amount num">{p.amountMinor != null && p.currency ? fmt.money(p.amountMinor, p.currency) : "—"}</span>
              <span className={`pill ${statusClass(p.status)}`}>{t(`payment.status.${p.status}`)}</span>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={rows.error} />
    </Card>
  );
}

export function PaymentsTable() {
  const { t, fmt } = useI18n();
  const rows = useApi<PaymentView[]>("/api/me/payments");
  return (
    <Card id="history" title={t("app.payments.title")}>
      {!rows.data && !rows.error && <Slit label={t("common.loading")} />}
      {rows.data && rows.data.length === 0 && <p className="m-muted">{t("app.payments.empty")}</p>}
      {rows.data && rows.data.length > 0 && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">{t("admin.col.date")}</th>
                <th scope="col">{t("admin.col.plan")}</th>
                <th scope="col">{t("admin.col.provider")}</th>
                <th scope="col" className="num">
                  {t("admin.col.amount")}
                </th>
                <th scope="col">{t("admin.col.status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.data.map((p) => (
                <tr key={p.id}>
                  <td className="num m-td-date">{fmt.dateShort(p.paidAt ?? p.createdAt)}</td>
                  <td className="m-td-plan">{p.plan ? t(`plan.${p.plan}`) : "—"}</td>
                  <td className="m-td-prov">{t(`provider.${p.provider}`)}</td>
                  <td className="num m-td-amount">{p.amountMinor != null && p.currency ? fmt.money(p.amountMinor, p.currency) : "—"}</td>
                  <td className="m-td-status">
                    <span className={`pill ${statusClass(p.status)}`}>{t(`payment.status.${p.status}`)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={rows.error} />
    </Card>
  );
}

// ── sign-in methods ───────────────────────────────────────────────────────────

export function IdentitiesCard({ me, config, className = "" }: { me: MeResponse; config: PublicConfig | null; className?: string }) {
  const { t, locale } = useI18n();
  const tg = me.user.identities.find((i) => i.provider === "telegram");
  const mail = me.user.identities.find((i) => i.provider === "email");
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ email: string; console: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (adding) input.current?.focus();
  }, [adding]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ ok: true; mode: string }>("/api/auth/email/start", { json: { email, link: true, next: "/app", locale } });
      setSent({ email, console: r.mode === "console" });
      setAdding(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("app.identities")} className={className}>
      <ul role="list" className="m-rows">
        {tg && (
          <li className="m-row">
            <span className="m-row__icon">
              <IconSend size={16} />
            </span>
            <span className="m-row__main">
              <span className="m-row__title">{t("member.identity.telegram")}</span>
              <span className="m-meta">{tg.label}</span>
            </span>
            {tg.verified && <span className="pill pill--ok">{t("member.identity.verified")}</span>}
          </li>
        )}
        {mail && (
          <li className="m-row">
            <span className="m-row__icon">
              <IconMail size={16} />
            </span>
            <span className="m-row__main">
              <span className="m-row__title">{t("member.identity.email")}</span>
              <span className="m-meta">{mail.label}</span>
            </span>
            {mail.verified && <span className="pill pill--ok">{t("member.identity.verified")}</span>}
          </li>
        )}
      </ul>
      {sent && (
        <Notice tone="ok">
          {t("login.email.sent", { email: sent.email })}
          {sent.console && config?.env !== "production" ? ` ${t("login.email.devHint")}` : ""}
        </Notice>
      )}
      {adding && (
        <form className="m-inline-form" onSubmit={submit} noValidate>
          <label className="field__label" htmlFor="link-email">
            {t("login.email.label")}
          </label>
          <div className="m-inline-form__row">
            <input
              ref={input}
              id="link-email"
              className="input"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder={t("login.email.placeholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby="link-email-why"
            />
            <button type="submit" className="btn btn--secondary" disabled={!email || busy} aria-busy={busy}>
              {t("member.email.send")}
            </button>
          </div>
          <p id="link-email-why" className="m-meta">
            {t("member.email.why")}
          </p>
          <ErrorNote error={error} />
        </form>
      )}
      {(!tg && config?.auth.telegramOidc) || (!mail && config?.auth.email && !adding) ? (
        <div className="m-actions">
          {!tg && config?.auth.telegramOidc && (
            <a className="btn btn--secondary" href={`/api/auth/telegram/start?link=1&next=${encodeURIComponent("/app")}`}>
              <IconSend size={16} />
              {t("app.linkTelegram")}
            </a>
          )}
          {!mail && config?.auth.email && !adding && (
            <button type="button" className="btn btn--ghost" onClick={() => setAdding(true)}>
              <IconMail size={16} />
              {t("app.linkEmail")}
            </button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

// ── access keys (gift / crypto) ───────────────────────────────────────────────

export function RedeemCard({ me, onChanged, className = "" }: { me: MeResponse; onChanged: () => void; className?: string }) {
  const { t, tp, fmt } = useI18n();
  const [value, setValue] = useState("");
  const [ok, setOk] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const r = await api<{ days: number }>("/api/keys/redeem", { json: { code: value } });
      setOk(r.days);
      setValue("");
      onChanged();
    } catch (err) {
      setError(err);
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card id="redeem" title={t("member.redeem.title")} className={className}>
      <p className="m-muted">{t("member.redeem.hint")}</p>
      <form className="m-redeem" onSubmit={submit}>
        <label className="sr-only" htmlFor="redeem-key">
          {t("app.key.redeem")}
        </label>
        <input
          ref={input}
          id="redeem-key"
          className="input input--code"
          value={value}
          onChange={(e) => setValue(formatLicenceKeyInput(e.target.value))}
          placeholder={t("app.key.placeholder")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "redeem-key-error" : undefined}
        />
        <button type="submit" className="btn btn--secondary btn--xl" disabled={!normalizeLicenceKey(value) || busy} aria-busy={busy}>
          {t("app.key.redeem")}
        </button>
      </form>
      <ErrorNote error={error} id="redeem-key-error" />
      {ok != null && <Notice tone="ok">{t("app.key.ok", { days: tp("plural.days", ok) })}</Notice>}
      {me.redeemedKeys.length > 0 && (
        <div className="m-stack-s">
          <p className="m-label">{t("app.key.redeemed")}</p>
          <ul role="list" className="m-rows">
            {me.redeemedKeys.map((k) => (
              <li key={k.masked + k.redeemedAt} className="m-row">
                <code className="m-row__title m-mono">{k.masked}</code>
                <span className="m-meta num">
                  +{tp("plural.days", k.days)} · {fmt.dateShort(k.redeemedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ── plans (billing page) ──────────────────────────────────────────────────────

const PLAN_CHOICES: PaidPlanId[] = ["pro_month", "pro_year"];

export function PlansCard({ me, className = "" }: { me: MeResponse; className?: string }) {
  const { t, fmt } = useI18n();
  const [currency, setCurrency] = useCurrency({ country: me.user.declaredCountry, profile: me.user.regionProfile });
  const price = usePrice();
  const ent = me.entitlement;
  const active = ent.state === "active" || ent.state === "grace";
  return (
    <Card
      title={t("member.billing.plans")}
      className={className}
      aside={
        <CurrencySwitch size="s" value={currency} onChange={setCurrency} />
      }
    >
      <ul role="list" className="m-plans">
        {PLAN_CHOICES.map((p) => {
          const def = PLANS[p];
          const amount = price(p, currency) ?? "";
          const current = active && ent.plan === p;
          return (
            <li key={p} className={`m-plan${current ? " m-plan--current" : ""}`}>
              <div className="m-plan__head">
                <span className="m-plan__name">{t(`plan.${p}`)}</span>
                {current ? (
                  <span className="pill">{t("member.billing.current")}</span>
                ) : def.badge ? (
                  <span className="pill">{t(`plan.badge.${def.badge}`)}</span>
                ) : null}
              </div>
              <p className="m-plan__price num">{okina(amount)}</p>
              <p className="m-meta">{def.months === 12 ? t("plan.perYear", { price: amount }) : t("plan.perMonth", { price: amount })}</p>
              {current && ent.renews && ent.state === "active" ? (
                <p className="m-meta m-plan__note">{t("member.sub.renewsVia", { date: shortDate(fmt, ent.periodEnd), provider: sourceName(t, ent.source) })}</p>
              ) : (
                <Link className="btn btn--secondary m-plan__btn" to={`/checkout/${p}?currency=${currency}`}>
                  {current ? t("member.billing.extend") : t("member.billing.choose")}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {PRICES_ARE_PLACEHOLDERS && <p className="m-meta">{t("plan.placeholderNote")}</p>}
      <Link className="m-link" to="/pricing">
        {t("member.billing.allPlans")}
        <IconArrowRight size={14} />
      </Link>
    </Card>
  );
}

// ── declared country (R0.2) ───────────────────────────────────────────────────

/**
 * Country of residence: what it is for (payment method, currency, tax) is said next to the picker;
 * it never changes what the member can use.
 */
export function CountryCard({ me, onChanged, className = "" }: { me: MeResponse; onChanged: () => void; className?: string }) {
  const { t, locale } = useI18n();
  const options = useMemo(() => countryOptions(locale), [locale]);
  const current = me.user.declaredCountry ?? "";
  const [value, setValue] = useState(current);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => setValue(current), [current]);
  const dirty = value !== current;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api<MeResponse>("/api/me", { method: "PATCH", json: { declaredCountry: value || null } });
      setSaved(true);
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("member.country.title")} className={className}>
      <form className="m-inline-form" onSubmit={save}>
        <label className="sr-only" htmlFor="m-country">
          {t("member.country.title")}
        </label>
        <div className="m-inline-form__row">
          <select
            id="m-country"
            className="input"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
            aria-describedby="m-country-why"
          >
            <option value="">{t("member.country.none")}</option>
            {options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.name}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn--secondary" disabled={!dirty || busy} aria-busy={busy}>
            {t("member.country.save")}
          </button>
        </div>
        <p id="m-country-why" className="m-meta">
          {t("member.country.text")}
        </p>
        {saved && !dirty && (
          <p className="m-meta" role="status">
            <IconCheck size={14} /> {t("member.country.saved")}
          </p>
        )}
        <ErrorNote error={error} />
      </form>
    </Card>
  );
}
