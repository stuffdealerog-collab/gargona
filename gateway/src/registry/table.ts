/**
 * The "excluded end-user regions with the check date" column of E6.4 as a table: one row per provider
 * or connector with its current snapshot. Printed by `npm run registry:table` (Markdown for the
 * Obsidian notes) and served to the admin.
 */
import { snapshotFor } from "./route.ts";
import type { Registry } from "./types.ts";

export interface RegistryRow {
  provider: string;
  title: string;
  role: string;
  snapshot: string | null;
  checkedAt: string | null;
  verification: string | null;
  excluded: string;
  pending: string;
  closesTerritory: boolean;
  source: string | null;
}

const list = (s: ReadonlySet<string>) => [...s].sort().join(", ");

export function registryTable(reg: Registry, at: number = Date.now()): RegistryRow[] {
  return [...reg.providers.values()].map((p) => {
    const s = snapshotFor(reg, p.id, at);
    let excluded = "no dated snapshot — not routed";
    if (s) {
      const regions = [list(s.excludedRegions), s.excludedOccupiedRegions.size ? `occupied parts of ${list(s.excludedOccupiedRegions)}` : ""].filter(Boolean).join("; ");
      excluded =
        s.mode === "allow"
          ? `everything outside an allowlist of ${s.countries.size} countries${s.verification === "partial" ? " (partial: unlisted = unverified)" : ""}${s.absentCountries.size ? `; confirmed absent: ${list(s.absentCountries)}` : ""}`
          : `countries: ${list(s.countries) || "—"}`;
      if (regions) excluded += `; regions: ${regions}`;
      const routed = [...s.verifiedCountries].filter((c) => (s.mode === "allow" ? s.countries.has(c) : !s.countries.has(c)));
      if (s.verification === "reconstructed") excluded += `; reconstructed: only verified ${list(new Set(routed)) || "—"} routed unless GATEWAY_ALLOW_RECONSTRUCTED=1`;
      if (s.verification === "partial" && s.mode === "deny") excluded += `; partial: only verified ${list(new Set(routed)) || "—"} routed`;
    }
    return {
      provider: p.id,
      title: p.title,
      role: p.role,
      snapshot: s?.id ?? null,
      checkedAt: s?.checkedAt ?? null,
      verification: s?.verification ?? null,
      excluded,
      pending: s ? list(s.pendingCountries) : "",
      closesTerritory: p.closesTerritory,
      source: s?.source.url ?? null,
    };
  });
}

export function registryMarkdown(rows: RegistryRow[]): string {
  const esc = (v: string) => v.replace(/\|/g, "\\|");
  const head = "| Поставщик | Роль | Снимок | Проверено | Достоверность | Исключённые регионы конечных пользователей | Ждём письма | «Закрыто» | Источник |\n|---|---|---|---|---|---|---|---|---|";
  const body = rows.map(
    (r) =>
      `| ${esc(r.title)} | ${r.role} | ${r.snapshot ?? "—"} | ${r.checkedAt ?? "—"} | ${r.verification ?? "—"} | ${esc(r.excluded)} | ${r.pending || "—"} | ${r.closesTerritory ? "да" : "—"} | ${r.source ?? "—"} |`,
  );
  return [head, ...body].join("\n");
}
