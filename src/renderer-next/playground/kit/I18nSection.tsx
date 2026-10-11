import { useMemo } from "react";
import { checkDictionaries, fmt, translate, LANG_LABEL, LANGS } from "../../i18n";
import { Pill } from "../../ui";
import { Sec } from "./parts";

const DAY = 86400000;

export function I18nSection() {
  const problems = useMemo(() => checkDictionaries(), []);
  const now = Date.now();
  const rows: { label: string; render: (l: (typeof LANGS)[number]) => string }[] = [
    { label: "brand.line", render: (l) => translate(l, "brand.line") },
    { label: "act.title · brand.channel.tg", render: (l) => `${translate(l, "act.title")} · ${translate(l, "brand.channel.tg")}` },
    { label: "count.clips 1·2·5·21", render: (l) => [1, 2, 5, 21].map((n) => translate(l, "count.clips", { n })).join(" · ") },
    { label: "plan.trial 1·3·5", render: (l) => [1, 3, 5].map((n) => translate(l, "plan.trial", { n })).join(" · ") },
    { label: "checkpoint", render: (l) => translate(l, "checkpoint", { time: "14:32", n: 7 }) },
    { label: "ref.estimate", render: (l) => translate(l, "ref.estimate", { videos: translate(l, "count.lastVideos", { n: 10 }), posts: translate(l, "count.posts", { n: 50 }), m: 4 }) },
    { label: "relative", render: (l) => [now - 5 * 60e3, now - 2 * 3600e3, now - DAY, now - 3 * DAY].map((tm) => fmt.formatRelative(l, tm, now)).join(" · ") },
    { label: "dates", render: (l) => `${fmt.formatDate(l, Date.UTC(2026, 9, 12), "short")} · ${translate(l, "plan.pro", { date: fmt.formatDate(l, Date.UTC(2026, 10, 12), "long") })}` },
    { label: "numbers", render: (l) => `${fmt.formatNumber(l, 12400)} · ${fmt.formatPercent(l, 130)} · ${fmt.withUnit(l, -3, translate(l, "unit.db"), 0)} · ${fmt.formatBytes(l, 84 * 1024 * 1024)} · ${fmt.formatTimeHuman(l, 12.34)}` },
  ];
  return (
    <Sec
      id="i18n"
      title="Languages"
      note="Русский by default, Oʻzbekcha in Latin script with ʻ (U+02BB) and ʼ (U+02BC), English. Plurals through Intl.PluralRules; a missing key or a missing placeholder is a type error."
      tools={problems.length ? <Pill tone="danger">{problems.length} issues</Pill> : <Pill tone="ok">dictionaries consistent</Pill>}
    >
      <div className="kit-i18n">
        <div>key</div>
        {LANGS.map((l) => (
          <div key={l}>{LANG_LABEL[l]}</div>
        ))}
        {rows.map((r) => [
          <div key={r.label}>{r.label}</div>,
          ...LANGS.map((l) => <div key={r.label + l} lang={l === "uz" ? "uz-Latn" : l}>{r.render(l)}</div>),
        ])}
      </div>
      {problems.length > 0 && (
        <pre className="g-caption" style={{ color: "var(--danger)", whiteSpace: "pre-wrap" }}>
          {problems.join("\n")}
        </pre>
      )}
    </Sec>
  );
}
