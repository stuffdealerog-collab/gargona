import type { ReactNode } from "react";
import { isKitSection, km } from "./messages";

/** A kit section. The title follows the UI language (by `id`); `title` is the English fallback. */
export function Sec({ id, title, note, tools, children }: { id: string; title: ReactNode; note?: ReactNode; tools?: ReactNode; children: ReactNode }) {
  const tk = km.useT();
  return (
    <section id={`kit-${id}`} className="g-island kit-sec" aria-labelledby={`kit-${id}-h`}>
      <div className="kit-sec-head">
        <div>
          <h2 id={`kit-${id}-h`} className="g-h2">
            {isKitSection(id) ? tk(`sec.${id}`) : title}
          </h2>
          {note && (
            <p lang="en" translate="no">
              {note}
            </p>
          )}
        </div>
        {tools}
      </div>
      {children}
    </section>
  );
}

export function Sub({ children }: { children: ReactNode }) {
  return <h3 className="kit-sub">{children}</h3>;
}
