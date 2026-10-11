// Style DNA (gargona.style-dna/1, written by the research head: src/engine/research.ts youtubeDna /
// telegramDna, refined by Claude through research.styleDnaUpdate) → the Style Dossier card data
// (src/renderer-next/home/StyleDossier.tsx). Only measured numbers and Claude's own words reach the
// card: nothing is invented here. The JSON lives at ref.analysisPath (or brand.styleDna[].path).
import { fmt, type Lang } from "../../renderer-next";
import type { DossierApproach, StyleDossierData } from "../../renderer-next/home";
import type { VoicesT } from "./voices.messages";

/** Loose shape of the DNA file (every field optional: old files, Telegram channels, partial runs). */
export interface StyleDna {
  schema?: string;
  id?: string;
  source?: { platform?: string; handle?: string; url?: string; title?: string | null; listed?: number; sampled?: unknown[]; analyzedAt?: string };
  rhythm?: { asl?: { median?: number | null }; pacingCurve10?: number[] | null; hist?: Record<string, number>; frontLoad?: number | null } | null;
  hook?: { firstCutAt?: { median?: number | null }; cutsIn3s?: { median?: number | null }; textIn3sShare?: number | null; summary?: string } | null;
  look?: { palette?: { hex?: string; share?: number }[]; grade?: string | null } | null;
  typography?: { fontCategory?: string | null; case?: string | null; captions?: unknown; fonts?: string } | null;
  audio?: { lufs?: number | null; wpm?: number | null; sfxPerMin?: number | null } | null;
  voice?: { tone?: string[] | string; person?: string | null } | null;
  structure?: { beats?: string[] | string; ctaAt?: string | null } | null;
  telegram?: { postsPerWeek?: number | null } | null;
  signature?: string[];
  principles?: string[];
  summary?: string;
  /** Claude may add these when it refines the dossier (style_dna patch). */
  approaches?: { id?: string; title?: string; text?: string }[];
  dossier?: Partial<Record<"hook" | "fonts" | "captions" | "sound" | "structure" | "tone" | "rhythm" | "palette", string>>;
}

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : typeof v === "string" && v.trim() ? [v.trim()] : []);

/** «Ритм: средний план ~1.8 с …» → { title: "Ритм", text: "средний план ~1.8 с …" } */
function splitPrinciple(p: string): { title: string; text: string } {
  const m = /^([^:—–]{2,28})[:—–]\s*(.+)$/s.exec(p.trim());
  if (m) return { title: m[1].trim(), text: m[2].trim() };
  const words = p.trim().split(/\s+/);
  return { title: words.slice(0, 4).join(" "), text: p.trim() };
}

/** Three original approaches: Claude's own (if it wrote them), else the transferable principles. */
export function approachesOf(d: StyleDna): DossierApproach[] {
  const ids: DossierApproach["id"][] = ["A", "B", "C"];
  const own = (d.approaches || []).filter((a) => str(a?.title) || str(a?.text)).slice(0, 3);
  if (own.length) return own.map((a, i) => ({ id: ids[i], title: str(a.title) || str(a.text)!.slice(0, 40), text: str(a.text) || "" }));
  return list(d.principles)
    .slice(0, 3)
    .map((p, i) => ({ id: ids[i], ...splitPrinciple(p) }));
}

export function handleOf(d: StyleDna): string {
  const h = str(d.source?.handle) || str(d.id) || "";
  return d.source?.platform === "telegram" || (h && !h.startsWith("@") && !/^https?:/i.test(h)) ? `@${h.replace(/^@/, "")}` : h;
}

export function dnaToDossier(d: StyleDna, lang: Lang, t: VoicesT): StyleDossierData {
  const tg = d.source?.platform === "telegram";
  const unit = t("unit.s");
  const own = d.dossier || {};
  const out: StyleDossierData = {
    source: { kind: tg ? "telegram" : "youtube", handle: handleOf(d) },
    approaches: approachesOf(d),
  };
  if (tg) {
    if (num(d.source?.listed)) out.posts = d.source!.listed!;
  } else if (Array.isArray(d.source?.sampled) && d.source!.sampled!.length) out.videos = d.source!.sampled!.length;

  // Rhythm: shot length plus the pacing curve over the video (or the shot-length histogram).
  const asl = num(d.rhythm?.asl?.median);
  const curve = (d.rhythm?.pacingCurve10 || []).filter((x) => typeof x === "number");
  const hist = d.rhythm?.hist ? Object.values(d.rhythm.hist).filter((x) => typeof x === "number") : [];
  const bars = curve.length >= 3 ? curve : hist.length >= 3 ? hist : [];
  if (asl !== null) {
    const fl = num(d.rhythm?.frontLoad);
    const note = own.rhythm || (fl !== null && fl >= 1.15 ? t("dossier.denseStart") : fl !== null && fl <= 0.87 ? t("dossier.speedsUp") : undefined);
    out.rhythm = { bars: bars.length ? bars : [1, 1, 1], secondsPerCut: asl, note };
  }

  // Hook: the first cut, the cuts in the first 3 s, text on screen.
  const first = num(d.hook?.firstCutAt?.median);
  const cuts = num(d.hook?.cutsIn3s?.median);
  const hookParts = [
    first !== null ? t("dossier.firstCut", { s: fmt.withUnit(lang, first, unit, 1) }) : null,
    cuts !== null ? t("dossier.cuts3", { n: Math.round(cuts) }) : null,
    (num(d.hook?.textIn3sShare) ?? 0) >= 0.5 ? t("dossier.text3") : null,
  ].filter(Boolean);
  out.hook = own.hook || str(d.hook?.summary) || (hookParts.length ? hookParts.join(" · ") : undefined);

  const colors = (d.look?.palette || []).map((p) => p?.hex).filter((h): h is string => typeof h === "string" && /^#[0-9a-f]{3,8}$/i.test(h)).slice(0, 6);
  if (colors.length) out.palette = { colors, note: own.palette || str(d.look?.grade) };

  const font = own.fonts || str(d.typography?.fonts) || str(d.typography?.fontCategory);
  const caps = d.typography?.case === "upper" ? t("dossier.caps") : undefined;
  if (font || caps) out.fonts = [font, caps].filter(Boolean).join(", ");
  out.captions = own.captions || str(d.typography?.captions);

  const lufs = num(d.audio?.lufs);
  const wpm = num(d.audio?.wpm);
  const sfx = num(d.audio?.sfxPerMin);
  const soundParts = [lufs !== null ? `${fmt.formatNumber(lang, lufs, { maximumFractionDigits: 1 })} LUFS` : null, wpm !== null ? t("dossier.wpm", { n: Math.round(wpm) }) : null, sfx !== null && sfx > 0 ? t("dossier.sfx", { n: fmt.formatNumber(lang, sfx, { maximumFractionDigits: 1 }) }) : null].filter(Boolean);
  out.sound = own.sound || (soundParts.length ? soundParts.join(" · ") : undefined);

  const beats = list(d.structure?.beats);
  const cta = d.structure?.ctaAt === "start" ? t("dossier.cta.start") : d.structure?.ctaAt === "mid" ? t("dossier.cta.mid") : d.structure?.ctaAt === "end" ? t("dossier.cta.end") : null;
  const structure = [beats.length ? beats.join(" → ") : null, cta].filter(Boolean).join(" · ");
  out.structure = own.structure || structure || undefined;

  const tone = list(d.voice?.tone);
  const perWeek = num(d.telegram?.postsPerWeek);
  const toneParts = [tone.length ? tone.join(", ") : null, tg && perWeek !== null ? t("dossier.perWeek", { n: fmt.formatNumber(lang, perWeek, { maximumFractionDigits: 1 }) }) : null, tg && !tone.length ? list(d.signature).slice(0, 2).join("; ") : null].filter(Boolean);
  out.tone = own.tone || (toneParts.length ? toneParts.join(" · ") : undefined);
  return out;
}

const cache = new Map<string, Promise<StyleDna | null>>();

/** Read a DNA JSON through the editor's media URL (per-launch key). Cached per path + version. */
export function loadDna(path: string, version = 0): Promise<StyleDna | null> {
  const key = `${path}#${version}`;
  let p = cache.get(key);
  if (!p) {
    p = fetch(window.gargona.mediaUrl(path))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j && typeof j === "object" ? (j as StyleDna) : null))
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}
