/**
 * /legal/:doc (offer | privacy | refunds | content | ai — «Правила контента», «Как мы используем ИИ», E9.3): trilingual DRAFTS from src/content/legal, clearly marked
 * as drafts for the owner and a lawyer. Placeholders in [square brackets] are highlighted.
 */
import { Fragment, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router";
import { Notice } from "../components/Feedback.tsx";
import { LEGAL, LEGAL_DOCS, LEGAL_VERSION_DATE, type LegalBlock, type LegalDocId } from "../content/legal/index.ts";
import { useI18n } from "../i18n/index.tsx";
import "../components/marketing/marketing.css";
import "./Legal.css";
import { okina } from "../components/Okina.tsx";

/** Wrap [placeholders] so the owner can spot what to fill in. */
function withPlaceholders(text: string): ReactNode {
  const parts = text.split(/(\[[^\]]+\])/g);
  return parts.map((p, i) =>
    p.startsWith("[") && p.endsWith("]") ? (
      <span key={i} className="mk-ph">
        {p}
      </span>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") return <p>{withPlaceholders(block)}</p>;
  return (
    <ul>
      {block.list.map((item) => (
        <li key={item}>{withPlaceholders(item)}</li>
      ))}
    </ul>
  );
}

export default function Legal() {
  const { doc = "" } = useParams();
  const { t, fmt, locale } = useI18n();
  if (!(LEGAL_DOCS as readonly string[]).includes(doc)) return <Navigate to="/legal/offer" replace />;
  const id = doc as LegalDocId;
  const d = LEGAL[locale][id];
  const navLabel: Record<LegalDocId, string> = { offer: t("footer.offer"), privacy: t("footer.privacy"), refunds: t("footer.refunds"), content: t("footer.content"), ai: t("footer.ai") };

  return (
    <div className="mk mk-page mk-legal">
      <div className="mk-container">
        <header className="mk-legal__head">
          <nav className="mk-legal__docs" aria-label={t("legal.docs")}>
            {LEGAL_DOCS.map((k) => (
              <Link key={k} to={`/legal/${k}`} aria-current={k === id ? "page" : undefined}>
                {navLabel[k]}
              </Link>
            ))}
          </nav>
          <h1 className="mk-page__title">{okina(d.title)}</h1>
          <p className="mk-lead mk-page__lead">{d.summary}</p>
          <p className="mk-meta mk-legal__date">{t("legal.updated", { date: fmt.date(LEGAL_VERSION_DATE) })}</p>
          <div className="mk-legal__draft">
            <Notice tone="warn">
              <strong>{t("legal.draft")}</strong> {t("legal.placeholders")}
            </Notice>
          </div>
        </header>

        <div className="mk-legal__grid">
          <aside className="mk-legal__toc" aria-labelledby="toc-title">
            <p id="toc-title" className="mk-legal__toc-title">
              {t("legal.toc")}
            </p>
            <ol>
              {d.sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>
                    <span className="mk-legal__n">{i + 1}</span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </aside>
          <article className="mk-legal__body">
            {d.sections.map((s, i) => (
              <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`}>
                <h2 id={`${s.id}-h`}>
                  <span className="mk-legal__n">{i + 1}</span>
                  {s.title}
                </h2>
                {s.body.map((b, j) => (
                  <Block key={j} block={b} />
                ))}
              </section>
            ))}
          </article>
        </div>
      </div>
    </div>
  );
}
