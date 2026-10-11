// Keyboard shortcuts of the workspace (App.tsx key handler), for Settings › Горячие клавиши.
// Labels are the palette's command labels, so a command reads the same in both places.
import { pm } from "./dialogs.messages";

export type ShortcutGroup = "playback" | "editing" | "panels" | "claude" | "general";
export type LayoutId = "edit" | "create" | "review" | "motion";

export interface ShortcutDef {
  /** palette message key of the label (for «Раскладка: …» the layout fills {l}) */
  label: Parameters<typeof pm.t>[0];
  /** alternatives, each a «Ctrl+Shift+Z» combo */
  keys: string[];
  group: ShortcutGroup;
  /** the combo is pressed twice (Esc Esc) */
  twice?: boolean;
  layout?: LayoutId;
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ["playback", "editing", "panels", "claude", "general"];

export const SHORTCUTS: readonly ShortcutDef[] = [
  { group: "playback", label: "cmd.play", keys: ["Space", "L"] },
  { group: "playback", label: "cmd.pause", keys: ["K"] },
  { group: "playback", label: "cmd.back5", keys: ["J"] },
  { group: "playback", label: "cmd.prevframe", keys: ["Left"] },
  { group: "playback", label: "cmd.nextframe", keys: ["Right"] },
  { group: "playback", label: "cmd.prevsec", keys: ["Shift+Left"] },
  { group: "playback", label: "cmd.nextsec", keys: ["Shift+Right"] },
  { group: "playback", label: "cmd.start", keys: ["Home"] },
  { group: "playback", label: "cmd.end", keys: ["End"] },
  { group: "playback", label: "cmd.stage", keys: ["F", "Ctrl+."] },
  { group: "editing", label: "cmd.split", keys: ["S"] },
  { group: "editing", label: "cmd.delete", keys: ["Del"] },
  { group: "editing", label: "cmd.ripple", keys: ["Shift+Del"] },
  { group: "editing", label: "cmd.selectall", keys: ["Ctrl+A"] },
  { group: "editing", label: "cmd.deselect", keys: ["Esc"] },
  { group: "editing", label: "cmd.undo", keys: ["Ctrl+Z"] },
  { group: "editing", label: "cmd.redo", keys: ["Ctrl+Y", "Ctrl+Shift+Z"] },
  { group: "editing", label: "cmd.text", keys: ["T"] },
  { group: "editing", label: "cmd.marker", keys: ["M"] },
  { group: "editing", label: "cmd.note", keys: ["N"] },
  { group: "editing", label: "cmd.zoomin", keys: ["+"] },
  { group: "editing", label: "cmd.zoomout", keys: ["−"] },
  { group: "editing", label: "cmd.fit", keys: ["Shift+Z"] },
  { group: "panels", label: "cmd.layout", layout: "edit", keys: ["Ctrl+1"] },
  { group: "panels", label: "cmd.layout", layout: "create", keys: ["Ctrl+2"] },
  { group: "panels", label: "cmd.layout", layout: "review", keys: ["Ctrl+3"] },
  { group: "panels", label: "cmd.layout", layout: "motion", keys: ["Ctrl+4"] },
  { group: "panels", label: "keys.voices", keys: ["Ctrl+J"] },
  { group: "panels", label: "keys.side", keys: ["Ctrl+\\"] },
  { group: "panels", label: "cmd.transcript", keys: ["Ctrl+Shift+T"] },
  { group: "claude", label: "cmd.askSel", keys: ["Ctrl+Enter"] },
  { group: "claude", label: "cmd.brain", keys: ["Ctrl+Shift+J"] },
  { group: "claude", label: "cmd.stopClaude", keys: ["Esc"], twice: true },
  { group: "general", label: "cmd.palette", keys: ["Ctrl+K"] },
  { group: "general", label: "cmd.settings", keys: ["Ctrl+,"] },
  { group: "general", label: "cmd.keysSheet", keys: ["?"] },
  { group: "general", label: "cmd.save", keys: ["Ctrl+S"] },
  { group: "general", label: "cmd.saveAs", keys: ["Ctrl+Shift+S"] },
  { group: "general", label: "cmd.open", keys: ["Ctrl+O"] },
  { group: "general", label: "cmd.import", keys: ["Ctrl+I"] },
  { group: "general", label: "cmd.export", keys: ["Ctrl+E"] },
  { group: "general", label: "cmd.home", keys: ["Ctrl+Shift+H"] },
];
