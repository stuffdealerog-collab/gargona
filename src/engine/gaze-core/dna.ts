// gaze-core: Style DNA (gargona.style-dna/1): recurring phrases, title patterns, the genre bands, the profile
// builders for the creator's own videos and for Telegram channels, summaries, rights, and the distance
// check against a reference.
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { num, rnd, pct, median, mean, stat, hms, compactNum, slug, wordRe, znakov, MEDIA_RU, plural } from "./util";
import { voicePerson, PaletteColor, mergePalettes, paletteDistance, colorName } from "./measure";
import { ChannelRef } from "./links";
import { TgPost } from "./telegram";

// ---------------------------------------------------------------------------------------------
// Style DNA (gargona.style-dna/1)

export const STOP = new Set(
  "the a an to of and in is it you this that for on with i we my so are be at as or but if your our was not do how what why when from by me us they them he she his her its just get got all can will about out up into than then there here have has had like".split(" ").concat("и в во на не что это как я мы ты вы с со по а но за из к ко у о об же то так все всё он она они его её их мой моя наш ваш ли бы был была было для от до при или если уже еще ещё тоже".split(" ")),
);
export const tokens = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter((w) => w.length > 1);

/** Word sequences that recur across documents (a channel's formula words, catchphrases, sign-offs). */
export function recurringPhrases(docs: string[], minDocs: number, sizes = [2, 3, 4]): { phrase: string; docs: number }[] {
  const counts = new Map<string, number>();
  for (const d of docs) {
    const t = tokens(d);
    const seen = new Set<string>();
    for (const n of sizes) for (let i = 0; i + n <= t.length; i++) seen.add(t.slice(i, i + n).join(" "));
    for (const g of seen) counts.set(g, (counts.get(g) || 0) + 1);
  }
  // A phrase counts when at least half of its words carry meaning ("going to show you" does not).
  const meaningful = (g: string) => {
    const w = g.split(" ");
    return w.filter((x) => !STOP.has(x) && !GENERIC.has(x)).length >= Math.ceil(w.length / 2);
  };
  let out = [...counts.entries()].filter(([g, c]) => c >= minDocs && meaningful(g)).map(([phrase, c]) => ({ phrase, docs: c }));
  out.sort((a, b) => b.docs - a.docs || b.phrase.split(" ").length - a.phrase.split(" ").length);
  // Sliding windows of one longer phrase overlap: keep one phrase per overlapping family.
  const grams = (p: string, k: number) => {
    const w = p.split(" ");
    const s = new Set<string>();
    for (let i = 0; i + k <= w.length; i++) s.add(w.slice(i, i + k).join(" "));
    return s;
  };
  const kept: typeof out = [];
  for (const o of out) {
    const k = Math.min(2, o.phrase.split(" ").length);
    const mine = grams(o.phrase, k);
    if (!kept.some((x) => [...grams(x.phrase, k)].some((g) => mine.has(g)))) kept.push(o);
  }
  out = kept.sort((a, b) => b.docs - a.docs || b.phrase.length - a.phrase.length);
  return out.slice(0, 8);
}
export const GENERIC = new Set("going gonna want show make makes made let let's lets know see look need really very much lot thing things way just also one two first next today video here now well right okay ok guys can't don't i'm it's that's you're we're there's what's say said think go come take use used using get getting want time new".split(" ").concat("это вот вам тут там очень просто сегодня видео давайте давай можно нужно будет есть сейчас теперь".split(" ")));

export const TITLE_PATTERNS: [string, RegExp][] = [
  ["number", /\d/],
  ["list (N things)", /(^|\s)(top\s*|топ[- ]?)?\d+\s+(ways|tips|things|mistakes|reasons|steps|ideas|rules|secrets|tricks|способ|совет|ошиб|причин|шаг|иде|правил|вещ|секрет|фишк|xato|maslahat|usul)/iu],
  ["question", /\?/],
  ["how-to", /(^|\s)(how to|how i|как|qanday)(\s|$)/iu],
  ["first person (I / we)", wordRe(["i", "i'm", "i've", "my", "we", "we're", "я", "мы", "мой", "моя", "men", "biz"], "iu")],
  ["you-address", wordRe(["you", "your", "ты", "вы", "тебе", "вам", "тебя", "вас", "siz", "sen"], "iu")],
  ["comparison (vs / or)", /(^|\s)(vs\.?|versus|против|или|yoki)(\s|$)/iu],
  ["ALL-CAPS word", /(^|\s)[A-ZА-ЯЁ]{3,}(?=[\s!?.,:]|$)/u],
  ["brackets / tag", /[[(【]/],
  ["emoji", /\p{Extended_Pictographic}/u],
  ["year", /(^|\D)20\d\d(\D|$)/],
  ["two-part (X: Y)", /\S\s*[:|—–]\s+\S/],
  ["exclamation", /!/],
  ["money / big numbers", /[$€₽]|\d+\s?(k|к|тыс|млн|million|billion|dollars|руб)/iu],
];
export function titlePatterns(titles: string[]) {
  const n = titles.length || 1;
  return TITLE_PATTERNS.map(([label, re]) => ({ label, n: titles.filter((t) => re.test(t)).length, share: 0 }))
    .map((p) => ({ ...p, share: rnd(p.n / n, 2)! }))
    .filter((p) => p.n > 0)
    .sort((a, b) => b.n - a.n);
}

export const modeOf = <T>(xs: (T | null | undefined)[]): T | null => {
  const m = new Map<T, number>();
  for (const x of xs) if (x !== null && x !== undefined) m.set(x, (m.get(x) || 0) + 1);
  let best: T | null = null;
  let bn = 0;
  for (const [k, v] of m) if (v > bn) ((best = k), (bn = v));
  return best;
};

/** Rough genre bands from Gargona's craft guides; Style DNA names what falls outside them. */
export const BASELINE: Record<"long" | "shorts", Record<string, [number, number]>> = {
  long: { asl: [3, 8], cutsPerMin: [8, 20], firstCutAt: [0.5, 4], lufs: [-16, -12], wpm: [130, 175], textShotShare: [0.1, 0.5], sfxPerMin: [0, 25] },
  shorts: { asl: [1.5, 4], cutsPerMin: [15, 40], firstCutAt: [0.2, 2], lufs: [-16, -12], wpm: [150, 200], textShotShare: [0.3, 0.9], sfxPerMin: [0, 40] },
};

export interface StyleDnaOptions {
  lang?: "ru" | "en";
}

export interface YoutubeDnaOptions extends StyleDnaOptions {
  /** The full transcript of an analysed video, or null to use its transcriptExcerpt (the engine reads the file; gaze-core reads no files). */
  transcriptOf?: (a: any) => string | null | undefined;
}

export function bandSignature(label: string, value: number | null, iqr: [number, number] | null, band: [number, number] | undefined): { trait: string; dir: "above" | "below" } | null {
  if (value === null || !band) return null;
  const [lo, hi] = band;
  const spread = iqr ? (iqr[1] - iqr[0]) / 2 : 0;
  const tol = Math.max(spread, (hi - lo) * 0.1);
  if (value < lo - tol) return { trait: label, dir: "below" };
  if (value > hi + tol) return { trait: label, dir: "above" };
  return null;
}

export function gradeOf(look: any, lang: "ru" | "en"): string | null {
  if (!look || look.brightness === null) return null;
  const ru = lang === "ru";
  const parts: string[] = [];
  const b = look.brightness;
  parts.push(b < 70 ? (ru ? "тёмная" : "dark") : b > 150 ? (ru ? "светлая" : "bright") : ru ? "средняя яркость" : "mid-key");
  const s = look.saturation;
  if (s !== null) parts.push(s < 22 ? (ru ? "приглушённая" : "muted") : s > 55 ? (ru ? "насыщенная" : "saturated") : ru ? "умеренная насыщенность" : "moderate saturation");
  const w = look.warmth;
  if (w !== null) parts.push(w > 8 ? (ru ? "тёплая" : "warm") : w < -5 ? (ru ? "холодная" : "cool") : ru ? "нейтральная по температуре" : "neutral temperature");
  const c = look.contrast;
  if (c !== null) parts.push(c > 150 ? (ru ? "контрастная" : "high contrast") : c < 80 ? (ru ? "мягкий контраст" : "soft contrast") : ru ? "нормальный контраст" : "normal contrast");
  return parts.join(", ");
}

/** One saturated colour on a neutral base is a classic signature. */
export function accentOf(palette: PaletteColor[]): PaletteColor | null {
  const base = palette.filter((c) => c.share >= 0.15);
  const acc = palette.filter((c) => c.share >= 0.02 && c.share < 0.2 && c.chroma >= 40).sort((a, b) => b.chroma - a.chroma)[0];
  return acc && base.length && base.every((c) => c.chroma < 25) ? acc : null;
}

/**
 * The genre norm a profile is compared with: Gargona's built-in bands. Numbers of different channel
 * owners are never pooled into a «niche norm» (YouTube III.E.2; the referenceBaseline of older builds
 * is gone).
 */
export interface Baseline {
  source: "built-in";
  n: number;
  category: string | null;
  bands: Record<string, [number, number]>;
}

/** Shorts or long-form, from the sampled videos (the same rule youtubeDna uses). */
export const channelKind = (items: { entry: any; a: any }[]): "long" | "shorts" => {
  const A = items.map((x) => x.a);
  const dur = items.map((x) => num(x.a.source.duration ?? x.entry.duration, NaN)).filter(isFinite);
  return (median(dur) ?? 999) <= 90 || A.filter((a) => a.source.isShort).length > A.length / 2 ? "shorts" : "long";
};

/**
 * A Style DNA from analyses of the creator's OWN videos (media_analyze_style on their files, phase 1:
 * their channel's videos taken from YouTube Studio). Kept for that; never called on someone else's
 * videos (channel_style lists someone's channel by metadata only), so the profile is marked rights
 * "own". The older build's path that fed it downloaded videos of any channel is gone.
 */
export function youtubeDna(ch: ChannelRef, listing: any, items: { entry: any; a: any }[], thumbs: { sheet: string | null; palette: PaletteColor[] }, meta: { tools: any; depth: string; baseline?: Baseline | null }, opts: YoutubeDnaOptions = {}) {
  const lang = opts.lang === "en" ? "en" : "ru";
  const A = items.map((x) => x.a);
  const studied = A.filter((a) => a.rhythm);
  const dur = items.map((x) => num(x.a.source.duration ?? x.entry.duration, NaN));
  const isShortsChannel = channelKind(items) === "shorts";
  const baseline: Baseline = meta.baseline || { source: "built-in", n: 0, category: null, bands: { ...BASELINE[isShortsChannel ? "shorts" : "long"] } };
  const band = baseline.bands;
  const titles = items.map((x) => String(x.a.source.title || x.entry.title || ""));
  const allTitles = [...new Set([...titles, ...(listing.entries || []).map((e: any) => String(e.title || ""))])].filter(Boolean).slice(0, 30);
  const hookA = studied.filter((a) => a.hook);
  const ocrA = studied.filter((a) => a.typography && a.typography.ocr !== "unavailable");
  const sp = A.filter((a) => a.speech);
  const camTotals: Record<string, number> = {};
  for (const a of studied) if (a.camera) for (const [k, v] of Object.entries(a.camera)) if (typeof v === "number" && k !== "lowTextureShare") camTotals[k] = (camTotals[k] || 0) + v;
  const camN = Object.values(camTotals).reduce((s, v) => s + v, 0) - (camTotals.unknown || 0);
  const camShare = (keys: string[]) => (camN ? rnd(keys.reduce((s, k) => s + (camTotals[k] || 0), 0) / camN, 2) : null);
  const hist: Record<string, number> = {};
  for (const a of studied) for (const [k, v] of Object.entries(a.rhythm.hist || {})) hist[k] = (hist[k] || 0) + (v as number);
  const curves = studied.map((a) => a.rhythm.pacingCurve10).filter((c: any) => Array.isArray(c) && c.some((x: number) => x > 0));
  const pacing = curves.length ? Array.from({ length: 10 }, (_, k) => rnd(mean(curves.map((c: number[]) => c[k] / (mean(c) || 1)))!, 2)!) : null;
  const hard = studied.reduce((s, a) => s + (a.transitions?.hard || 0), 0);
  const soft = studied.reduce((s, a) => s + (a.transitions?.soft?.length || 0), 0);
  const look = {
    palette: mergePalettes(studied.map((a) => a.look?.palette || []).filter((p: any[]) => p.length)),
    brightness: rnd(median(studied.map((a) => a.look?.brightness)), 1),
    saturation: rnd(median(studied.map((a) => a.look?.saturation)), 1),
    contrast: rnd(median(studied.map((a) => a.look?.contrast)), 1),
    warmth: rnd(median(studied.map((a) => a.look?.warmth)), 1),
    grade: null as string | null,
  };
  look.grade = gradeOf(look, lang);
  const ctas = sp.flatMap((a) => a.speech.ctaAt || []);
  const heatPeaks = A.filter((a) => a.heatmap?.peaks?.length && a.source.duration).map((a) => a.heatmap.peaks[0].t / a.source.duration);
  const person = modeOf(sp.map((a) => a.speech.person));
  const transcripts = sp.map((a) => opts.transcriptOf?.(a) ?? (a.transcriptExcerpt || "")).filter(Boolean);
  // Catchphrases live in intros and sign-offs: compare the first and last ~60 words of each video.
  const edges = transcripts.map((t) => {
    const w = t.split(/\s+/);
    return w.length > 140 ? `${w.slice(0, 60).join(" ")} ${w.slice(-60).join(" ")}` : t;
  });
  const catchphrases = edges.length >= 2 ? recurringPhrases(edges, Math.max(2, Math.ceil(edges.length * 0.5)), [3, 4, 5]) : [];
  const formulaWords = titles.length >= 3 ? recurringPhrases(allTitles, Math.max(3, Math.ceil(allTitles.length * 0.3)), [2, 3]) : [];
  const dna: any = {
    schema: "gargona.style-dna/1",
    id: `youtube-${slug(ch.handle)}`,
    source: {
      platform: "youtube",
      handle: ch.handle,
      url: ch.url,
      title: listing.title || null,
      followers: listing.followers ?? null,
      rights: "own",
      sampled: items.map((x) => ({ id: x.a.source.id, title: x.a.source.title, views: x.a.source.views ?? x.entry.views ?? null, reason: x.entry.reason, duration: x.a.source.duration, published: x.a.source.published, depth: x.a.depth })),
      listed: (listing.entries || []).length,
      analyzedAt: new Date().toISOString(),
      tools: meta.tools,
      depth: meta.depth,
    },
    format: {
      kind: isShortsChannel ? "shorts" : "long-form",
      aspect: modeOf(A.map((a) => a.source.aspect)),
      duration: stat(dur.filter(isFinite), 0),
      shortsShare: rnd(A.filter((a) => a.source.isShort).length / Math.max(1, A.length), 2),
      chaptersShare: rnd(A.filter((a) => a.chapters?.length > 1).length / Math.max(1, A.length), 2),
      category: modeOf(A.map((a) => a.source.category)),
    },
    packaging: {
      titleLen: stat(titles.map((t) => t.length), 0),
      titlePatterns: titlePatterns(titles).slice(0, 6).map((p) => `${p.label} (${p.n}/${titles.length})`),
      formulaWords: formulaWords.map((f) => `${f.phrase} (${f.docs})`),
      titles: allTitles,
      thumbnail: { palette: thumbs.palette, sheet: thumbs.sheet, faces: null, words: null, composition: null },
    },
    hook: {
      openingTypes: {},
      firstCutAt: stat(hookA.map((a) => a.hook.firstCutAt).filter((x: any) => x !== null)),
      cutsIn3s: stat(hookA.map((a) => a.hook.cuts)),
      textIn3sShare: ocrA.length ? rnd(ocrA.filter((a) => a.hook?.textOnScreen?.length).length / ocrA.length, 2) : null,
      speechStartsAt: stat(sp.map((a) => a.speech.speechStartsAt).filter((x: any) => x !== null)),
      fastOpenings: hookA.length ? `${hookA.filter((a) => a.hook.firstCutAt !== null && a.hook.firstCutAt <= 1.5).length}/${hookA.length}` : null,
      firstLines: A.map((a) => ({ id: a.source.id, line: a.hook?.firstLine || a.speech?.firstLine || null, text: a.hook?.textOnScreen || null })).filter((x) => x.line || x.text?.length),
    },
    rhythm: {
      asl: stat(studied.map((a) => a.rhythm.asl)),
      medianShot: stat(studied.map((a) => a.rhythm.median)),
      cutsPerMin: stat(studied.map((a) => a.rhythm.cutsPerMin), 1),
      cv: rnd(median(studied.map((a) => a.rhythm.cv)), 2),
      hist,
      pacingCurve10: pacing,
      frontLoad: pacing ? rnd(mean(pacing.slice(0, 3))! / (mean(pacing.slice(3))! || 1), 2) : null,
      reHookEverySec: null,
    },
    transitions: { hardShare: hard + soft ? rnd(hard / (hard + soft), 2) : null, softShare: hard + soft ? rnd(soft / (hard + soft), 2) : null, labels: {} },
    camera: { static: camShare(["static"]), pan: camShare(["pan-left", "pan-right", "tilt-up", "tilt-down"]), zoom: camShare(["zoom-in", "zoom-out"]), handheld: camShare(["handheld"]), punchInShare: camShare(["zoom-in"]), unknownShots: camTotals.unknown || 0 },
    look,
    typography: {
      textShotShare: rnd(median(ocrA.map((a) => a.typography.textShotShare)), 2),
      textPerMin: rnd(median(ocrA.map((a) => a.typography.textPerMin)), 1),
      textHeightPct: { median: rnd(median(ocrA.map((a) => a.typography.textHeightPct?.median)), 1) },
      case: modeOf(ocrA.map((a) => a.typography.case)),
      fontCategory: null,
      captions: {},
    },
    audio: {
      lufs: rnd(median(studied.map((a) => a.audio?.lufs)), 1),
      lra: rnd(median(studied.map((a) => a.audio?.lra)), 1),
      silenceShare: rnd(median(studied.map((a) => a.audio?.silenceShare)), 3),
      sfxPerMin: rnd(median(studied.map((a) => a.audio?.sfxPerMin)), 1),
      wpm: rnd(median(sp.map((a) => a.speech.wpm)), 0),
      speechShare: rnd(median(sp.map((a) => a.speech.speechShare)), 2),
      musicShare: null,
    },
    voice: { person, sentenceLen: rnd(median(sp.map((a) => a.speech.sentenceLen)), 1), tone: [], catchphrases: catchphrases.map((c) => `${c.phrase} (${c.docs}/${transcripts.length})`) },
    structure: {
      beats: [],
      ctaAt: ctas.length ? (median(ctas)! < 0.25 ? "start" : median(ctas)! > 0.75 ? "end" : "mid") : null,
      heatmapPeakAt: heatPeaks.length ? rnd(median(heatPeaks), 2) : null,
      endScreenSec: null,
    },
    telegram: null,
    signature: [] as string[],
    principles: [] as string[],
    doNotCopy: [] as string[],
    confidence: {
      rhythm: studied.length >= 3 ? "high" : studied.length ? "med" : "none",
      look: studied.length >= 2 ? "high" : studied.length ? "med" : "none",
      camera: camN ? "low" : "none",
      typography: ocrA.length ? "med" : "low (label it from the sheets)",
      audio: studied.length ? "med" : "none",
      voice: sp.length >= 2 ? "med" : sp.length ? "low" : "none",
    },
    needsJudgement: ["hook.openingTypes", "typography.fontCategory", "typography.captions", "packaging.thumbnail (faces, words, composition)", "transitions.labels", "voice.tone", "structure.beats", "principles", "doNotCopy"],
    sheets: [thumbs.sheet, ...studied.map((a) => (a.sheets || [])[0]).filter(Boolean)].filter(Boolean).slice(0, 5),
    baseline: { source: baseline.source, channels: baseline.n, category: baseline.category, bands: baseline.bands },
  };
  // Signature: what falls outside the genre band, plus qualitative traits.
  const ru = lang === "ru";
  const sig: string[] = [];
  const pushBand = (k: string, v: number | null, iqr: [number, number] | null, fmtV: (v: number) => string, words: { above: [string, string]; below: [string, string] }) => {
    const s = bandSignature(k, v, iqr, band[k]);
    const norm = ru ? "жанр" : "genre";
    if (s && v !== null) sig.push(`${(ru ? words[s.dir][0] : words[s.dir][1])} (${fmtV(v)}; ${norm} ${band[k][0]}–${band[k][1]})`);
  };
  pushBand("asl", dna.rhythm.asl.median, dna.rhythm.asl.iqr, (v) => `${v} s`, { above: ["длинные планы", "long takes"], below: ["очень плотный монтаж", "very dense cutting"] });
  pushBand("cutsPerMin", dna.rhythm.cutsPerMin.median, dna.rhythm.cutsPerMin.iqr, (v) => `${v}/min`, { above: ["много склеек в минуту", "many cuts per minute"], below: ["мало склеек", "few cuts"] });
  pushBand("firstCutAt", dna.hook.firstCutAt.median, dna.hook.firstCutAt.iqr, (v) => `${v} s`, { above: ["медленный вход: первая склейка поздно", "slow opening: late first cut"], below: ["мгновенный вход: склейка почти сразу", "instant opening: cut right away"] });
  pushBand("lufs", dna.audio.lufs, null, (v) => `${v} LUFS`, { above: ["очень громкий микс", "very loud mix"], below: ["тихий микс", "quiet mix"] });
  pushBand("wpm", dna.audio.wpm, null, (v) => `${v} ${ru ? "слов/мин" : "wpm"}`, { above: ["скороговорка", "rapid-fire narration"], below: ["неторопливая речь", "unhurried speech"] });
  pushBand("textShotShare", dna.typography.textShotShare, null, (v) => `${Math.round(v * 100)}%`, { above: ["текст на экране почти всегда", "on-screen text nearly always"], below: ["почти без текста на экране", "almost no on-screen text"] });
  const acc = accentOf(look.palette);
  if (acc) sig.push(ru ? `один насыщенный акцент ${acc.hex} (${colorName(acc.hex)}, ~${Math.round(acc.share * 100)}% кадра) на нейтральной базе` : `one saturated accent ${acc.hex} (${colorName(acc.hex, "en")}, ~${Math.round(acc.share * 100)}% of the frame) on a neutral base`);
  if (look.brightness !== null && (look.brightness < 60 || look.brightness > 175)) sig.push(ru ? `${look.brightness < 60 ? "очень тёмная" : "очень светлая"} картинка (яркость ${look.brightness}/255)` : `${look.brightness < 60 ? "very dark" : "very bright"} picture (brightness ${look.brightness}/255)`);
  if (dna.rhythm.frontLoad !== null && dna.rhythm.frontLoad >= 1.3) sig.push(ru ? `начало режется в ${dna.rhythm.frontLoad}× плотнее остального` : `the opening is cut ${dna.rhythm.frontLoad}× denser than the rest`);
  if (dna.format.chaptersShare >= 0.75 && A.length >= 2) sig.push(ru ? "главы почти в каждом ролике" : "chapters in almost every video");
  if (dna.transitions.softShare !== null && dna.transitions.softShare >= 0.3) sig.push(ru ? `много мягких переходов (${Math.round(dna.transitions.softShare * 100)}%)` : `many soft transitions (${Math.round(dna.transitions.softShare * 100)}%)`);
  const tp = titlePatterns(titles).filter((p) => p.share >= 0.6 && titles.length >= 3);
  for (const p of tp.slice(0, 2)) sig.push(ru ? `заголовки: ${p.label} в ${p.n} из ${titles.length}` : `titles: ${p.label} in ${p.n} of ${titles.length}`);
  dna.signature = sig.slice(0, 8);
  // Principles: the transferable "why", stated from the numbers (Claude refines after looking).
  const pr: string[] = [];
  if (dna.rhythm.asl.median !== null) {
    const iqr = dna.rhythm.asl.iqr && studied.length > 1 ? ` (${ru ? "разброс по роликам" : "range across videos"} ${dna.rhythm.asl.iqr.join("–")} ${ru ? "с" : "s"})` : "";
    const within = dna.rhythm.medianShot.median !== null ? (ru ? `, медианный план ${dna.rhythm.medianShot.median} с` : `, median shot ${dna.rhythm.medianShot.median} s`) : "";
    pr.push(ru ? `Ритм: средний план ~${dna.rhythm.asl.median} с${iqr}${within} — взгляд получает новое раньше, чем успевает заскучать; длины планов разные (cv ${dna.rhythm.cv ?? "?"}), не метроном.` : `Rhythm: average shot ~${dna.rhythm.asl.median} s${iqr}${within}: the eye gets something new before it gets bored; shot lengths vary (cv ${dna.rhythm.cv ?? "?"}), not a metronome.`);
  }
  if (dna.hook.firstCutAt.median !== null) {
    const c = dna.hook.cutsIn3s.median ?? 0;
    pr.push(ru ? `Хук: первая смена кадра на ~${dna.hook.firstCutAt.median} с, ${c} ${plural(Math.round(c), ["склейка", "склейки", "склеек"])} за первые 3 с — движение раньше объяснений.` : `Hook: first change of picture at ~${dna.hook.firstCutAt.median} s, ${c} cut(s) in the first 3 s: motion before explanation.`);
  }
  if (dna.rhythm.frontLoad !== null && Math.abs(dna.rhythm.frontLoad - 1) >= 0.2) pr.push(ru ? `Темп: ${dna.rhythm.frontLoad > 1 ? "первая треть плотнее — удерживает тех, кто ещё решает остаться" : "темп растёт к концу — история разгоняется к развязке"}.` : `Pacing: ${dna.rhythm.frontLoad > 1 ? "the first third is denser, holding viewers who are still deciding" : "the cut speeds up towards the end, accelerating into the payoff"}.`);
  if (dna.structure.heatmapPeakAt !== null) pr.push(ru ? `Развязка: пик пересмотров около ${Math.round(dna.structure.heatmapPeakAt * 100)}% длины — туда ставится главное (результат, демо); держите обещание до этого места.` : `Payoff: the most-replayed moment sits around ${Math.round(dna.structure.heatmapPeakAt * 100)}% of the runtime (the result, the demo); keep the promise alive until then.`);
  if (dna.audio.wpm !== null) {
    const voiceRu = person === "you" ? "прямое обращение к зрителю («ты/вы»)" : person === "we" ? "говорит «мы»" : person === "I" ? "от первого лица («я»)" : "без явного лица";
    const voiceEn = person === "you" ? "addressing the viewer directly" : person === "we" ? "speaking as \"we\"" : person === "I" ? "in the first person" : "with no dominant person";
    const sl = dna.voice.sentenceLen;
    pr.push(ru ? `Речь: ~${dna.audio.wpm} слов/мин, ${voiceRu}, предложения ~${sl ?? "?"} ${typeof sl === "number" && Number.isInteger(sl) ? plural(sl, ["слово", "слова", "слов"]) : "слова"} — плотность подачи держит внимание.` : `Speech: ~${dna.audio.wpm} wpm, ${voiceEn}, sentences ~${sl ?? "?"} words: the delivery density holds attention.`);
  }
  if (dna.audio.lufs !== null) pr.push(ru ? `Звук: ~${dna.audio.lufs} LUFS, тишины ${pct(dna.audio.silenceShare)}% — звук не проседает.` : `Sound: ~${dna.audio.lufs} LUFS, ${pct(dna.audio.silenceShare)}% silence: the sound never sags.`);
  if (dna.packaging.titleLen.median !== null) pr.push(ru ? `Упаковка: заголовок ~${znakov(dna.packaging.titleLen.median)}${tp[0] ? `, чаще всего — ${tp[0].label}` : ""}; сначала упаковка, потом сценарий.` : `Packaging: titles ~${dna.packaging.titleLen.median} chars${tp[0] ? `, most often ${tp[0].label}` : ""}; write the package before the script.`);
  dna.principles = pr;
  const dnc: string[] = [];
  dnc.push(ru ? `название, логотип и фирменная графика канала «${listing.title || ch.handle}»` : `the channel's name, logo and signature graphics ("${listing.title || ch.handle}")`);
  for (const f of formulaWords.slice(0, 3)) dnc.push(ru ? `формульные слова заголовков: «${f.phrase}»` : `title formula wording: "${f.phrase}"`);
  for (const c of catchphrases.slice(0, 3)) dnc.push(ru ? `фраза-маркер из речи: «${c.phrase}»` : `catchphrase: "${c.phrase}"`);
  dnc.push(ru ? "композиции превью и точные формулировки заголовков" : "thumbnail compositions and exact title wording");
  dnc.push(ru ? "музыкальные треки, голос и интонации ведущего" : "music tracks, the host's voice and delivery");
  if (acc) dnc.push(ru ? `сочетание база + акцент ${acc.hex} один в один` : `the exact base + ${acc.hex} accent pairing`);
  dna.doNotCopy = dnc;
  dna.summary = dnaSummary(dna, lang);
  return dna;
}

export function telegramDna(ch: ChannelRef, tg: any, opts: StyleDnaOptions = {}) {
  const lang = opts.lang === "en" ? "en" : "ru";
  const ru = lang === "ru";
  const s = tg.stats;
  const posts: TgPost[] = tg.posts;
  const texts = posts.map((p) => p.text).filter(Boolean);
  const vp = voicePerson(texts.join("\n"));
  const firstLines = posts.map((p) => p.firstLine).filter(Boolean);
  const phrases = firstLines.length >= 5 ? recurringPhrases(firstLines, Math.max(3, Math.ceil(firstLines.length * 0.25)), [2, 3]) : [];
  const lastLines = posts.map((p) => p.text.split("\n").map((l) => l.trim()).filter(Boolean).pop() || "").filter(Boolean);
  const signoffs = recurringPhrases(lastLines, Math.max(3, Math.ceil(lastLines.length * 0.25)), [2, 3, 4]);
  const n = Math.max(1, s.posts);
  const mix = s.mediaMix;
  const dominant = Object.entries(mix).sort((a: any, b: any) => b[1] - a[1])[0] as [string, number];
  const sig: string[] = [];
  const say = (r: string, e: string) => sig.push(ru ? r : e);
  if (s.postsPerWeek !== null && s.postsPerWeek >= 14) say(`очень частые посты: ~${s.postsPerWeek} в неделю`, `very frequent posting: ~${s.postsPerWeek} a week`);
  if (s.postsPerWeek !== null && s.postsPerWeek <= 2) say(`редкие посты-события: ~${s.postsPerWeek} в неделю`, `rare, event-like posts: ~${s.postsPerWeek} a week`);
  if (s.textLen.median !== null && s.textLen.median <= 160) say(`короткие посты (~${znakov(s.textLen.median)})`, `short posts (~${s.textLen.median} chars)`);
  if (s.textLen.median !== null && s.textLen.median >= 900) say(`длинные тексты-лонгриды (~${znakov(s.textLen.median)})`, `long reads (~${s.textLen.median} chars)`);
  if (s.formatShare.bold >= 0.7) say(`жирный акцент в ${Math.round(s.formatShare.bold * 100)}% постов`, `bold emphasis in ${Math.round(s.formatShare.bold * 100)}% of posts`);
  if (s.formatShare.custom_emoji >= 0.4) say(`кастомные (Premium) эмодзи как маркеры в ${Math.round(s.formatShare.custom_emoji * 100)}% постов`, `custom (Premium) emoji as markers in ${Math.round(s.formatShare.custom_emoji * 100)}% of posts`);
  if (s.emojiPer100 >= 2) say(`много эмодзи (${s.emojiPer100} на 100 знаков)`, `emoji-dense (${s.emojiPer100} per 100 chars)`);
  if (s.emojiPer100 <= 0.15) say("почти без эмодзи", "almost no emoji");
  if ((s.headlineEmojiShare || 0) >= 0.5) say(`пост открывается эмодзи в ${Math.round(s.headlineEmojiShare * 100)}%`, `posts open with an emoji in ${Math.round(s.headlineEmojiShare * 100)}%`);
  if (s.formatShare.quote >= 0.3) say("цитаты-блоки как приём", "blockquotes as a device");
  if (s.formatShare.hashtag >= 0.5) say("рубрики хештегами", "hashtag rubrics");
  if (dominant && dominant[1] / n >= 0.5) say(`в основном ${MEDIA_RU[dominant[0]] || dominant[0]} (${dominant[1]} из ${n})`, `mostly ${dominant[0]} (${dominant[1]} of ${n})`);
  for (const so of signoffs.slice(0, 2)) say(`фирменная концовка «${so.phrase}» (${so.docs}×)`, `signature sign-off "${so.phrase}" (${so.docs}×)`);
  const pr: string[] = [];
  pr.push(ru ? `Одна мысль на пост: медиана ${znakov(s.textLen.median)}, первая строка ~${znakov(s.firstLineLen)} работает как заголовок.` : `One idea per post: median ${s.textLen.median} chars; the first line (~${s.firstLineLen} chars) works as the headline.`);
  pr.push(ru ? `Визуальный ритм ленты: медиа в ${Math.round(((n - mix.text_only) / n) * 100)}% постов (видео ${mix.video}, фото ${mix.photo}, ссылки ${mix.link_preview}).` : `Feed rhythm: media in ${Math.round(((n - mix.text_only) / n) * 100)}% of posts (video ${mix.video}, photo ${mix.photo}, links ${mix.link_preview}).`);
  if (s.postsPerWeek !== null) pr.push(ru ? `Регулярность: ~${s.postsPerWeek} поста в неделю, пауза ~${s.medianGapDays} дня — аудитория знает, когда ждать.` : `Regularity: ~${s.postsPerWeek} posts a week, ~${s.medianGapDays} days apart: the audience knows when to expect them.`);
  if (s.bestHoursUtc.length) pr.push(ru ? `Время: лучшие по просмотрам часы ${s.bestHoursUtc.join(", ")} UTC (у вас ${s.bestHoursLocal.join(", ")}).` : `Timing: best hours by views ${s.bestHoursUtc.join(", ")} UTC (local ${s.bestHoursLocal.join(", ")}).`);
  if (s.outliers.length) pr.push(ru ? `Что выстреливает: ${s.outliers.slice(0, 2).map((o: any) => `«${o.firstLine.slice(0, 50)}» (×${o.score})`).join(", ")} — разберите, какой приём повторяется.` : `What breaks out: ${s.outliers.slice(0, 2).map((o: any) => `"${o.firstLine.slice(0, 50)}" (×${o.score})`).join(", ")}: find the device they share.`);
  const dnc: string[] = [];
  dnc.push(ru ? `название и подача канала @${tg.channel.handle}${tg.channel.title ? ` («${tg.channel.title}»)` : ""}` : `the channel's name and persona @${tg.channel.handle}${tg.channel.title ? ` ("${tg.channel.title}")` : ""}`);
  for (const so of signoffs.slice(0, 3)) dnc.push(ru ? `фирменная концовка: «${so.phrase}»` : `sign-off: "${so.phrase}"`);
  for (const p of phrases.slice(0, 3)) dnc.push(ru ? `повторяющиеся слова в заголовках: «${p.phrase}»` : `recurring headline words: "${p.phrase}"`);
  if (s.formatShare.custom_emoji >= 0.3) dnc.push(ru ? "набор кастомных эмодзи канала" : "the channel's custom emoji set");
  if (s.hashtags.length) dnc.push(ru ? `рубрики-хештеги (${s.hashtags.slice(0, 3).join(", ")})` : `rubric hashtags (${s.hashtags.slice(0, 3).join(", ")})`);
  const dna: any = {
    schema: "gargona.style-dna/1",
    id: `telegram-${slug(tg.channel.handle)}`,
    source: { platform: "telegram", handle: tg.channel.handle, url: tg.channel.url, title: tg.channel.title, followers: tg.channel.subscribers, sampled: posts.slice(0, 300).map((p) => ({ id: p.id, views: p.views, date: p.date })).slice(0, 60), listed: posts.length, analyzedAt: new Date().toISOString(), tools: { gaze: "t.me/s web preview" } },
    format: { kind: "telegram posts", aspect: null, duration: null, shortsShare: null, chaptersShare: null },
    packaging: { firstLineLen: s.firstLineLen, titlePatterns: titlePatterns(firstLines).slice(0, 6).map((p) => `${p.label} (${p.n}/${firstLines.length})`), formulaWords: phrases.map((p) => `${p.phrase} (${p.docs})`), headlines: firstLines.slice(0, 15) },
    hook: { openingTypes: {}, headlineEmojiShare: s.headlineEmojiShare },
    rhythm: null,
    transitions: null,
    camera: null,
    look: null,
    typography: { formatShare: s.formatShare, emojiPer100: s.emojiPer100, paragraphs: s.paragraphs },
    audio: null,
    voice: { person: vp.person, personCounts: vp.counts, sentenceLen: rnd(median(texts.flatMap((t) => t.split(/[.!?…]+\s/).map((x) => x.split(/\s+/).length).filter((k) => k > 1))), 1), tone: [] },
    structure: { beats: [], ctaPatterns: s.ctaPatterns },
    telegram: { postsPerWeek: s.postsPerWeek, rateNote: s.rateNote ?? null, youngChannel: !!s.youngChannel, channelAgeDays: s.channelAgeDays ?? null, medianGapDays: s.medianGapDays, bestHoursUtc: s.bestHoursUtc, bestHoursLocal: s.bestHoursLocal, postingHoursUtc: s.postingHoursUtc, textLen: s.textLen, emojiPer100: s.emojiPer100, headlineEmojiShare: s.headlineEmojiShare, formatShare: s.formatShare, mediaMix: s.mediaMix, errMedian: s.errMedian, reactionsPerView: s.reactionsPerView, ctaPatterns: s.ctaPatterns, hashtags: s.hashtags, outliers: s.outliers, viewsMedian: s.views.median },
    signature: sig.slice(0, 8),
    principles: pr,
    doNotCopy: dnc,
    confidence: { telegram: s.youngChannel ? "low (young channel)" : s.posts >= 30 ? "high" : s.posts >= 10 ? "med" : "low", voice: texts.length >= 10 ? "med" : "low", note: `views keep growing for days: posts younger than 3 days are excluded from view medians${s.rateNote ? `; ${s.rateNote}` : ""}` },
    needsJudgement: ["hook.openingTypes", "voice.tone", "structure.beats", "principles", "doNotCopy"],
    sheets: [],
  };
  dna.summary = dnaSummary(dna, lang);
  return dna;
}

/** The creator-facing paragraph (Russian by default), built only from measured numbers. */
export function dnaSummary(d: any, lang: "ru" | "en" = "ru"): string {
  const ru = lang === "ru";
  const src = d.source;
  const parts: string[] = [];
  const name = src.title ? `${src.title} (${src.platform === "telegram" ? "@" + src.handle : src.handle})` : src.handle;
  if (src.platform === "telegram") {
    const t = d.telegram;
    const rate =
      t.postsPerWeek !== null && t.postsPerWeek !== undefined
        ? ru
          ? `~${t.postsPerWeek} ${Number.isInteger(t.postsPerWeek) ? plural(t.postsPerWeek, ["пост", "поста", "постов"]) : "поста"} в неделю`
          : `~${t.postsPerWeek} posts a week`
        : t.youngChannel
          ? ru
            ? `канал молодой (${t.channelAgeDays} дн.), ритм постинга ещё не сложился`
            : `a young channel (${t.channelAgeDays} days), no posting rhythm yet`
          : ru
            ? "частота постинга не оценена (слишком короткий промежуток)"
            : "posting rate not estimated (too short a span)";
    const views = t.viewsMedian !== null && t.viewsMedian !== undefined ? (ru ? `медиана просмотров ${compactNum(t.viewsMedian)}` : `median views ${compactNum(t.viewsMedian)}`) : ru ? "просмотры ещё набираются (нет постов старше 3 дней)" : "views still growing (no post 3+ days old)";
    const subs = src.followers !== null && src.followers !== undefined ? (ru ? `, ${compactNum(src.followers)} ${plural(src.followers, ["подписчик", "подписчика", "подписчиков"])}` : `, ${compactNum(src.followers)} subscribers`) : "";
    parts.push(ru ? `Канал ${name} (Telegram, ${src.listed} ${plural(src.listed, ["пост", "поста", "постов"])}${subs}): ${rate}, ${views}${t.errMedian !== null ? ` (ERR ${Math.round(t.errMedian * 100)}%)` : ""}.` : `Channel ${name} (Telegram, ${src.listed} posts${subs}): ${rate}, ${views}${t.errMedian !== null ? ` (ERR ${Math.round(t.errMedian * 100)}%)` : ""}.`);
    parts.push(ru ? `Тексты: медиана ${znakov(t.textLen.median)}, первая строка ~${znakov(d.packaging.firstLineLen)}; жирный в ${Math.round(t.formatShare.bold * 100)}%, ссылки в ${Math.round(t.formatShare.link * 100)}%, эмодзи ${t.emojiPer100} на 100 знаков.` : `Text: median ${t.textLen.median} chars, first line ~${d.packaging.firstLineLen} chars; bold in ${Math.round(t.formatShare.bold * 100)}%, links in ${Math.round(t.formatShare.link * 100)}%, ${t.emojiPer100} emoji per 100 chars.`);
    const mm = Object.entries(t.mediaMix).filter(([, v]) => (v as number) > 0).map(([k, v]) => `${ru ? MEDIA_RU[k] || k : k.replace(/_/g, " ")} ${v}`).join(", ");
    parts.push(ru ? `Медиа: ${mm}. Лучшие часы: ${t.bestHoursUtc.join(", ") || "?"} UTC.` : `Media: ${mm}. Best hours: ${t.bestHoursUtc.join(", ") || "?"} UTC.`);
  } else {
    const r = d.rhythm;
    const n = src.sampled.length;
    parts.push(ru ? `Канал ${name} (YouTube, ${n} ${plural(n, ["ролик", "ролика", "роликов"])}, ${d.format.kind === "shorts" ? "шортсы" : "длинные"}, ${d.format.aspect || "?"}, длительность ~${hms(d.format.duration.median)}):` : `Channel ${name} (YouTube, ${n} videos, ${d.format.kind}, ${d.format.aspect || "?"}, ~${hms(d.format.duration.median)} long):`);
    if (r.asl.median !== null)
      parts.push(ru ? `монтаж — средний план ${r.asl.median} с (IQR ${(r.asl.iqr || []).join("–")}), ${r.cutsPerMin.median} склеек/мин${r.frontLoad !== null && Math.abs(r.frontLoad - 1) >= 0.2 ? `; ${r.frontLoad > 1 ? `начало плотнее остального в ${r.frontLoad}×` : `к концу темп растёт`}` : ""}.` : `editing: average shot ${r.asl.median} s (IQR ${(r.asl.iqr || []).join("–")}), ${r.cutsPerMin.median} cuts/min${r.frontLoad !== null && Math.abs(r.frontLoad - 1) >= 0.2 ? `; ${r.frontLoad > 1 ? `the opening is ${r.frontLoad}× denser` : "it speeds up towards the end"}` : ""}.`);
    else parts.push(ru ? "ритм не измерялся (глубина glance)." : "rhythm not measured (glance depth).");
    const h = d.hook;
    if (h.firstCutAt.median !== null) parts.push(ru ? `Хук: первая склейка ~${h.firstCutAt.median} с (быстрый вход в ${String(h.fastOpenings).replace("/", " из ")} роликов)${h.textIn3sShare !== null ? `, текст в первые 3 с — в ${Math.round(h.textIn3sShare * 100)}%` : ""}${h.speechStartsAt.median !== null ? `, речь с ${h.speechStartsAt.median} с` : ""}.` : `Hook: first cut ~${h.firstCutAt.median} s (fast opening in ${h.fastOpenings})${h.textIn3sShare !== null ? `, text in the first 3 s in ${Math.round(h.textIn3sShare * 100)}%` : ""}${h.speechStartsAt.median !== null ? `, speech from ${h.speechStartsAt.median} s` : ""}.`);
    const lk = d.look;
    if (lk.palette?.length) {
      const base = lk.palette.slice(0, 2).map((c: PaletteColor) => `${colorName(c.hex, lang)} ${c.hex} (${Math.round(c.share * 100)}%)`).join(" + ");
      const acc = accentOf(lk.palette);
      parts.push(ru ? `Палитра: ${base}${acc ? ` и акцент ${colorName(acc.hex)} ${acc.hex} (~${Math.round(acc.share * 100)}%)` : ""}; картинка ${lk.grade}.` : `Palette: ${base}${acc ? ` with a ${colorName(acc.hex, "en")} ${acc.hex} accent (~${Math.round(acc.share * 100)}%)` : ""}; the picture is ${lk.grade}.`);
    }
    const ty = d.typography;
    if (ty.textShotShare !== null) parts.push(ru ? `Текст на экране в ${Math.round(ty.textShotShare * 100)}% планов, высота ~${ty.textHeightPct.median ?? "?"}% кадра${ty.case === "upper" ? ", капсом" : ""}.` : `On-screen text in ${Math.round(ty.textShotShare * 100)}% of shots, ~${ty.textHeightPct.median ?? "?"}% of frame height${ty.case === "upper" ? ", all caps" : ""}.`);
    const au = d.audio;
    const snd = [
      au.lufs !== null ? (ru ? `${au.lufs} LUFS, тишины ${pct(au.silenceShare)}%` : `${au.lufs} LUFS, ${pct(au.silenceShare)}% silence`) : null,
      au.wpm !== null ? (ru ? `речь ~${au.wpm} слов/мин` : `speech ~${au.wpm} wpm`) : null,
      au.sfxPerMin !== null ? (ru ? `~${au.sfxPerMin} резких акцентов/мин` : `~${au.sfxPerMin} sharp hits/min`) : null,
    ].filter(Boolean);
    if (snd.length) parts.push(`${ru ? "Звук" : "Sound"}: ${snd.join(", ")}.`);
    if (d.packaging.titleLen.median !== null) parts.push(ru ? `Упаковка: заголовки ~${znakov(d.packaging.titleLen.median)}${d.packaging.titlePatterns.length ? ` (${d.packaging.titlePatterns.slice(0, 3).join(", ")})` : ""}.` : `Packaging: titles ~${d.packaging.titleLen.median} chars${d.packaging.titlePatterns.length ? ` (${d.packaging.titlePatterns.slice(0, 3).join(", ")})` : ""}.`);
  }
  if (d.signature?.length) parts.push(ru ? `Подпись канала: ${d.signature.slice(0, 4).join("; ")}.` : `Signature: ${d.signature.slice(0, 4).join("; ")}.`);
  if (d.doNotCopy?.length) parts.push(ru ? `Не копируем: ${d.doNotCopy.slice(0, 4).join("; ")}.` : `Do not copy: ${d.doNotCopy.slice(0, 4).join("; ")}.`);
  const take = (d.principles || []).slice(0, 3).map((p: string) => p.split(/[:—]/)[0].trim().toLowerCase());
  const tg = src.platform === "telegram";
  parts.push(
    ru
      ? `Берём принципы (${take.join(", ") || (tg ? "одна мысль на пост, регулярность" : "ритм, хук, упаковка")}); меняем поверхности: ${tg ? "формулу заголовка, набор эмодзи, рубрики, голос и подачу" : "палитру, шрифт, переходы, музыку, формулу заголовка"}.`
      : `Take the principles (${take.join(", ") || (tg ? "one idea per post, regularity" : "rhythm, hook, packaging")}); change the surfaces: ${tg ? "headline formula, emoji set, rubrics, voice and persona" : "palette, typeface, transitions, music, title formula"}.`,
  );
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function dnaText(d: any): string {
  const L = [`Style DNA ${d.id} (${d.schema})`, d.summary];
  if (d.signature?.length) L.push(`Signature: ${d.signature.join("; ")}`);
  if (d.principles?.length) L.push(`Principles:\n${d.principles.map((p: string) => `  - ${p}`).join("\n")}`);
  if (d.doNotCopy?.length) L.push(`Do not copy:\n${d.doNotCopy.map((p: string) => `  - ${p}`).join("\n")}`);
  if (d.needsJudgement?.length) L.push(`Fill in after looking at the sheets (style_dna with a patch): ${d.needsJudgement.join(", ")}`);
  const keep = { ...d, summary: undefined, sheets: undefined, packaging: d.packaging ? { ...d.packaging, titles: undefined, headlines: undefined } : undefined, source: d.source ? { ...d.source, sampled: (d.source.sampled || []).slice(0, 20) } : undefined };
  L.push(`JSON:\n${JSON.stringify(keep)}`);
  if (d.warnings?.length) L.push(`Notes: ${d.warnings.join(" | ")}`);
  return L.join("\n");
}

/** What a reference offers for the distance check (from a Style DNA or an analysis of a file). */
export interface Comparable {
  label: string;
  rhythm: any;
  palette: PaletteColor[];
  lufs: number | null;
  firstCutAt: number | null;
  dna?: any;
}

export function distanceReport(mine: any, ref: Comparable | null, lang: "ru" | "en" = "en") {
  if (!ref) return null;
  const verdicts: string[] = [];
  const pd = mine.look?.palette?.length && ref.palette.length ? paletteDistance(mine.look.palette, ref.palette) : null;
  if (pd !== null) verdicts.push(pd >= 15 ? `palette ΔE2000 ${pd}: visibly your own palette ✓` : pd >= 8 ? `palette ΔE2000 ${pd}: close to the reference; shift the hue family or the accent` : `palette ΔE2000 ${pd}: nearly the reference palette ✗ (transform it)`);
  const asl = mine.rhythm?.asl ?? null;
  const iqr = ref.rhythm.aslIqr as [number, number] | null;
  if (asl !== null && ref.rhythm.asl !== null) {
    const inside = iqr ? asl >= iqr[0] * 0.85 && asl <= iqr[1] * 1.15 : Math.abs(asl - ref.rhythm.asl) / ref.rhythm.asl <= 0.3;
    verdicts.push(inside ? `rhythm: average shot ${asl} s vs ${ref.rhythm.asl} s${iqr ? ` (IQR ${iqr.join("–")})` : ""}: on target (matching rhythm is allowed)` : `rhythm: average shot ${asl} s vs target ${ref.rhythm.asl} s${iqr ? ` (IQR ${iqr.join("–")})` : ""}: ${asl > ref.rhythm.asl ? "slower" : "faster"} than the reference`);
  }
  const fc = mine.hook?.firstCutAt ?? null;
  if (fc !== null && ref.firstCutAt !== null) verdicts.push(`first cut ${fc} s vs ${ref.firstCutAt} s`);
  if (mine.audio?.lufs != null && ref.lufs !== null) verdicts.push(`loudness ${mine.audio.lufs} vs ${ref.lufs} LUFS (${rnd(mine.audio.lufs - ref.lufs, 1)} dB)`);
  verdicts.push("also compare the sheets side by side: same principles, visibly different surfaces (type, framing, transitions, music, title formula)");
  void lang;
  return { against: ref.label, paletteDeltaE2000: pd, aslMine: asl, aslTarget: ref.rhythm.asl, aslTargetIqr: iqr, verdicts };
}

/**
 * Where a Style DNA's numbers come from (note 22 §4.7): own (the creator's files), panel (files of the
 * authors' panel under contract), api_metadata (YouTube API metadata only), legacy_download (made by an
 * older build from downloaded YouTube videos: kept read-only, without frames). Telegram profiles come
 * from public web pages.
 */
export function dnaRights(d: any): "own" | "panel" | "api_metadata" | "legacy_download" | "public_page" {
  const r = d?.source?.rights;
  if (r === "own" || r === "panel" || r === "api_metadata" || r === "legacy_download") return r;
  return d?.source?.platform === "youtube" ? "legacy_download" : "public_page";
}
