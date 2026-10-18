/**
 * /where — «Где что работает» (R0.3; Obsidian «23 Пользователи из России» §2.4, §2.6 p. 3): the page every R0.3 block
 * links to. Its text and the offer's Appendix 2 come from src/content/legal (stream 2), shown word for word.
 */
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { okina } from "../components/Okina.tsx";
import { LEGAL, type LegalBlock } from "../content/legal/index.ts";
import { WHERE_IT_WORKS, WHERE_IT_WORKS_OFFER_SECTIONS } from "../content/legal/public.ts";
import { useI18n } from "../i18n/index.tsx";
import "../components/marketing/marketing.css";
import "../components/marketing/WhereItWorks.css";
import "./Legal.css";

export default function Where() {
  const { t, locale } = useI18n();
  const w = WHERE_IT_WORKS[locale];
  return (
    <div className="mk mk-page mk-legal">
      <div className="mk-container">
        <header className="mk-legal__head">
          <p className="mk-eyebrow">{t("where.eyebrow")}</p>
          <h1 className="mk-page__title">{okina(w.page.title)}</h1>
          <p className="mk-lead mk-page__lead">{w.summary}</p>
        </header>
        <WherePageBody />
      </div>
    </div>
  );
}

/** [placeholders] of the drafts stay visible to the owner, as on /legal. */
function withPlaceholders(text: string): ReactNode {
  return text.split(/(\[[^\]]+\])/g).map((p, i) =>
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

/** The page itself: its paragraphs, then the offer's Appendix 2 and the link to the offer's section on regions. */
function WherePageBody() {
  const { t, locale } = useI18n();
  const page = WHERE_IT_WORKS[locale].page;
  const table = LEGAL[locale].offer.sections.find((s) => s.id === WHERE_IT_WORKS_OFFER_SECTIONS.table);
  return (
    <div className="mk-where__page" data-r03="page">
      {page.paragraphs.map((p) => (
        <p key={p} className="mk-body mk-where__p">
          {p}
        </p>
      ))}
      {table && (
        <section className="mk-legal__body mk-where__table" aria-labelledby="where-table">
          <h2 id="where-table" className="mk-h3">
            {table.title}
          </h2>
          {table.body.map((b, i) => (
            <Block key={i} block={b} />
          ))}
        </section>
      )}
      <p className="mk-where__more">
        <Link className="mk-link" to={`/legal/offer#${WHERE_IT_WORKS_OFFER_SECTIONS.terms}`}>
          {t("where.offer")}
        </Link>
      </p>
    </div>
  );
}
