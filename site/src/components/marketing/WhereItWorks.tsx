/**
 * R0.3 «Где что работает» (Obsidian «23 Пользователи из России» §2.4, §2.6): the texts stream 2 generates into
 * src/content/legal/public.ts, rendered word for word — no typograph, no okina, nothing reworded here (the lawyer
 * reads the Markdown source). `download` closes the download and pricing pages, `founders` the Founders page;
 * the page /where (src/pages/Where.tsx) shows `page` and, under it, Appendix 2 of the offer.
 */
import { Link } from "react-router";
// public.ts only: the offer texts (LEGAL, ~160 KB) stay out of the pages that show just this block
import { WHERE_IT_WORKS } from "../../content/legal/public.ts";
import { useI18n } from "../../i18n/index.tsx";
import "./WhereItWorks.css";

/** The closing line links to the page «Где что работает». */
export function WhereItWorksBlock({ which, className = "" }: { which: "download" | "founders"; className?: string }) {
  const { locale } = useI18n();
  const block = WHERE_IT_WORKS[locale][which];
  const id = `where-${which}`;
  return (
    <section className={`mk-section mk-where ${className}`} aria-labelledby={id} data-r03={which}>
      <div className="mk-container">
        <div className="mk-where__card">
          <h2 id={id} className="mk-h3 mk-where__title">
            {block.title}
          </h2>
          {block.paragraphs.map((p) => (
            <p key={p} className="mk-body mk-where__p">
              {p}
            </p>
          ))}
          {block.more && (
            <p className="mk-where__more">
              <Link className="mk-link" to="/where">
                {block.more}
              </Link>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
