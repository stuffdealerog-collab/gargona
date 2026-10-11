/** «Вместо пяти вкладок»: a plain typographic list that gets struck through once it is in view. */
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.tsx";
import type { TextKey } from "../../i18n/types.ts";
import { Mark } from "../Mark.tsx";
import { useInView } from "./useReveal.ts";
import "./Tabs.css";
import { okina } from "../Okina.tsx";

const ITEMS: TextKey[] = ["home.tabs.1", "home.tabs.2", "home.tabs.3", "home.tabs.4", "home.tabs.5"];

export function Tabs() {
  const { t, fmt } = useI18n();
  const [ref, inView] = useInView<HTMLDivElement>("0px 0px -25% 0px");
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (inView) setPlayed(true);
  }, [inView]);
  return (
    <div className="mk-tabs" ref={ref} data-play={played ? "" : undefined}>
      <ol className="mk-tabs__list" role="list">
        {ITEMS.map((k, i) => (
          <li key={k} style={{ ["--i" as string]: i }}>
            <span className="mk-tabs__n" aria-hidden="true">
              {fmt.number(i + 1, { minimumIntegerDigits: 2 })}
            </span>
            <span className="mk-tabs__text">
              <del>{t(k)}</del>
            </span>
          </li>
        ))}
      </ol>
      <p className="mk-tabs__final">
        <span className="mk-tabs__mark" aria-hidden="true">
          <Mark size={34} />
        </span>
        <span>{okina(t("home.tabs.final"))}</span>
      </p>
    </div>
  );
}
