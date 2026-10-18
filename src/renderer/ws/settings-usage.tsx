// Settings › Claude › «Расход Claude» (E2.4): the in-app Brain's usage journal summed up over 30 days —
// turns, tokens (input, output, cache, thinking), the price Claude Code reports, and the split by model,
// day, project and external head. Read from main/brain.ts Brain.usage through brain.usage.
import { useEffect, useState } from "react";
import { Button, fmt, useLang } from "../../renderer-next";
import { getState } from "../store";
import { headLabel } from "./brain-steps";
import { sm } from "./dialogs.messages";
import { Group, Row } from "./settings-kit";

const DAY = 86400_000;
const PERIOD_DAYS = 30;

function UsageTable({ rows, name }: { rows: [string, BrainUsageTotals][]; name: (key: string) => string }) {
  const lang = useLang();
  const n = (v: number) => fmt.formatNumber(lang, v);
  return (
    <table className="set-usage">
      <tbody>
        {rows.map(([k, t]) => (
          <tr key={k}>
            <th scope="row">{name(k)}</th>
            <td>{n(t.turns)}</td>
            <td>{n(t.input + t.output)}</td>
            <td>{fmt.formatNumber(lang, t.costUsd, { style: "currency", currency: "USD", maximumFractionDigits: 2 })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function UsageGroup() {
  const ts = sm.useT();
  const lang = useLang();
  const [data, setData] = useState<BrainUsageSummary | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      const r = await window.gargona.brain.usage({ since: Date.now() - PERIOD_DAYS * DAY, limit: 1 }).catch(() => null);
      setData(r && "summary" in r ? r.summary : null);
      // Project names: from the conversations kept on disk, and the open project.
      const map: Record<string, string> = {};
      for (const a of (await window.gargona.brain.archives().catch(() => [])) || []) if (a.projectName) map[a.projectId] = a.projectName;
      const p = getState().project;
      if (p) map[p.id] = p.name;
      setNames(map);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const n = (v: number) => fmt.formatNumber(lang, v);
  const usd = (v: number) => fmt.formatNumber(lang, v, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const top = (rec: Record<string, BrainUsageTotals>, max: number, byKey = false) =>
    Object.entries(rec)
      .sort((a, b) => (byKey ? b[0].localeCompare(a[0]) : b[1].costUsd - a[1].costUsd || b[1].turns - a[1].turns))
      .slice(0, max);
  return (
    <Group label={ts("usage")}>
      <Row label={ts("usage")} hint={ts("usage.hint")}>
        <Button size="s" variant="ghost" icon="refresh" loading={busy} onClick={() => void load()}>
          {ts("usage.refresh")}
        </Button>
      </Row>
      {!data || !data.turns ? (
        <Row label={ts("usage.empty")} />
      ) : (
        <>
          <Row label={`${ts("usage.turns", { n: data.turns })} · ${ts("usage.cost", { cost: usd(data.costUsd) })}`} hint={ts("usage.tokens", { input: n(data.input), output: n(data.output), cacheRead: n(data.cacheRead), cacheWrite: n(data.cacheWrite), thinking: n(data.thinking) })}>
            {data.failed ? <span className="set-count">{ts("usage.failed", { n: data.failed })}</span> : null}
          </Row>
          <Row label={ts("usage.byModel")} stack>
            <UsageTable rows={top(data.byModel, 6)} name={(k) => k} />
          </Row>
          <Row label={ts("usage.byDay")} stack>
            <UsageTable rows={top(data.byDay, 7, true)} name={(k) => k} />
          </Row>
          <Row label={ts("usage.byProject")} stack>
            <UsageTable rows={top(data.byProject, 8)} name={(k) => names[k] || k} />
          </Row>
          {Object.keys(data.heads).length > 0 && (
            <Row label={ts("usage.heads")} hint={Object.entries(data.heads).sort((a, b) => b[1] - a[1]).map(([h, c]) => `${headLabel(h.replace(/^mcp__/, ""))} ${n(c)}`).join(" · ")} />
          )}
        </>
      )}
    </Group>
  );
}
