import { Link } from "react-router";
import { useI18n } from "../i18n/index.tsx";
import "./pages.css";
import { okina } from "../components/Okina.tsx";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="container container--narrow page stack">
      <h1 className="display-s">{okina(t("notFound.title"))}</h1>
      <p className="muted">{t("notFound.text")}</p>
      <div>
        <Link className="btn btn--secondary" to="/">
          {t("notFound.home")}
        </Link>
      </div>
    </div>
  );
}
