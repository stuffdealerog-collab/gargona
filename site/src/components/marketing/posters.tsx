/**
 * Static stand-ins for the animated mock-ups while their code loads (and in the server prerender).
 * Each one has exactly the outer boxes of the real component (same classes, aspect ratios set by
 * the same phone breakpoint in CSS, same captions and texts), so the swap to the live animation
 * moves nothing on the page. The animation engine (stage.ts, scenes, shots) loads after first paint.
 */
import { useI18n } from "../../i18n/index.tsx";
import { PlayPause } from "./PlayPause.tsx";
import "./posters.css";

const noop = () => undefined;

export function HeroPoster() {
  const { t } = useI18n();
  return (
    <figure className="mk-hero-figure mk-poster">
      <div className="mk-studio-wrap">
        <div className="mk-glows" aria-hidden="true">
          <div className="mk-glow mk-glow--gaze" />
        </div>
        <div className="mk-studio-frame mk-poster__hero" aria-hidden="true" />
      </div>
      <div className="mk-hero-figure__foot">
        <figcaption className="mk-figcaption">
          {t("home.hero.figure")}
          <span className="sr-only"> {t("home.hero.alt")}</span>
        </figcaption>
        <span className="mk-poster__ctl" aria-hidden="true">
          <PlayPause playing={false} onToggle={noop} inert />
        </span>
      </div>
    </figure>
  );
}

export function DemosPoster() {
  const { t } = useI18n();
  const items = (["strike", "carry", "gaze"] as const).map((k) => ({ k, title: t(`home.how.${k}.title`), text: t(`home.how.${k}.text`) }));
  return (
    <ul className="mk-demos mk-poster" role="list">
      {items.map((it, i) => (
        <li key={it.k} className="mk-demo" data-reveal="" style={{ ["--i" as string]: i }}>
          <div className="mk-demo__stage-wrap">
            <div className="mk-demo-frame mk-poster__demo" aria-hidden="true" />
          </div>
          <div className="mk-demo__text">
            <h3 className="mk-h3">{it.title}</h3>
            <p className="mk-body">{it.text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function NotesPoster() {
  const { t } = useI18n();
  const steps = ([1, 2, 3] as const).map((n) => ({ title: t(`home.notes.s${n}.title`), text: t(`home.notes.s${n}.text`) }));
  return (
    <div className="mk-notes mk-poster">
      <div className="mk-notes__visual" data-reveal="">
        <div className="mk-notes__frame mk-poster__notes" aria-hidden="true" />
      </div>
      <ol className="mk-notes__steps">
        {steps.map((s, i) => (
          <li key={i} data-reveal="" style={{ ["--i" as string]: i }}>
            <span className="mk-notes__num" aria-hidden="true">
              {i + 1}
            </span>
            <div>
              <h3 className="mk-h3">{s.title}</h3>
              <p className="mk-body">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
