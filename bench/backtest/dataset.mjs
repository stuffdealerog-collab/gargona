// The dataset of the retrospective trends backtest (E12.8, note 16 §11.1): one niche, its channels and their
// videos with publish dates and settled views, as the YouTube Data API gives them (playlistItems.list +
// videos.list through our gateway; the collector is not part of this harness). Pure functions, no I/O.
//
// Rules carried by the data:
// - views are settled: a video younger than 30 days at collection has no outcome yet and is dropped;
// - raw API data lives at most 30 days (note 16 §3.5, §11.1; developer policies III.E.4): a non-synthetic
//   dataset collected more than 30 days ago is refused, and only our accuracy aggregates are kept;
// - `truthFormat` exists only in synthetic data (the planted format the fake model reads).

export const DATASET_SCHEMA = "gargona.trends-backtest-dataset/1";
export const SOURCES = ["youtube-data-api", "synthetic"];
export const RETENTION_DAYS = 30;
export const SETTLED_DAYS = 30;
const DAY = 86400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class DatasetError extends Error {
  constructor(message) {
    super(message);
    this.code = "BAD_DATASET";
  }
}

const isDate = (s) => typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/**
 * Check a dataset and return it cleaned: videos younger than SETTLED_DAYS at collection dropped (counted in
 * `dropped`). Throws DatasetError with every problem found (at most 12 listed) so the collector can be fixed.
 * `now` (ISO) decides the 30-day retention of real data.
 */
export function validateDataset(d, { now } = {}) {
  const problems = [];
  const P = (m) => problems.length < 12 && problems.push(m);
  if (!d || typeof d !== "object") throw new DatasetError("dataset: not a JSON object");
  if (d.schema !== DATASET_SCHEMA) P(`schema must be "${DATASET_SCHEMA}", got ${JSON.stringify(d.schema)}`);
  if (!d.niche || typeof d.niche.id !== "string" || !/^[a-z0-9-]{2,40}$/.test(d.niche.id)) P("niche.id: 2–40 characters a-z, 0-9, -");
  if (!SOURCES.includes(d.source)) P(`source must be one of ${SOURCES.join(", ")}`);
  if (typeof d.collectedAt !== "string" || Number.isNaN(Date.parse(d.collectedAt))) P("collectedAt: an ISO time");
  if (!d.period || !isDate(d.period.from) || !isDate(d.period.to) || d.period.from >= d.period.to) P("period: {from, to} as YYYY-MM-DD, from before to");
  const channels = Array.isArray(d.channels) ? d.channels : [];
  if (!channels.length) P("channels: a non-empty list");
  const chIds = new Set();
  for (const [i, c] of channels.entries()) {
    if (!c || typeof c.id !== "string" || !c.id) P(`channels[${i}].id: required`);
    else if (chIds.has(c.id)) P(`channels[${i}].id "${c.id}" repeats`);
    else chIds.add(c.id);
    if (c && c.subscribers != null && !(Number.isInteger(c.subscribers) && c.subscribers >= 0)) P(`channels[${i}].subscribers: a whole number ≥ 0`);
  }
  const videos = Array.isArray(d.videos) ? d.videos : [];
  if (!videos.length) P("videos: a non-empty list");
  const vIds = new Set();
  for (const [i, v] of videos.entries()) {
    if (!v || typeof v.id !== "string" || !v.id) {
      P(`videos[${i}].id: required`);
      continue;
    }
    if (vIds.has(v.id)) P(`videos[${i}].id "${v.id}" repeats`);
    vIds.add(v.id);
    if (!chIds.has(v.channel)) P(`videos[${i}].channel "${v.channel}" is not in channels`);
    if (!isDate(v.published)) P(`videos[${i}].published: YYYY-MM-DD`);
    else if (d.period && (v.published < d.period.from || v.published > d.period.to)) P(`videos[${i}].published ${v.published} is outside the period`);
    if (!(Number.isInteger(v.views) && v.views >= 0)) P(`videos[${i}].views: a whole number ≥ 0`);
    if (v.type !== "short" && v.type !== "long") P(`videos[${i}].type: "short" or "long"`);
    if (typeof v.title !== "string" || v.title.length > 300) P(`videos[${i}].title: a string of at most 300 characters`);
    if (v.truthFormat != null && d.source !== "synthetic") P(`videos[${i}].truthFormat: only synthetic data has planted formats`);
  }
  if (problems.length) throw new DatasetError(`dataset ${d?.niche?.id ?? "?"}: ${problems.join("; ")}`);
  if (d.source !== "synthetic") {
    const age = (Date.parse(now || new Date().toISOString()) - Date.parse(d.collectedAt)) / DAY;
    // A future collection date would make any age pass the retention rule: more than a day ahead is refused.
    if (age < -1) throw new DatasetError(`dataset ${d.niche.id}: collectedAt ${d.collectedAt} is in the future; it must be the time the data was collected`);
    if (age > RETENTION_DAYS) throw new DatasetError(`dataset ${d.niche.id}: collected ${Math.floor(age)} days ago; raw API data is kept at most ${RETENTION_DAYS} days (note 16 §11.1). Delete it and collect again`);
  }
  const settledBy = new Date(Date.parse(d.collectedAt) - SETTLED_DAYS * DAY).toISOString().slice(0, 10);
  const kept = videos.filter((v) => v.published <= settledBy);
  return { ...d, videos: kept, dropped: videos.length - kept.length, settledBy };
}

/** A synthetic dataset may never be reported as a result. */
export const isSynthetic = (d) => d?.source === "synthetic";
