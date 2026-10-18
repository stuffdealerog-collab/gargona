/**
 * Member area shell (DESIGN.md §8.3): a calm rail on the void (Обзор · Скачать · Устройства ·
 * Платежи · Помощь, the channel link, the plan chip with the ouroboros, the language switcher) and
 * islands on the right. Below 1024px the rail becomes a top bar plus a scrollable tab strip.
 *
 * States: loading (skeleton), signed out (→ /login?next=…), offline (the API is unreachable:
 * a retry card, never a redirect), member. /admin uses the same shell.
 */
import { Suspense, useEffect, useRef } from "react";
import { Link, Navigate, NavLink, Outlet, ScrollRestoration, useLocation } from "react-router";
import { Slit } from "../../components/Feedback.tsx";
import { IconCard, IconDownload, IconHelp, IconHome, IconLogOut, IconMonitor, IconArrowUpRight } from "../../components/Icons.tsx";
import { LanguageSwitcher } from "../../components/LanguageSwitcher.tsx";
import { Logo } from "../../components/Mark.tsx";
import { IconCoins, IconShield, IconWifiOff } from "../../components/member/icons.tsx";
import { Ouroboros } from "../../components/member/Ouroboros.tsx";
import { RouteMeta } from "../../components/RouteMeta.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { useSession } from "../../lib/session.tsx";
import type { MeResponse, PublicConfig } from "../../shared/api-types.ts";
import { entKind, greetingKey, initials, kindTone, ringFraction, tierName } from "./model.ts";
import "./member.css";
import { okina } from "../../components/Okina.tsx";

export default function MemberLayout() {
  const { t, tp } = useI18n();
  const { status, me, error, refresh, logout } = useSession();
  const config = useConfig();
  const { pathname, search, hash } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!hash) mainRef.current?.focus({ preventScroll: true });
  }, [pathname, hash]);

  // phones: keep the active tab of the scrollable strip in view
  useEffect(() => {
    const tab = document.querySelector<HTMLElement>(".m-tabs .m-tab.active");
    const strip = tab?.closest<HTMLElement>(".m-tabs");
    if (tab && strip) strip.scrollLeft = Math.max(0, tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2);
  }, [pathname, status]);

  const offline = status !== "member" && error != null;
  if (status === "guest" && !offline) {
    return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  }

  const items = [
    { to: "/app", end: true, label: t("app.nav.overview"), icon: <IconHome size={18} /> },
    { to: "/app/download", label: t("app.nav.download"), icon: <IconDownload size={18} /> },
    { to: "/app/devices", label: t("app.nav.devices"), icon: <IconMonitor size={18} /> },
    { to: "/app/billing", label: t("member.nav.billing"), icon: <IconCard size={18} /> },
    { to: "/app/credits", label: t("member.nav.credits"), icon: <IconCoins size={18} /> },
    { to: "/app/help", label: t("app.nav.help"), icon: <IconHelp size={18} /> },
    ...(me?.user.isAdmin ? [{ to: "/admin", label: t("nav.admin"), icon: <IconShield size={18} /> }] : []),
  ];

  const title = pageTitle(pathname, me, t);

  return (
    <div className="m-shell">
      <RouteMeta />
      <a className="skip-link" href="#m-main">
        {t("nav.skip")}
      </a>

      <aside className="m-rail">
        <Link to="/" className="m-rail__logo" aria-label={t("member.toSite")}>
          <Logo size={22} />
        </Link>
        <nav className="m-rail__nav" aria-label={t("member.nav.label")}>
          <ul role="list">
            {items.map((i) => (
              <li key={i.to}>
                <NavLink to={i.to} end={i.end} className="m-nav">
                  {i.icon}
                  <span>{i.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="m-rail__foot">
          {config?.channelUrl && (
            <a className="m-rail__channel" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
              <span>{t("footer.channel")}</span>
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
          {me && <PlanChip me={me} config={config} />}
          <LanguageSwitcher placement="up" />
        </div>
      </aside>

      <div className="m-body">
        <header className="m-top">
          <Link to="/" className="m-top__logo" aria-label={t("member.toSite")}>
            <Logo size={20} />
          </Link>
          <div className="m-top__actions">
            <span className="m-top__lang">
              <LanguageSwitcher />
            </span>
            {me && (
              <>
                <span className="m-avatar" role="img" aria-label={t("member.account", { name: me.user.displayName })}>
                  {initials(me.user.displayName)}
                </span>
                <span className="m-top__name">{me.user.displayName}</span>
                <button type="button" className="btn btn--ghost btn--m m-top__logout" onClick={() => void logout()}>
                  <IconLogOut size={16} />
                  <span>{t("nav.logout")}</span>
                </button>
              </>
            )}
          </div>
        </header>

        <nav className="m-tabs" aria-label={t("member.nav.label")}>
          <ul role="list">
            {items.map((i) => (
              <li key={i.to}>
                <NavLink to={i.to} end={i.end} className="m-tab">
                  {i.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <main id="m-main" ref={mainRef} tabIndex={-1} className="m-main">
          {status === "member" && me && <h1 className="m-title">{okina(title)}</h1>}
          {status === "loading" && <Skeleton label={t("common.loading")} />}
          {offline && (
            <section className="m-card m-offline" aria-labelledby="offline-title">
              <IconWifiOff size={28} />
              <h2 id="offline-title" className="m-offline__title">
                {t("member.offline.title")}
              </h2>
              <p className="m-muted">{t("member.offline.text", { days: tp("plural.days", config?.licenceOfflineDays ?? 7) })}</p>
              <button type="button" className="btn btn--primary" onClick={() => void refresh()}>
                {t("common.retry")}
              </button>
            </section>
          )}
          {status === "member" && me && (
            <Suspense fallback={<Skeleton label={t("common.loading")} />}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
      <ScrollRestoration />
    </div>
  );
}

function pageTitle(pathname: string, me: MeResponse | null, t: ReturnType<typeof useI18n>["t"]): string {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/app/download") return t("download.title");
  if (p === "/app/devices") return t("app.nav.devices");
  if (p === "/app/billing") return t("member.billing.title");
  if (p === "/app/credits") return t("member.credits.title");
  if (p === "/app/help") return t("member.help.title");
  if (p === "/admin") return t("admin.title");
  const name = (me?.user.displayName ?? "").split(/\s+/)[0] || "";
  return t(greetingKey(new Date().getHours()), { name });
}

/** Rail bottom: 28px ouroboros + «Pro · ещё 23 дня» + «Управлять» (§5.3 plan chip). */
function PlanChip({ me, config }: { me: MeResponse; config: PublicConfig | null }) {
  const { t, tp } = useI18n();
  const ent = me.entitlement;
  const kind = entKind(ent);
  const days = tp("plural.days", ent.daysLeft);
  const text =
    kind === "none"
      ? t("member.chip.none")
      : kind === "expired"
        ? t("member.chip.expired")
        : kind === "grace"
          ? t("member.chip.grace", { days })
          : kind === "expiring"
            ? t("member.chip.expiring", { days })
            : t("member.chip.active", { plan: tierName(t, ent), days });
  return (
    <Link to="/app/billing" className={`m-chip m-chip--${kindTone(kind)}`}>
      <Ouroboros size={28} stroke={2} fraction={ringFraction(ent, config)} tone={kindTone(kind)} />
      <span className="m-chip__text">
        <span className="m-chip__line">{text}</span>
        <span className="m-chip__manage">{t("member.chip.manage")}</span>
      </span>
    </Link>
  );
}

function Skeleton({ label }: { label: string }) {
  return (
    <div className="m-skeleton" aria-busy="true">
      <Slit label={label} />
      <div className="m-grid">
        <div className="m-skel m-span-5" />
        <div className="m-skel m-span-7" />
        <div className="m-skel m-span-6 m-skel--short" />
        <div className="m-skel m-span-6 m-skel--short" />
      </div>
    </div>
  );
}
