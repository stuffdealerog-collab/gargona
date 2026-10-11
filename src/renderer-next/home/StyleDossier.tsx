// Style Dossier («Досье стиля», DESIGN §5.4): what Claude learned from a channel, as a designed
// card. Rows are a 96 px label column plus values; the rhythm is a sparkline of 4 px bars; the
// palette is 14 px swatches; the frames Claude looked at arrive "petrified" (greyscale) and regain
// colour on hover; three original approaches, never a copy. Values are Claude's words (content);
// labels are UI strings. Saved as a Board reference and in Home › Референсы.
import { useId, useState, type ReactNode } from "react";
import { fmt, useI18n } from "../i18n";
import { Icon } from "../icons";
import { Button, cx } from "../ui";
import { mediaUrl } from "./api";
import { hm } from "./messages";

export interface DossierFrame {
  /** frame image (path or URL) */
  src: string;
  /** seconds into the source video */
  time: number;
  /** source video title or URL, for the tooltip */
  source?: string;
}

export interface DossierApproach {
  id: "A" | "B" | "C";
  title: string;
  text: string;
}

export interface StyleDossierData {
  source: { kind: "youtube" | "telegram"; handle: string };
  videos?: number;
  posts?: number;
  rhythm?: { bars: number[]; secondsPerCut: number; note?: string };
  hook?: string;
  palette?: { colors: string[]; note?: string };
  fonts?: string;
  captions?: string;
  sound?: string;
  structure?: string;
  tone?: string;
  frames?: DossierFrame[];
  approaches: DossierApproach[];
}

export interface StyleDossierProps {
  data: StyleDossierData;
  /** «Использовать как направление»: writes the brief and storyboard from the chosen approach (never imports footage) */
  onUse?: (approach: DossierApproach) => void;
  /** «Только ритм» */
  onRhythmOnly?: () => void;
  /** «Сохранить в референсы»: shown only when given (a dossier already in References has nothing to save) */
  onSave?: () => void;
  /** click on a frame Claude looked at: open the source moment */
  onFrame?: (f: DossierFrame) => void;
  /** the host shows the title itself (a dialog titled «Досье стиля · @handle»): no own header */
  hideHeader?: boolean;
  className?: string;
}

export function StyleDossier({ data, onUse, onRhythmOnly, onSave, onFrame, hideHeader, className }: StyleDossierProps) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const headId = useId();
  const [pick, setPick] = useState<DossierApproach["id"]>(data.approaches[0]?.id ?? "A");
  const counts = [data.videos ? t("count.videos", { n: data.videos }) : null, data.posts ? t("count.posts", { n: data.posts }) : null].filter(Boolean).join(" · ");
  const max = Math.max(1, ...(data.rhythm?.bars ?? [1]));
  const rows: { label: string; value?: ReactNode }[] = [
    {
      label: tm("ds.rhythm"),
      value: data.rhythm && (
        <span className="gh-ds-rhythm">
          <span className="gh-ds-spark" aria-hidden="true">
            {data.rhythm.bars.map((b, i) => (
              <i key={i} style={{ height: `${Math.max(12, (b / max) * 100)}%` }} />
            ))}
          </span>
          <span>
            <b className="g-num">{tm("ds.perCut", { s: fmt.withUnit(lang, data.rhythm.secondsPerCut, t("unit.s"), 1) })}</b>
            {data.rhythm.note ? `; ${data.rhythm.note}` : ""}
          </span>
        </span>
      ),
    },
    { label: tm("ds.hook"), value: data.hook },
    {
      label: tm("ds.palette"),
      value: data.palette && (
        <span className="gh-ds-palette">
          <span className="gh-ds-swatches" aria-hidden="true">
            {data.palette.colors.map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
          {data.palette.note}
        </span>
      ),
    },
    { label: tm("ds.fonts"), value: data.fonts },
    { label: tm("ds.captions"), value: data.captions },
    { label: tm("ds.sound"), value: data.sound },
    { label: tm("ds.structure"), value: data.structure },
    // YouTube: the tone of the videos; Telegram: of the posts
    { label: tm(data.source.kind === "telegram" ? "ds.tone" : "ds.toneVideo"), value: data.tone },
  ];
  const chosen = data.approaches.find((a) => a.id === pick) ?? data.approaches[0];

  return (
    <article
      className={cx("gh-ds", className)}
      aria-labelledby={hideHeader ? undefined : headId}
      aria-label={hideHeader ? `${t("dossier.title")} · ${data.source.handle}` : undefined}
    >
      {!hideHeader && (
        <header className="gh-ds-head">
          <span className="gh-ds-icon">
            <Icon name={data.source.kind === "telegram" ? "telegram" : "youtube"} size={16} />
          </span>
          <h2 id={headId}>
            {t("dossier.title")} <span>· {data.source.handle}</span>
          </h2>
          {counts && <span className="gh-ds-counts">{counts}</span>}
        </header>
      )}

      <dl className="gh-ds-rows">
        {rows
          .filter((r) => r.value)
          .map((r) => (
            <div key={r.label} className="gh-ds-row">
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
      </dl>

      {data.frames && data.frames.length > 0 && (
        <div className="gh-ds-frames-wrap">
          <div className="gh-ds-frames" role="list" aria-label={tm("ds.frames")}>
            {data.frames.map((f, i) => (
              <button key={i} type="button" role="listitem" className="gh-ds-frame on-footage" title={`${f.source ? f.source + " · " : ""}${fmt.formatTimeHuman(lang, f.time, false)}`} onClick={() => onFrame?.(f)}>
                <img src={mediaUrl(f.src)} alt="" />
                <span>{fmt.formatTimeHuman(lang, f.time, false)}</span>
              </button>
            ))}
          </div>
          <p className="gh-ds-caption">{tm("ds.frames")}</p>
        </div>
      )}

      <div className="gh-ds-sep" />

      <h3 className="gh-ds-subtitle">{t("dossier.approaches")}</h3>
      <div className="gh-ds-approaches" role="radiogroup" aria-label={t("dossier.approaches")}>
        {data.approaches.map((a) => (
          <button key={a.id} type="button" role="radio" aria-checked={a.id === pick} className="gh-ds-approach" onClick={() => setPick(a.id)}>
            <span className="gh-ds-letter" aria-label={tm("ds.approach", { id: a.id })}>
              {a.id}
            </span>
            <b>{a.title}</b>
            <span>{a.text}</span>
          </button>
        ))}
      </div>

      <footer className="gh-ds-actions">
        <Button variant="agent" icon="ink" onClick={() => chosen && onUse?.(chosen)}>
          {t("dossier.use")}
        </Button>
        <Button onClick={onRhythmOnly}>{t("dossier.rhythmOnly")}</Button>
        {onSave && (
          <>
            <span className="g-spacer" />
            <Button variant="ghost" icon="references" onClick={onSave}>
              {tm("ds.save")}
            </Button>
          </>
        )}
      </footer>
      <p className="gh-ds-rule">
        <Icon name="info" size={14} />
        {t("dossier.rule")}
      </p>
    </article>
  );
}
