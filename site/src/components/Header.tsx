/** Site header: logo, main links, language switcher, sign-in / account. Collapses to a menu below 760px. */
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { useI18n } from "../i18n/index.tsx";
import { useSession } from "../lib/session.tsx";
import { IconMenu, IconX } from "./Icons.tsx";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";
import { Logo } from "./Mark.tsx";
import "./Header.css";

export function Header() {
  const { t } = useI18n();
  const { status } = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuBtn.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const links = [
    { to: "/#how", label: t("nav.how") },
    { to: "/pricing", label: t("nav.pricing") },
    { to: "/download", label: t("nav.download") },
  ];
  const account =
    status === "member" ? (
      <Link className="btn btn--secondary" to="/app">
        {t("nav.account")}
      </Link>
    ) : (
      <Link className="btn btn--ghost" to="/login">
        {t("nav.login")}
      </Link>
    );

  return (
    <header className="site-header" data-scrolled={scrolled || open}>
      <a className="skip-link" href="#main">
        {t("nav.skip")}
      </a>
      <div className="container site-header__row">
        <Link to="/" className="site-header__logo" aria-label="Gargona">
          <Logo size={22} />
        </Link>
        <nav className="site-header__nav" aria-label={t("nav.main")}>
          {links.map((l) =>
            l.to.includes("#") ? (
              <Link key={l.to} to={l.to} className="site-header__link">
                {l.label}
              </Link>
            ) : (
              <NavLink key={l.to} to={l.to} className="site-header__link">
                {l.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="site-header__actions">
          <LanguageSwitcher />
          <span className="site-header__account">{status === "loading" ? null : account}</span>
          <button
            ref={menuBtn}
            type="button"
            className="icon-btn site-header__menu-btn"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? t("nav.menuClose") : t("nav.menuOpen")}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <IconX size={20} /> : <IconMenu size={20} />}
          </button>
        </div>
      </div>
      <div id="site-menu" className="site-menu" hidden={!open}>
        <nav className="container site-menu__nav" aria-label={t("nav.main")}>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className="site-menu__link">
              {l.label}
            </NavLink>
          ))}
          <div className="site-menu__account">{account}</div>
        </nav>
      </div>
    </header>
  );
}
