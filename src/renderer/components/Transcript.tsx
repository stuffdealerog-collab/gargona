import { useEffect, useMemo, useRef, useState } from "react";
import type { Clip, Track, Transcript as TranscriptData } from "../../shared/types";
import { focusComposer } from "../App";
import { brainSend } from "../brain";
import { Ic } from "./Icons";
import { fillerList, fillerSet, fmtTime, rpc, seek, setPrefs, toast, useStore } from "../store";
import { SPEECH_LANGUAGES, UZBEK_LOOKALIKES, UZBEK_STT_MODEL_SIZE } from "../../shared/stt";

const LANG_NAMES: Record<string, string> = { az: "азербайджанский", tr: "турецкий", kk: "казахский", tk: "туркменский", hy: "армянский" };

/** STT log line → what the creator should read (model download gets a clear status). */
function sttStatus(line: string): string {
  const l = line.replace(/^\[stt\]\s*/, "");
  const dl = /downloading model (\S*uzbek\S*?)(?::\s*(\d+)%)?(?:\s|$|\()/i.exec(l);
  if (dl) return `Загружаю узбекскую модель… ${dl[2] ? `${dl[2]}% · ` : ""}${UZBEK_STT_MODEL_SIZE}, только в первый раз`;
  if (/downloading model/i.test(l)) return l.replace(/^downloading model/, "Downloading model");
  return l;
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
      let i = 0;
      let prevEnd: number | null = null;
      for (const seg of tr.segments) {
        const ws = seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }];
        for (const w of ws) {
          if (w.end <= c.inPoint || w.start >= srcEnd) continue;
          if (prevEnd !== null && w.start - prevEnd >= 0.8) gaps.push({ after: i - 1, dur: w.start - prevEnd });
          words.push({ id: `${c.id}:${i}`, t: map(w.start), tEnd: map(w.end), text: w.word, filler: fillers.has(normWord(w.word)) });
          prevEnd = w.end;
          i++;
        }
      }
      if (words.length) segs.push({ clip: c, track: t, start: c.start, words, gaps });
    }
  }
  segs.sort((a, b) => a.start - b.start);
  return segs;
}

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
  const [sel, setSel] = useState<{ a: Word; b: Word } | null>(null);
  const [follow, setFollow] = useState(true);
  const bodyRef = useRef<HTMLDivElement>(null);
  const suspend = useRef(0);

  useEffect(() => window.gargona.on("stt", (p: { line: string }) => setSttLine(p.line.replace(/^\[stt\]\s*/, ""))), []);

  const fillers = useMemo(() => fillerSet(), [prefs.fillers]);
  const segs = useMemo(() => (project ? build(project.tracks, analysis as any, fillers) : []), [project, analysis, fillers]);
  const allWords = useMemo(() => segs.flatMap((s) => s.words), [segs]);
  const fillerCount = allWords.filter((w) => w.filler).length;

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

  const speechLang = project?.speechLanguage || "";
  const transcribe = async (mediaId: string, force = false) => {
    setBusy(mediaId);
    setSttLine("starting…");
    // The engine falls back to the project's speech language; Uzbek routes to the Uzbek model.
    const r = await rpc("media.transcribe", { mediaId, ...(speechLang ? { language: speechLang } : {}), ...(force ? { force: true } : {}) });
    setBusy(null);
    setSttLine("");
    if (r) toast(`Transcribed: ${r.segments} segments (${r.language}, ${r.device})`);
  };
  const transcribeAll = async () => {
    for (const id of onTimeline) await transcribe(id, true);
  };

  const cutFillers = () => {
    focusComposer();
    setPrefs({ voicesTab: "brain" });
    const list = fillerList();
    brainSend(`Remove every filler word from the timeline with ripple (timeline_remove_words), then tell me how much was cut. Fillers: ${list.join(", ")}. Keep words that carry meaning in context.`);
  };

  const cutSelection = async () => {
    if (!sel) return;
    const a = Math.min(sel.a.t, sel.b.t);
    const b = Math.max(sel.a.tEnd, sel.b.tEnd);
    await rpc("timeline.removeRange", { start: a, end: b, ripple: true });
    setSel(null);
  };

  const onWordDown = (w: Word, e: React.MouseEvent) => {
    if (e.shiftKey && sel) setSel({ a: sel.a, b: w });
    else {
      setSel(null);
      seek(w.t);
    }
  };

  if (!project) return null;
  const fps = project.fps;
  // Media whose auto-detected language is a usual mistake for Uzbek: offer to re-run as Uzbek.
  const lookalike = !speechLang
    ? project.media.filter((m) => {
        const t = analysis[m.id]?.transcript;
        return t && !t.requestedLanguage && UZBEK_LOOKALIKES.includes(t.language);
      })
    : [];
  const inSel = (w: Word) => sel && w.t >= Math.min(sel.a.t, sel.b.t) && w.t <= Math.max(sel.a.t, sel.b.t);
  const query = q.trim().toLowerCase();

  return (
    <div className="transcript">
      <div className="transcript-head">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a word…" />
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
          <button className="btn-icon s20" disabled={!!busy} onClick={transcribeAll} title="Transcribe again with the selected language">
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
      <div className="transcript-body" ref={bodyRef}>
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
                <div className="hint">{sttLine ? sttStatus(sttLine) : "Runs locally with whisper; nothing leaves this machine."}</div>
              </>
            )}
            {!busy && <div className="hint">Runs locally with whisper; nothing leaves this machine.</div>}
          </div>
        )}
        {!segs.length && !untranscribed.length && (
          <div className="transcript-empty">
            <div className="lede">No transcript yet.</div>
            <button className="btn-claude" onClick={() => { focusComposer(); brainSend("Transcribe all clips on the timeline."); }}>
              Transcribe with Claude
            </button>
            <div className="hint">Add a clip with speech to the timeline first. Transcription runs locally with whisper.</div>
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
                <button className="tcb num" onClick={() => seek(s.start)}>
                  {fmtTime(s.start, fps)}
                </button>
              </div>
              <p>
                {s.words.map((w, i) => {
                  const gap = s.gaps.find((g) => g.after === i - 1);
                  const match = query && w.text.toLowerCase().includes(query);
                  return (
                    <span key={w.id}>
                      {gap && (
                        <span className="sil-pill" onClick={() => seek(w.t - gap.dur)} title="Silence">
                          · {gap.dur.toFixed(1)}s ·
                        </span>
                      )}
                      <span className={`w ${showFillers && w.filler ? "filler" : ""} ${isCur && cur === w ? "cur" : ""} ${inSel(w) ? "sel" : ""}`} data-id={w.id} data-t={w.t} onMouseDown={(e) => onWordDown(w, e)} title={`${fmtTime(w.t, fps)}${w.filler ? " · filler" : ""} — Shift+click to extend a selection`} style={match ? { textDecoration: "underline", textDecorationColor: "var(--fg-2)", textDecorationThickness: 2 } : undefined}>
                        {w.text}
                      </span>{" "}
                    </span>
                  );
                })}
              </p>
            </div>
          );
        })}
        {sel && (
          <div className="range-tools" style={{ left: 24, bottom: 16, position: "sticky" }}>
            <button className="btn-text" onClick={() => seek(Math.min(sel.a.t, sel.b.t))}>
              Seek
            </button>
            <button className="btn-text" onClick={cutSelection}>
              Cut
            </button>
            <button className="btn-claude" onClick={() => { const a = Math.min(sel.a.t, sel.b.t); const b = Math.max(sel.a.tEnd, sel.b.tEnd); focusComposer(); brainSend(`About the words between ${fmtTime(a, fps)} and ${fmtTime(b, fps)} on the timeline: `); setSel(null); }}>
              Ask Claude
            </button>
            <button className="btn-icon s20" onClick={() => setSel(null)} aria-label="Clear selection">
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
