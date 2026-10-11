// Shared parts of the «voices» panels (Board, Heads, Transcript): section headers, container width,
// Claude hand-offs and the live job list per head (what each head of the gorgon is doing right now).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { fmt, toast as gToast, type Lang } from "../../renderer-next";
import { brainSend, toolLabel, useBrain } from "../brain";
import { draftToBrain, useStore, type HeadInfo } from "../store";

/** Seconds as a duration in the UI locale: «3,5 с» · «3,5 s» · «3.5 s». */
export function dur(lang: Lang, sec: number, unit: string): string {
  const v = Math.round(Math.max(0, sec || 0) * 10) / 10;
  return fmt.withUnit(lang, v, unit, 1);
}

/**
 * Width of an element (ResizeObserver), for container-driven layouts inside the island. Returns a
 * callback ref, so it follows the element even when it mounts after the first render.
 */
export function useWidth<T extends HTMLElement = HTMLDivElement>(): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

/** Section of a panel: sentence-case title, muted meta, actions on the right. */
export function VoSection({ title, meta, actions, children, className, id, ...rest }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; id?: string } & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  const hid = id ? `${id}-h` : undefined;
  return (
    <section className={["vo-sec", className].filter(Boolean).join(" ")} aria-labelledby={hid} id={id} {...rest}>
      <header className="vo-sec-head">
        <h3 id={hid} className="vo-sec-title">
          {title}
        </h3>
        {meta !== undefined && meta !== null && meta !== "" && <span className="vo-sec-meta g-num">{meta}</span>}
        <span className="vo-spacer" />
        {actions}
      </header>
      {children}
    </section>
  );
}

/**
 * Hand a request to Claude right away (the creator pressed a button that says so). If the Brain
 * cannot take it (Claude Code missing, signed out), the text goes to the composer instead.
 */
export async function askClaudeNow(prompt: string, note?: string): Promise<boolean> {
  const r = await brainSend(prompt).catch(() => ({ ok: false }) as { ok: boolean });
  if (r.ok) {
    if (note) gToast({ text: note, tone: "agent" });
    return true;
  }
  draftToBrain(prompt);
  return false;
}

/** Keep a value in localStorage (per-viewer convenience; never required). */
export function useLocal<T extends string>(key: string, initial: T | null): [T | null, (v: T | null) => void] {
  const [v, setV] = useState<T | null>(() => {
    try {
      return (localStorage.getItem(key) as T | null) ?? initial;
    } catch {
      return initial;
    }
  });
  const set = (next: T | null) => {
    setV(next);
    try {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    } catch {
      /* private window: keep it in memory */
    }
  };
  return [v, set];
}

// ───────────────────────────── live jobs per head ─────────────────────────────

export interface HeadJob {
  id: string;
  headId: string;
  label: string;
  /** 0…1 when known */
  progress?: number;
  startedAt: number;
  /** the tool or engine method behind it (to tell one job reported by two sources) */
  method?: string;
}

/** «media.findText» / «mcp__gargona__media_find_text» → «media_find_text». */
export function toolKey(method: string): string {
  return method
    .replace(/^mcp__gargona__/, "")
    .replace(/\./g, "_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

/**
 * What an outside client is doing, in the creator's words («Claude Desktop · Читаю проект»), never a
 * method id. A client reports only its method, not the parameters: when the running phrase needs
 * them (a file name) and only the past-tense one is left, the job is named by who does it.
 */
export function clientJobLabel(client: string, method: string): string {
  if (/^mcp__(?!gargona__)/.test(method)) return client;
  const name = `mcp__gargona__${toolKey(method)}`;
  const ing = toolLabel({ name, input: {} });
  const done = toolLabel({ name, input: {}, status: "done" });
  // A tool the step labels do not know reads as its own words: say only who is working.
  const fallback = toolKey(method).replace(/[-_]+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase());
  return !ing || ing === fallback || ing === done ? client : `${client} · ${ing}`;
}

/** A Gargona tool or engine method → the built-in head that does it. */
export function builtinHeadFor(method: string): "edit" | "motion" | "ears" | "eyes" | null {
  const n = toolKey(method);
  if (/^(media_transcribe|media_transcript|media_beats|media_detect_silence|media_detect_scenes|media_silence|media_scenes|timeline_transcript|media_find_text|timeline_auto_cut_silence)/.test(n)) return "ears";
  if (/^(timeline_look|motion_look|media_frames|notes_look|editor_screenshot|youtube_|channel_style|telegram_|web_|research|media_analyze_style|style_dna)/.test(n)) return "eyes";
  if (/^motion_/.test(n)) return "motion";
  if (/^(timeline_|export_|storyboard_assemble|captions_|montage_|history_|markers_)/.test(n)) return "edit";
  return null;
}

/** A tool name (mcp__server__tool) → the head id among `heads`. */
export function headForTool(name: string, heads: HeadInfo[]): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (m && m[1] !== "gargona") return heads.find((h) => h.tools === `mcp__${m[1]}`)?.id ?? null;
  return builtinHeadFor(m ? m[2] : name);
}

// Engine events the editor store does not keep: research jobs and the speech model's progress.
interface ResearchJob {
  id: string;
  label: string;
  stage: string;
  at: number;
}
const research = new Map<string, ResearchJob>();
let sttLast: { line: string; at: number; file?: string } | null = null;
let version = 0;
let started = false;
const subs = new Set<() => void>();
const bump = () => {
  version++;
  subs.forEach((f) => f());
};
function startFeeds() {
  if (started || typeof window === "undefined" || !window.gargona?.on) return;
  started = true;
  try {
    window.gargona.on("research", (e: { jobId?: string; label?: string; stage?: string; status?: string }) => {
      if (!e?.jobId) return;
      if (e.status && e.status !== "running") research.delete(e.jobId);
      else research.set(e.jobId, { id: e.jobId, label: String(e.label || ""), stage: String(e.stage || ""), at: research.get(e.jobId)?.at ?? Date.now() });
      bump();
    });
    window.gargona.on("stt", (p: { line?: string; file?: string }) => {
      const line = String(p?.line || "");
      sttLast = /error|done|finished/i.test(line) ? null : { line, at: Date.now(), file: p?.file ? String(p.file) : undefined };
      bump();
    });
  } catch {
    /* an older preload without these channels: the other sources still work */
  }
}
const subscribe = (f: () => void) => {
  startFeeds();
  subs.add(f);
  return () => subs.delete(f);
};
const getVersion = () => version;

/** Download / decode percentage from a speech-model log line, when it has one. */
function sttProgress(line: string): number | undefined {
  const m = /(\d{1,3})%/.exec(line);
  return m ? Math.min(1, Number(m[1]) / 100) : undefined;
}

/**
 * What each head is doing now, from every source the renderer sees: the in-app Brain's running tool
 * calls, external clients' busy calls (Claude Desktop / Code), export jobs, motion renders, research
 * jobs and speech recognition. Keyed by head id.
 */
export function useHeadJobs(labels: { export: string; stt: string; motion: string }): Map<string, HeadJob[]> {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const heads = useStore((s) => s.heads);
  const exportJobs = useStore((s) => s.jobs);
  const exportsRunning = exportJobs.filter((j) => j.status === "running");
  const motion = useStore((s) => s.motionProgress);
  const clients = useStore((s) => s.clients);
  const media = useStore((s) => s.project?.media);
  const tools = useBrain((s) => s.runningTools);
  // Speech progress lines go quiet between chunks: count it as running for a few seconds.
  const [, tick] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const sttActive = !!sttLast && Date.now() - sttLast.at < 6000;
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (sttActive || research.size) timer.current = window.setTimeout(() => tick((n) => n + 1), 2000);
    return () => window.clearTimeout(timer.current);
  });

  const out = new Map<string, HeadJob[]>();
  const add = (j: HeadJob) => {
    const list = out.get(j.headId) || [];
    if (!list.some((x) => x.id === j.id)) list.push(j);
    out.set(j.headId, list);
  };
  for (const t of tools) {
    const h = headForTool(t.name, heads);
    if (h) add({ id: `tool:${t.id}`, headId: h, label: toolLabel({ name: t.name, input: t.input }), startedAt: t.at, method: t.name });
  }
  // The file the speech model is listening to, by its name in the project.
  const norm = (f: string) => f.replace(/\\/g, "/").toLowerCase();
  const sttFile = sttActive && sttLast?.file ? media?.find((m) => norm(m.path) === norm(sttLast!.file!))?.name || sttLast.file.split(/[\\/]/).pop() : undefined;
  for (const c of clients) {
    if (!c.busy || !c.lastMethod || c.name === "Gargona Brain") continue;
    const h = headForTool(c.lastMethod, heads);
    const transcribing = /transcribe/i.test(c.lastMethod);
    const label = transcribing ? [c.name, labels.stt, sttFile].filter(Boolean).join(" · ") : clientJobLabel(c.name, c.lastMethod);
    if (h) add({ id: `client:${c.id}`, headId: h, label, startedAt: c.lastSeen, method: c.lastMethod });
  }
  for (const j of exportsRunning) add({ id: `export:${j.id}`, headId: "edit", label: `${labels.export} · ${j.outputPath.split(/[\\/]/).pop()}`, progress: j.progress, startedAt: j.startedAt });
  if (motion && motion.total > 0 && motion.done < motion.total) add({ id: "motion", headId: "motion", label: motion.label || labels.motion, progress: motion.done / motion.total, startedAt: Date.now() });
  for (const r of research.values()) add({ id: `research:${r.id}`, headId: "eyes", label: [r.label, r.stage].filter(Boolean).join(" · "), startedAt: r.at });
  if (sttActive && sttLast) {
    // The speech model's progress belongs to the transcription a client or the Brain asked for:
    // one job, not two.
    const asked = (out.get("ears") || []).find((j) => /transcri/i.test(j.method || ""));
    const p = sttProgress(sttLast.line);
    if (asked) asked.progress = p ?? asked.progress;
    else add({ id: "stt", headId: "ears", label: [labels.stt, sttFile].filter(Boolean).join(" · "), progress: p, startedAt: sttLast.at });
  }
  return out;
}
