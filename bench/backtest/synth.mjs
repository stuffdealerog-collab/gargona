// Synthetic niches for the trends backtest's dry run (E12.8): made-up channels and videos with planted formats,
// so the harness can be proved end to end without the YouTube API and without Claude. Never a result: the
// dataset says source "synthetic" and every report built on it is labelled SYNTHETIC.
//
// Planted formats: "trend" (one or two channels break out ×3, then up to a third of the niche adopts it for
// 4–7 weeks at ×1.4–2, then it fades), "flash" (several channels break out in one week, later entrants do
// worse than their norm), and "steady" (×1 with noise, the occasional random outlier). The fake model reads
// `truthFormat`; with `noise` it mislabels a share of videos, as a real labeller would.
import { rng, shuffle } from "../lib/stats.mjs";
import { DATASET_SCHEMA } from "./dataset.mjs";

const DAY = 86400_000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** Two niches as in note 16 §11.1: an Uzbek one and an English one (smaller than the real 200–300 channels). */
export const SYNTHETIC_NICHES = [
  { id: "uz-edu", label: "Uzbek education Shorts (synthetic)", lang: "uz", seed: "uz-edu", channels: 70, formats: 28, trends: 10, flashes: 6, weeks: 48 },
  { id: "en-tech", label: "English tech reviews (synthetic)", lang: "en", seed: "en-tech", channels: 150, formats: 48, trends: 26, flashes: 8, weeks: 52 },
];

function gauss(r) {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** One synthetic niche dataset (deterministic for the same spec). */
export function syntheticNiche(spec) {
  const r = rng(`synthetic/${spec.seed}`);
  const from = Date.parse("2025-08-04T00:00:00Z");
  const weeks = spec.weeks;
  const to = from + weeks * 7 * DAY - DAY;
  const formats = Array.from({ length: spec.formats }, (_, i) => {
    const kind = i < spec.trends ? "trend" : i < spec.trends + spec.flashes ? "flash" : "steady";
    const start = 4 + Math.floor(r() * (weeks - 14));
    return { id: `${spec.id}-f${String(i + 1).padStart(2, "0")}`, kind, start, length: kind === "trend" ? 4 + Math.floor(r() * 4) : 1 };
  });
  const channels = Array.from({ length: spec.channels }, (_, i) => {
    const small = r() < 0.6;
    return {
      id: `${spec.id}-ch${String(i + 1).padStart(3, "0")}`,
      subscribers: small ? Math.round(5_000 + r() * 40_000) : Math.round(60_000 + r() * 900_000),
      // Every 12th channel shares a network with the next one: related channels count once.
      group: i % 12 === 0 && i + 1 < spec.channels ? `${spec.id}-net${i}` : i % 12 === 1 && i > 0 ? `${spec.id}-net${i - 1}` : undefined,
      base: small ? 800 + r() * 3000 : 8_000 + r() * 40_000,
      perWeek: 1 + Math.floor(r() * 3),
      home: shuffle(formats.filter((f) => f.kind === "steady"), r).slice(0, 4),
    };
  });
  const videos = [];
  let n = 0;
  for (let w = 0; w < weeks; w++) {
    const active = formats.filter((f) => f.kind !== "steady" && w >= f.start && w < f.start + (f.kind === "trend" ? f.length + 6 : 6));
    for (const ch of channels) {
      for (let k = 0; k < ch.perWeek; k++) {
        const t = from + (w * 7 + Math.floor(r() * 7)) * DAY;
        if (t > to) continue;
        let f = ch.home[Math.floor(r() * ch.home.length)];
        let effect = 1;
        for (const a of active) {
          const age = w - a.start;
          if (a.kind === "trend") {
            const p = age === 0 ? 0.03 : age < a.length ? 0.04 + 0.05 * age : 0.04;
            if (r() < p) {
              f = a;
              effect = age === 0 ? 3 : age < a.length ? 1.4 + 0.6 * (1 - age / a.length) : 0.9;
              break;
            }
          } else if (r() < (age === 0 ? 0.05 : 0.03)) {
            f = a;
            effect = age === 0 ? 3 : 0.75;
            break;
          }
        }
        const views = Math.max(0, Math.round(ch.base * effect * Math.exp(0.35 * gauss(r))));
        n++;
        videos.push({ id: `${spec.id}-v${n}`, channel: ch.id, published: iso(t), views, type: r() < 0.7 ? "short" : "long", title: `${f.id.split("-").pop().toUpperCase()} · ${spec.lang === "uz" ? "qism" : "part"} ${n}`, truthFormat: f.id });
      }
    }
  }
  return {
    schema: DATASET_SCHEMA,
    niche: { id: spec.id, label: spec.label, lang: spec.lang },
    source: "synthetic",
    collectedAt: new Date(to + 45 * DAY).toISOString(),
    period: { from: iso(from), to: iso(to) },
    channels: channels.map((c) => ({ id: c.id, subscribers: c.subscribers, ...(c.group ? { group: c.group } : {}) })),
    videos,
    planted: Object.fromEntries(formats.map((f) => [f.id, { kind: f.kind, startWeek: f.start, length: f.length }])),
  };
}
