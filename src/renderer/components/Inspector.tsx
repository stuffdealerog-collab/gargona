// Side island, bottom: the Inspector (DESIGN §4.9). A clip header (track-colour glyph, name you can
// rename in place, type pill, «Спросить Claude», ⋯), time chips, then collapsible sections of 28 px
// rows: the label scrubs, sliders drag, fields take typed numbers; a lilac dot marks fields Claude
// changed in the last 30 s («было → стало · Вернуть»). Empty: «Выберите клип — или спросите Claude»
// with the most useful shortcuts — one quiet line under an unfolded Медиа / Создать, a centred §4.13
// empty state when the Inspector has the island to itself (Моушн: «Открыть «Создать»», «Попросить Claude»).
import { useRef, useState } from "react";
import { DEFAULT_TEXT_STYLE, EFFECT_CATALOG, type Clip, type EffectType, type MediaItem } from "../../shared/types";
import { liveSelection } from "../App";
import { askClaude } from "./CommandStrip";
import MotionParams from "./MotionParams";
import { Button, Icon, IconButton, Menu, Pill, Shortcut, TRACK_ICON, useLang, type IconName, type MenuEntry } from "../../renderer-next";
import { replaceMenu } from "../ws/clip-replace";

// Typed numbers (RU / UZ / EN units, NBSP) are parsed in ws/side-fields.tsx; test/panels-format.mjs
// reaches them through the Inspector.
export { parseNumber } from "../ws/side-fields";
import { draftToBrain, findClip, getState, rpc, select, useStore } from "../store";
import { useClock } from "../ws/time";
import { ClaudeDot, ColorInput, KeyGuard, Section, SwitchRow, SyncInput, ValueRow, useDebounced, useValueText } from "../ws/side-fields";
import { clearClaudeChange, openCreate, revealMedia, useClaudeChanges, type FieldChange, type FieldValue } from "../ws/side-state";
import { m } from "../ws/side.messages";
import { clipDisplayName, mediaName, useTemplates } from "../ws/side-templates";
import type { Project } from "../../shared/types";
import "../ws/side.css";

type Look = "video" | "photo" | "audio" | "text" | "motion";

function lookOf(clip: Clip, media?: MediaItem): Look {
  if (clip.kind === "text") return "text";
  if (media?.kind === "motion") return "motion";
  if (media?.kind === "image") return "photo";
  if (clip.kind === "audio" || (media && !media.hasVideo)) return "audio";
  return "video";
}

const LOOK_ICON: Record<Look, IconName> = { video: TRACK_ICON.video, photo: TRACK_ICON.image, audio: TRACK_ICON.audio, text: TRACK_ICON.text, motion: TRACK_ICON.motion };
const LOOK_KIND: Record<Look, "kind.video" | "kind.photo" | "kind.audio" | "kind.text" | "kind.motion"> = {
  video: "kind.video",
  photo: "kind.photo",
  audio: "kind.audio",
  text: "kind.text",
  motion: "kind.motion",
};

/** Display units and human names of effect parameters (audit UI-8: no raw keys like zoomFrom). */
const PARAM_UI: Record<string, { key: string; scale?: number; unit?: string; toggle?: boolean }> = {
  brightness: { key: "fxp.brightness", scale: 100, unit: "%" },
  contrast: { key: "fxp.contrast", scale: 100, unit: "%" },
  saturation: { key: "fxp.saturation", scale: 100, unit: "%" },
  gamma: { key: "fxp.gamma", scale: 100, unit: "%" },
  sigma: { key: "fxp.amount" },
  amount: { key: "fxp.amount", scale: 100, unit: "%" },
  strength: { key: "fxp.strength", scale: 100, unit: "%" },
  degrees: { key: "fxp.degrees", unit: "°" },
  "hue.degrees": { key: "fxp.shift", unit: "°" },
  factor: { key: "fxp.factor", scale: 100, unit: "%" },
  x: { key: "fxp.x", scale: 100, unit: "%" },
  y: { key: "fxp.y", scale: 100, unit: "%" },
  zoomFrom: { key: "fxp.zoomFrom", scale: 100, unit: "%" },
  zoomTo: { key: "fxp.zoomTo", scale: 100, unit: "%" },
  horizontal: { key: "fxp.horizontal", toggle: true },
  vertical: { key: "fxp.vertical", toggle: true },
};

const FX_ICON: Partial<Record<EffectType, IconName>> = {
  eq: "contrast",
  blur: "eyeOff",
  sharpen: "eye",
  vignette: "aspect169",
  hue: "palette",
  grayscale: "contrast",
  sepia: "palette",
  zoom: "zoomIn",
  flip: "compare",
  rotate: "refresh",
  kenburns: "crop",
};

/** 3×3 anchor grid for titles (DESIGN §4.9 Position): x and y of the text box centre. */
const ANCHORS: { id: "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br"; x: number; y: number }[] = [
  { id: "tl", x: 0.2, y: 0.15 },
  { id: "tc", x: 0.5, y: 0.15 },
  { id: "tr", x: 0.8, y: 0.15 },
  { id: "ml", x: 0.2, y: 0.5 },
  { id: "mc", x: 0.5, y: 0.5 },
  { id: "mr", x: 0.8, y: 0.5 },
  { id: "bl", x: 0.2, y: 0.85 },
  { id: "bc", x: 0.5, y: 0.85 },
  { id: "br", x: 0.8, y: 0.85 },
];

export default function Inspector({ collapsed = false, onToggle }: { collapsed?: boolean; onToggle?: () => void }) {
  const t = m.useT();
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const layout = useStore((s) => s.prefs.layout);
  const found = selection.length && project ? findClip(project, selection[0]) : null;
  const tpls = useTemplates();

  if (collapsed)
    return (
      <section className="inspector sd-insp" data-collapsed="" data-region="inspector">
        <div className="sd-ihead sd-ihead-min">
          <Icon name="sliders" size={16} className="sd-ihead-glyph" />
          <span className="sd-ihead-title">
            {!found ? t("insp.label") : selection.length > 1 ? t("clips", { n: selection.length }) : clipDisplayName(found.clip, project?.media.find((x) => x.id === found.clip.mediaId), tpls)}
          </span>
          <span className="sd-flex" />
          <IconButton icon="chevronUp" label={t("insp.expand")} onClick={onToggle} />
        </div>
      </section>
    );

  if (!found) {
    // side.css decides how much of this shows: under an unfolded Медиа / Создать only the line (and
    // the keys when there is room); alone in the island the whole centred empty state
    const motion = layout === "motion";
    return (
      <section className="inspector sd-insp" data-empty="" data-variant={motion ? "motion" : "clip"} data-region="inspector">
        <div className="sd-iempty">
          <span className="sd-iempty-glyph" aria-hidden="true">
            <Icon name={motion ? "trackMotion" : "sliders"} size={32} />
          </span>
          <div className="sd-iempty-head">
            <Icon name="sliders" size={16} className="sd-iempty-mini" />
            <span>{t(motion ? "insp.emptyMotion" : "insp.empty")}</span>
          </div>
          <p className="sd-iempty-text">{t(motion ? "insp.emptyMotionSub" : "insp.emptySub")}</p>
          {motion && (
            <div className="sd-iempty-actions">
              <Button size="s" icon="sparkle" onClick={openCreate}>
                {t("insp.openCreate")}
              </Button>
              <Button size="s" variant="ghost" icon="nest" className="sd-agent-btn" onClick={() => draftToBrain(t("insp.motionPrompt"))}>
                {t("insp.askMotion")}
              </Button>
            </div>
          )}
          <dl className="sd-keys">
            {(
              [
                ["Space", "key.play"],
                ["S", "key.split"],
                ["Del", "key.delete"],
                ["T", "key.title"],
                ["Ctrl+Z", "key.undo"],
                ["Ctrl+K", "key.palette"],
              ] as const
            ).map(([k, l]) => (
              <div key={k} className="sd-key">
                <dt>
                  <Shortcut combo={k} />
                </dt>
                <dd>{t(l)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    );
  }

  const span = selection.length > 1 && project ? selectionSpan(project, selection) : null;
  return <ClipInspector key={found.clip.id} clip={found.clip} trackName={span ? span.tracks.join(", ") : found.track.name} locked={found.track.locked} count={selection.length} span={span} onCollapse={onToggle} />;
}

/** Several clips selected: the whole range they cover and their summed length (not the first clip's times). */
function selectionSpan(project: Project, ids: readonly string[]): { start: number; end: number; total: number; tracks: string[] } | null {
  let start = Infinity;
  let end = -Infinity;
  let total = 0;
  const tracks: string[] = [];
  for (const id of ids) {
    const f = findClip(project, id);
    if (!f) continue;
    start = Math.min(start, f.clip.start);
    end = Math.max(end, f.clip.start + f.clip.duration);
    total += f.clip.duration;
    if (!tracks.includes(f.track.name)) tracks.push(f.track.name);
  }
  return Number.isFinite(start) ? { start, end, total, tracks } : null;
}

function ClipInspector({ clip, trackName, locked, count, span, onCollapse }: { clip: Clip; trackName: string; locked: boolean; count: number; span?: { start: number; end: number; total: number } | null; onCollapse?: () => void }) {
  const t = m.useT();
  const project = useStore((s) => s.project)!;
  const clock = useClock();
  const timeMode = useStore((s) => s.prefs.timecode);
  const media = clip.mediaId ? project.media.find((x) => x.id === clip.mediaId) : undefined;
  const tpls = useTemplates();
  // the name as the creator reads it («Кинетический титр», not the engine's «Kinetic title»)
  const shownName = clipDisplayName(clip, media, tpls);
  const multi = count > 1 && !!span;
  const look = lookOf(clip, media);
  const changes = useClaudeChanges(`clip:${clip.id}`);
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  // «Заменить…» opens its own list at the ⋯ button (ws/clip-replace.ts: one undo step, look kept)
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [replaceAt, setReplaceAt] = useState<HTMLElement | null>(null);
  const lang = useLang();
  // Flushed patches may land after this clip was deleted: skip them instead of raising an error.
  const exists = () => !!findClip(getState().project, clip.id);
  const patch = useDebounced<Partial<Clip> & Record<string, unknown>>((p) => exists() && rpc("timeline.setClip", { clipId: clip.id, patch: p }));
  const patchStyle = useDebounced<Record<string, unknown>>((style) => exists() && rpc("timeline.setClip", { clipId: clip.id, patch: { style } }));
  const st = clip.text?.style;
  const del = (ripple: boolean) => {
    const ids = liveSelection();
    if (ids.length) rpc("timeline.removeClip", { clipIds: ids, ripple }).then(() => select([]));
  };
  const previewRipple = (on: boolean) => document.querySelector(".timeline")?.toggleAttribute("data-preview", on);
  const boxAlpha = st?.boxColor && /^#[0-9a-f]{8}$/i.test(st.boxColor) ? st.boxColor.slice(7) : DEFAULT_TEXT_STYLE.boxColor.slice(7);
  // In + out together never exceed the clip.
  const titleFadeMax = Math.max(0.1, Math.min(5, clip.duration / 2));
  const fadeMax = Math.max(0.1, Math.min(5, clip.duration));
  const unitS = t("unit.s");

  const revertClip = (field: string) => (to: FieldValue) => {
    clearClaudeChange(`clip:${clip.id}`, field);
    rpc("timeline.setClip", { clipId: clip.id, patch: { [field]: to } });
  };
  const revertStyle = (field: string) => (to: FieldValue) => {
    clearClaudeChange(`clip:${clip.id}`, field);
    rpc("timeline.setClip", { clipId: clip.id, patch: { style: { [field]: to } } });
  };
  const dotFor = (field: string, label: string, show: (v: FieldValue) => string, revert: (to: FieldValue) => void) => {
    const c: FieldChange | undefined = changes[field];
    if (!c) return null;
    return <ClaudeDot text={t("changed", { a: show(c.from), b: show(c.to) })} onRevert={() => revert(c.from)} />;
  };

  const askAbout = () => draftToBrain(t("ask.clip", { name: shownName, from: clock(clip.start), to: clock(clip.start + clip.duration) }));
  const menuItems: MenuEntry[] = [
    { id: "ask", label: t("ask"), icon: "nest", agent: true, onSelect: askAbout },
    ...(media ? [{ id: "media", label: t("show.media"), icon: "film" as IconName, onSelect: () => revealMedia(media.id) }] : []),
    ...(media ? [{ id: "folder", label: t("menu.reveal"), icon: "folder" as IconName, onSelect: () => void window.gargona.showItem(media.path) }] : []),
    ...(clip.kind !== "text" ? [{ id: "replace", label: t("menu.replace"), icon: "refresh" as IconName, disabled: locked, onSelect: () => setReplaceAt(moreRef.current) }] : []),
    ...(onCollapse ? [{ id: "collapse", label: t("insp.collapse"), icon: "chevronDown" as IconName, onSelect: onCollapse }] : []),
    { type: "separator", id: "s1" },
    { id: "delete", label: count > 1 ? t("deleteN", { n: count }) : t("delete"), icon: "trash", kbd: "Del", danger: true, disabled: locked, onSelect: () => del(false) },
    { id: "ripple", label: t("ripple"), icon: "ripple", kbd: "Shift+Del", danger: true, disabled: locked, onSelect: () => del(true) },
  ];

  // effects work on every picture clip (video, photo, motion), as before
  const fx = clip.kind === "video";

  return (
    <section className="inspector sd-insp" data-region="inspector" data-look={look}>
      <header className="sd-ihead">
        <span className="sd-ihead-glyph" data-look={look} aria-hidden="true">
          <Icon name={LOOK_ICON[look]} size={16} />
        </span>
        <span className="sd-name-wrap">
          {multi ? (
            <span className="sd-name sd-name-multi">{t("clips", { n: count })}</span>
          ) : (
            <>
              {changes.name && dotFor("name", t("clip.name"), (v) => String(v), revertClip("name"))}
              <SyncInput
                className="name-input sd-name"
                ariaLabel={t("clip.name")}
                title={t("clip.rename")}
                value={shownName}
                onCommit={(v) => {
                  if (!v.trim()) return false;
                  // committing the shown (localized) name unchanged is not a rename
                  if (v.trim() === shownName) return;
                  if (exists()) rpc("timeline.setClip", { clipId: clip.id, patch: { name: v.trim() } });
                }}
              />
            </>
          )}
        </span>
        <Pill tone={look === "motion" ? "solid" : "neutral"} className="sd-kind-pill">
          {t(LOOK_KIND[look])}
        </Pill>
        <IconButton icon="nest" tone="agent" label={t("ask")} onClick={askAbout} />
        <IconButton ref={moreRef} icon="more" label={t("more")} aria-haspopup="menu" aria-expanded={!!menuAt} onClick={(e) => setMenuAt(menuAt ? null : (e.currentTarget as HTMLElement))} />
        <KeyGuard>
          <Menu open={!!menuAt} onClose={() => setMenuAt(null)} items={menuItems} anchor={menuAt} align="end" label={t("clip.menu")} returnFocus={menuAt} />
          <Menu open={!!replaceAt} onClose={() => setReplaceAt(null)} items={replaceAt ? replaceMenu(project, clip.id, lang) : []} anchor={replaceAt} align="end" label={t("menu.replaceTitle")} returnFocus={replaceAt} minWidth={248} />
        </KeyGuard>
      </header>

      <div className="sd-ibody">
        <div className="sd-isub">
          <span className="sd-ellipsis">
            {multi ? trackName : `${t(LOOK_KIND[look])} · ${trackName}`}
            {!multi && media && media.name !== clip.name ? ` · ${mediaName(media, tpls)}` : ""}
          </span>
          {locked && (
            <span className="sd-locked">
              <Icon name="lock" size={12} />
              {t("locked")}
            </span>
          )}
          {count > 1 && !multi && <Pill className="sd-count-pill">{t("clips", { n: count })}</Pill>}
        </div>
        <dl className="grid2 sd-times" data-mode={timeMode}>
          <div>
            <dt>{t("time.start")}</dt>
            <dd>{clock(span ? span.start : clip.start)}</dd>
          </div>
          <div>
            <dt>{t("time.end")}</dt>
            <dd>{clock(span ? span.end : clip.start + clip.duration)}</dd>
          </div>
          <div>
            <dt>{t(span ? "time.total" : "time.dur")}</dt>
            <dd>{clock(span ? span.total : clip.duration)}</dd>
          </div>
          {!span && media && media.kind !== "image" && media.kind !== "motion" && clip.inPoint > 0 && (
            <div>
              <dt>{t("time.source")}</dt>
              <dd>{clock(clip.inPoint)}</dd>
            </div>
          )}
        </dl>

        {media?.kind === "motion" && <MotionParams media={media} clipName={shownName} />}

        {clip.kind !== "text" && (
          <Section id={`${look}/playback`} title={t("sec.playback")} icon="speed">
            {/* speed works on motion too: the render graph retimes it like any other picture */}
            {look !== "photo" && (
              <ValueRow
                label={t("speed")}
                field="speed"
                value={clip.speed}
                min={0.1}
                max={4}
                step={0.05}
                unit="×"
                def={1}
                changed={changes.speed}
                onRevert={revertClip("speed")}
                onChange={(v) => patch({ speed: v })}
              />
            )}
            {(!media || media.hasAudio) && (
              <ValueRow
                label={t("volume")}
                field="volume"
                value={clip.volume}
                min={0}
                max={2}
                step={0.01}
                scale={100}
                unit="%"
                def={1}
                changed={changes.volume}
                onRevert={revertClip("volume")}
                onChange={(v) => patch({ volume: v })}
              />
            )}
            <ValueRow
              label={t("fadeIn")}
              field="fadeIn"
              value={clip.fadeIn}
              min={0}
              max={fadeMax}
              step={0.1}
              unit={unitS}
              def={0}
              changed={changes.fadeIn}
              onRevert={revertClip("fadeIn")}
              onChange={(v) => patch({ fadeIn: v })}
            />
            <ValueRow
              label={t("fadeOut")}
              field="fadeOut"
              value={clip.fadeOut}
              min={0}
              max={fadeMax}
              step={0.1}
              unit={unitS}
              def={0}
              changed={changes.fadeOut}
              onRevert={revertClip("fadeOut")}
              onChange={(v) => patch({ fadeOut: v })}
            />
          </Section>
        )}

        {clip.text && st && (
          <Section id="text/title" title={t("sec.title")} icon="type">
            <div className="sd-row-block" data-inspector-field="text">
              {changes.text && dotFor("text", t("titleText"), (v) => `«${String(v).slice(0, 24)}»`, revertClip("text"))}
              <SyncInput
                as="textarea"
                rows={2}
                className="sd-textarea"
                ariaLabel={t("titleText")}
                value={clip.text.content}
                onCommit={(v) => void (exists() && rpc("timeline.setClip", { clipId: clip.id, patch: { text: v } }))}
              />
            </div>
            <ValueRow
              label={t("size")}
              field="fontSize"
              value={st.fontSize ?? DEFAULT_TEXT_STYLE.fontSize}
              min={12}
              max={300}
              step={1}
              unit="px"
              def={DEFAULT_TEXT_STYLE.fontSize}
              changed={changes.fontSize}
              onRevert={revertStyle("fontSize")}
              onChange={(v) => patchStyle({ fontSize: v })}
            />
            <div className="row sd-row sd-row-plain" data-inspector-field="position">
              <span className="lbl sd-lbl">
                <span className="sd-lbl-text">{t("position")}</span>
              </span>
              <span className="sd-ctl">
                <span className="sd-anchors" role="group" aria-label={t("position")}>
                  {ANCHORS.map((a) => {
                    const on = Math.abs((st.x ?? 0.5) - a.x) < 0.02 && Math.abs((st.y ?? 0.85) - a.y) < 0.02;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className="sd-anchor"
                        aria-pressed={on}
                        aria-label={t(`pos.${a.id}`)}
                        title={t(`pos.${a.id}`)}
                        onClick={() => rpc("timeline.setClip", { clipId: clip.id, patch: { style: { x: a.x, y: a.y } } })}
                      >
                        <i />
                      </button>
                    );
                  })}
                </span>
              </span>
              <span className="sd-reset" />
            </div>
            <ValueRow
              label={t("leftRight")}
              field="x"
              value={st.x ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              scale={100}
              unit="%"
              def={0.5}
              changed={changes.x}
              onRevert={revertStyle("x")}
              onChange={(v) => patchStyle({ x: v })}
            />
            <ValueRow
              label={t("topBottom")}
              field="y"
              value={st.y ?? 0.85}
              min={0}
              max={1}
              step={0.01}
              scale={100}
              unit="%"
              def={0.85}
              changed={changes.y}
              onRevert={revertStyle("y")}
              onChange={(v) => patchStyle({ y: v })}
            />
            <div className="row sd-row sd-row-plain" data-inspector-field="color">
              <span className="lbl sd-lbl">
                {changes.color && dotFor("color", t("color"), (v) => String(v).toUpperCase(), revertStyle("color"))}
                <span className="sd-lbl-text">{t("color")}</span>
              </span>
              <span className="sd-ctl sd-colors">
                <ColorInput title={t("textColor")} value={st.color || DEFAULT_TEXT_STYLE.color} onChange={(hex) => patchStyle({ color: hex })} />
                <span className="sd-hex">{(st.color || DEFAULT_TEXT_STYLE.color).slice(1, 7).toUpperCase()}</span>
              </span>
              <span className="sd-reset" />
            </div>
            <SwitchRow
              label={t("box")}
              field="box"
              ariaLabel={t("boxAria")}
              checked={!!st.box}
              changed={changes.box ? dotFor("box", t("box"), (v) => (v ? "✓" : "—"), revertStyle("box")) : undefined}
              onChange={(on) => rpc("timeline.setClip", { clipId: clip.id, patch: { style: { box: on } } })}
            >
              <ColorInput title={t("boxColor")} value={st.boxColor || DEFAULT_TEXT_STYLE.boxColor} onChange={(hex) => patchStyle({ boxColor: hex + boxAlpha })} />
            </SwitchRow>
            <SwitchRow
              label={t("bold")}
              field="bold"
              checked={!!st.bold}
              changed={changes.bold ? dotFor("bold", t("bold"), (v) => (v ? "✓" : "—"), revertStyle("bold")) : undefined}
              onChange={(on) => rpc("timeline.setClip", { clipId: clip.id, patch: { style: { bold: on } } })}
            />
            <ValueRow
              label={t("fadeBoth")}
              field="fade"
              value={Math.min(clip.fadeIn, titleFadeMax)}
              min={0}
              max={titleFadeMax}
              step={0.1}
              unit={unitS}
              def={0}
              changed={changes.fadeIn}
              onRevert={(to) => {
                clearClaudeChange(`clip:${clip.id}`, "fadeIn");
                rpc("timeline.setClip", { clipId: clip.id, patch: { fadeIn: to, fadeOut: to } });
              }}
              onChange={(v) => patch({ fadeIn: v, fadeOut: v })}
            />
          </Section>
        )}

        {fx && (
          <Section
            id={`${look}/effects`}
            title={t("sec.effects")}
            icon="effects"
            count={clip.effects.length ? <span className="sd-sec-n">{clip.effects.length}</span> : undefined}
            extra={<AddEffect clipId={clip.id} />}
          >
            {clip.effects.map((e) => (
              <EffectCard key={e.id} clipId={clip.id} effect={e} changes={changes} />
            ))}
            {!clip.effects.length && (
              <div className="sd-hint">
                {t("fx.none")}{" "}
                <button type="button" className="sd-agent-link" onClick={() => askClaude(t("fx.prompt", { name: clip.name }), `clip id ${clip.id}`)}>
                  {t("fx.suggest")}
                </button>
              </div>
            )}
          </Section>
        )}

        <div className="sd-ifoot">
          <Button size="s" variant="danger" icon="trash" onClick={() => del(false)} disabled={locked}>
            {count > 1 ? t("deleteN", { n: count }) : t("delete")}
          </Button>
          <Button
            size="s"
            variant="ghost"
            icon="ripple"
            onClick={() => del(true)}
            disabled={locked}
            onMouseEnter={() => previewRipple(true)}
            onMouseLeave={() => previewRipple(false)}
            onFocus={() => previewRipple(true)}
            onBlur={() => previewRipple(false)}
          >
            {t("ripple")}
          </Button>
        </div>
      </div>
    </section>
  );
}

function AddEffect({ clipId }: { clipId: string }) {
  const t = m.useT();
  const [at, setAt] = useState<HTMLElement | null>(null);
  const items: MenuEntry[] = (Object.keys(EFFECT_CATALOG) as EffectType[]).map((k) => ({
    id: k,
    label: t(`fx.${k}`),
    icon: FX_ICON[k] || "effects",
    onSelect: () => void rpc("timeline.addEffect", { clipId, type: k }),
  }));
  return (
    <>
      <Button size="s" variant="ghost" icon="plus" aria-haspopup="menu" aria-expanded={!!at} aria-label={t("fx.addLabel")} onClick={(e) => setAt(at ? null : (e.currentTarget as HTMLElement))}>
        {t("fx.add")}
      </Button>
      <KeyGuard>
        <Menu open={!!at} onClose={() => setAt(null)} items={items} anchor={at} align="end" label={t("fx.addLabel")} returnFocus={at} />
      </KeyGuard>
    </>
  );
}

function EffectCard({ clipId, effect, changes }: { clipId: string; effect: Clip["effects"][number]; changes: Record<string, FieldChange> }) {
  const t = m.useT();
  const cat = EFFECT_CATALOG[effect.type];
  const exists = () => !!findClip(getState().project, clipId)?.clip.effects.some((e) => e.id === effect.id);
  const send = useDebounced<Record<string, number>>((params) => exists() && rpc("timeline.setEffect", { clipId, effectId: effect.id, params }));
  const remove = () => rpc("timeline.removeEffect", { clipId, effectId: effect.id });
  const vt = useValueText();
  const name = cat ? t(`fx.${effect.type}`) : t("fx.unknown", { type: effect.type });
  const params = cat ? Object.entries(cat.params) : [];
  // §4.9 Ken Burns: the move in one line, «Зум 100 % → 125 %»
  const kb =
    effect.type === "kenburns" && cat
      ? t("fx.kbZoom", { a: vt(Math.round((effect.params.zoomFrom ?? cat.params.zoomFrom.default) * 100), "%", 0), b: vt(Math.round((effect.params.zoomTo ?? cat.params.zoomTo.default) * 100), "%", 0) })
      : "";
  const revert = (k: string) => (to: FieldValue) => {
    clearClaudeChange(`clip:${clipId}`, `fx:${effect.id}:${k}`);
    rpc("timeline.setEffect", { clipId, effectId: effect.id, params: { [k]: Number(to) } });
  };
  return (
    <div className="effect sd-fx" data-effect={effect.type}>
      <div className="effect-head sd-fx-head">
        <Icon name={FX_ICON[effect.type] || "effects"} size={14} className="sd-fx-glyph" />
        <span className="sd-fx-name">{name}</span>
        {!params.length && <span className="sd-fx-note">{t("fx.noParams")}</span>}
        {kb && <span className="sd-fx-note sd-fx-sum">{kb}</span>}
        <span className="sd-flex" />
        <IconButton icon="close" size="s" label={t("fx.remove")} className="sd-fx-x" onClick={remove} />
      </div>
      {params.map(([k, d]) => {
        const ui = PARAM_UI[`${effect.type}.${k}`] || PARAM_UI[k] || { key: "" };
        const label = ui.key ? t(ui.key as "fxp.x") : k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
        const v = effect.params[k] ?? d.default;
        const field = `fx:${effect.id}:${k}`;
        if (ui.toggle)
          return (
            <SwitchRow key={k} label={label} field={field} checked={v >= 0.5} onChange={(on) => rpc("timeline.setEffect", { clipId, effectId: effect.id, params: { [k]: on ? d.max : d.min } })} />
          );
        return (
          <ValueRow
            key={k}
            label={label}
            field={field}
            value={v}
            min={d.min}
            max={d.max}
            step={d.step || 0.01}
            scale={ui.scale}
            unit={ui.unit}
            def={d.default}
            changed={changes[field]}
            onRevert={revert(k)}
            onChange={(n) => send({ [k]: n })}
          />
        );
      })}
    </div>
  );
}
