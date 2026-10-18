// What the creator should know before a render (export.check, stream 3; note 26 §8.5): non-commercial
// files followed through their chain, the credit lines to publish, licence duties, files of unknown
// origin, missing files, an unchosen Fast draft. Said before rendering, never a refusal (a block only when
// the render would fail). Each line names the files and opens their passport.
import { useEffect, useState } from "react";
import type { ExportCheck } from "../../shared/types";
import { Icon } from "../../renderer-next";
import { openPassport } from "../components/PassportDialog";
import { setState, useStore } from "../store";
import { pm } from "./passport.messages";

type T = ReturnType<typeof pm.useT>;

function line(c: ExportCheck, t: T): string {
  const names = (c.media || []).map((m) => (m.license ? `${m.name} (${m.license}${m.via ? ` ← ${m.via}` : ""})` : m.name));
  const list = (c.values?.length ? c.values : names).slice(0, 6).join("; ") || "—";
  const n = c.count ?? c.media?.length ?? c.values?.length ?? 1;
  switch (c.code) {
    case "empty":
      return t("xp.empty");
    case "missing_file":
      return t("xp.missing_file", { n, list });
    case "motion_needs_app":
      return t("xp.motion_needs_app");
    case "non_commercial":
      return t("xp.non_commercial", { list });
    case "attribution":
      return t("xp.attribution", { list });
    case "obligation":
      return t("xp.obligation", { list });
    case "unknown_origin":
      return t("xp.unknown_origin", { n, list });
    case "link_markers":
      return t("xp.link_markers");
    case "fast_unchosen":
      return t("xp.fast_unchosen", { list });
    default:
      return c.text;
  }
}

/** The export's checks, read when the dialog opens and after every edit (the engine's export.check). */
export function useExportChecks(open: boolean): ExportCheck[] | null {
  const project = useStore((s) => s.project);
  const [checks, setChecks] = useState<ExportCheck[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const id = window.setTimeout(() => {
      void window.gargona.rpc("export.check", {}).then((r: any) => {
        if (live) setChecks(r && !r.error && Array.isArray(r.result?.checks) ? r.result.checks : null);
      });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [open, project]);
  return checks;
}

export function ExportChecks({ checks }: { checks: ExportCheck[] | null }) {
  const t = pm.useT();
  const shown = (checks || []).filter((c) => c.code !== "empty");
  if (!shown.length) return null;
  return (
    <section className="xp-checks" aria-label={t("xp.title")} data-export-checks="">
      {shown.map((c, i) => (
        <p key={`${c.code}-${i}`} className="xp-checkline" data-level={c.level} data-check={c.code} role={c.level === "block" ? "alert" : undefined}>
          <Icon name={c.level === "info" ? "info" : "warning"} size={16} />
          <span>{line(c, t)}</span>
          {(c.code === "non_commercial" || c.code === "unknown_origin") && c.media?.[0] && (
            <button
              type="button"
              className="xp-inline-link"
              onClick={() => {
                setState({ showExport: false });
                openPassport(c.media![0].id);
              }}
            >
              {t("xp.passport")}
            </button>
          )}
        </p>
      ))}
    </section>
  );
}
