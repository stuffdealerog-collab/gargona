// Viewer head row (DESIGN §5.5): 28 px in --text-3 — format · resolution · fps, the motion render
// progress, Claude's eye; on the right «Зоны», zoom (Вписать / 50 / 100 / 200 %), «Заметки (N)» and ⋯.
import { Button, Count, IconButton, MenuButton, Pill, SlitEye, Tooltip, fmt, useLang, useT, type MenuEntry } from "../../renderer-next";
import { getState, setState, toast, useStore } from "../store";
import { fixNotesWithClaude, showFrameToClaude, clockNow } from "./viewer-actions";
import { useOpenNotes } from "./viewer-notes";
import { PLATFORM_ZONES, ZONE_LABEL, type ZoneMode } from "./viewer-zones";
import { vm } from "./viewer.messages";

export type Zoom = "fit" | 0.5 | 1 | 2;
export const ZOOMS: readonly Zoom[] = ["fit", 0.5, 1, 2];

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** «16:9», «9:16», «4:5», «2.39:1» for odd sizes. */
export function aspectLabel(w: number, h: number): string {
  if (!w || !h) return "";
  const g = gcd(Math.round(w), Math.round(h));
  const a = Math.round(w) / g;
  const b = Math.round(h) / g;
  if (a <= 32 && b <= 32) return `${a}:${b}`;
  return `${(w / h).toFixed(2)}:1`;
}

export interface ViewerHeadProps {
  zones: ZoneMode;
  setZones: (z: ZoneMode) => void;
  zoom: Zoom;
  setZoom: (z: Zoom) => void;
  onStage: () => void;
  onFullscreen: () => void;
  /** stage mode / full screen: the row becomes a glass pill on the stage (dark room) */
  immersive?: boolean;
}

export function ViewerHead({ zones, setZones, zoom, setZoom, onStage, onFullscreen, immersive }: ViewerHeadProps) {
  const tm = vm.useT();
  const t = useT();
  const lang = useLang();
  const W = useStore((s) => s.project?.width || 1920);
  const H = useStore((s) => s.project?.height || 1080);
  const fps = useStore((s) => s.project?.fps || 30);
  const noteMode = useStore((s) => s.noteMode);
  const motion = useStore((s) => s.motionProgress);
  const openNotes = useOpenNotes();
  const vertical = Math.abs(W / H - 9 / 16) < 0.02;
  // platform zones only draw on 9:16 frames: the label and highlight follow what is drawn
  const shown: ZoneMode = PLATFORM_ZONES.includes(zones) && !vertical ? "off" : zones;

  const pct = (z: number) => fmt.formatPercent(lang, z * 100);
  const zoomLabel = zoom === "fit" ? tm("zoom.fit") : pct(zoom);
  const zonesLabel = shown === "off" ? tm("zones") : shown === "safe" ? tm("zones.safe") : ZONE_LABEL[shown];

  const zoneItems: MenuEntry[] = [
    { id: "off", label: tm("zones.off"), checked: zones === "off", onSelect: () => setZones("off") },
    { id: "safe", label: tm("zones.safe"), icon: "fit", checked: zones === "safe", onSelect: () => setZones("safe") },
    { type: "group", label: tm("zones.platform") },
    ...PLATFORM_ZONES.map(
      (z): MenuEntry => ({
        id: z,
        label: ZONE_LABEL[z as Exclude<ZoneMode, "off" | "safe">],
        icon: z === "shorts" ? "youtube" : "aspect916",
        checked: zones === z,
        disabled: !vertical,
        hint: vertical ? undefined : tm("zones.vertical"),
        onSelect: () => setZones(z),
      }),
    ),
  ];
  const zoomItems: MenuEntry[] = ZOOMS.map((z) => ({ id: String(z), label: z === "fit" ? tm("zoom.fit") : pct(z), checked: zoom === z, onSelect: () => setZoom(z) }));
  const moreItems: MenuEntry[] = [
    { id: "look", label: tm("menu.lookClaude"), icon: "gaze", agent: true, onSelect: () => void showFrameToClaude() },
    ...(openNotes > 0 ? [{ id: "fix", label: tm("menu.fixNotes"), icon: "notePin", agent: true, hint: String(openNotes), onSelect: () => void fixNotesWithClaude() } as MenuEntry] : []),
    { type: "separator" },
    {
      id: "copy",
      label: tm("menu.copyTime"),
      icon: "copy",
      onSelect: () => {
        const text = clockNow();
        void navigator.clipboard?.writeText(text).then(
          () => toast(`${t("common.copied")} · ${text}`),
          () => {},
        );
      },
    },
    { id: "stage", label: tm("menu.stage"), icon: "aspect169", kbd: "F", onSelect: onStage },
    { id: "full", label: tm("menu.fullscreen"), icon: "fullscreen", onSelect: onFullscreen },
  ];

  return (
    <div className={immersive ? "viewer-head v-head on-stage" : "viewer-head v-head"}>
      <Tooltip label={tm("head.format")}>
        <span className="v-format">
          <b>{aspectLabel(W, H)}</b>
          <span className="v-format-more">
            <span aria-hidden="true">·</span> {W}×{H} <span aria-hidden="true">·</span> {tm("head.fps", { fps: fmt.formatNumber(lang, fps, { maximumFractionDigits: 3 }) })}
          </span>
        </span>
      </Tooltip>
      {motion && motion.done < motion.total && (
        <Pill tone="agent" icon="headMotion" className="v-motion" title={motion.label}>
          {tm("head.motion", { p: fmt.formatPercent(lang, Math.round((motion.done / Math.max(1, motion.total)) * 100)) })}
        </Pill>
      )}
      <Tooltip label={<span className="v-eye-tip">{tm("head.eye")}</span>}>
        <span className="eye v-eye" role="img" tabIndex={0} aria-label={tm("head.eye")}>
          <SlitEye state="open" size={16} />
        </span>
      </Tooltip>
      <span className="v-spacer" />
      <MenuButton items={zoneItems} label={tm("zones.label")} align="end">
        <Button variant="ghost" size="s" icon="zones" className="v-head-btn" data-on={shown !== "off" || undefined} aria-label={`${tm("zones.label")}: ${zonesLabel}`}>
          <span className="v-head-label">{zonesLabel}</span>
        </Button>
      </MenuButton>
      <MenuButton items={zoomItems} label={tm("zoom")} align="end">
        <Button variant="ghost" size="s" className="v-head-btn v-zoom" iconEnd="chevronDown" aria-label={`${tm("zoom")}: ${zoomLabel}`}>
          <span>{zoomLabel}</span>
        </Button>
      </MenuButton>
      <Tooltip
        kbd="N"
        label={
          <span className="v-tip-2">
            <span>{tm("notes.tip")}</span>
            <span>{tm("ink.hint")}</span>
          </span>
        }
      >
        <Button
          variant="ghost"
          size="s"
          icon="notePin"
          className="v-head-btn v-notes-btn"
          aria-pressed={noteMode}
          data-on={noteMode || undefined}
          onClick={() => setState({ noteMode: !getState().noteMode, playing: false })}
        >
          <span className="v-head-label">{tm("notes")}</span>
          {openNotes > 0 && <Count tone="note">{openNotes}</Count>}
        </Button>
      </Tooltip>
      <MenuButton items={moreItems} label={tm("more.label")} align="end">
        <IconButton icon="more" size="s" label={tm("more")} tooltip={false} />
      </MenuButton>
    </div>
  );
}
