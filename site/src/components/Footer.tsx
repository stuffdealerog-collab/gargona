/** Site footer: channel link (only when configured), legal links, support, publisher (© ARTIFICIUM), language. */
import { Link } from "react-router";
import { useI18n } from "../i18n/index.tsx";
import { useConfig } from "../lib/config.tsx";
import { IconArrowUpRight } from "./Icons.tsx";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";
import { Logo } from "./Mark.tsx";
import "./Footer.css";

export function Footer() {
  const { t } = useI18n();
  const config = useConfig();
  const support = config?.supportTelegram ? `https://t.me/${config.supportTelegram}` : config?.supportEmail ? `mailto:${config.supportEmail}` : null;
  return (
    <footer className="site-footer">
      <div className="container site-footer__grid">
        <div className="site-footer__brand">
          <Logo size={20} />
          <p className="meta">{t("brand.line")}</p>
        </div>
        <nav className="site-footer__links" aria-label={t("footer.legal")}>
          <Link to="/legal/offer">{t("footer.offer")}</Link>
          <Link to="/legal/privacy">{t("footer.privacy")}</Link>
          <Link to="/legal/refunds">{t("footer.refunds")}</Link>
          <Link to="/legal/content">{t("footer.content")}</Link>
          <Link to="/legal/ai">{t("footer.ai")}</Link>
          <Link to="/hub">{t("footer.hub")}</Link>
        </nav>
        <div className="site-footer__links">
          <Link to="/waitlist">{t("footer.waitlist")}</Link>
          <Link to="/founders">{t("footer.founders")}</Link>
          <Link to="/where">{t("footer.where")}</Link>
          {config?.channelUrl && (
            <a href={config.channelUrl} target="_blank" rel="noopener noreferrer">
              {t("footer.channel")}
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
          {support && (
            <a href={support} target="_blank" rel="noopener noreferrer">
              {t("footer.support")}
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
        </div>
      </div>
      <div className="container site-footer__bottom">
        <span className="meta">{t("footer.copyright")}</span>
        <LanguageSwitcher placement="up" />
      </div>
    </footer>
  );
}
