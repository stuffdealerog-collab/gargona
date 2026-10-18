/**
 * «Изучает ваш канал»: the research ledger and the Style Dossier card (DESIGN.md §5.4). YouTube
 * variant C (Obsidian «22 Импорт с YouTube» §4.8): the owner's own channel after a Google sign-in,
 * their own videos and files — never someone else's channel by link; Telegram post formats are counted
 * by code, Claude gets only the format the person picked («16 Понимание трендов» §4.6).
 * Plays once when it scrolls into view; reduced motion shows the finished card.
 */
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.tsx";
import type { TextKey } from "../../i18n/types.ts";
import { SHOT, SHOT_ORDER } from "./shots.ts";
import { useInView } from "./useReveal.ts";
import "./Dossier.css";

const LEDGER: TextKey[] = ["dossier.ledger.1", "dossier.ledger.2", "dossier.ledger.3", "dossier.ledger.4", "dossier.ledger.5", "dossier.ledger.6"];
const RHYTHM = [3, 4, 7, 9, 6, 4, 3, 2, 3, 8, 11, 8, 4, 5, 9, 12, 10, 6];
/** The studied channel's palette (content colours of the example, not UI colours). */
const SWATCHES = ["#0E1626", "#1F3C78", "#3F7BF2", "#E9EEF5", "#F2C14E"];
const ROWS: Array<[TextKey, TextKey]> = [
  ["dossier.hook", "dossier.hook.v"],
  ["dossier.fonts", "dossier.fonts.v"],
  ["dossier.subs", "dossier.subs.v"],
  ["dossier.sound", "dossier.sound.v"],
  ["dossier.structure", "dossier.structure.v"],
  ["dossier.tone", "dossier.tone.v"],
];

export function Dossier() {
  const { t } = useI18n();
  const [ref, inView] = useInView<HTMLDivElement>("0px 0px -20% 0px");
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (inView) setPlayed(true);
  }, [inView]);

  return (
    <div className="mk-dossier" ref={ref} data-play={played ? "" : undefined}>
      {/* the ledger and the rule travel with the (taller) dossier card, so no column stands empty */}
      <div className="mk-dossier__side">
        <aside className="mk-ledger" aria-label={t("dossier.ledger.title")}>
          <div className="mk-ledger__head">
            <span className="mk-ledger__eye" aria-hidden="true">
              <svg width="22" height="14" viewBox="0 0 22 14">
                <path d="M1.5 7C4.4 2.6 7.4 1 11 1s6.6 1.6 9.5 6c-2.9 4.4-5.9 6-9.5 6S4.4 11.4 1.5 7z" />
                <rect className="mk-ledger__pupil" x="10.2" y="3.2" width="1.6" height="7.6" rx=".8" />
              </svg>
            </span>
            <span className="mk-ledger__title">{t("dossier.ledger.title")}</span>
            <span className="mk-ledger__estimate">{t("dossier.ledger.estimate")}</span>
          </div>
          <ol className="mk-ledger__list">
            {LEDGER.map((k, i) => (
              <li key={k} style={{ ["--i" as string]: i }}>
                <svg className="mk-ledger__check" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <circle cx="7" cy="7" r="5" className="mk-ledger__ring" />
                  <path d="M3.4 7.3l2.4 2.4 4.9-5" className="mk-ledger__tick" />
                </svg>
                <span>{t(k)}</span>
              </li>
            ))}
          </ol>
          <div className="mk-ledger__slit" aria-hidden="true">
            <i />
          </div>
        </aside>
        <p className="mk-dossier__rule mk-meta">{t("dossier.rule")}</p>
      </div>

      <figure className="mk-dcard" aria-label={t("dossier.title")}>
        <header className="mk-dcard__head">
          <span className="mk-dcard__title">
            {t("dossier.title")} <span className="mk-dcard__handle">· @channel</span>
          </span>
          <span className="mk-dcard__meta">{t("dossier.meta")}</span>
        </header>
        <dl className="mk-dcard__rows">
          <div className="mk-drow" style={{ ["--i" as string]: 0 }}>
            <dt>{t("dossier.rhythm")}</dt>
            <dd>
              <span className="mk-spark" aria-hidden="true">
                {RHYTHM.map((h, i) => (
                  <i key={i} style={{ height: `${h * 1.5}px`, ["--j" as string]: i }} />
                ))}
              </span>
              <span>{t("dossier.rhythm.v")}</span>
            </dd>
          </div>
          <div className="mk-drow" style={{ ["--i" as string]: 1 }}>
            <dt>{t("dossier.palette")}</dt>
            <dd>
              <span className="mk-swatches" aria-hidden="true">
                {SWATCHES.map((c, i) => (
                  <i key={c} style={{ backgroundColor: c, ["--j" as string]: i }} />
                ))}
              </span>
              <span>{t("dossier.palette.v")}</span>
            </dd>
          </div>
          {ROWS.map(([label, value], i) => (
            <div key={label} className="mk-drow" style={{ ["--i" as string]: i + 2 }}>
              <dt>{t(label)}</dt>
              <dd>{t(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="mk-dcard__looked" style={{ ["--i" as string]: 8 }}>
          <span className="mk-dcard__label">{t("dossier.looked")}</span>
          <span className="mk-dcard__film" aria-hidden="true">
            {[...SHOT_ORDER, "city", "talk"].map((s, i) => (
              <i key={i} style={{ backgroundImage: SHOT[s as keyof typeof SHOT] }} />
            ))}
          </span>
        </div>
        <div className="mk-dcard__approaches" style={{ ["--i" as string]: 9 }}>
          <p className="mk-dcard__label">{t("dossier.approaches")}</p>
          <ul role="list">
            {(["dossier.a", "dossier.b", "dossier.c"] as const).map((k, i) => (
              <li key={k}>
                <span className="mk-dcard__letter" aria-hidden="true">
                  {"ABC"[i]}
                </span>
                <span>{t(k)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="mk-dcard__actions" aria-hidden="true" style={{ ["--i" as string]: 10 }}>
          <span className="mk-fakebtn mk-fakebtn--primary">{t("dossier.use")}</span>
          <span className="mk-fakebtn">{t("dossier.rhythmOnly")}</span>
          <span className="mk-fakebtn mk-fakebtn--ghost">{t("dossier.save")}</span>
        </div>
      </figure>
    </div>
  );
}
