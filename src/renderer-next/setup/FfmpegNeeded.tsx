// «Нужен FFmpeg» (an import or an export ran into a missing FFmpeg): what it is for, its size and
// one primary «Установить FFmpeg». The install runs right here with its stage line and 2 px strand;
// when it is done an export continues with «Экспортировать», an import asks to drop the files again.
// Open it with requestFfmpeg("import" | "export") (store.ts); mount <FfmpegNeeded/> once at the root.
import type { CSSProperties } from "react";
import { fmt, useLang, useT } from "../i18n";
import { Icon } from "../icons";
import { Button, Dialog } from "../ui";
import { Comet, Glyph, useSteppedProgress } from "./ComponentCard";
import { isUsable, metaOf } from "./catalog";
import { sm } from "./messages";
import { closeFfmpegRequest, installComponent, useComponents, useFfmpegRequest } from "./store";
import { errorText, progressOf, sizeText, stageText } from "./text";

export function FfmpegNeeded({ onExport }: { onExport?: () => void }) {
  const tm = sm.useT();
  const t = useT();
  const lang = useLang();
  const req = useFfmpegRequest();
  const snap = useComponents();
  const c = snap.byId.ffmpeg;
  const open = !!req;
  const reason = req?.reason ?? "import";
  const installing = c.state === "installing";
  const ready = isUsable(c);
  const failed = c.state === "error" && c.errorCode !== "cancelled";
  const p = progressOf(c);
  const head = useSteppedProgress(installing ? p : undefined);
  const size = sizeText(lang, c.sizeHint || metaOf("ffmpeg").size);

  const install = () => void installComponent("ffmpeg");

  let body;
  let footer;
  if (!snap.available) {
    body = <p className="gs-need-text">{tm("need.manual")}</p>;
    footer = (
      <Button variant="primary" onClick={closeFfmpegRequest}>
        {t("common.close")}
      </Button>
    );
  } else if (ready) {
    body = (
      <p className="gs-need-text gs-need-ok" role="status">
        <Icon name="checkCircle" size={16} />
        {reason === "export" ? tm("need.doneExport") : tm("need.doneImport")}
      </p>
    );
    footer =
      reason === "export" && onExport ? (
        <>
          <Button variant="ghost" onClick={closeFfmpegRequest}>
            {t("common.close")}
          </Button>
          <Button
            variant="primary"
            icon="export"
            onClick={() => {
              closeFfmpegRequest();
              onExport();
            }}
          >
            {tm("need.export.go")}
          </Button>
        </>
      ) : (
        <Button variant="primary" onClick={closeFfmpegRequest}>
          {t("common.close")}
        </Button>
      );
  } else {
    body = (
      <>
        <p className="gs-need-text">{reason === "export" ? tm("need.export", { size }) : tm("need.import", { size })}</p>
        <div className="gs-need-card" data-state={c.state} aria-busy={installing || undefined}>
          {installing && <Comet progress={p === undefined ? 0 : head} />}
          <Glyph meta={metaOf("ffmpeg")} flipped={false} tone="neutral" />
          <div className="gs-need-main">
            <span className="gs-card-name">FFmpeg</span>
            <span className="gs-card-meta">{installing ? stageText(tm, lang, c) : failed ? errorText(tm, lang, c) : tm("c.ffmpeg.src")}</span>
            {installing && (
              <div
                className="gs-track"
                role="progressbar"
                aria-label={tm("progressOf", { name: "FFmpeg", stage: stageText(tm, lang, c) })}
                aria-valuemin={p === undefined ? undefined : 0}
                aria-valuemax={p === undefined ? undefined : 100}
                aria-valuenow={p === undefined ? undefined : Math.round(p * 100)}
                data-indeterminate={p === undefined ? "" : undefined}
              >
                <i style={{ transform: `scaleX(${p ?? 0})` }} />
              </div>
            )}
          </div>
          {installing && p !== undefined && <span className="gs-pct g-num">{fmt.formatPercent(lang, Math.floor(p * 100))}</span>}
        </div>
      </>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={closeFfmpegRequest}>
          {installing ? t("common.close") : tm("later")}
        </Button>
        {installing ? (
          <Button className="gs-primary" data-progress="" aria-disabled aria-busy style={{ ["--gs-p" as string]: p ?? 0 } as CSSProperties}>
            {p === undefined ? tm("installing") : tm("installingP", { p: fmt.formatPercent(lang, Math.floor(p * 100)) })}
          </Button>
        ) : (
          <Button variant="primary" icon={failed ? "refresh" : "download"} onClick={install}>
            {failed ? tm("retry") : tm("need.install")}
          </Button>
        )}
      </>
    );
  }

  return (
    <Dialog open={open} onClose={closeFfmpegRequest} title={tm("need.title")} footer={footer} closeLabel={t("common.close")} className="gs-need">
      {body}
    </Dialog>
  );
}
