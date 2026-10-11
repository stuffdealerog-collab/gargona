/**
 * /app/download — the Windows installer from GET /api/release (version, date, size, SHA-256 with copy,
 * what's new in the visitor's language) and the three steps from install to an activated app.
 */
import { CopyButton, Slit } from "../../components/Feedback.tsx";
import { IconArrowUpRight, IconDownload } from "../../components/Icons.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { useApi } from "../../lib/useApi.ts";
import type { ReleaseInfo } from "../../shared/api-types.ts";
import { Card } from "./parts.tsx";
import { okina } from "../../components/Okina.tsx";

export default function AppDownload() {
  const { t, fmt, locale } = useI18n();
  const config = useConfig();
  const rel = useApi<ReleaseInfo>("/api/release");
  const r = rel.data;
  const notes = r?.notes?.[locale] ?? [];

  return (
    <div className="m-stack">
      <div className="m-grid">
        <Card title={t("member.app.title")} className="m-span-7">
          {!r && !rel.error && <Slit label={t("common.loading")} />}
          {r?.available && r.url ? (
            <div className="m-stack-s">
              <p className="m-release">{okina(t("member.app.line", { version: r.version ?? "" }))}</p>
              <p className="m-meta">
                {[r.date ? t("member.dl.released", { date: fmt.date(r.date) }) : null, r.sizeBytes ? fmt.bytes(r.sizeBytes) : null, t("download.requirements")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="m-actions">
                <a className="btn btn--primary btn--xl" href={r.url}>
                  <IconDownload size={18} />
                  {t("download.cta")}
                </a>
              </div>
              {r.sha256 && (
                <div className="m-sha">
                  <p className="m-label">{t("member.dl.checksum")} · SHA-256</p>
                  <div className="m-sha__row">
                    <code className="m-sha__value">{r.sha256}</code>
                    <CopyButton text={r.sha256} />
                  </div>
                </div>
              )}
              {notes.length > 0 && (
                <div className="m-stack-s">
                  <p className="m-label">{t("download.whatsNew")}</p>
                  <ul className="m-notes">
                    {notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            (r != null || rel.error != null) && (
              <div className="m-stack-s">
                <p className="m-muted">{t("download.unavailable")}</p>
                <p className="m-meta">{t("download.requirements")}</p>
                {config?.channelUrl && (
                  <div className="m-actions">
                    <a className="btn btn--secondary" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
                      {t("footer.channel")}
                      <IconArrowUpRight size={14} />
                    </a>
                  </div>
                )}
              </div>
            )
          )}
        </Card>
        <Card title={t("member.dl.steps")} className="m-span-5">
          <ol className="m-steps">
            <li>{t("member.dl.step1")}</li>
            <li>{t("member.dl.step2")}</li>
            <li>{t("member.dl.step3")}</li>
          </ol>
        </Card>
      </div>
    </div>
  );
}
