import { useEffect, useMemo, useRef, useState } from "react";
import type { Clip, Project, Track, Transcript as TranscriptData } from "../../shared/types";
import { askClaude } from "./CommandStrip";
import { Ic } from "./Icons";
import { fmtHuman, fmtSeconds } from "./SettingsDialog";
import { draftToBrain, fillerList, fillerSet, rpc, seek, toast, useStore } from "../store";
import { SPEECH_LANGUAGES, UZBEK_LOOKALIKES, UZBEK_STT_MODEL_SIZE } from "../../shared/stt";

const LANG_NAMES: Record<string, string> = { az: "азербайджанский", tr: "турецкий", kk: "казахский", tk: "туркменский", hy: "армянский" };

/** STT log line → what the creator should read (no model names, devices or timings). */
function sttStatus(line: string): string {
  const l = line.replace(/^\[stt\]\s*/, "");
  const dl = /downloading model (\S*uzbek\S*?)(?::\s*(\d+)%)?(?:\s|$|\()/i.exec(l);
  if (dl) return `Загружаю узбекскую модель… ${dl[2] ? `${dl[2]}% · ` : ""}${UZBEK_STT_MODEL_SIZE}, только в первый раз`;
  const pct = /downloading model[^:]*:\s*(\d+)%/i.exec(l);
  if (pct) return `Downloading the speech model… ${pct[1]}% (first time only)`;
  if (/downloading model/i.test(l)) return "Downloading the speech model (first time only)…";
  if (/model downloaded|loaded on/i.test(l)) return "Listening…";
  const dec = /decoded ([\d.]+)s of audio/i.exec(l);
  if (dec) return `Listening to ${fmtHuman(Number(dec[1]), { tenths: false })} of audio…`;
  if (/retrying on cpu|unavailable/i.test(l)) return "The graphics card is busy, continuing on the processor (slower)…";
  if (/^error:/i.test(l)) return l.replace(/^error:\s*/i, "Could not transcribe: ");
  if (/^starting/i.test(l)) return "Preparing…";
  return "Transcribing…";
}

export function normWord(w: string): string {
  // ʻ and ʼ (Uzbek apostrophes) are Unicode letters: drop every apostrophe form explicitly.
  return w.toLowerCase().replace(/[ʻʼ‘’`']/g, "").replace(/[^\p{L}\p{N}]/gu, "");
}

interface Word {
  id: string;
  t: number;
  tEnd: number;
  text: string;
  filler: boolean;
}
interface Seg {
  clip: Clip;
  track: Track;
  start: number; // timeline
  words: Word[];
  gaps: { after: number; dur: number }[]; // silence pills: after word index
}

function build(tracks: Track[], analysis: Record<string, { transcript?: TranscriptData }>, fillers: Set<string>): Seg[] {
  const segs: Seg[] = [];
  for (const t of tracks) {
    if (t.kind === "text") continue;
    for (const c of t.clips) {
      const tr = c.mediaId ? analysis[c.mediaId]?.transcript : undefined;
      if (!tr) continue;
      const srcEnd = c.inPoint + c.duration * c.speed;
      const map = (s: number) => c.start + (Math.min(Math.max(s, c.inPoint), srcEnd) - c.inPoint) / c.speed;
      const words: Word[] = [];
      const gaps: { after: number; dur: number }[] = [];
      let prevEnd: number | null = null;
      tr.segments.forEach((seg, si) => {
        const ws = seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }];
        ws.forEach((w, wi) => {
          if (w.end <= c.inPoint || w.start >= srcEnd) return;
          // `after` indexes the visible words (where the pause pill is drawn).
          if (prevEnd !== null && w.start - prevEnd >= 0.8) gaps.push({ after: words.length - 1, dur: w.start - prevEnd });
          // The id is the word's place in the source transcript, not among the visible words, so a
          // head trim or a new in-point never hands a selection over to other words (audit CB-9).
          words.push({ id: `${c.id}:${si}.${wi}`, t: map(w.start), tEnd: map(w.end), text: w.word, filler: fillers.has(normWord(w.word)) });
          prevEnd = w.end;
        });
      });
      if (words.length) segs.push({ clip: c, track: t, start: c.start, words, gaps });
    }
  }
  segs.sort((a, b) => a.start - b.start);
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

const langName = (code: string) =>SPEECH_LANGUAGES.find((l) => l.code === code)?.label || LANG_NAMES[code] || code;

export default function Transcript() {
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const prefs = useStore((s) => s.prefs);
  const [q, setQ] = useState("");
  const [showFillers, setShowFillers] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [sttLine, setSttLine] = useState("");
  const [sel, setSelState] = useState<{ a: Word; b: Word } | null>(null);
  // Mirror for key handlers: a selection made by a drag must be cuttable by the very next key press.
  const selRef = useRef<{ a: Word; b: Word } | null>(null);
  const setSel = (v: { a: Word; b: Word } | null) => {
    selRef.current = v;
    setSelState(v);
  };
  const [follow, setFollow] = useState(true);
  const bodyRef = useRef<HTMLDivElement>(null);
  const suspend = useRef(0);
  /** Last plainly clicked word: Shift+click selects from here. */
  const anchor = useRef<Word | null>(null);
  /** Word where a mouse drag started. */
  const drag = useRef<Word | null>(null);

  useEffect(() => window.gargona.on("stt", (p: { line: string }) => setSttLine(p.line.replace(/^\[stt\]\s*/, ""))), []);
  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener("mouseup", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("mouseup", up);
      window.removeEventListener("blur", up);
    };
  }, []);

  const fillers = useMemo(() => fillerSet(), [prefs.fillers]);
  const segs = useMemo(() => (project ? build(project.tracks, analysis as any, fillers) : []), [project, analysis, fillers]);
  const allWords = useMemo(() => segs.flatMap((s) => s.words), [segs]);
  const fillerCount = allWords.filter((w) => w.filler).length;

  // The selection follows its words when the timeline changes (times move), and is dropped when
  // they are gone (cut, retranscribed).
  useEffect(() => {
    const cur = selRef.current;
    if (!cur) return;
    const a = allWords.find((w) => w.id === cur.a.id);
    const b = allWords.find((w) => w.id === cur.b.id);
    if (!a || !b) setSel(null);
    else if (a !== cur.a || b !== cur.b) setSel({ a, b });
  }, [allWords]); // eslint-disable-line react-hooks/exhaustive-deps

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
    bodyRef.current?.querySelector<HTMLElement>(`[data-id="${cur.id}"]`)?.scrollIntoView({ block: "nearest" });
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
    for (const t of project.tracks) for (const c of t.clips) if (c.mediaId && !analysis[c.mediaId]?.transcript && project.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids].map((id) => project.media.find((m) => m.id === id)!).filter(Boolean);
  }, [project, analysis]);
  /** Media with audio that is on the timeline (what "transcribe again" re-runs). */
  const onTimeline = useMemo(() => {
    if (!project) return [];
    const ids = new Set<string>();
    for (const t of project.tracks) for (const c of t.clips) if (c.mediaId && project.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids];
  }, [project]);

  const query = q.trim().toLowerCase();
  const matches = useMemo(() => (query ? allWords.filter((w) => w.text.toLowerCase().includes(query)) : []), [allWords, query]);

  const speechLang = project?.speechLanguage || "";
  const transcribe = async (mediaId: string, force = false) => {
    setBusy(mediaId);
    setSttLine("starting…");
    // The engine falls back to the project's speech language; Uzbek routes to the Uzbek model.
    const r = await rpc("media.transcribe", { mediaId, ...(speechLang ? { language: speechLang } : {}), ...(force ? { force: true } : {}) });
    setBusy(null);
    setSttLine("");
    const name = project?.media.find((m) => m.id === mediaId)?.name || "the clip";
    if (r) toast(`Transcript ready: ${name}${r.language ? ` · ${langName(r.language)}` : ""}`);
  };
  const transcribeAll = async () => {
    for (const id of onTimeline) await transcribe(id, true);
  };

  const cutFillers = () => {
    const list = fillerList();
    askClaude(`Remove every filler word from the timeline with ripple (timeline_remove_words), then tell me how much was cut. Fillers: ${list.join(", ")}. Keep words that carry meaning in context.`);
  };

  const range = (s: { a: Word; b: Word }) => {
    const [first, last] = s.a.t <= s.b.t ? [s.a, s.b] : [s.b, s.a];
    return { first, last, start: first.t, end: Math.max(first.tEnd, last.tEnd) };
  };

  const cutSelection = async () => {
    const picked = selRef.current;
    if (!picked) return;
    const { start, end } = range(picked);
    setSel(null);
    await rpc("timeline.removeRange", { start, end, ripple: true });
  };

  /** The selected words as plain text (for descriptions, captions, notes). */
  const selectedWords = () => {
    const picked = selRef.current;
    if (!picked) return [];
    const { start, last } = range(picked);
    return allWords.filter((w) => w.t >= start && w.t <= last.t).map((w) => w.text.trim()).filter(Boolean);
  };
  const copySelection = async () => {
    const words = selectedWords();
    if (!words.length) return;
    try {
      await navigator.clipboard.writeText(words.join(" "));
      toast(`Copied ${words.length} word${words.length === 1 ? "" : "s"}`);
    } catch {
      toast("Could not copy to the clipboard", "error");
    }
  };

  const onWordDown = (w: Word, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no native text selection while selecting words
    bodyRef.current?.focus({ preventScroll: true });
    if (e.shiftKey) {
      const fromAnchor = anchor.current ? allWords.find((x) => x.id === anchor.current!.id) : undefined;
      const from = fromAnchor || (selRef.current ? selRef.current.a : w);
      setSel({ a: from, b: w });
      return;
    }
    anchor.current = w;
    drag.current = w;
    setSel(null);
    seek(w.t);
  };
  const onWordEnter = (w: Word, e: React.MouseEvent) => {
    if (!drag.current || !(e.buttons & 1)) return;
    setSel({ a: drag.current, b: w });
  };

  const onBodyKey = (e: React.KeyboardEvent) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (mod && e.key.toLowerCase() === "a" && allWords.length) {
      // Every word of the transcript, not every clip of the timeline.
      e.preventDefault();
      e.stopPropagation();
      setSel({ a: allWords[0], b: allWords[allWords.length - 1] });
      return;
    }
    if (!selRef.current) return;
    if (mod && e.key.toLowerCase() === "c") {
      e.preventDefault();
      e.stopPropagation();
      copySelection();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      // The words, not the selected timeline clips: stop the editor's global Delete.
      e.preventDefault();
      e.stopPropagation();
      cutSelection();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setSel(null);
    }
  };

  const findNext = (back = false) => {
    if (!matches.length) return;
    const next = back ? [...matches].reverse().find((w) => w.t < playhead - 0.01) || matches[matches.length - 1] : matches.find((w) => w.t > playhead + 0.01) || matches[0];
    seek(next.t);
    suspend.current = 0;
    bodyRef.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.scrollIntoView({ block: "center" });
  };

  if (!project) return null;
  // Media whose auto-detected language is a usual mistake for Uzbek: offer to re-run as Uzbek.
  const lookalike = !speechLang
    ? project.media.filter((m) => {
        const t = analysis[m.id]?.transcript;
        return t && !t.requestedLanguage && UZBEK_LOOKALIKES.includes(t.language);
      })
    : [];
  const selRange = sel ? range(sel) : null;
  const inSel = (w: Word) => !!selRange && w.t >= selRange.start && w.t <= selRange.last.t;
  const selCount = selRange ? allWords.filter(inSel).length : 0;

  return (
    <div className="transcript">
      <div className="transcript-head" style={{ height: "auto", flexWrap: "wrap", rowGap: 6, padding: "6px 12px 6px 20px" }}>
        <div style={{ flex: "1 1 100%", display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <Ic.search size={14} className="muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                findNext(e.shiftKey);
              } else if (e.key === "Escape" && q) {
                e.stopPropagation();
                setQ("");
              }
            }}
            placeholder="Find a word…"
            aria-label="Find a word in the transcript"
            style={{ flex: 1, minWidth: 0 }}
          />
          {query && (
            <span className="muted" style={{ fontSize: 11, whiteSpace: "nowrap" }} title="Enter: next · Shift+Enter: previous">
              {matches.length ? `${matches.length} found` : "not found"}
            </span>
          )}
        </div>
        <button className={`pill-toggle ${showFillers ? "on" : ""}`} onClick={() => setShowFillers(!showFillers)} title="Highlight filler words">
          Fillers {fillerCount}
        </button>
        <select className="speech-lang" value={speechLang} onChange={(e) => rpc("project.settings", { speechLanguage: e.target.value })} title="Spoken language of the footage (kept in the project). Uzbek uses a dedicated model." aria-label="Speech language">
          {SPEECH_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        {onTimeline.length > 0 && segs.length > 0 && (
          <button className="btn-icon s20" disabled={!!busy} onClick={transcribeAll} title="Transcribe again with the selected language" aria-label="Transcribe again">
            <Ic.refresh size={12} />
          </button>
        )}
        <span className="spacer" />
        {fillerCount > 0 && (
          <button className="btn-claude" onClick={cutFillers} title="Ask Claude to cut every filler word (ripple)">
            Cut fillers
          </button>
        )}
      </div>
      {lookalike.length > 0 && (
        <div className="stt-hint">
          <span>
            Распознано как {LANG_NAMES[analysis[lookalike[0].id]!.transcript!.language] || analysis[lookalike[0].id]!.transcript!.language}. Если речь узбекская, выбери O‘zbekcha и распознай заново.
          </span>
          <button
            className="btn-text s20"
            disabled={!!busy}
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
            O‘zbekcha → распознать заново
          </button>
        </div>
      )}
      {busy && segs.length > 0 && (
        <div className="stt-hint busy">
          <span>{sttLine ? sttStatus(sttLine) : "Распознаю…"}</span>
        </div>
      )}
      <div className="transcript-body" ref={bodyRef} tabIndex={-1} onKeyDown={onBodyKey} style={{ outline: "none" }}>
        {untranscribed.length > 0 && (
          <div className="transcript-empty" style={{ paddingTop: 0 }}>
            {untranscribed.map((m) => (
              <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                <span className="lede" style={{ fontSize: 14 }}>
                  {busy === m.id ? `Transcribing ${m.name}…` : m.name}
                </span>
                <span className="spacer" />
                {busy !== m.id && (
                  <button className="btn-claude" disabled={!!busy} onClick={() => transcribe(m.id)}>
                    Transcribe
                  </button>
                )}
              </div>
            ))}
            {busy && (
              <>
                <div className="progress-line" />
                <div className="hint">{sttLine ? sttStatus(sttLine) : "Runs on this computer; nothing is uploaded."}</div>
              </>
            )}
            {!busy && <div className="hint">Runs on this computer; nothing is uploaded.</div>}
          </div>
        )}
        {!segs.length && !untranscribed.length && (
          <div className="transcript-empty">
            <div className="lede">No transcript yet.</div>
            <button className="btn-claude" onClick={() => askClaude("Transcribe all clips on the timeline.")}>
              Transcribe with Claude
            </button>
            <div className="hint">Add a clip with speech to the timeline first. Transcription runs on this computer.</div>
          </div>
        )}
        {segs.map((s) => {
          const isCur = cur && s.words.includes(cur);
          return (
            <div key={s.clip.id} className="seg" data-seg={s.clip.id}>
              <div className="cap">
                <span>
                  {s.track.name} · {s.clip.name}
                </span>
                <button className="tcb num" onClick={() => seek(s.start)} title="Go to the start of this clip">
                  {fmtHuman(s.start)}
                </button>
              </div>
              <p style={{ textAlign: "left", fontFamily: "var(--font-ui)", fontSize: 15, lineHeight: 1.6, wordSpacing: "normal", maxWidth: "62ch", userSelect: "none" }}>
                {s.words.map((w, i) => {
                  const gap = s.gaps.find((g) => g.after === i - 1);
                  const match = query && w.text.toLowerCase().includes(query);
                  return (
                    <span key={w.id}>
                      {gap && (
                        <span className="sil-pill" onClick={() => seek(w.t - gap.dur)} title="Pause">
                          · {fmtSeconds(gap.dur)} ·
                        </span>
                      )}
                      <span
                        className={`w ${showFillers && w.filler ? "filler" : ""} ${inSel(w) ? "sel" : isCur && cur === w ? "cur" : ""}`}
                        data-id={w.id}
                        data-t={w.t}
                        onMouseDown={(e) => onWordDown(w, e)}
                        onMouseEnter={(e) => onWordEnter(w, e)}
                        title={`${fmtHuman(w.t)}${w.filler ? " · filler" : ""}\nClick to jump here · drag or Shift+click to select words`}
                        style={match ? { textDecoration: "underline", textDecorationColor: "var(--fg-2)", textDecorationThickness: 2 } : undefined}
                      >
                        {w.text}
                      </span>{" "}
                    </span>
                  );
                })}
              </p>
            </div>
          );
        })}
        {sel && selRange && (
          <div className="range-tools" role="toolbar" aria-label="Selected words" style={{ left: 24, bottom: 16, position: "sticky", width: "max-content", maxWidth: "100%" }}>
            <span className="muted" style={{ fontSize: 11, padding: "0 6px", whiteSpace: "nowrap" }}>
              {selCount} word{selCount === 1 ? "" : "s"} · {fmtSeconds(selRange.end - selRange.start)}
            </span>
            <button className="btn-text" onClick={() => seek(selRange.start)} title="Move the playhead to the first selected word">
              Seek
            </button>
            <button className="btn-text" onClick={copySelection} title="Copy these words as text (Ctrl+C)">
              Copy
            </button>
            <button className="btn-text" onClick={cutSelection} title="Cut these words from the timeline (Del)">
              Cut
            </button>
            <button
              className="btn-claude"
              onClick={() => {
                const words = allWords.filter(inSel).map((w) => w.text.trim());
                const quote = words.length > 12 ? `${words.slice(0, 6).join(" ")} … ${words.slice(-4).join(" ")}` : words.join(" ");
                draftToBrain(`About the words “${quote}” (${fmtHuman(selRange.start)}–${fmtHuman(selRange.end)} on the timeline): `);
                setSel(null);
              }}
            >
              Ask Claude
            </button>
            <button className="btn-icon s20" onClick={() => setSel(null)} aria-label="Clear selection" title="Clear selection (Esc)">
              <Ic.close size={12} />
            </button>
          </div>
        )}
        {playing && !follow && (
          <button className="follow" onClick={() => { setFollow(true); suspend.current = 0; }}>
            Follow
          </button>
        )}
      </div>
    </div>
  );
}
