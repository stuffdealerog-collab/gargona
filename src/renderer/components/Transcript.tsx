// The Transcript (DESIGN §5.9): the words of every clip on the timeline as readable paragraphs with
// human timestamps. Click a word to seek; drag or Shift+click to select; Del marks the words for
// removal (hatch + strikethrough, the timeline hatches the same ranges), «Применить» ripples the cut
// in one step and Ctrl+Z restores; a double-click (or F2) corrects a word in place. Filler words get
// a dotted underline, low-confidence words a dashed amber one. Uzbek uses its own speech model and
// renders ʻ (U+02BB) properly.
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent } from "react";
import type { Clip, Project, Track, Transcript as TranscriptData } from "../../shared/types";
import { Button, EmptyState, Icon, IconButton, LANG_LABEL, MenuButton, Progress, Select, TextField, Tooltip, toast as gToast, useLang, type MenuEntry } from "../../renderer-next";
import { draftToBrain, fillerList, fillerSet, getState, rpc, seek, useStore } from "../store";
import { UZBEK_LOOKALIKES, UZBEK_STT_MODEL_SIZE } from "../../shared/stt";
import { fmtHuman } from "../ws/time";
import { askClaudeNow, dur, useWidth } from "../ws/voices-shared";
import { defaultSpeechLanguage } from "../ws/local-prefs";
import { keyOf } from "../keys";
import { vm, type VoicesT } from "../ws/voices.messages";
import "../ws/voices.css";

type LangKey = "az" | "tr" | "kk" | "tk" | "hy" | "ru" | "uz" | "en";
const LANG_KEYS = new Set<string>(["az", "tr", "kk", "tk", "hy", "ru", "uz", "en"]);
const langName = (t: VoicesT, code: string) => (LANG_KEYS.has(code) ? t(`lang.${code as LangKey}`) : code);

/** STT log line → what the creator should read (no model names, devices or timings). */
function sttStatus(t: VoicesT, line: string): string {
  const l = line.replace(/^\[stt\]\s*/, "");
  const dl = /downloading model (\S*uzbek\S*?)(?::\s*(\d+)%)?(?:\s|$|\()/i.exec(l);
  if (dl) return dl[2] ? t("stt.dlUzPct", { p: `${dl[2]} %`, size: UZBEK_STT_MODEL_SIZE }) : t("stt.dlUz", { size: UZBEK_STT_MODEL_SIZE });
  const pct = /downloading model[^:]*:\s*(\d+)%/i.exec(l);
  if (pct) return t("stt.dlPct", { p: `${pct[1]} %` });
  if (/downloading model/i.test(l)) return t("stt.dl");
  if (/model downloaded|loaded on/i.test(l)) return t("stt.listening");
  const dec = /decoded ([\d.]+)s of audio/i.exec(l);
  if (dec) return t("stt.decoded", { t: fmtHuman(Number(dec[1]), { tenths: false }) });
  if (/retrying on cpu|unavailable/i.test(l)) return t("stt.cpu");
  if (/^error:/i.test(l)) return t("stt.error", { reason: l.replace(/^error:\s*/i, "") });
  if (/^starting/i.test(l)) return t("stt.preparing");
  return t("stt.generic");
}

export function normWord(w: string): string {
  // ʻ and ʼ (Uzbek apostrophes) are Unicode letters: drop every apostrophe form explicitly.
  return w.toLowerCase().replace(/[ʻʼ‘’`']/g, "").replace(/[^\p{L}\p{N}]/gu, "");
}

/** Uzbek Latin as it should read: oʻ / gʻ with U+02BB, the tutuq belgisi with U+02BC. */
export function uzDisplay(w: string): string {
  return w.replace(/([oOgG])['’‘`ʼ]/g, "$1ʻ").replace(/(\p{L})['’`](?=\p{L})/gu, "$1ʼ");
}

interface Word {
  id: string;
  t: number;
  tEnd: number;
  text: string;
  /** what is shown and copied (Uzbek apostrophes fixed) */
  disp: string;
  filler: boolean;
  low: boolean;
  /** place in allWords */
  i: number;
  /** where it lives in the media's transcript (media.transcriptEdit), when it is a real word */
  src?: { mediaId: string; segment: number; word: number };
  /** corrected by the creator or Claude; `heard` is what the speech model wrote */
  edited?: boolean;
  heard?: string;
}
interface Para {
  key: string;
  from: number;
  to: number;
}
interface Seg {
  clip: Clip;
  track: Track;
  start: number; // timeline
  end: number;
  words: Word[];
  gaps: Map<number, number>; // word index in seg → pause before it (s)
  paras: Para[];
  uz: boolean;
}

function build(tracks: Track[], analysis: Record<string, { transcript?: TranscriptData }>, fillers: Set<string>): Seg[] {
  const segs: Seg[] = [];
  for (const t of tracks) {
    if (t.kind === "text") continue;
    for (const c of t.clips) {
      const tr = c.mediaId ? analysis[c.mediaId]?.transcript : undefined;
      if (!tr) continue;
      const uz = (tr.requestedLanguage || tr.language) === "uz";
      const srcEnd = c.inPoint + c.duration * c.speed;
      const map = (s: number) => c.start + (Math.min(Math.max(s, c.inPoint), srcEnd) - c.inPoint) / c.speed;
      const words: Word[] = [];
      const gaps = new Map<number, number>();
      const paras: Para[] = [];
      let prevEnd: number | null = null;
      let prevText = "";
      let paraFrom = 0;
      tr.segments.forEach((seg, si) => {
        const ws = seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }];
        ws.forEach((w, wi) => {
          if (w.end <= c.inPoint || w.start >= srcEnd) return;
          const gap = prevEnd !== null ? w.start - prevEnd : 0;
          const n = words.length;
          // A new paragraph after a long pause, or at a sentence end once the paragraph is long enough.
          if (n > 0 && (gap >= 1.2 || (/[.!?…]["»”)]?$/.test(prevText.trim()) && n - paraFrom >= 28) || n - paraFrom >= 90)) {
            paras.push({ key: `${c.id}:${paraFrom}`, from: paraFrom, to: n });
            paraFrom = n;
          } else if (n > 0 && gap >= 0.8) gaps.set(n, gap);
          const text = String(w.word || "").trim();
          // The id is the word's place in the source transcript, not among the visible words, so a
          // head trim or a new in-point never hands a selection over to other words (audit CB-9).
          const real = seg.words.length > 0 && !!c.mediaId;
          const tw = w as { p?: number; edited?: boolean; heard?: string };
          words.push({
            id: `${c.id}:${si}.${wi}`,
            t: map(w.start),
            tEnd: map(w.end),
            text,
            disp: uz ? uzDisplay(text) : text,
            filler: fillers.has(normWord(text)),
            low: !tw.edited && typeof tw.p === "number" && tw.p < 0.45,
            i: 0,
            src: real ? { mediaId: c.mediaId!, segment: si, word: wi } : undefined,
            edited: tw.edited || undefined,
            heard: tw.heard,
          });
          prevEnd = w.end;
          prevText = text;
        });
      });
      if (!words.length) continue;
      paras.push({ key: `${c.id}:${paraFrom}`, from: paraFrom, to: words.length });
      segs.push({ clip: c, track: t, start: c.start, end: c.start + c.duration, words, gaps, paras, uz });
    }
  }
  segs.sort((a, b) => a.start - b.start);
  let i = 0;
  for (const s of segs) for (const w of s.words) w.i = i++;
  return segs;
}

/**
 * Filler words as the Transcript tab counts them: only words of clips on the timeline, within each
 * clip's trimmed range, matched with the user's filler list (for the tab badge, audit UI-25).
 */
export function timelineFillerCount(project: Project | null, analysis: Record<string, { transcript?: TranscriptData }>, fillers: Set<string> = fillerSet()): number {
  if (!project) return 0;
  return build(project.tracks, analysis, fillers).reduce((n, s) => n + s.words.filter((w) => w.filler).length, 0);
}

type Sel = { a: string; b: string };

export default function Transcript() {
  const t = vm.useT();
  const lang = useLang();
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const prefs = useStore((s) => s.prefs);
  const [q, setQ] = useState("");
  const [showFillers, setShowFillers] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [sttLine, setSttLine] = useState("");
  const [sel, setSelState] = useState<Sel | null>(null);
  // Mirror for key handlers: a selection made by a drag must be cuttable by the very next key press.
  const selRef = useRef<Sel | null>(null);
  const setSel = (v: Sel | null) => {
    selRef.current = v;
    setSelState(v);
  };
  /** Words marked for removal (word-id ranges), applied together with «Применить». */
  const [pending, setPendingState] = useState<Sel[]>([]);
  const pendingRef = useRef<Sel[]>([]);
  const setPending = (v: Sel[]) => {
    pendingRef.current = v;
    setPendingState(v);
  };
  /** The marks came from «Убрать слова-паразиты» and nobody changed them: one filler cut. */
  const fillersOnly = useRef(false);
  const [follow, setFollow] = useState(true);
  const [rootRef, width] = useWidth<HTMLDivElement>();
  const compact = width > 0 && width < 420;
  /** Room for every tool as a word; below it «Перейти» and «Копировать» become icons. */
  const roomy = width === 0 || width >= 640;
  const bodyRef = useRef<HTMLDivElement>(null);
  const suspend = useRef(0);
  /** Last plainly clicked word: Shift+click selects from here. */
  const anchor = useRef<string | null>(null);
  /** Word where a mouse drag started. */
  const drag = useRef<string | null>(null);
  /**
   * A word corrected in place (double-click or F2, §5.9): media.transcriptEdit writes the media's
   * transcript (and its cache file), not the sound; the toast's «Вернуть» puts the heard word back.
   */
  const [editing, setEditingState] = useState<{ id: string; text: string } | null>(null);
  const editingRef = useRef<{ id: string; text: string } | null>(null);
  const setEditing = (v: { id: string; text: string } | null) => {
    editingRef.current = v;
    setEditingState(v);
  };
  const editCancel = useRef(false);

  /** Media another client is transcribing right now (Claude, an MCP client): from the speech events. */
  const [extBusy, setExtBusy] = useState<{ mediaId: string; at: number } | null>(null);
  useEffect(
    () =>
      window.gargona.on("stt", (p: { line: string; file?: string }) => {
        const line = String(p.line || "").replace(/^\[stt\]\s*/, "");
        setSttLine(line);
        const norm = (f: string) => f.replace(/\\/g, "/").toLowerCase();
        const m = p.file ? getState().project?.media.find((x) => norm(x.path) === norm(p.file!)) : undefined;
        if (!m) return;
        setExtBusy(/^error:|\bdone\b|finished/i.test(line) ? null : { mediaId: m.id, at: Date.now() });
      }),
    [],
  );
  // The speech model goes quiet between chunks: count it as working for a few seconds after a line.
  useEffect(() => {
    if (!extBusy) return;
    const id = window.setTimeout(() => setExtBusy(null), 6000 - (Date.now() - extBusy.at));
    return () => window.clearTimeout(id);
  }, [extBusy]);
  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener("mouseup", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("mouseup", up);
      window.removeEventListener("blur", up);
    };
  }, []);

  const extTranscript = extBusy ? analysis[extBusy.mediaId]?.transcript : undefined;
  const extSeen = useRef<unknown>(undefined);
  useEffect(() => {
    if (!extBusy) return void (extSeen.current = undefined);
    if (extSeen.current === undefined) extSeen.current = extTranscript ?? null;
    else if (extTranscript && extTranscript !== extSeen.current) setExtBusy(null);
  }, [extBusy, extTranscript]);
  /** What this panel or another client is transcribing now. */
  const busyId = busy || extBusy?.mediaId || null;

  const fillers = useMemo(() => fillerSet(), [prefs.fillers]); // eslint-disable-line react-hooks/exhaustive-deps
  const segs = useMemo(() => (project ? build(project.tracks, analysis as Record<string, { transcript?: TranscriptData }>, fillers) : []), [project, analysis, fillers]);
  const allWords = useMemo(() => segs.flatMap((s) => s.words), [segs]);
  const byId = useMemo(() => new Map(allWords.map((w) => [w.id, w])), [allWords]);
  /** The track each word's clip is on (the speech tracks of a cut). */
  const trackOf = useMemo(() => new Map(segs.flatMap((s) => s.words.map((w) => [w.id, s.track.id] as const))), [segs]);

  // Selection and marks follow their words when the timeline changes (times move), and are dropped
  // when the words are gone (cut, retranscribed).
  useEffect(() => {
    const cur = selRef.current;
    if (cur && (!byId.has(cur.a) || !byId.has(cur.b))) setSel(null);
    const keep = pendingRef.current.filter((r) => byId.has(r.a) && byId.has(r.b));
    if (keep.length !== pendingRef.current.length) setPending(keep);
  }, [byId]); // eslint-disable-line react-hooks/exhaustive-deps

  const span = (r: Sel) => {
    const a = byId.get(r.a);
    const b = byId.get(r.b);
    if (!a || !b) return null;
    const [first, last] = a.i <= b.i ? [a, b] : [b, a];
    return { first, last, start: first.t, end: Math.max(first.tEnd, last.tEnd) };
  };
  const selSpan = sel ? span(sel) : null;
  const inSel = (w: Word) => !!selSpan && w.i >= selSpan.first.i && w.i <= selSpan.last.i;
  const pendingSpans = useMemo(() => pending.map(span).filter(Boolean) as NonNullable<ReturnType<typeof span>>[], [pending, byId]); // eslint-disable-line react-hooks/exhaustive-deps
  const isPending = (w: Word) => pendingSpans.some((p) => w.i >= p.first.i && w.i <= p.last.i);
  const pendingSeconds = useMemo(() => {
    const ranges = pendingSpans.map((p) => ({ start: p.start, end: p.end })).sort((x, y) => x.start - y.start);
    let total = 0;
    let curEnd = -Infinity;
    for (const r of ranges) {
      if (r.start >= curEnd) total += r.end - r.start;
      else if (r.end > curEnd) total += r.end - curEnd;
      curEnd = Math.max(curEnd, r.end);
    }
    return total;
  }, [pendingSpans]);
  const fillerWords = allWords.filter((w) => w.filler);
  const fillerCount = fillerWords.length;

  // The timeline can draw the same hatch on these ranges (DESIGN §5.9): published as an event.
  useEffect(() => {
    const ranges = pendingSpans.map((p) => ({ start: p.start, end: p.end }));
    (window as unknown as { __gargonaRemovalPreview?: unknown }).__gargonaRemovalPreview = ranges;
    window.dispatchEvent(new CustomEvent("gargona:removal-preview", { detail: { ranges, source: "transcript" } }));
  }, [pendingSpans]);
  useEffect(
    () => () => {
      (window as unknown as { __gargonaRemovalPreview?: unknown }).__gargonaRemovalPreview = [];
      window.dispatchEvent(new CustomEvent("gargona:removal-preview", { detail: { ranges: [], source: "transcript" } }));
    },
    [],
  );

  // current word: binary search on t
  const cur = useMemo(() => {
    let lo = 0;
    let hi = allWords.length - 1;
    let ans: Word | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (allWords[mid].t <= playhead) {
        ans = allWords[mid];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans && playhead < ans.tEnd + 0.3 ? ans : null;
  }, [allWords, playhead]);

  // follow while playing (4 Hz)
  const lastFollow = useRef(0);
  useEffect(() => {
    if (!playing || !follow || !cur) return;
    const now = performance.now();
    if (now - lastFollow.current < 250 || now < suspend.current) return;
    lastFollow.current = now;
    bodyRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(cur.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cur, playing, follow]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = () => {
      suspend.current = performance.now() + 2000;
      if (playing) setFollow(false);
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => el.removeEventListener("wheel", onWheel);
  }, [playing]);

  const untranscribed = useMemo(() => {
    if (!project) return [];
    const ids = new Set<string>();
    for (const tr of project.tracks) for (const c of tr.clips) if (c.mediaId && !analysis[c.mediaId]?.transcript && project.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids].map((id) => project.media.find((m) => m.id === id)!).filter(Boolean);
  }, [project, analysis]);
  /** Media with audio that is on the timeline (what "transcribe again" re-runs). */
  const onTimeline = useMemo(() => {
    if (!project) return [];
    const ids = new Set<string>();
    for (const tr of project.tracks) for (const c of tr.clips) if (c.mediaId && project.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids];
  }, [project]);

  const query = normWord(q);
  const matches = useMemo(() => (query ? allWords.filter((w) => normWord(w.text).includes(query)) : []), [allWords, query]);
  const matchAt = matches.findIndex((w) => cur && w.id === cur.id);

  const speechLang = project?.speechLanguage || "";
  /** The project's speech language, else Settings › Монтаж › «Язык речи по умолчанию» ("" = detect). */
  const sttLang = speechLang || defaultSpeechLanguage();
  const transcribe = async (mediaId: string, force = false) => {
    setBusy(mediaId);
    setSttLine("starting…");
    // Uzbek routes to the Uzbek model (auto-detection takes it for az / tr / kk).
    const r = await rpc("media.transcribe", { mediaId, ...(sttLang ? { language: sttLang } : {}), ...(force ? { force: true } : {}) });
    setBusy(null);
    setSttLine("");
    const name = getState().project?.media.find((m) => m.id === mediaId)?.name || "";
    if (r) gToast({ text: r.language ? t("tr.readyLang", { name, lang: langName(t, r.language) }) : t("tr.ready", { name }), tone: "ok" });
  };
  const transcribeAll = async () => {
    for (const id of onTimeline) await transcribe(id, true);
  };

  /** «Убрать слова-паразиты»: mark every filler word; the creator checks them and applies. */
  const markFillers = () => {
    const ranges = fillerWords.filter((w) => !isPending(w)).map((w) => ({ a: w.id, b: w.id }));
    if (!ranges.length) return;
    fillersOnly.current = pendingRef.current.length === 0;
    setPending([...pendingRef.current, ...ranges]);
    bodyRef.current?.focus({ preventScroll: true });
  };

  const markSelection = () => {
    const picked = selRef.current;
    if (!picked) return;
    fillersOnly.current = false;
    setPending([...pendingRef.current, picked]);
    setSel(null);
  };

  const apply = async () => {
    const spans = pendingRef.current.map(span).filter(Boolean) as NonNullable<ReturnType<typeof span>>[];
    if (!spans.length) return;
    const seconds = pendingSeconds;
    const allFillers = fillersOnly.current && spans.length === fillerCount && spans.every((s) => s.first === s.last && s.first.filler);
    setPending([]);
    fillersOnly.current = false;
    let steps = 0;
    if (allFillers) {
      const r = await rpc("timeline.removeWords", { words: fillerList() });
      if (r) steps = 1;
    } else {
      const ranges = spans.map((s) => ({ start: s.start, end: s.end })).sort((x, y) => x.start - y.start);
      const merged: { start: number; end: number }[] = [];
      for (const r of ranges) {
        const last = merged[merged.length - 1];
        if (last && r.start <= last.end + 0.01) last.end = Math.max(last.end, r.end);
        else merged.push({ ...r });
      }
      // Every piece in one command, like the filler cut: one undo step (Ctrl+Z or «Вернуть»). The
      // speech tracks are the marked words' tracks; music beds are shortened, not chopped.
      const trackIds = [...new Set(spans.flatMap((s) => [trackOf.get(s.first.id), trackOf.get(s.last.id)]).filter(Boolean))];
      if (await rpc("timeline.removeRanges", { ranges: merged, trackIds })) steps = 1;
    }
    if (steps)
      gToast({
        text: t("tr.applied", { d: dur(lang, seconds, t("unit.s")) }),
        tone: "ok",
        action: { label: t("tr.undo"), onClick: () => void rpc("history.undo") },
      });
  };

  /** The selected words as plain text (for descriptions, captions, notes). */
  const selectedWords = () => {
    const s = selRef.current ? span(selRef.current) : null;
    if (!s) return [];
    return allWords.slice(s.first.i, s.last.i + 1).map((w) => w.disp).filter(Boolean);
  };
  const copySelection = async () => {
    const words = selectedWords();
    if (!words.length) return;
    try {
      await navigator.clipboard.writeText(words.join(" "));
      gToast({ text: t("tr.copied", { n: words.length }), tone: "ok" });
    } catch {
      gToast({ text: t("tr.copyFail"), tone: "error" });
    }
  };
  const askAbout = () => {
    const s = selRef.current ? span(selRef.current) : null;
    if (!s) return;
    const words = selectedWords();
    const quote = words.length > 12 ? `${words.slice(0, 6).join(" ")} … ${words.slice(-4).join(" ")}` : words.join(" ");
    draftToBrain(t("p.words", { q: quote, a: fmtHuman(s.start), b: fmtHuman(s.end) }));
    setSel(null);
  };

  const startEdit = (w: Word | undefined) => {
    if (!w?.src) return;
    setSel(null);
    setEditing({ id: w.id, text: w.disp });
  };
  const finishEdit = async () => {
    const ed = editingRef.current;
    const save = !editCancel.current;
    editCancel.current = false;
    setEditing(null);
    bodyRef.current?.focus({ preventScroll: true });
    if (!ed || !save) return;
    const w = byId.get(ed.id);
    const text = ed.text.replace(/\s+/g, " ").trim();
    if (!w?.src || !text || text === w.disp || text === w.text) return;
    const src = w.src;
    const r = await rpc<{ previous: string; text: string; changed: boolean }>("media.transcriptEdit", { ...src, text });
    if (!r?.changed) return;
    // a word fix is not a timeline step (Ctrl+Z does not take it back): the toast stays as long as a
    // checkpoint's, and the word itself keeps «Вернуть «…»» while it is selected
    gToast({ text: t("tr.edited", { a: r.previous, b: r.text }), tone: "ok", duration: 8000, action: { label: t("tr.undo"), onClick: () => void rpc("media.transcriptEdit", { ...src, text: r.previous }) } });
  };

  /** One corrected word selected: put back what the speech model heard. */
  const revertHeard = (w: Word) => {
    if (!w.src || !w.heard) return;
    void rpc("media.transcriptEdit", { ...w.src, text: w.heard });
  };

  const onWordDown = (w: Word, e: RMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no native text selection while selecting words
    bodyRef.current?.focus({ preventScroll: true });
    if (e.shiftKey) {
      const from = anchor.current && byId.has(anchor.current) ? anchor.current : selRef.current ? selRef.current.a : w.id;
      setSel({ a: from, b: w.id });
      return;
    }
    anchor.current = w.id;
    drag.current = w.id;
    setSel(null);
    seek(w.t);
  };
  const onWordEnter = (w: Word, e: RMouseEvent) => {
    if (!drag.current || !(e.buttons & 1)) return;
    setSel({ a: drag.current, b: w.id });
  };

  const onBodyKey = (e: KeyboardEvent) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    // by key position: Ctrl+A selects every word on the Russian and Uzbek layouts too (note 27 §2.4)
    const k = keyOf(e);
    if (mod && k === "a" && allWords.length) {
      // Every word of the transcript, not every clip of the timeline.
      e.preventDefault();
      e.stopPropagation();
      setSel({ a: allWords[0].id, b: allWords[allWords.length - 1].id });
      return;
    }
    // Keyboard selection: ←/→ walk word by word (and seek), Shift extends from the anchor.
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !mod && !e.altKey && allWords.length) {
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      const from = selRef.current?.b ?? cur?.id ?? null;
      const fi = from && byId.has(from) ? byId.get(from)!.i : dir > 0 ? -1 : allWords.length;
      const w = allWords[Math.max(0, Math.min(allWords.length - 1, fi + dir))];
      if (e.shiftKey) {
        const a = selRef.current?.a ?? (anchor.current && byId.has(anchor.current) ? anchor.current : w.id);
        setSel({ a, b: w.id });
      } else {
        anchor.current = w.id;
        setSel({ a: w.id, b: w.id });
        seek(w.t);
      }
      suspend.current = performance.now() + 1500;
      bodyRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(w.id)}"]`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "F2" && !mod && !e.altKey && allWords.length) {
      // correct the selected word (or the one last clicked / under the playhead)
      e.preventDefault();
      e.stopPropagation();
      const s = selRef.current;
      const id = s && s.a === s.b ? s.a : anchor.current && byId.has(anchor.current) ? anchor.current : cur?.id;
      startEdit(id ? byId.get(id) : undefined);
      return;
    }
    if (mod && k === "z" && !e.shiftKey && pendingRef.current.length) {
      // Unmark the last marked words before anything on the timeline is undone.
      e.preventDefault();
      e.stopPropagation();
      fillersOnly.current = false;
      setPending(pendingRef.current.slice(0, -1));
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && !mod && !e.altKey) {
      // The words, not the selected timeline clips: stop the editor's global Delete.
      e.preventDefault();
      e.stopPropagation();
      if (selRef.current) markSelection();
      else {
        // No selection: the word last clicked (the one under the playhead) is the one to mark.
        const id = anchor.current && byId.has(anchor.current) ? anchor.current : cur?.id;
        if (id && !isPending(byId.get(id)!)) {
          fillersOnly.current = false;
          setPending([...pendingRef.current, { a: id, b: id }]);
        }
      }
      return;
    }
    if (!selRef.current) return;
    if (mod && k === "c") {
      e.preventDefault();
      e.stopPropagation();
      void copySelection();
    } else if (mod && e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      askAbout();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setSel(null);
    }
  };

  const dockOpen = !!sel || pending.length > 0;
  useEffect(() => {
    if (!dockOpen) return;
    const id = requestAnimationFrame(() => { const all = bodyRef.current?.querySelectorAll<HTMLElement>(".w.sel"); all?.[all.length - 1]?.scrollIntoView({ block: "nearest" }); });
    return () => cancelAnimationFrame(id);
  }, [dockOpen]);

  const go = (w: Word) => {
    seek(w.t);
    suspend.current = 0;
    bodyRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(w.id)}"]`)?.scrollIntoView({ block: "center" });
  };
  const findNext = (back = false) => {
    if (!matches.length) return;
    const next = back ? [...matches].reverse().find((w) => w.t < playhead - 0.01) || matches[matches.length - 1] : matches.find((w) => w.t > playhead + 0.01) || matches[0];
    go(next);
  };

  if (!project) return null;
  // Media whose auto-detected language is a usual mistake for Uzbek: offer to re-run as Uzbek.
  const lookalike = !sttLang
    ? project.media.filter((m) => {
        const tr = analysis[m.id]?.transcript;
        return tr && !tr.requestedLanguage && UZBEK_LOOKALIKES.includes(tr.language);
      })
    : [];
  const selCount = selSpan ? selSpan.last.i - selSpan.first.i + 1 : 0;
  // exactly one corrected word is selected: the bar offers to put back what the model heard
  const selEdited = selSpan && selSpan.first === selSpan.last && selSpan.first.edited && selSpan.first.heard && selSpan.first.src ? selSpan.first : null;
  const curSeg = (cur && segs.find((s) => s.words.includes(cur))) || segs[0];
  const langOptions = [
    { value: "", label: t("tr.lang.auto") },
    { value: "ru", label: LANG_LABEL.ru },
    { value: "uz", label: LANG_LABEL.uz, hint: t("tr.lang.uzHint") },
    { value: "en", label: LANG_LABEL.en },
  ];
  const clipMenu: MenuEntry[] = [
    ...(segs.length ? [{ type: "group" as const, id: "g", label: t("tr.clips") }] : []),
    ...segs.map((s) => ({
      id: s.clip.id,
      label: s.clip.name,
      textValue: s.clip.name,
      hint: fmtHuman(s.start),
      checked: s === curSeg,
      onSelect: () => {
        seek(s.start);
        bodyRef.current?.querySelector<HTMLElement>(`[data-seg="${CSS.escape(s.clip.id)}"]`)?.scrollIntoView({ block: "start" });
      },
    })),
    { type: "separator" as const, id: "s1" },
    { id: "fillers", label: t("tr.highlight"), checked: showFillers, onSelect: () => setShowFillers(!showFillers) },
    ...(onTimeline.length ? [{ id: "again", label: t("tr.again"), icon: "refresh" as const, disabled: !!busyId, onSelect: () => void transcribeAll() }] : []),
  ];

  return (
    <div className="vo-tr transcript" data-region="transcript" ref={rootRef} data-compact={compact || undefined}>
      <div className="vo-tr-head transcript-head">
        <div className="vo-tr-row">
          <MenuButton items={clipMenu} label={t("tr.clips")}>
            <button type="button" className="vo-tr-title" aria-label={`${t("tr.title")}${curSeg ? ` · ${curSeg.clip.name}` : ""}`}>
              {(!compact || !curSeg) && <span className="vo-tr-title-main">{t("tr.title")}</span>}
              {curSeg && <span className="vo-tr-title-file">{compact ? curSeg.clip.name : `· ${curSeg.clip.name}`}</span>}
              <Icon name="chevronDown" size={14} />
            </button>
          </MenuButton>
          <span className="vo-spacer" />
          <span className="vo-tr-lang speech-lang">
            <Select size="s" label={t("tr.lang")} value={speechLang} options={langOptions} onChange={(v) => void rpc("project.settings", { speechLanguage: v })} />
          </span>
          {onTimeline.length > 0 && segs.length > 0 && <IconButton icon="refresh" size="s" label={t("tr.again")} disabled={!!busyId} onClick={() => void transcribeAll()} />}
        </div>
        {segs.length > 0 && (
          <div className="vo-tr-row vo-tr-tools">
            <TextField
              className="vo-tr-search"
              size="s"
              icon="search"
              value={q}
              placeholder={t("tr.search.ph")}
              aria-label={t("tr.search")}
              title={t("tr.search.keys")}
              onChange={(e) => setQ(e.target.value)}
              onClear={() => setQ("")}
              clearLabel={t("common.close")}
              end={query ? <span className="vo-tr-count g-num">{matches.length ? (matchAt >= 0 ? t("tr.found", { i: matchAt + 1, n: matches.length }) : t("tr.matches", { n: matches.length })) : t("tr.notFound")}</span> : undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  findNext(e.shiftKey);
                } else if (e.key === "Escape" && q) {
                  e.stopPropagation();
                  setQ("");
                }
              }}
            />
            {fillerCount > 0 && (
              <Tooltip label={`${t("tr.fillers", { n: fillerCount })} · ${t("tr.fillers.tip")}`}>
                <Button size="s" icon="strike" aria-label={t("tr.fillers", { n: fillerCount })} onClick={markFillers}>
                  {compact ? t("tr.fillersShort", { n: fillerCount }) : t("tr.fillers", { n: fillerCount })}
                </Button>
              </Tooltip>
            )}
          </div>
        )}
      </div>
      {lookalike.length > 0 && (
        <div className="vo-tr-hint stt-hint" role="status">
          <Icon name="info" size={14} />
          <span>{t("tr.lookalike", { lang: langName(t, analysis[lookalike[0].id]!.transcript!.language) })}</span>
          <Button
            size="s"
            variant="secondary"
            disabled={!!busyId}
            onClick={async () => {
              await rpc("project.settings", { speechLanguage: "uz" });
              for (const m of lookalike) {
                setBusy(m.id);
                setSttLine("starting…");
                await rpc("media.transcribe", { mediaId: m.id, language: "uz", force: true });
              }
              setBusy(null);
              setSttLine("");
            }}
          >
            {t("tr.lookalike.fix")}
          </Button>
        </div>
      )}
      {busyId && segs.length > 0 && !untranscribed.some((m) => m.id === busyId) && (
        <div className="vo-tr-hint stt-hint busy" role="status">
          <span>{sttLine ? sttStatus(t, sttLine) : t("stt.generic")}</span>
          <Progress tone="agent" label={t("stt.generic")} />
        </div>
      )}
      <div className="vo-tr-body transcript-body" ref={bodyRef} tabIndex={segs.length ? 0 : -1} onKeyDown={onBodyKey} aria-label={`${t("tr.title")} · ${t("tr.keys")}`} aria-describedby={undefined}>
        {untranscribed.length > 0 && (
          <div className="vo-tr-todo">
            {untranscribed.map((m) => (
              <div key={m.id} className="vo-tr-todo-row" data-busy={busyId === m.id || undefined}>
                <Icon name="headEars" size={16} />
                <span className="vo-tr-todo-name">{busyId === m.id ? t("tr.transcribing", { name: m.name }) : m.name}</span>
                {busyId !== m.id && (
                  <Button size="s" disabled={!!busyId} onClick={() => void transcribe(m.id)}>
                    {t("tr.transcribe")}
                  </Button>
                )}
              </div>
            ))}
            {busyId && untranscribed.some((m) => m.id === busyId) && <Progress tone="agent" label={t("stt.generic")} />}
            <p className="vo-hint">{busyId && untranscribed.some((m) => m.id === busyId) && sttLine ? sttStatus(t, sttLine) : t("tr.local")}</p>
          </div>
        )}
        {!segs.length && !untranscribed.length && (
          <EmptyState
            className="vo-empty"
            icon="captions"
            title={t("tr.empty.title")}
            text={t("tr.empty.text")}
            actions={
              <Button size="s" icon="coil" className="vo-ask" onClick={() => void askClaudeNow(t("p.transcribe"))}>
                {t("tr.empty.ask")}
              </Button>
            }
          />
        )}
        {segs.map((s) => (
          <section key={s.clip.id} className="vo-tr-clip" data-seg={s.clip.id} lang={s.uz ? "uz-Latn" : undefined}>
            <button type="button" className="vo-tr-cliphead" onClick={() => seek(s.start)} title={t("tr.clipStart")}>
              <Icon name={s.track.kind === "audio" ? "trackAudio" : "trackVideo"} size={14} />
              <span className="vo-tr-clipname">{s.clip.name}</span>
              <span className="vo-tr-cliptime g-tc">
                {fmtHuman(s.start, { tenths: false })}–{fmtHuman(s.end, { tenths: false })}
              </span>
            </button>
            {s.paras.map((p) => (
              <div key={p.key} className="vo-tr-line" data-line={p.key}>
                <button type="button" className="vo-tr-ts g-tc" onClick={() => go(s.words[p.from])} tabIndex={-1} aria-label={fmtHuman(s.words[p.from].t)}>
                  {fmtHuman(s.words[p.from].t, { tenths: false })}
                </button>
                <p className="vo-tr-p">
                  {s.words.slice(p.from, p.to).map((w, k) => {
                    const idx = p.from + k;
                    const gap = s.gaps.get(idx);
                    const del = isPending(w);
                    const cls = ["w", inSel(w) ? "sel" : "", !inSel(w) && cur === w ? "cur" : "", showFillers && w.filler ? "filler" : ""].filter(Boolean).join(" ");
                    return (
                      <Fragment key={w.id}>
                        {gap !== undefined && (
                          <button type="button" className="vo-pause" tabIndex={-1} onClick={() => seek(w.t - gap)} title={t("tr.pause", { d: dur(lang, gap, t("unit.s")) })}>
                            {dur(lang, gap, t("unit.s"))}
                          </button>
                        )}
                        {editing?.id === w.id ? (
                          <input
                            className="vo-tr-edit"
                            data-id={w.id}
                            value={editing.text}
                            size={Math.max(2, editing.text.length + 1)}
                            spellCheck={false}
                            autoFocus
                            aria-label={t("tr.edit.label", { w: w.disp })}
                            title={t("tr.edit.hint")}
                            onChange={(e) => setEditing({ id: w.id, text: e.target.value })}
                            onFocus={(e) => e.currentTarget.select()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              // the transcript's own keys (←/→, Del, Ctrl+A…) must not see typing
                              e.stopPropagation();
                              if (e.key === "Enter") {
                                e.preventDefault();
                                e.currentTarget.blur();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                editCancel.current = true;
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={() => void finishEdit()}
                          />
                        ) : (
                          <span
                            className={cls}
                            data-id={w.id}
                            data-t={w.t}
                            data-del={del || undefined}
                            data-low={w.low || undefined}
                            data-edited={w.edited || undefined}
                            data-match={query && normWord(w.text).includes(query) ? "" : undefined}
                            onMouseDown={(e) => onWordDown(w, e)}
                            onMouseEnter={(e) => onWordEnter(w, e)}
                            onDoubleClick={() => startEdit(w)}
                            title={[t("tr.word", { t: fmtHuman(w.t) }), w.src ? t("tr.edit.tip") : "", w.edited && w.heard ? t("tr.edited.was", { w: w.heard }) : "", w.filler ? t("tr.filler") : "", w.low ? t("tr.lowconf") : ""].filter(Boolean).join(" · ")}
                          >
                            {w.disp}
                          </span>
                        )}{" "}
                      </Fragment>
                    );
                  })}
                </p>
              </div>
            ))}
          </section>
        ))}
      </div>
      {(sel || pending.length > 0 || (playing && !follow)) && (
        <div className="vo-tr-dock">
          {playing && !follow && (
            <Button
              size="s"
              variant="secondary"
              icon="arrowDown"
              className="vo-tr-follow follow"
              onClick={() => {
                setFollow(true);
                suspend.current = 0;
              }}
            >
              {t("tr.follow")}
            </Button>
          )}
          {sel && selSpan && (
            <div className="vo-tr-bar range-tools" role="toolbar" aria-label={t("tr.selTools")}>
              <span className="vo-tr-bar-info g-num">{t("tr.sel", { n: selCount, d: dur(lang, selSpan.end - selSpan.start, t("unit.s")) })}</span>
              <span className="vo-spacer" />
              {selEdited &&
                (compact ? (
                  <IconButton icon="undo" size="s" label={t("tr.revertHeard", { w: selEdited.heard || "" })} onClick={() => revertHeard(selEdited)} />
                ) : (
                  <Button size="s" variant="ghost" icon="undo" title={t("tr.revertHeard", { w: selEdited.heard || "" })} onClick={() => revertHeard(selEdited)}>
                    {t("tr.undo")}
                  </Button>
                ))}
              {compact ? (
                <>
                  <IconButton icon="cursor" size="s" label={t("tr.seek")} onClick={() => seek(selSpan.start)} />
                  <IconButton icon="copy" size="s" label={t("tr.copy")} kbd="Ctrl+C" onClick={() => void copySelection()} />
                  <IconButton icon="strike" size="s" label={t("tr.remove")} kbd="Del" onClick={markSelection} />
                  <IconButton icon="coil" size="s" tone="agent" label={t("tr.ask")} kbd="Ctrl+Enter" onClick={askAbout} />
                </>
              ) : (
                <>
                  {roomy ? (
                    <>
                      <Button size="s" variant="ghost" onClick={() => seek(selSpan.start)}>
                        {t("tr.seek")}
                      </Button>
                      <Button size="s" variant="ghost" onClick={() => void copySelection()}>
                        {t("tr.copy")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <IconButton icon="cursor" size="s" label={t("tr.seek")} onClick={() => seek(selSpan.start)} />
                      <IconButton icon="copy" size="s" label={t("tr.copy")} kbd="Ctrl+C" onClick={() => void copySelection()} />
                    </>
                  )}
                  <Button size="s" variant="ghost" kbd={roomy ? "Del" : undefined} title={roomy ? undefined : `${t("tr.remove")} · Del`} onClick={markSelection}>
                    {t("tr.remove")}
                  </Button>
                  <Button size="s" variant="ghost" icon="coil" className="vo-ask" title={`${t("tr.ask")} · Ctrl+Enter`} onClick={askAbout}>
                    {t("tr.ask")}
                  </Button>
                </>
              )}
              <IconButton icon="close" size="s" label={t("tr.clearSel")} kbd="Esc" onClick={() => setSel(null)} />
            </div>
          )}
          {pending.length > 0 && (
            <div className="vo-tr-bar vo-tr-pending" role="toolbar" aria-label={t("tr.pending", { n: pendingSpans.length, d: dur(lang, pendingSeconds, t("unit.s")) })}>
              <span className="vo-tr-bar-info">
                <i className="vo-hatch-swatch" aria-hidden="true" />
                <span className="g-num">{compact ? t("tr.pendingShort", { n: pendingSpans.length, d: dur(lang, pendingSeconds, t("unit.s")) }) : t("tr.pending", { n: pendingSpans.length, d: dur(lang, pendingSeconds, t("unit.s")) })}</span>
              </span>
              <span className="vo-spacer" />
              {compact ? (
                <IconButton icon="close" size="s" label={t("tr.discard")} onClick={() => (setPending([]), (fillersOnly.current = false))} />
              ) : (
                <Button size="s" variant="ghost" onClick={() => (setPending([]), (fillersOnly.current = false))}>
                  {t("tr.discard")}
                </Button>
              )}
              <Button size="s" variant="primary" onClick={() => void apply()}>
                {t("tr.apply")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
