// The Board (DESIGN §5.7): where the creator and Claude agree on what the video is. The brief, the
// shots (with the media that fulfils each one), references with the research head's cards (Style
// Dossier, findings, ideas — S6) and review notes pinned on frames.
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type { MediaAnalysis, MediaItem, Project, Reference, ReviewNote, Shot, ShotKind } from "../../shared/types";
import { Button, Chip, EmptyState, Icon, IconButton, MenuButton, Segmented, Select, TextArea, TextField, Tooltip, toast as gToast, useLang, type IconName, type Lang, type MenuEntry } from "../../renderer-next";
import { useBrain } from "../brain";
import { assetMediaUrl, draftToBrain, findClip, getState, rpc, seek, setPlaying, setState, useStore } from "../store";
import { fmtHuman } from "../ws/time";
import { DossierCard, ROLES, ReferenceCard, refName, roleLabel, studyPrompt, useLooseDossiers, type Role } from "../ws/research-cards";
import { VoSection, askClaudeNow, dur, useLocal, useWidth } from "../ws/voices-shared";
import { vm, type VoicesT } from "../ws/voices.messages";
import "../ws/voices.css";

const KINDS: ShotKind[] = ["footage", "image", "video", "motion", "3d", "voice", "music", "sfx", "text"];
const KIND_ICON: Record<ShotKind, IconName> = { footage: "film", image: "image", video: "headVideo", motion: "headMotion", "3d": "cube", voice: "mic", music: "music", sfx: "headSounds", text: "type" };
const AUDIO = new Set<ShotKind>(["voice", "music", "sfx"]);
/** Values Claude reads (storyboard.format); labels are translated. */
const FORMATS: { value: string; key: "fmt.916" | "fmt.169" | "fmt.11" | "fmt.45" }[] = [
  { value: "9:16 Reels / TikTok / Shorts", key: "fmt.916" },
  { value: "16:9 YouTube", key: "fmt.169" },
  { value: "1:1 Feed", key: "fmt.11" },
  { value: "4:5 Ad", key: "fmt.45" },
];
const BUILTIN_HEADS = new Set(["edit", "motion", "ears", "eyes"]);
/** Names of heads Claude may plan with before they are connected (never show a raw id). */
const KNOWN_HEADS: Record<string, string> = { "gpt-image": "GPT Image", image: "GPT Image", elevenlabs: "ElevenLabs", higgsfield: "Higgsfield", tripo: "Tripo 3D", blender: "Blender", "fl-studio": "FL Studio", comfyui: "ComfyUI", kling: "Kling", runway: "Runway", suno: "Suno" };
const prettyHead = (id: string) => KNOWN_HEADS[id.toLowerCase()] || id.replace(/^mcp__/, "").replace(/[-_]+/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());
const SHOT_MIME = "application/x-gargona-shot";

/** A still for the shot: the media thumbnail, a frame from the middle of the filmstrip (motion), the picture itself. */
function shotThumb(media: MediaItem | undefined, a: MediaAnalysis | undefined): string | null {
  if (!media) return null;
  if (a?.thumbnail) return window.gargona.mediaUrl(a.thumbnail);
  const s = a?.filmstrip;
  if (s && s.count) {
    const i = Math.max(0, Math.min(s.count - 1, Math.floor(s.count / 2)));
    return window.gargona.mediaUrl(`${s.dir}/${String(i + 1).padStart(4, "0")}.${s.ext}`);
  }
  return media.kind === "image" ? assetMediaUrl(media) : null;
}
const MEDIA_MIME = "application/x-gargona-media";
/** A card of the motion template gallery (Create layout); it also carries a fake media id. */
const TEMPLATE_MIME = "application/x-gargona-template";

/** Seconds typed by a person ("2,5", "3 s") → number, or null. */
export function parseSeconds(text: string): number | null {
  const t = text.trim().replace(/\s*(s|sec|с|сек)\.?$/i, "").replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return isFinite(n) && n > 0 ? n : null;
}

const showNum = (lang: Lang, v: number) => (lang === "en" ? String(v) : String(v).replace(".", ","));

/**
 * Shot length field: typing never commits; Enter or leaving the field does, Esc reverts (audit CB-24).
 * Only typed text is committed: until the person types, the field follows the shot (a length Claude
 * sets meanwhile is shown and kept, not overwritten when the field loses focus).
 */
function DurationField({ value, onCommit, label, unit }: { value: number; onCommit: (v: number) => void; label: string; unit: string }) {
  const lang = useLang();
  const [text, setText] = useState(showNum(lang, value));
  /** Typed since the last commit or revert. */
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) setText(showNum(lang, value));
  }, [value, lang]);
  /** Commits typed text (Enter, leaving the field); untouched text is left as it is. */
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    const n = parseSeconds(text);
    if (n === null) return setText(showNum(lang, value));
    const c = Math.min(3600, Math.max(0.1, Math.round(n * 100) / 100));
    setText(showNum(lang, c));
    if (c !== value) onCommit(c);
  };
  return (
    <label className="vo-dur" title={label}>
      <input
        className="shot-dur"
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={label}
        size={Math.max(1, text.length)}
        onChange={(e) => {
          dirty.current = true;
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit();
            (e.target as HTMLElement).blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            dirty.current = false;
            setText(showNum(lang, value));
            (e.target as HTMLElement).blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            const base = (dirty.current ? parseSeconds(text) : null) ?? value;
            const n = Math.min(3600, Math.max(0.5, base + (e.key === "ArrowUp" ? 0.5 : -0.5)));
            dirty.current = false; // committed right away
            setText(showNum(lang, n));
            onCommit(n);
          }
        }}
      />
      <span className="vo-dur-unit" aria-hidden="true">
        {unit}
      </span>
    </label>
  );
}

/** Title field: commits on Enter or blur, Esc reverts; follows Claude's renames until typed into. */
function TitleField({ value, onCommit, label }: { value: string; onCommit: (v: string) => void; label: string }) {
  // (title attribute: the whole title on hover when the island is narrow)
  const [text, setText] = useState(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) setText(value);
  }, [value]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    const v = text.trim();
    if (v && v !== value) onCommit(v);
    else setText(value);
  };
  return (
    <input
      className="vo-shot-title"
      value={text}
      title={text}
      aria-label={label}
      spellCheck={false}
      onChange={(e) => {
        dirty.current = true;
        setText(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          dirty.current = false;
          setText(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

const STATUS_TONE: Record<Shot["status"], string> = { planned: "plan", generating: "agent", ready: "ready", placed: "placed", approved: "ok", rejected: "off" };

function statusLabel(t: VoicesT, s: Shot["status"]): string {
  return t(`shot.${s}`);
}

// ───────────────────────────── shot card ─────────────────────────────

interface ShotCardProps {
  shot: Shot;
  index: number;
  count: number;
  view: "grid" | "strip";
  working: boolean;
  dropSide: "before" | "after" | null;
  onDragOverShot: (id: string, side: "before" | "after" | null) => void;
  onMove: (shot: Shot, to: number) => void;
}

function ShotCard({ shot, index, count, view, working, dropSide, onDragOverShot, onMove }: ShotCardProps) {
  const t = vm.useT();
  const lang = useLang();
  const media = useStore((s) => (shot.mediaId ? s.project?.media.find((m) => m.id === shot.mediaId) : undefined));
  const analysis = useStore((s) => (shot.mediaId ? s.analysis[shot.mediaId] : undefined));
  const selectedMedia = useStore((s) => s.selectedMedia);
  const storeHead = useStore((s) => (shot.head ? s.heads.find((h) => h.id === shot.head)?.label : undefined));
  const headLabel = shot.head ? (BUILTIN_HEADS.has(shot.head) ? t(`head.name.${shot.head as "edit"}`) : storeHead || prettyHead(shot.head)) : undefined;
  const [mediaOver, setMediaOver] = useState(false);
  const update = (patch: Partial<Shot>) => rpc("storyboard.updateShot", { shotId: shot.id, ...patch }, {});
  const src = shotThumb(media, analysis);
  const askClaude = () =>
    draftToBrain(
      t("p.shot", {
        n: index + 1,
        title: shot.title,
        kind: t(`kind.${shot.kind}`),
        d: showNum(lang, shot.duration),
        head: shot.head ? t("p.shotHead", { head: headLabel || shot.head }) : "",
        desc: shot.description || shot.prompt || "",
      }),
    );
  const fill = async (mediaId: string, name?: string, patch: Partial<Shot> = {}) => {
    await update({ mediaId, status: "ready", ...patch });
    gToast({ text: t("shot.filled", { n: index + 1, name: name || getState().project?.media.find((m) => m.id === mediaId)?.name || "" }), tone: "ok" });
  };
  const approved = shot.status === "approved";
  const kindItems: MenuEntry[] = KINDS.map((k) => ({ id: k, label: t(`kind.${k}`), icon: KIND_ICON[k], checked: shot.kind === k, onSelect: () => void update({ kind: k }) }));
  const more: MenuEntry[] = [
    { id: "make", label: t("shot.make"), icon: "coil", agent: true, onSelect: askClaude },
    ...(selectedMedia && selectedMedia !== shot.mediaId ? [{ id: "use", label: t("shot.useMedia"), icon: "link" as const, onSelect: () => void fill(selectedMedia) }] : []),
    { type: "separator", id: "s0" },
    { id: "earlier", label: t("shot.earlier"), icon: view === "grid" ? "arrowLeft" : "arrowUp", kbd: view === "grid" ? "Alt+Left" : "Alt+Up", disabled: index === 0, onSelect: () => onMove(shot, index - 1) },
    { id: "later", label: t("shot.later"), icon: view === "grid" ? "arrowRight" : "arrowDown", kbd: view === "grid" ? "Alt+Right" : "Alt+Down", disabled: index === count - 1, onSelect: () => onMove(shot, index + 1) },
    { type: "separator", id: "s1" },
    shot.status === "rejected"
      ? { id: "restore", label: t("shot.restore"), icon: "undo", onSelect: () => void update({ status: shot.mediaId ? "ready" : "planned" }) }
      : { id: "skip", label: t("shot.skip"), icon: "eyeOff", onSelect: () => void update({ status: "rejected" }) },
    { type: "separator", id: "s2" },
    { id: "delete", label: t("shot.delete"), icon: "trash", danger: true, onSelect: () => void rpc("storyboard.removeShot", { shotIds: [shot.id] }) },
  ];
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || !e.altKey) return;
    const back = view === "grid" ? "ArrowLeft" : "ArrowUp";
    const fwd = view === "grid" ? "ArrowRight" : "ArrowDown";
    if (e.key === back && index > 0) {
      e.preventDefault();
      onMove(shot, index - 1);
    } else if (e.key === fwd && index < count - 1) {
      e.preventDefault();
      onMove(shot, index + 1);
    }
  };
  const onDragOver = (e: DragEvent<HTMLElement>) => {
    const types = e.dataTransfer.types;
    if (types.includes(SHOT_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const r = e.currentTarget.getBoundingClientRect();
      const side = view === "grid" ? (e.clientX < r.left + r.width / 2 ? "before" : "after") : e.clientY < r.top + r.height / 2 ? "before" : "after";
      onDragOverShot(shot.id, side);
    } else if (types.includes(TEMPLATE_MIME) || types.includes(MEDIA_MIME) || types.includes("Files")) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setMediaOver(true);
    }
  };
  const onDrop = async (e: DragEvent<HTMLElement>) => {
    setMediaOver(false);
    const moved = e.dataTransfer.getData(SHOT_MIME);
    if (moved) {
      e.preventDefault();
      onDragOverShot("", null);
      if (moved === shot.id) return;
      const list = getState().project?.storyboard?.shots || [];
      const from = list.findIndex((s) => s.id === moved);
      const target = list.findIndex((s) => s.id === shot.id);
      if (from < 0 || target < 0) return;
      const rest = target > from ? target - 1 : target;
      const r = e.currentTarget.getBoundingClientRect();
      const after = view === "grid" ? e.clientX >= r.left + r.width / 2 : e.clientY >= r.top + r.height / 2;
      const src = list[from];
      onMove(src, rest + (after ? 1 : 0));
      return;
    }
    // A template from the gallery becomes a motion graphic of its own and fills the shot.
    const template = e.dataTransfer.getData(TEMPLATE_MIME);
    if (template) {
      e.preventDefault();
      e.stopPropagation();
      if (template === "captions") return; // captions are made for the whole timeline, not a shot
      const name = e.dataTransfer.getData("text/plain").trim();
      const made = await rpc<{ media?: { id: string; name: string } }>("motion.fromTemplate", { template, preview: false, ...(name ? { name } : {}) });
      if (made?.media) await fill(made.media.id, made.media.name, shot.kind === "motion" ? {} : { kind: "motion" });
      return;
    }
    const mediaId = e.dataTransfer.getData(MEDIA_MIME);
    if (mediaId) {
      e.preventDefault();
      e.stopPropagation();
      // Only media of this project: anything else riding on this type is not a shot's media.
      if (!getState().project?.media.some((m) => m.id === mediaId)) return;
      return fill(mediaId);
    }
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.gargona.pathForFile(f))
      .filter(Boolean);
    if (paths.length) {
      e.preventDefault();
      e.stopPropagation();
      const items = await rpc<{ id: string; name: string }[]>("media.import", { paths: [paths[0]] });
      if (items?.[0]) fill(items[0].id, items[0].name);
    }
  };
  const status = (
    <button
      type="button"
      className="vo-status"
      data-tone={STATUS_TONE[shot.status]}
      aria-pressed={approved}
      aria-label={`${statusLabel(t, shot.status)} · ${approved ? t("shot.unapprove") : t("shot.approve")}`}
      title={approved ? t("shot.unapprove") : t("shot.approve")}
      onClick={() => update({ status: approved ? (shot.mediaId ? "ready" : "planned") : "approved" })}
    >
      {shot.status === "placed" ? <Icon name="check" size={12} /> : shot.status === "generating" ? <i className="vo-status-hatch" aria-hidden="true" /> : <i className="vo-status-dot" aria-hidden="true" />}
      {statusLabel(t, shot.status)}
    </button>
  );
  return (
    <article
      className="vo-shot"
      data-shot-id={shot.id}
      data-view={view}
      data-status={shot.status}
      data-working={working || undefined}
      data-drop={dropSide || undefined}
      data-presence-ring=""
      tabIndex={0}
      aria-label={`${t("board.shot")} ${index + 1}: ${shot.title} · ${statusLabel(t, shot.status)}${working ? ` · ${t("shot.working")}` : ""}`}
      aria-roledescription={t("board.shot")}
      onKeyDown={onKey}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setMediaOver(false);
        }
      }}
      onDrop={onDrop}
    >
      <Tooltip label={t("shot.dragHint")} side="top" delay={900}>
        <div
          className="vo-shot-thumb"
          draggable
          data-over={mediaOver || undefined}
          onDragStart={(e) => {
            e.dataTransfer.setData(SHOT_MIME, shot.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => onDragOverShot("", null)}
        >
          {src ? (
            <img src={src} alt="" draggable={false} />
          ) : (
            <span className="vo-shot-empty" data-has-media={media ? "" : undefined}>
              <Icon name={KIND_ICON[shot.kind]} size={view === "grid" ? 20 : 18} />
              <span>{media ? media.name : t("shot.noMedia")}</span>
            </span>
          )}
          {shot.status === "generating" && <i className="vo-shot-hatch" aria-hidden="true" />}
          <span className="vo-shot-n on-footage" aria-hidden="true">
            {index + 1}
          </span>
          {mediaOver && (
            <span className="vo-shot-drop on-footage">
              <Icon name="download" size={16} />
              {t("shot.drop")}
            </span>
          )}
        </div>
      </Tooltip>
      <div className="vo-shot-body">
        <TitleField value={shot.title} label={t("shot.titleLabel")} onCommit={(title) => void update({ title })} />
        <div className="vo-shot-meta">
          <DurationField value={shot.duration} label={t("shot.lenLabel")} unit={t("unit.s")} onCommit={(duration) => void update({ duration })} />
          {status}
        </div>
        <div className="vo-shot-line">
          <MenuButton items={kindItems} label={t("shot.kindLabel")}>
            <button type="button" className="vo-kind" title={`${t("shot.kindLabel")}: ${t(`kind.${shot.kind}`)}`} aria-label={`${t("shot.kindLabel")}: ${t(`kind.${shot.kind}`)}`}>
              <Icon name={KIND_ICON[shot.kind]} size={14} />
              <span>{t(`kind.${shot.kind}`)}</span>
            </button>
          </MenuButton>
          {/* A built-in head is already said by the kind («Моушн»); connected heads are named. */}
          {shot.head && !BUILTIN_HEADS.has(shot.head) && headLabel && (
            <span className="vo-shot-head" title={t("shot.via", { head: headLabel })}>
              {t("shot.via", { head: headLabel })}
            </span>
          )}
        </div>
        {(shot.description || shot.prompt) && <p className="vo-shot-desc">{shot.description || shot.prompt}</p>}
      </div>
      <div className="vo-shot-actions">
        {!shot.mediaId && shot.status !== "generating" && shot.status !== "rejected" && <IconButton icon="coil" size="s" tone="agent" label={t("shot.make")} onClick={askClaude} />}
        {selectedMedia && selectedMedia !== shot.mediaId && <IconButton icon="link" size="s" label={t("shot.useMedia")} onClick={() => void fill(selectedMedia)} />}
        <MenuButton items={more} label={t("common.more")} align="end">
          <IconButton icon="more" size="s" label={t("common.more")} tooltip={false} />
        </MenuButton>
      </div>
      {working && <i className="vo-shot-agentbar" aria-hidden="true" />}
    </article>
  );
}

// ───────────────────────────── sections ─────────────────────────────

function BriefSection({ compact }: { compact: boolean }) {
  const t = vm.useT();
  const board = useStore((s) => s.project?.storyboard);
  const brief = board?.brief || "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(brief);
  useEffect(() => {
    if (!editing) setDraft(brief);
  }, [brief, editing]);
  const save = (text = draft) => {
    setEditing(false);
    if (text !== brief) void rpc("storyboard.set", { brief: text, format: board?.format });
  };
  const plan = () => {
    const text = (editing ? draft : brief).trim();
    if (!text) {
      gToast({ text: t("board.brief.needed"), tone: "warn" });
      setEditing(true);
      return;
    }
    if (editing) save();
    draftToBrain(t("p.plan", { brief: text, format: board?.format ? t("p.format", { f: board.format }) : "" }));
  };
  const known = FORMATS.some((f) => f.value === board?.format);
  const formatOptions = [
    ...(board?.format && !known ? [{ value: board.format, label: board.format }] : []),
    ...FORMATS.map((f) => ({ value: f.value, label: t(f.key) })),
    { value: "", label: t("board.format.none") },
  ];
  return (
    <VoSection
      id="vo-brief"
      className="vo-brief"
      title={t("board.brief")}
      actions={
        <>
          <span className="vo-format">
            {/* "" clears the format: storyboard.set keeps the old one only for undefined (audit CB-24). */}
            <Select size="s" label={t("board.format")} placeholder={t("board.format.pick")} value={board?.format ?? null} options={formatOptions} onChange={(v) => void rpc("storyboard.set", { brief: editing ? draft : brief, format: v })} />
          </span>
          {!editing && (compact ? <IconButton icon="edit" size="s" label={t("board.brief.edit")} onClick={() => setEditing(true)} /> : <Button size="s" variant="ghost" icon="edit" onClick={() => setEditing(true)}>{t("board.brief.edit")}</Button>)}
        </>
      }
    >
      {editing ? (
        <div className="vo-brief-edit">
          <TextArea
            className="vo-brief-input"
            value={draft}
            autoFocus
            placeholder={t("board.brief.ph")}
            aria-label={t("board.brief")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => {
              // A click on the brief's own buttons (save, plan) handles the value itself.
              if ((e.relatedTarget as HTMLElement | null)?.closest?.(".vo-brief-edit")) return;
              save();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                save();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDraft(brief);
                setEditing(false);
              }
            }}
          />
          <div className="vo-brief-foot">
            <span className="vo-hint">{t("board.brief.keys")}</span>
            <span className="vo-spacer" />
            <Button size="s" variant="ghost" onClick={() => save()}>
              {t("board.brief.save")}
            </Button>
            <Button size="s" icon="coil" className="vo-ask" onClick={plan}>
              {t("board.plan")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div
            className="vo-brief-text"
            role="button"
            tabIndex={0}
            data-empty={brief ? undefined : ""}
            aria-label={`${t("board.brief")}: ${brief || t("board.brief.empty")} · ${t("board.brief.edit")}`}
            onClick={() => setEditing(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setEditing(true);
              }
            }}
            data-line=""
          >
            {brief || t("board.brief.empty")}
          </div>
          <div className="vo-brief-foot">
            <span className="vo-spacer" />
            <Button size="s" icon="coil" className="vo-ask" onClick={plan}>
              {t("board.plan")}
            </Button>
          </div>
        </>
      )}
    </VoSection>
  );
}

function ShotsSection({ width }: { width: number }) {
  const t = vm.useT();
  const lang = useLang();
  const shots = useStore((s) => s.project?.storyboard?.shots) || [];
  const tools = useBrain((s) => s.runningTools);
  const [viewPref, setViewPref] = useLocal<"grid" | "strip">("gargona.board.view", null);
  const view: "grid" | "strip" = viewPref ?? (width >= 520 ? "grid" : "strip");
  const compact = width > 0 && width < 380;
  const [drop, setDrop] = useState<{ id: string; side: "before" | "after" } | null>(null);
  const total = useMemo(() => shots.filter((s) => s.status !== "rejected" && !AUDIO.has(s.kind)).reduce((a, s) => a + s.duration, 0), [shots]);
  // the length already sits in the section head («Кадры · 5 · 0:18»): the foot says what is still missing
  const notReady = useMemo(() => shots.filter((s) => s.status === "planned" || s.status === "generating").length, [shots]);
  const working = useMemo(() => {
    const ids = new Set<string>();
    for (const tl of tools) if (tl.input && typeof tl.input.shotId === "string") ids.add(tl.input.shotId);
    for (const s of shots) if (s.status === "generating") ids.add(s.id);
    return ids;
  }, [tools, shots]);

  const move = async (shot: Shot, to: number) => {
    const list = getState().project?.storyboard?.shots || [];
    const from = list.findIndex((s) => s.id === shot.id);
    const target = Math.max(0, Math.min(list.length - 1, to));
    if (from < 0 || target === from) return;
    await rpc("storyboard.moveShot", { shotId: shot.id, index: target });
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.vo-shot[data-shot-id="${CSS.escape(shot.id)}"]`)?.focus({ preventScroll: false }));
  };
  const assemble = async () => {
    const r = await rpc<{ placed: string[]; missing: string[]; duration?: number; warnings?: string[] }>("storyboard.assemble", {});
    if (!r) return null;
    gToast({ text: `${t("board.assembled", { n: r.placed.length })}${r.missing.length ? ` · ${t("board.missing", { list: r.missing.join(", ") })}` : ""}`, tone: r.missing.length ? "warn" : "ok" });
    // The engine's warnings are written for Claude (English): say the same in the creator's words.
    if (r.warnings?.length && typeof r.duration === "number") {
      const end = r.duration;
      const now = (await rpc<Project>("project.get", {}, { silent: true })) || getState().project;
      for (const s of now?.storyboard?.shots || []) {
        if (!s.clipId || !AUDIO.has(s.kind) || s.kind === "music") continue;
        const c = findClip(now, s.clipId)?.clip;
        if (c && c.start + c.duration > end + 0.05) gToast({ text: t("board.audioPast", { kind: t(`kind.${s.kind}`), title: s.title, d: dur(lang, c.start + c.duration - end, t("unit.s")) }), tone: "warn" });
      }
    }
    return r;
  };
  const animatic = async () => {
    const p = getState().project;
    const list = p?.storyboard?.shots || [];
    if (!list.some((s) => s.status !== "rejected" && (s.mediaId || s.kind === "text"))) {
      gToast({ text: t("board.animatic.empty"), tone: "warn" });
      return;
    }
    const onTimeline = new Set((p?.tracks || []).flatMap((tr) => tr.clips.map((c) => c.id)));
    const stale = list.some((s) => s.status !== "rejected" && (s.mediaId || s.kind === "text") && (!s.clipId || !onTimeline.has(s.clipId)));
    if (stale && !(await assemble())) return;
    const now = getState().project;
    const first = (now?.storyboard?.shots || []).filter((s) => s.status !== "rejected" && s.clipId && !AUDIO.has(s.kind)).map((s) => findClip(now, s.clipId!)?.clip.start ?? Infinity);
    seek(first.length ? Math.max(0, Math.min(...first)) : 0);
    setPlaying(true);
  };
  const addShot = () => rpc("storyboard.addShot", { title: t("board.shot.new", { n: shots.length + 1 }), kind: "footage", duration: 3 });
  const meta = shots.length ? `${shots.length} · ${fmtHuman(total, { tenths: Math.abs(total - Math.round(total)) > 0.05 })}` : undefined;

  return (
    <VoSection
      id="vo-shots"
      className="vo-shots-sec"
      title={t("board.shots")}
      meta={meta}
      actions={
        <>
          <Segmented
            label={t("board.view")}
            value={view}
            onChange={(v) => setViewPref(v)}
            options={[
              { value: "strip", icon: "list", title: t("board.view.strip") },
              { value: "grid", icon: "grid", title: t("board.view.grid") },
            ]}
          />
          <Tooltip label={t("board.animatic.tip")}>
            <Button size="s" icon="play" disabled={!shots.length} onClick={() => void animatic()}>
              {t("board.animatic")}
            </Button>
          </Tooltip>
          {!(compact && shots.length) && <IconButton icon="plus" size="s" label={t("board.addShot")} onClick={() => void addShot()} />}
        </>
      }
    >
      {!shots.length ? (
        <EmptyState
          className="vo-empty"
          icon="storyboard"
          title={t("board.shots.emptyTitle")}
          text={t("board.shots.emptyText")}
          actions={
            <Button size="s" icon="plus" onClick={() => void addShot()}>
              {t("board.shot")}
            </Button>
          }
        />
      ) : (
        <>
          <div className="vo-shots" data-view={view} role="list" aria-label={t("board.shots")} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
            {shots.map((s, i) => (
              <div role="listitem" key={s.id} className="vo-shot-cell">
                <ShotCard
                  shot={s}
                  index={i}
                  count={shots.length}
                  view={view}
                  working={working.has(s.id)}
                  dropSide={drop?.id === s.id ? drop.side : null}
                  onDragOverShot={(id, side) => setDrop((d) => (id && side ? (d?.id === id && d.side === side ? d : { id, side }) : d ? null : d))}
                  onMove={(shot, to) => void move(shot, to)}
                />
              </div>
            ))}
          </div>
          <div className="vo-shots-foot">
            {notReady > 0 && <span className="vo-hint">{t("board.notReady", { n: notReady })}</span>}
            <span className="vo-spacer" />
            {compact && <IconButton icon="plus" size="s" label={t("board.addShot")} onClick={() => void addShot()} />}
            <Button size="s" icon="storyboard" onClick={() => void assemble()}>
              {t("board.assemble")}
            </Button>
          </div>
        </>
      )}
    </VoSection>
  );
}

function RefsSection({ compact }: { compact: boolean }) {
  const t = vm.useT();
  const refs = useStore((s) => s.project?.references) || [];
  const loose = useLooseDossiers();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [filter, setFilter] = useState<Set<string>>(new Set());
  const present = useMemo(() => {
    const seen = new Set<string>();
    for (const r of refs) if (r.role) seen.add(r.role);
    if (loose.length) seen.add("style-dna");
    return [...ROLES.filter((x) => seen.has(x)), ...[...seen].filter((x) => !(ROLES as readonly string[]).includes(x))];
  }, [refs, loose]);
  // A filter for a role that no reference has any more is dropped.
  useEffect(() => {
    if ([...filter].some((f) => !present.includes(f))) setFilter(new Set([...filter].filter((f) => present.includes(f))));
  }, [present]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = filter.size ? refs.filter((r) => r.role && filter.has(r.role)) : refs;
  const showLoose = !filter.size || filter.has("style-dna");

  const addItems = async (items: { path?: string; url?: string; text?: string }[]) => {
    if (!items.length) return;
    const added = await rpc<Reference[]>("refs.add", { items });
    for (const r of added || []) {
      const prompt = r.url ? studyPrompt(t, r.url) : null;
      if (prompt) void askClaudeNow(prompt, t("ref.studying", { name: refName(r) }));
    }
  };
  const submit = async () => {
    const v = text.trim();
    if (!v) return;
    setText("");
    setAdding(false);
    await addItems([/^https?:\/\//i.test(v) ? { url: v } : { text: v }]);
  };
  const pickFile = async () => {
    const files = await window.gargona.dialog.openMedia();
    if (files.length) await addItems(files.map((p) => ({ path: p })));
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.types.includes(TEMPLATE_MIME)) return;
    const mediaId = e.dataTransfer.getData(MEDIA_MIME);
    if (mediaId) {
      const fromBin = getState().project?.media.find((m) => m.id === mediaId);
      if (fromBin) void addItems([{ path: fromBin.path }]);
      return;
    }
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.gargona.pathForFile(f))
      .filter(Boolean);
    const link = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    const items = paths.length ? paths.map((p) => ({ path: p })) : link ? [/^https?:/i.test(link.trim()) ? { url: link.trim() } : { text: link.trim() }] : [];
    await addItems(items);
  };
  const toggle = (role: string) => {
    const next = new Set(filter);
    if (next.has(role)) next.delete(role);
    else next.add(role);
    setFilter(next);
  };

  return (
    <VoSection
      id="vo-refs"
      className="vo-refs-sec"
      data-over={over || undefined}
      title={t("board.refs")}
      meta={refs.length + loose.length || undefined}
      onDragOver={(e: DragEvent) => {
        if (e.dataTransfer.types.includes(SHOT_MIME) || e.dataTransfer.types.includes(TEMPLATE_MIME)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e: DragEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={onDrop}
      actions={
        !adding &&
        (compact ? (
          <IconButton icon="plus" size="s" label={t("refs.add")} onClick={() => setAdding(true)} />
        ) : (
          <Button size="s" variant="ghost" icon="plus" onClick={() => setAdding(true)}>
            {t("refs.add")}
          </Button>
        ))
      }
    >
      {adding && (
        <form
          className="vo-ref-add"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <TextField
            icon="link"
            size="s"
            autoFocus
            value={text}
            placeholder={t("refs.input")}
            aria-label={t("refs.add")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setAdding(false);
                setText("");
              }
            }}
          />
          <div className="vo-ref-add-row">
            <Button size="s" variant="ghost" icon="file" onClick={() => void pickFile()}>
              {t("refs.file")}
            </Button>
            <span className="vo-spacer" />
            <Button size="s" variant="ghost" onClick={() => (setAdding(false), setText(""))}>
              {t("common.cancel")}
            </Button>
            <Button size="s" type="submit" disabled={!text.trim()}>
              {t("common.add")}
            </Button>
          </div>
        </form>
      )}
      {present.length > 1 && (
        <div className="vo-filters" role="group" aria-label={t("refs.filters")}>
          <Chip kind="filter" pressed={!filter.size} onClick={() => setFilter(new Set())}>
            {t("refs.all")}
          </Chip>
          {present.map((role) => (
            <Chip key={role} kind="filter" pressed={filter.has(role)} onClick={() => toggle(role)}>
              {roleLabel(t, role as Role)}
            </Chip>
          ))}
        </div>
      )}
      {over && (
        <div className="vo-dropzone" data-active="">
          <Icon name="download" size={16} />
          {t("refs.drop")}
        </div>
      )}
      {!refs.length && !loose.length && !over && !adding && (
        <button type="button" className="vo-dropzone" onClick={() => setAdding(true)}>
          <Icon name="references" size={16} />
          {t("refs.empty")}
        </button>
      )}
      {(shown.length > 0 || (showLoose && loose.length > 0)) && (
        <div className="vo-refs">
          {showLoose && loose.map((d) => <DossierCard key={d.id} path={d.path} version={d.updatedAt} fallbackTitle={d.source.replace(/^[a-z]+:/, "@")} />)}
          {shown.map((r) => (
            <ReferenceCard key={r.id} r={r} />
          ))}
        </div>
      )}
      {filter.size > 0 && !shown.length && !(showLoose && loose.length) && <p className="vo-hint vo-pad">{t("refs.none")}</p>}
    </VoSection>
  );
}

function NoteRow({ n }: { n: ReviewNote }) {
  const t = vm.useT();
  const when = fmtHuman(n.time);
  const open = () => {
    seek(n.time);
    setPlaying(false);
    // The viewer shows open notes near the playhead; this asks it to bring this one forward.
    window.dispatchEvent(new CustomEvent("gargona:note-focus", { detail: { noteId: n.id } }));
  };
  return (
    <div className="vo-note" data-note-id={n.id} data-status={n.status} data-author={n.author}>
      <button type="button" className="vo-note-main" onClick={open} aria-label={t("notes.go", { t: when })}>
        <span className="vo-note-time g-tc">{when}</span>
        <span className="vo-note-body" data-line="">
          <span className="vo-note-who">
            <Icon name={n.author === "claude" ? "coil" : "notePin"} size={12} />
            {n.author === "claude" ? "Claude" : t("notes.you")}
            {n.region && <span className="vo-note-area"> · {t("notes.area")}</span>}
          </span>
          <span className="vo-note-text">{n.text}</span>
          {n.reply && (
            <span className="vo-note-reply">
              <Icon name="coil" size={12} />
              {n.reply}
            </span>
          )}
        </span>
      </button>
      <span className="vo-note-actions">
        <IconButton icon={n.status === "open" ? "check" : "undo"} size="s" label={n.status === "open" ? t("notes.resolve") : t("notes.reopen")} onClick={() => void rpc("notes.resolve", { noteId: n.id, reopen: n.status === "resolved" })} />
        <IconButton icon="trash" size="s" label={t("notes.delete")} onClick={() => void rpc("notes.remove", { noteId: n.id })} />
      </span>
    </div>
  );
}

function NotesSection({ compact }: { compact: boolean }) {
  const t = vm.useT();
  const notes = useStore((s) => s.project?.notes);
  const [showResolved, setShowResolved] = useState(false);
  const open = (notes || []).filter((n) => n.status === "open").sort((a, b) => a.time - b.time);
  const resolved = (notes || []).filter((n) => n.status === "resolved").sort((a, b) => a.time - b.time);
  return (
    <VoSection
      id="vo-notes"
      className="vo-notes-sec"
      title={t("board.notes")}
      meta={open.length ? t("notes.open", { n: open.length }) : undefined}
      actions={
        <>
          {compact ? (
            <IconButton icon="notePin" size="s" label={t("notes.pin")} onClick={() => setState({ noteMode: true, playing: false })} />
          ) : (
            <Button size="s" variant="ghost" icon="notePin" onClick={() => setState({ noteMode: true, playing: false })}>
              {t("notes.pin")}
            </Button>
          )}
          {open.length > 0 &&
            (compact ? (
              <IconButton icon="coil" size="s" tone="agent" label={t("notes.fix")} onClick={() => draftToBrain(t("p.notes"))} />
            ) : (
              <Button size="s" variant="ghost" icon="coil" className="vo-ask" onClick={() => draftToBrain(t("p.notes"))}>
                {t("notes.fix")}
              </Button>
            ))}
        </>
      }
    >
      {!open.length && !resolved.length && <p className="vo-hint vo-pad">{t("notes.empty")}</p>}
      {open.length > 0 && (
        <div className="vo-notes">
          {open.map((n) => (
            <NoteRow key={n.id} n={n} />
          ))}
        </div>
      )}
      {resolved.length > 0 && (
        <>
          <Button size="s" variant="ghost" iconEnd={showResolved ? "chevronUp" : "chevronDown"} aria-expanded={showResolved} onClick={() => setShowResolved(!showResolved)}>
            {t("notes.resolved", { n: resolved.length })}
          </Button>
          {showResolved && (
            <div className="vo-notes" data-resolved="">
              {resolved.map((n) => (
                <NoteRow key={n.id} n={n} />
              ))}
            </div>
          )}
        </>
      )}
    </VoSection>
  );
}

export default function Board() {
  const t = vm.useT();
  const [root, width] = useWidth<HTMLDivElement>();
  const compact = width > 0 && width < 380;
  const hasProject = useStore((s) => !!s.project);
  if (!hasProject) return null;
  return (
    <div className="vo-board" data-region="board" ref={root} aria-label={t("board.region")} data-compact={compact || undefined}>
      <BriefSection compact={compact} />
      <ShotsSection width={width} />
      <RefsSection compact={compact} />
      <NotesSection compact={compact} />
    </div>
  );
}
