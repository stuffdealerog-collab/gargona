// Activity log. The readable feed shows what happened in words a creator uses (RU / UZ / EN): names
// instead of ids, no lookups (selection, seeks, list/get calls) and no parameter dumps (audit UI-8).
// «Подробно» shows the raw engine log; «Скопировать журнал» always copies it raw. Styles: ws/brain.css.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, IconButton, Segmented, getLang, toast, useLang, type Lang } from "../../renderer-next";
import type { ActivityEntry, Project } from "../../shared/types";
import { setState, useStore } from "../store";
import { SPEECH_LANGUAGES } from "../../shared/stt";
import { fmtHuman } from "../ws/time";
import { am, bm, sm } from "../ws/brain.messages";
import { stepLabel, tr } from "../ws/brain-steps";
import { projectTitle } from "../../renderer-next/home/formats";
import "../ws/brain.css";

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

const PATCH_WORDS: Record<string, string> = { speed: "speed", volume: "volume", fadeIn: "fadeIn", fadeOut: "fadeOut", name: "name", style: "style", text: "text", content: "text" };

type Names = Map<string, string>;

const quote = (s: string, lang: Lang = getLang()) => (lang === "en" ? `“${s}”` : `«${s}»`);

function effectName(type: string): string {
  const k = `fx.${type}`;
  const s = tr(sm, k);
  return s === k ? type : s;
}

function namesOf(p: Project | null): { names: Names; effects: Map<string, { label: string; clip: string }> } {
  const names: Names = new Map();
  const effects = new Map<string, { label: string; clip: string }>();
  if (!p) return { names, effects };
  for (const m of p.media) names.set(m.id, quote(m.name));
  for (const t of p.tracks) {
    names.set(t.id, t.name);
    for (const c of t.clips) {
      names.set(c.id, quote(c.name));
      for (const e of c.effects) effects.set(e.id, { label: effectName(e.type), clip: quote(c.name) });
    }
  }
  for (const m of p.markers) names.set(m.id, am.t("marker", { name: m.label }));
  for (const s of p.storyboard?.shots || []) names.set(s.id, am.t("shotName", { name: s.title }));
  return { names, effects };
}

const fileOf = (s: string) => s.split(/[\\/]/).pop() || s;
const langName = (code: string) => SPEECH_LANGUAGES.find((l) => l.code === code)?.label || code;
/** «timeline.splitClip» → «timeline_split_clip» (the Brain's step labels). */
const toolOfMethod = (method: string) => method.replace(".", "_").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** «0:05.20» / «1:02:03.40» (engine summaries) → seconds. */
function engineSeconds(s: string | undefined): number | undefined {
  const m = s?.match(/^(?:(\d+):)?(\d+):(\d{2})\.(\d{2})$/);
  return m ? (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 100 : undefined;
}

/** «Без названия» / «Nomsiz» / «Untitled» (the engine's default project name, in the UI language). */
const untitledName = () => {
  const s = sm.t("name.untitled");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** A step label for an engine method, with what the summary told (the Brain's own words). */
function asStep(e: ActivityEntry, project: Project | null, input: Record<string, unknown>): string {
  return stepLabel({ id: e.id, name: `mcp__gargona__${toolOfMethod(e.method)}`, input: { ...(e.target || {}), ...input }, status: "done" }, "done", project);
}

/** An activity entry in a creator's words, resolved against the current project (for the Brain feed too). */
export function humanActivity(e: ActivityEntry, p: Project | null): string {
  const { names, effects } = namesOf(p);
  return describe(e, names, effects, p);
}

/** One log line in a creator's words, in the UI language. */
export function describe(e: ActivityEntry, names: Names, effects: Map<string, { label: string; clip: string }>, project: Project | null = null): string {
  const name = (id?: string, fallback = sm.t("name.clip")) => (id && names.get(id)) || fallback;
  const s = e.summary;
  let m: RegExpMatchArray | null;
  if (e.method === "export.finished") {
    if ((m = s.match(/^Export finished:\s*(.+)$/))) return am.t("exportDone", { name: fileOf(m[1]) });
    return /cancelled/.test(s) ? am.t("exportCancelled") : am.t("exportFailed");
  }
  if (!e.ok) {
    const msg = clean(s.replace(/^[\w.]+ failed:\s*/, ""), names, effects);
    return am.t("failed", { text: msg.length > 160 ? msg.slice(0, 157) + "…" : msg });
  }
  switch (e.method) {
    case "timeline.setClip": {
      const keys = [...new Set([...s.matchAll(/"(\w+)":/g)].map((x) => PATCH_WORDS[x[1]]).filter(Boolean))].map((k) => tr(sm, `prop.${k}`));
      return am.t("changed", { text: keys.length ? keys.join(", ") : sm.t("prop.settings"), name: name(e.target?.clipId) });
    }
    case "timeline.addEffect":
      if ((m = s.match(/^Added effect (\S+) to/))) return am.t("addedFx", { text: effectName(m[1]), name: name(e.target?.clipId) });
      break;
    case "timeline.setEffect":
    case "timeline.removeEffect": {
      const id = [...s.matchAll(ID_RE)][0]?.[0];
      const fx = id ? effects.get(id) : undefined;
      const key = e.method === "timeline.setEffect" ? "adjustedFx" : "removedFx";
      return am.t(key, { text: fx ? fx.label : sm.t("fx.any"), name: fx ? fx.clip : name(e.target?.clipId) });
    }
    case "media.transcribe":
      if ((m = s.match(/: (\d+) segments \((\w+)/))) return am.t("transcribed", { name: name(e.target?.mediaId, sm.t("name.file")), text: langName(m[2]) });
      break;
    case "project.settings":
      return am.t("settings");
    case "project.save":
      return am.t("saved", { name: fileOf(s.replace(/^Saved\s+/, "")) });
    case "project.open":
      return am.t("opened", { name: fileOf(s.replace(/^Opened\s+/, "")) });
    case "export.start":
      if ((m = s.match(/→\s*(.+?)\s*\(job/))) return am.t("exportStarted", { name: fileOf(m[1]) });
      break;
    case "export.cancel":
      return am.t("exportCancelled");
    case "motion.export":
      return am.t("motionExported", { name: fileOf(s.replace(/^Motion exported:\s*/, "")) });
    case "tools.ffmpeg":
      return /exit 0\b/.test(s) ? am.t("ffmpeg") : am.t("ffmpegFailed");
    case "storyboard.updateShot":
      if ((m = s.match(/^Shot "(.*)" → (\w+)$/))) return am.t("shot", { name: m[1] });
      break;
    // engine commands added in S4b: their summaries are English, the feed reads them like the Brain's steps
    case "timeline.removeRanges":
      return asStep(e, project, { removedSeconds: engineSeconds(s.match(/, ([\d:.]+) cut$/)?.[1]) });
    case "project.duplicate":
      return asStep(e, project, { name: projectTitle(s.match(/as "(.*)"$/)?.[1], untitledName()) });
    case "projects.create":
      return asStep(e, project, { name: projectTitle(s.match(/^Created project "(.*)"/)?.[1], untitledName()) });
    case "media.transcriptEdit":
      if ((m = s.match(/→ "(.*)"$/))) return asStep(e, project, { text: m[1] });
      return asStep(e, project, {});
    case "timeline.addClips":
      return asStep(e, project, {});
    case "media.import":
      // «Imported a.mp4, b.png»: the files by name, like the Brain's step
      if ((m = s.match(/^Imported (.+)$/))) return asStep(e, project, { paths: m[1].split(", ") });
      break;
  }
  // Every other edit reads like the Brain's steps («Разрезал talk.mp4»), never with ids. What the log
  // entry knows goes along: its time (or the summary's), and the clip the summary names when the entry
  // has no target (a deleted clip then reads «клип», never the tool's own name).
  const tool = toolOfMethod(e.method);
  if (tr(sm, tool) !== tool) {
    const input: Record<string, unknown> = { ...(e.target || {}) };
    if (!input.clipId && /clip/i.test(e.method)) {
      const id = s.match(ID_RE)?.[0];
      if (id) input.clipId = id;
    }
    const times = [...s.matchAll(/\b((?:\d+:)?\d+:\d{2}\.\d{2})\b/g)].map((x) => engineSeconds(x[1])).filter((x): x is number => x !== undefined);
    const at = e.time ?? times[0];
    if (at !== undefined) {
      if (input.time === undefined) input.time = at;
      if (input.start === undefined) input.start = at;
    }
    // a range («0:12.30–0:15.00»): its end too
    if (times.length >= 2 && input.end === undefined) input.end = times[1];
    return stepLabel({ id: e.id, name: `mcp__gargona__${tool}`, input, status: "done" }, "done", project);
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
    .replace(ID_RE, (id) => effects.get(id)?.label || names.get(id) || am.t("deleted"))
    .replace(/\b(\d+:)?\d+:\d{2}\.\d{2}\b/g, (t) => {
      const parts = t.split(":").map(Number);
      const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      return fmtHuman(sec);
    });
}

export default function ActivityPopover() {
  const activity = useStore((s) => s.activity);
  const project = useStore((s) => s.project);
  const lang = useLang();
  const [filter, setFilter] = useState<"all" | "claude" | "ui">("all");
  const [details, setDetails] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { names, effects } = useMemo(() => namesOf(project), [project, lang]);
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
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: am.t("copied"), tone: "ok" });
    } catch {
      toast({ text: bm.t("step.copyFail"), tone: "error" });
    }
  };
  const close = () => setState({ showActivity: false });

  return (
    <div className="activity-pop gb-actpop" role="dialog" aria-label={am.t("title")}>
      <div className="gb-actpop-head">
        <span className="gb-actpop-title">{am.t("title")}</span>
        <span className="gb-actpop-spacer" />
        <IconButton icon="copy" size="s" label={am.t("copy")} onClick={() => void copy()} />
        <IconButton icon="close" size="s" label={am.t("close")} onClick={close} />
      </div>
      <div className="gb-actpop-bar">
        <Segmented<"all" | "claude" | "ui">
          label={am.t("filter")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: am.t("all") },
            { value: "claude", label: am.t("claude") },
            { value: "ui", label: am.t("you") },
          ]}
        />
        <span className="gb-actpop-spacer" />
        <Button size="s" variant="ghost" icon="list" aria-pressed={details} className="gb-actpop-details" title={am.t("detailsHint")} onClick={() => setDetails(!details)}>
          {am.t("details")}
        </Button>
      </div>
      <div className="activity gb-actpop-list" ref={listRef}>
        {rows.map((e) => (
          <div key={e.id} className="act gb-act" data-source={e.source} data-ok={e.ok || undefined} title={details ? `${e.method}\n${e.summary}` : undefined}>
            <span className="gb-act-dot" aria-hidden="true" />
            <span className="when gb-act-when">{new Date(e.at).toLocaleTimeString(lang === "en" ? "en-GB" : "ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span className="what gb-act-what">{details ? e.summary : describe(e, names, effects, project)}</span>
          </div>
        ))}
        {!rows.length && <p className="gb-act-empty">{am.t("empty")}</p>}
      </div>
    </div>
  );
}
