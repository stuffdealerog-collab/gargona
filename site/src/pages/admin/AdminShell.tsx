/**
 * The admin's own frame (К0b): no cabinet session needed — on admin.<domain> the cabinet cookie never arrives.
 * The page inside signs in with a passkey (or a recovery code), or runs the one-time setup links on the site host.
 */
import { Suspense } from "react";
import { Link, Outlet, ScrollRestoration } from "react-router";
import { Slit } from "../../components/Feedback.tsx";
import { LanguageSwitcher } from "../../components/LanguageSwitcher.tsx";
import { Logo } from "../../components/Mark.tsx";
import { RouteMeta } from "../../components/RouteMeta.tsx";
import { useI18n } from "../../i18n/index.tsx";
import "../app/member.css";
import "./admin.css";

export default function AdminShell() {
  const { t } = useI18n();
  return (
    <div className="m-shell a-shell">
      <RouteMeta />
      <div className="m-body">
        <header className="m-top">
          <Link to="/" className="m-top__logo" aria-label={t("member.toSite")}>
            <Logo size={22} />
          </Link>
          <div className="m-top__actions">
            <span className="m-top__lang">
              <LanguageSwitcher />
            </span>
          </div>
        </header>
        <main id="m-main" tabIndex={-1} className="m-main">
          <h1 className="m-title">{t("admin.title")}</h1>
          <Suspense fallback={<Slit label={t("common.loading")} />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <ScrollRestoration />
    </div>
  );
}
