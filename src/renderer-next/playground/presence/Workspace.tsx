// A convincing «Монтаж» workspace (§5.5) for the presence demo: toolbar with the nest, Brain,
// viewer, Media bin and timeline. Every element the snake visits carries the data attributes the
// real app must render: data-clip-id, data-track-id, data-media-id, data-region, data-frame,
// data-gaze-frame, data-job-id, data-line, data-playhead, data-presence-nest, data-island.
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Mark, type CrownState } from "../../brand";
import { Icon, type IconName } from "../../icons";
import { Button, IconButton, Kbd, Segmented, Pill } from "../../ui";
import { useT, useLang, fmt } from "../../i18n";
import type { Lang } from "../../prefs";
import type { PresenceMode, PresenceState } from "../../presence";
import { HEAD_GLYPHS } from "../../presence";
import { PLAYHEAD, STEP_KEYS, TIMELINE_SECONDS, TRACKS, art, wave, wm, type WsClip, type WsMedia, type WsState } from "./data";

const HEADS = ["edit", "motion", "ears", "eyes", "image", "music"];

function secs(lang: Lang, s: number, unit: string): string {
  return fmt.withUnit(lang, Math.round(s * 10) / 10, unit, 1);
}

export interface WorkspaceProps {
  state: WsState;
  presenceState: PresenceState | null;
  mode: PresenceMode;
  onMode: (m: PresenceMode) => void;
  onReplay: () => void;
  follow: boolean;
  onFollow: (v: boolean) => void;
  /** lanes element (time → x) */
  lanesRef: React.RefObject<HTMLDivElement | null>;
  pps: number;
  chrome: boolean;
  perf: string | null;
}

export const Workspace = forwardRef<HTMLDivElement, WorkspaceProps>(function Workspace(p, ref) {
  return (
    <div className="pw" ref={ref}>
      <Toolbar {...p} />
      <Brain state={p.state} ps={p.presenceState} />
      <Viewer state={p.state} ps={p.presenceState} />
      <Side state={p.state} ps={p.presenceState} />
      <Timeline {...p} />
    </div>
  );
});

/** The driving badge (§5.5): rendered in the island header from PresenceState.driving. */
function Driving({ ps, region }: { ps: PresenceState | null; region: string }) {
  if (!ps?.driving || ps.driving.region !== region) return null;
  return (
    <span className="pw-driving" title={ps.driving.label}>
      <i />
      <span>{ps.driving.label}</span>
    </span>
  );
}

const drivingIn = (ps: PresenceState | null, region: string) => ps?.driving?.region === region;

// ── toolbar ─────────────────────────────────────────────────────────────────────────────────

function statusText(ps: PresenceState | null, t: ReturnType<typeof useT>, tm: ReturnType<typeof wm.useT>): { text: string; dot: boolean } | null {
  if (!ps) return null;
  if (ps.done) return { text: t("status.done", { n: ps.edits }), dot: false };
  if (ps.busy || ps.active || ps.phase !== "nest") {
    if (ps.verb === "look") return { text: t("status.looking"), dot: true };
    const i = ps.planStep?.index ?? 1;
    const n = ps.planStep?.total ?? STEP_KEYS.length;
    return { text: t("status.editing", { i, n }), dot: true };
  }
  if (ps.forks.length) return { text: tm("heads.working", { n: ps.forks.length }), dot: true };
  return null;
}

function Toolbar({ presenceState: ps, perf }: WorkspaceProps) {
  const t = useT();
  const tm = wm.useT();
  const working = new Set(ps?.workingHeads ?? []);
  const crown: CrownState[] = HEADS.map((h) => (working.has(h) ? "working" : "idle"));
  const st = statusText(ps, t, tm);
  return (
    <header className="pw-bar">
      <div className="pw-bar-left">
        <span className="pw-nest">
          <Mark size={18} tone="muted" coilable crown={crown} data-presence-nest="" title="Gargona" />
        </span>
        <button type="button" className="pw-project">
          <span>{tm("project")}</span>
          <Icon name="chevronDown" size={14} />
        </button>
        <span className="pw-saved">
          <i />
          {t("save.saved")}
        </span>
      </div>
      <div className="pw-bar-mid">
        <Segmented
          size="m"
          value="edit"
          onChange={() => {}}
          label={t("layout.edit")}
          options={[
            { value: "edit", label: t("layout.edit") },
            { value: "create", label: t("layout.create") },
            { value: "review", label: t("layout.review") },
            { value: "motion", label: t("layout.motion") },
          ]}
        />
      </div>
      <div className="pw-bar-right">
        {perf && <span className="pw-perf g-tc">{perf}</span>}
        <span className="pw-status" data-on={st ? "" : undefined} aria-live="off">
          {st && (
            <Pill tone="agent" className="pw-status-pill">
              <Icon name="nest" size={12} />
              {st.text}
            </Pill>
          )}
        </span>
        <Button variant="primary" size="m" data-region="export" icon="export">
          {t("export.title")}
        </Button>
        <IconButton icon="more" label={tm("more")} />
      </div>
    </header>
  );
}

// ── Brain ───────────────────────────────────────────────────────────────────────────────────

function Brain({ state, ps }: { state: WsState; ps: PresenceState | null }) {
  const t = useT();
  const tm = wm.useT();
  const lang = useLang();
  const scroller = useRef<HTMLDivElement | null>(null);
  const running = state.steps.some((s) => s === "running");
  const word = ps?.verb === "look" ? tm("brain.looking") : ps?.verb === "read" ? tm("brain.reading") : running ? tm("brain.editing") : tm("brain.ready");
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.gaze.length, state.steps, state.claudeDone]);
  return (
    <section className="g-island pw-island pw-brain" data-island="" data-region="brain">
      <div className="pw-head">
        <span className="pw-brain-title">
          <Mark size={16} tone="agent" />
          <b>Claude</b>
          <span className="pw-dotsep">·</span>
          <span className="g-text-2">{word}</span>
        </span>
        {drivingIn(ps, "brain") ? (
          <Driving ps={ps} region="brain" />
        ) : (
          <Segmented
            value="do"
            onChange={() => {}}
            label={t("brain.mode.do")}
            options={[
              { value: "plan", label: t("brain.mode.plan") },
              { value: "do", label: t("brain.mode.do") },
            ]}
          />
        )}
      </div>
      {running && <p className="pw-thinking">{tm("brain.thinking")}</p>}
      <div className="pw-thread" ref={scroller}>
        <div className="pw-user">{tm("user.ask")}</div>
        <div className="pw-checkpoint">
          <Icon name="checkpoint" size={14} />
          <span>{t("checkpoint", { time: "14:32", n: 7 })}</span>
          <button type="button" className="g-btn" data-variant="ghost" data-size="s">
            {t("checkpoint.revert")}
          </button>
        </div>
        <div className="pw-claude">
          <div className="pw-claude-meta">
            <Mark size={14} tone="agent" />
            <b>Claude</b>
            <span>14:32</span>
          </div>
          <p>{tm("claude.ok")}</p>
        </div>
        <div className="pw-plan" data-region="plan">
          <div className="pw-plan-head">
            <span>{tm("plan.title", { n: STEP_KEYS.length })}</span>
            <span className="pw-plan-meta g-tc">{tm("plan.eta")}</span>
          </div>
          <ol>
            {STEP_KEYS.map((k, i) => (
              <li key={k} data-state={state.steps[i]}>
                <i className="pw-step-dot" />
                <span>{tm(k)}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="pw-transcript" data-region="transcript">
          <div className="pw-card-head">
            <Icon name="headEars" size={14} />
            <span>{tm("transcript.title")}</span>
          </div>
          <p data-line="">
            <span className="g-tc">0:00</span> {tm("line.1")}
          </p>
          <p data-line="">
            <span className="g-tc">0:04</span> {tm("line.2")}
          </p>
          <p data-line="">
            <span className="g-tc">0:08</span> {tm("line.3")}
          </p>
        </div>
        {state.gaze.length > 0 && (
          <div className="pw-gaze" data-region="gaze">
            <span className="pw-gaze-title">{t("gaze.title")}</span>
            <div className="pw-gaze-row">
              {state.gaze.map((g) => (
                <button type="button" key={g.id} className="pw-gaze-thumb" data-gaze-frame={g.id}>
                  <img src={art(g.seed, 224, 126)} alt="" draggable={false} />
                  <span className="g-tc">{fmt.formatTimeHuman(lang, g.time)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {state.claudeDone && (
          <div className="pw-claude pw-claude-done">
            <p>{tm("claude.done")}</p>
          </div>
        )}
      </div>
      <div className="pw-composer">
        <span className="pw-composer-ph">{t("brain.ph")}</span>
        <div className="pw-composer-row">
          <Icon name="plus" size={16} />
          <Icon name="mic" size={16} />
          <span className="pw-flex" />
          <span className="pw-send">
            <Icon name="arrowUp" size={16} />
          </span>
        </div>
      </div>
    </section>
  );
}

// ── viewer ──────────────────────────────────────────────────────────────────────────────────

function Viewer({ state, ps }: { state: WsState; ps: PresenceState | null }) {
  const tm = wm.useT();
  const lang = useLang();
  const first = state.clips.filter((c) => c.track === "v1").sort((a, b) => a.start - b.start)[0];
  const seed = first?.seed ?? 0;
  return (
    <section className="g-island pw-island pw-viewer" data-island="" data-region="viewer">
      <div className="pw-head pw-viewer-head">
        <span className="g-text-3">{tm("viewer.meta")}</span>
        <span className="pw-flex" />
        {drivingIn(ps, "viewer") ? (
          <Driving ps={ps} region="viewer" />
        ) : (
          <span className="pw-chip-ghost">
            <Icon name="fit" size={14} />
            {tm("viewer.fit")}
          </span>
        )}
      </div>
      <div className="pw-stage" data-stage="">
        <div className="pw-frame" data-frame="">
          <img src={art(seed, 1280, 720)} alt="" draggable={false} />
          {state.captionShown && <span className="pw-frame-caption">{tm("caption")}</span>}
        </div>
        <div className="pw-hud g-glass on-stage">
          <Icon name="skipStart" size={16} />
          <Icon name="stepBack" size={16} />
          <span className="pw-play">
            <Icon name="play" size={16} />
          </span>
          <Icon name="stepFwd" size={16} />
          <Icon name="skipEnd" size={16} />
          <span className="pw-tc g-tc-l">
            {fmt.formatTimeHuman(lang, PLAYHEAD)} <span className="g-text-3">/ {fmt.formatTimeHuman(lang, 19, false)}</span>
          </span>
          <Icon name="loop" size={16} />
          <Icon name="volume" size={16} />
          <Icon name="fullscreen" size={16} />
        </div>
      </div>
    </section>
  );
}

// ── side: Media ─────────────────────────────────────────────────────────────────────────────

function Tile({ m }: { m: WsMedia }) {
  const lang = useLang();
  const tm = wm.useT();
  if (m.job) {
    return (
      <div className="pw-tile-wrap" data-job-id={m.job.id}>
        <div className="g-tile pw-tile pw-gen" data-presence-ring="">
          <span className="pw-gen-hatch" />
          <span className="pw-gen-label">
            <Icon name={HEAD_GLYPHS[m.job.head] ?? "fork"} size={14} />
            {fmt.formatPercent(lang, Math.round(m.job.progress * 100))}
          </span>
          <span className="g-tile-progress">
            <i style={{ "--pv": m.job.progress } as CSSProperties} />
          </span>
        </div>
        <span className="pw-tile-name g-text-3">{tm("gen.cover")}</span>
      </div>
    );
  }
  const icon: IconName = m.kind === "video" ? "trackVideo" : m.kind === "image" ? "trackImage" : "trackAudio";
  return (
    <div className="pw-tile-wrap" data-media-id={m.id}>
      <button type="button" className="g-tile pw-tile" data-presence-ring="">
        <img src={art(m.seed, 320, 180, m.id === "m-cover" ? "product" : undefined)} alt="" draggable={false} />
        <span className="g-tile-type">
          <Icon name={icon} size={14} />
        </span>
        {m.claude && (
          <span className="g-tile-coil">
            <Icon name="nest" size={12} />
          </span>
        )}
        {m.dur !== undefined && <span className="g-tile-badge g-tc">{fmt.formatTimeHuman(lang, m.dur, false)}</span>}
      </button>
      <span className="pw-tile-name">{m.name}</span>
    </div>
  );
}

function Side({ state, ps }: { state: WsState; ps: PresenceState | null }) {
  const tm = wm.useT();
  return (
    <section className="g-island pw-island pw-side" data-island="" data-region="media">
      <div className="pw-head">
        <div className="pw-tabs" role="tablist">
          <span role="tab" aria-selected="true">
            {tm("tab.media")}
          </span>
          <span role="tab" aria-selected="false">
            {tm("tab.create")}
          </span>
        </div>
        <Driving ps={ps} region="media" />
      </div>
      <div className="pw-search">
        <Icon name="search" size={14} />
        <span>{tm("search")}</span>
        <span className="pw-flex" />
        <span className="pw-filter">{tm("filter.all")}</span>
      </div>
      <div className="pw-bin" data-scroll="">
        {state.media.map((m) => (
          <Tile key={m.job ? m.job.id : m.id} m={m} />
        ))}
      </div>
    </section>
  );
}

// ── timeline ────────────────────────────────────────────────────────────────────────────────

function ClipView({ c, pps }: { c: WsClip; pps: number }) {
  const tm = wm.useT();
  const lang = useLang();
  const left = c.start * pps;
  const width = Math.max(4, c.dur * pps - 2);
  const name = c.kind === "motion" ? tm("motion.name") : c.kind === "text" && c.textKey ? tm(c.textKey) : c.job ? tm("gen.music") : c.name;
  const style: CSSProperties = { transform: `translateX(${left}px)`, width };
  const film = (seed: number) => ({ backgroundImage: `url("${art(seed, 160, 90)}")` });
  return (
    <div className="pw-clip" data-clip-id={c.job ? undefined : c.id} data-job-id={c.job?.id} data-kind={c.kind} data-claude={c.claude || undefined} data-gen={c.job ? "" : undefined} style={style}>
      <i className="pw-clip-stripe" />
      {c.job ? (
        <>
          <i className="pw-clip-hatch" />
          <span className="pw-clip-gen">
            <Icon name={HEAD_GLYPHS[c.job.head] ?? "fork"} size={14} />
            {tm("gen.progress", { p: fmt.formatPercent(lang, Math.round(c.job.progress * 100)) })}
          </span>
        </>
      ) : (
        <>
          {(c.kind === "video" || c.kind === "image" || c.kind === "motion") && <i className="pw-clip-film" style={film(c.seed)} />}
          {c.kind === "video" && <i className="pw-clip-wave" style={{ maskImage: wave(c.seed + 3, true, 16), WebkitMaskImage: wave(c.seed + 3, true, 16) }} />}
          {c.kind === "audio" && <i className="pw-clip-wave pw-clip-wave-full" style={{ maskImage: wave(c.seed + 11, true, 40), WebkitMaskImage: wave(c.seed + 11, true, 40) }} />}
          <span className="pw-clip-label">
            {c.kind === "motion" && <Icon name="trackMotion" size={12} />}
            <span className="pw-clip-name">{name}</span>
            {width > 72 && c.kind !== "text" && <span className="pw-clip-dur g-tc">{secs(lang, c.dur, tm("unit.s"))}</span>}
          </span>
        </>
      )}
      {c.claude && <i className="pw-clip-sign" />}
    </div>
  );
}

/** Playground-only: «Присутствие Claude» (Settings › Claude) and replay, docked in the empty timeline area. */
function DevDock({ mode, onMode, onReplay }: WorkspaceProps) {
  const t = useT();
  const tm = wm.useT();
  return (
    <div className="pw-dock">
      <span className="pw-dock-label">{tm("presence.label")}</span>
      <Segmented
        value={mode}
        onChange={onMode}
        label={tm("presence.label")}
        options={[
          { value: "snake", label: t("presence.snake") },
          { value: "cursor", label: t("presence.cursor") },
          { value: "highlights", label: t("presence.highlights") },
          { value: "off", label: t("presence.off") },
        ]}
      />
      <IconButton icon="refresh" label={tm("replay")} onClick={onReplay} />
    </div>
  );
}

function Timeline(props: WorkspaceProps) {
  const { state, presenceState: ps, lanesRef, pps, follow, onFollow, chrome } = props;
  const t = useT();
  const tm = wm.useT();
  const lang = useLang();
  const ticks = [];
  for (let s = 0; s <= TIMELINE_SECONDS; s++) ticks.push(s);
  const show = !!ps && (ps.busy || ps.phase !== "nest");
  const stepI = ps?.planStep?.index ?? state.steps.findIndex((s) => s === "running") + 1;
  const stepLabel = ps?.label ?? (stepI > 0 ? tm(STEP_KEYS[Math.max(0, stepI - 1)]) : "");
  return (
    <section className="g-island pw-island pw-tl" data-island="" data-region="timeline">
      <div className="pw-tl-bar">
        <div className="pw-tools">
          <IconButton icon="cursor" label="V" size="s" pressed />
          <IconButton icon="scissors" label="C" size="s" />
          <span className="pw-vsep" />
          <span className="pw-chip-ghost" title={tm("tl.snap")}>
            <Icon name="magnet" size={14} />
            <span>{tm("tl.snap")}</span>
          </span>
          <span className="pw-zoom" aria-label={tm("tl.zoom")}>
            <Icon name="zoomOut" size={14} />
            <i>
              <b />
            </i>
            <Icon name="zoomIn" size={14} />
          </span>
          <span className="pw-chip-ghost" title={tm("tl.fit")}>
            <Icon name="fit" size={14} />
            <span>{tm("tl.fit")}</span>
          </span>
        </div>
        <span className="pw-flex" />
        <Driving ps={ps} region="timeline" />
        <div className="pw-agentbar g-glass" data-on={show ? "" : undefined}>
          <Icon name="nest" size={16} />
          <span className="pw-agentbar-text">
            {stepLabel}
            {stepI > 0 && <span className="g-text-3"> · {stepI}/{STEP_KEYS.length}</span>}
          </span>
          <span className="pw-agentbar-sep" />
          <span className="pw-agentbar-k">
            {t("agentbar.pause")} <Kbd>Esc</Kbd>
          </span>
          <button type="button" className="pw-agentbar-btn">
            {t("agentbar.takeover")}
          </button>
          <button type="button" className="pw-agentbar-btn" aria-pressed={follow} onClick={() => onFollow(!follow)}>
            <i className="pw-check" data-on={follow ? "" : undefined} />
            {t("agentbar.follow")}
          </button>
        </div>
      </div>
      <div className="pw-tl-body">
        <div className="pw-heads">
          <div className="pw-ruler-pad" />
          {TRACKS.map((tr) => (
            <div key={tr.id} className="pw-track-head" data-kind={tr.kind} style={{ height: tr.row }}>
              <i className="pw-track-stripe" />
              <Icon name={tr.icon} size={14} />
              <span>{tm(tr.nameKey)}</span>
            </div>
          ))}
        </div>
        <div className="pw-lanes" ref={lanesRef}>
          <div className="pw-ruler" data-region="ruler">
            {ticks.map((s) => (
              <span key={s} className="pw-tick" data-major={s % 5 === 0 || undefined} style={{ transform: `translateX(${s * pps}px)` }}>
                {s % 5 === 0 && <b className="g-tc">{fmt.formatTimeHuman(lang, s, false)}</b>}
              </span>
            ))}
          </div>
          {TRACKS.map((tr) => (
            <div key={tr.id} className="pw-lane" data-track-id={tr.id} data-kind={tr.kind} style={{ height: tr.row }}>
              {state.clips
                .filter((c) => c.track === tr.id)
                .map((c) => (
                  <ClipView key={c.id} c={c} pps={pps} />
                ))}
            </div>
          ))}
          <div className="pw-playhead" data-playhead="" style={{ transform: `translateX(${PLAYHEAD * pps}px)` }}>
            <i />
          </div>
        </div>
      </div>
      {chrome && <DevDock {...props} />}
    </section>
  );
}

/** Lanes width → pixels per second (the whole 20 s fit). */
export function usePps(lanesRef: React.RefObject<HTMLDivElement | null>): number {
  const [pps, setPps] = useState(60);
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPps(Math.max(20, (el.clientWidth - 28) / TIMELINE_SECONDS)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [lanesRef]);
  return pps;
}
