// What the UI knows about each component: order, group, glyph, whether «Установить всё нужное»
// takes it, and a size estimate for when the main process has not answered yet.
import type { IconName } from "../icons";
import type { ComponentId, ComponentInfo } from "./types";

export interface ComponentMeta {
  id: ComponentId;
  /** "need": installed by «Установить всё нужное»; "optional": opt-in on its own card */
  group: "need" | "optional";
  /** a glyph from the icon set, or short letters drawn in the tile («UZ») */
  glyph: IconName | { letters: string };
  /** the default size (bytes) before components.list answers */
  size: number;
}

const MB = 1024 * 1024;

export const CATALOG: readonly ComponentMeta[] = [
  { id: "ffmpeg", group: "need", glyph: "film", size: 95 * MB },
  { id: "speech", group: "need", glyph: "headEars", size: 820 * MB },
  { id: "ytdlp", group: "need", glyph: "link", size: 18 * MB },
  { id: "speech-uz", group: "optional", glyph: { letters: "UZ" }, size: 2970 * MB },
  { id: "claude", group: "optional", glyph: "coil", size: 72 * MB },
];

export const COMPONENT_IDS: readonly ComponentId[] = CATALOG.map((c) => c.id);
/** «Установить всё нужное», in this order */
export const RECOMMENDED: readonly ComponentId[] = CATALOG.filter((c) => c.group === "need").map((c) => c.id);

export function metaOf(id: ComponentId): ComponentMeta {
  return CATALOG.find((c) => c.id === id) ?? CATALOG[0];
}

/** Placeholder rows (state unknown) so the screen has its shape before the first answer. */
export function placeholder(id: ComponentId): ComponentInfo {
  return { id, required: id === "ffmpeg", state: "missing", sizeHint: metaOf(id).size };
}

/** A tool the creator can use right now. */
export function isUsable(c: ComponentInfo | undefined | null): boolean {
  return !!c && (c.state === "ready" || c.state === "external");
}
