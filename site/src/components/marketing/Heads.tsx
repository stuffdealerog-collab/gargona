/**
 * «Головы»: the crown (one tick per head; a tick glows while its head works, DESIGN.md §3.10) and the
 * head cards. The working head cycles in a slow CSS loop that runs only on screen.
 */
import { useI18n } from "../../i18n/index.tsx";
import type { TextKey } from "../../i18n/types.ts";
import { Mark } from "../Mark.tsx";
import { useInView } from "./useReveal.ts";
import "./Heads.css";

const GLYPH: Record<string, string> = {
  edit: "M3.5 8h17v8h-17zM12 4.5v15",
  motion: "M12 3.5l2 5.6 5.5 2-5.5 2L12 18.7l-2-5.6-5.5-2 5.5-2zM19 4v3M17.5 5.5h3",
  ears: "M4 12h1.2M7.2 8.5v7M10.4 5v14M13.6 8v8M16.8 6.5v11M20 11v2",
  eyes: "M2.5 12C5 7.4 8.3 5.4 12 5.4s7 2 9.5 6.6c-2.5 4.6-5.8 6.6-9.5 6.6S5 16.6 2.5 12zM12 8.7v6.6",
  image: "M4 5h16v14H4zM4 15.5l4.6-4.6 4 4 2.6-2.6 4.8 4.8M15.5 8.8h.01",
  video: "M3 6h18v12H3zM10 9.4v5.2l4.4-2.6z",
  voice: "M9 18V6.5l10-2.2V16M9 18a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0zM19 16a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0z",
  "3d": "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  timer: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.6 1.6M9.5 2.5h5",
};

const HEADS: Array<{ id: keyof typeof GLYPH; name: TextKey; text: TextKey; builtIn: boolean }> = [
  { id: "edit", name: "head.edit", text: "head.edit.text", builtIn: true },
  { id: "motion", name: "head.motion", text: "head.motion.text", builtIn: true },
  { id: "ears", name: "head.ears", text: "head.ears.text", builtIn: true },
  { id: "eyes", name: "head.eyes", text: "head.eyes.text", builtIn: true },
  { id: "image", name: "head.image", text: "head.image.text", builtIn: false },
  { id: "video", name: "head.video", text: "head.video.text", builtIn: false },
  { id: "voice", name: "head.voice", text: "head.voice.text", builtIn: false },
  { id: "3d", name: "head.3d", text: "head.3d.text", builtIn: false },
];

export function HeadGlyph({ id, size = 22 }: { id: keyof typeof GLYPH; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPH[id]} />
    </svg>
  );
}

export function Heads() {
  const { t } = useI18n();
  const [ref, inView] = useInView<HTMLDivElement>("0px");
  const n = HEADS.length;
  return (
    <div className="mk-heads" ref={ref} data-playing={inView ? "" : undefined}>
      <div className="mk-crown" data-reveal="">
        <div className="mk-crown__ring" aria-hidden="true">
          {HEADS.map((h, i) => {
            const a = -200 + (220 * i) / (n - 1);
            return <span key={h.id} className="mk-crown__tick" style={{ ["--a" as string]: `${a}deg`, ["--i" as string]: i }} />;
          })}
          <span className="mk-crown__mark">
            <Mark size={120} />
          </span>
        </div>
        <p className="mk-meta mk-crown__caption">{t("home.heads.crown")}</p>
      </div>
      <div className="mk-heads__col">
        <ul className="mk-heads__grid" role="list">
          {HEADS.map((h, i) => (
            <li key={h.id} className="mk-head" data-reveal="" style={{ ["--i" as string]: i }}>
              <span className="mk-head__glyph">
                <HeadGlyph id={h.id} />
              </span>
              <div className="mk-head__body">
                <div className="mk-head__top">
                  <h3 className="mk-head__name">{t(h.name)}</h3>
                  <span className="mk-head__state">
                    <span className="mk-head__kind">{h.builtIn ? t("home.heads.builtIn") : t("home.heads.yours")}</span>
                    <span className="mk-head__work" aria-hidden="true">
                      {t("home.heads.working")}
                    </span>
                  </span>
                </div>
                <p className="mk-head__text">{t(h.text)}</p>
              </div>
              <span className="mk-head__progress" aria-hidden="true" />
            </li>
          ))}
        </ul>
        <p className="mk-meta mk-heads__examples" data-reveal="">
          {t("home.heads.examples")}
        </p>
      </div>
    </div>
  );
}
