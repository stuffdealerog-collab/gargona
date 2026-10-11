// Activity log. The readable feed shows what happened in words a creator uses: names instead of
// ids, no lookups (selection, seeks, list/get calls) and no parameter dumps (audit UI-8).
// "Details" shows the raw engine log; "Copy log" always copies it raw.
import { useEffect, useMemo, useRef, useState } from "react";
import { EFFECT_CATALOG, type ActivityEntry, type EffectType, type Project } from "../../shared/types";
import { Ic } from "./Icons";
import { fmtHuman } from "./SettingsDialog";
import { setState, toast, useStore } from "../store";
import { SPEECH_LANGUAGES } from "../../shared/stt";

/**
 * Reads, looks and UI echoes: kept in the raw log, hidden from the feed unless they failed.
 * Whole namespaces (playback seeks and play/pause, editor and guide calls, heads lookups) and single
 * read-only methods.
 */
const LOOKUPS = /^(?:(?:playback|editor|guide|heads)\.\w+|selection\.set|brand\.get|projects\.(?:list|root)|project\.(?:get|summary|workspace)|tools\.(?:ffprobe|workspace)|motion\.(?:templates|get|look)|media\.(?:list|frames|findText|transcript)|timeline\.(?:look|transcript)|notes\.(?:list|look)|refs\.list|storyboard\.get|export\.(?:status|presets)|[\w.]+\.(?:get|list|status))$/;

/** True for calls the readable feed hides (they stay in Details and in the copied log). */
export function isLookup(method: string): boolean {
  return LOOKUPS.test(method);
}

/**
 * A bare 12-hex engine id (clip, media, effect...). Not one inside a path, a UUID, a hash in a
 * file name or a longer hex run: those keep their text.
 */
const ID_RE = /(?<![\w\\/.:-])[0-9a-f]{12}(?![\w\\/-]|\.\w)/g;

const PATCH_WORDS: Record<string, string> = { speed: "speed", volume: "volume", fadeIn: "fade in", fadeOut: "fade out", name: "name", style: "title style", text: "text", content: "text" };

type Names = Map<string, string>;

function namesOf(p: Project | null): { names: Names; effects: Map<string, { label: string; clip: string }> } {
  const names: Names = new Map();
  const effects = new Map<string, { label: string; clip: string }>();
  if (!p) return { names, effects };
  for (const m of p.media) names.set(m.id, `“${m.name}”`);
  for (const t of p.tracks) {
    names.set(t.id, t.name);
    for (const c of t.clips) {
      names.set(c.id, `“${c.name}”`);
      for (const e of c.effects) effects.set(e.id, { label: EFFECT_CATALOG[e.type as EffectType]?.label || e.type, clip: `“${c.name}”` });
    }
  }
  for (const m of p.markers) names.set(m.id, `marker “${m.label}”`);
  for (const s of p.storyboard?.shots || []) names.set(s.id, `shot “${s.title}”`);
  return { names, effects };
}

const fileOf = (s: string) => s.split(/[\\/]/).pop() || s;
const lang = (code: string) => SPEECH_LANGUAGES.find((l) => l.code === code)?.label || code;

/** An activity entry in a creator's words, resolved against the current project (for the Brain feed too). */
export function humanActivity(e: ActivityEntry, p: Project | null): string {
  const { names, effects } = namesOf(p);
  return describe(e, names, effects);
}

/** One log line in a creator's words. */
export function describe(e: ActivityEntry, names: Names, effects: Map<string, { label: string; clip: string }>): string {
  const name = (id?: string, fallback = "a clip") => (id && names.get(id)) || fallback;
  const s = e.summary;
  let m: RegExpMatchArray | null;
  if (e.method === "export.finished") {
    if ((m = s.match(/^Export finished:\s*(.+)$/))) return `Export finished: ${fileOf(m[1])}`;
    return /cancelled/.test(s) ? "Export cancelled" : "Export failed";
  }
  if (!e.ok) {
    const msg = clean(s.replace(/^[\w.]+ failed:\s*/, ""), names, effects);
    return `Failed: ${msg.length > 160 ? msg.slice(0, 157) + "…" : msg}`;
  }
  switch (e.method) {
    case "timeline.setClip": {
      const keys = [...new Set([...s.matchAll(/"(\w+)":/g)].map((x) => PATCH_WORDS[x[1]]).filter(Boolean))];
      return `Changed ${keys.length ? keys.join(", ") : "settings"} of ${name(e.target?.clipId)}`;
    }
    case "timeline.addEffect":
      if ((m = s.match(/^Added effect (\S+) to/))) return `Added ${EFFECT_CATALOG[m[1] as EffectType]?.label || m[1]} to ${name(e.target?.clipId)}`;
      break;
    case "timeline.setEffect":
    case "timeline.removeEffect": {
      const id = [...s.matchAll(ID_RE)][0]?.[0];
      const fx = id ? effects.get(id) : undefined;
      const verb = e.method === "timeline.setEffect" ? "Adjusted" : "Removed";
      return fx ? `${verb} ${fx.label} on ${fx.clip}` : `${verb} an effect on ${name(e.target?.clipId)}`;
    }
    case "media.transcribe":
      if ((m = s.match(/: (\d+) segments \((\w+)/))) return `Transcribed ${name(e.target?.mediaId, "a file")} (${lang(m[2])})`;
      break;
    case "project.settings":
      return "Changed project settings";
    case "project.save":
      return `Saved ${fileOf(s.replace(/^Saved\s+/, ""))}`;
    case "project.open":
      return `Opened ${fileOf(s.replace(/^Opened\s+/, ""))}`;
    case "export.start":
      if ((m = s.match(/→\s*(.+?)\s*\(job/))) return `Export started: ${fileOf(m[1])}`;
      break;
    case "export.cancel":
      return "Export cancelled";
    case "motion.export":
      return `Exported a motion graphic: ${fileOf(s.replace(/^Motion exported:\s*/, ""))}`;
    case "tools.ffmpeg":
      return `Ran FFmpeg${/exit 0\b/.test(s) ? "" : " (it failed)"}`;
    case "storyboard.updateShot":
      if ((m = s.match(/^Shot "(.*)" → (\w+)$/))) return `Updated shot “${m[1]}”`;
      break;
  }
  return clean(s, names, effects);
}

/** Generic cleanup: ids → names, no parameter dumps or devices, engine times → human times. */
function clean(s: string, names: Names, effects: Map<string, { label: string; clip: string }>): string {
  return s
    .replace(/\s*\(job [0-9a-f]{12}\)/g, "")
    .replace(/:\s*[[{].*$/, "")
    .replace(/,\s*(cuda|cpu)\)/g, ")")
    .replace(/https?:\/\/(?:www\.)?([^/\s,]+)[^\s,]*/g, "$1")
    .replace(ID_RE, (id) => effects.get(id)?.label || names.get(id) || "a deleted item")
    .replace(/\b(\d+:)?\d+:\d{2}\.\d{2}\b/g, (t) => {
      const parts = t.split(":").map(Number);
      const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      return fmtHuman(sec);
    });
}

export default function ActivityPopover() {
  const activity = useStore((s) => s.activity);
  const project = useStore((s) => s.project);
  const [filter, setFilter] = useState<"all" | "claude" | "ui">("all");
  const [details, setDetails] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const { names, effects } = useMemo(() => namesOf(project), [project]);
  // A cancelled export is logged twice (the request and the job ending): the feed keeps the request.
  const echo = (a: ActivityEntry) => a.method === "export.finished" && /cancelled/.test(a.summary);
  const rows = activity.filter((a) => (filter === "all" ? true : a.source === filter) && (details || ((!a.ok || !isLookup(a.method)) && !echo(a))));
  const lastId = rows[rows.length - 1]?.id;
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const copy = async () => {
    const text = activity.map((a) => `${new Date(a.at).toISOString()}\t${a.source}\t${a.client || ""}\t${a.method}\t${a.summary}`).join("\n");
    await navigator.clipboard.writeText(text);
    toast("Log copied");
  };

  return (
    <div className="activity-pop" role="dialog" aria-label="Activity">
      <div className="head">
        <div className="seg-ctl">
          {(["all", "claude", "ui"] as const).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)} style={{ width: "auto", padding: "0 8px" }}>
              {f === "all" ? "All" : f === "claude" ? "Claude" : "You"}
            </button>
          ))}
        </div>
        <button className={`pill-toggle ${details ? "on" : ""}`} onClick={() => setDetails(!details)} title="Show every engine call with its raw text">
          Details
        </button>
        <span className="spacer" />
        <button className="btn-text" onClick={copy} title="Copy the full raw log">
          Copy log
        </button>
        <button className="btn-icon" onClick={() => setState({ showActivity: false })} aria-label="Close">
          <Ic.close size={14} />
        </button>
      </div>
      <div className="activity" ref={listRef}>
        {rows.map((e) => (
          <div key={e.id} className="act" title={details ? `${e.method}\n${e.summary}` : undefined}>
            <span className={`dot ${!e.ok ? "live" : e.source === "claude" ? "claude" : e.source === "ui" ? "you" : ""}`} />
            <span className="when">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span className="what">{details ? e.summary : describe(e, names, effects)}</span>
          </div>
        ))}
        {!rows.length && <div className="muted" style={{ padding: 8 }}>Nothing yet.</div>}
      </div>
    </div>
  );
}
