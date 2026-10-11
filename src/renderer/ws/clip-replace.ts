// «Заменить…» (DESIGN §4.6 clip menu, §4.9 Inspector ⋯): another file in a clip's place. The engine
// keeps the clip's start, length (as far as the new file allows), speed, sound, fades and effects:
// one timeline.setClip { patch: { mediaId } } call, so one undo step. The timeline's context menu and
// the Inspector's ⋯ menu show the same list (media that fit the track, a file from disk, Claude).
import type { MenuEntry, IconName } from "../../renderer-next";
import type { MediaItem, Project } from "../../shared/types";
import { importMedia } from "../App";
import { askClaude } from "../components/CommandStrip";
import { findClip, getState, rpc, select, toast } from "../store";
import { mediaName, templatesNow } from "./side-templates";
import { durationLabel } from "./timeline-format";
import { tm } from "./timeline.messages";

const MEDIA_ICON: Record<string, IconName> = { video: "film", image: "image", motion: "trackMotion", audio: "trackAudio" };

/** Media that can take this clip's place: pictures on a picture track, sound on an audio track. */
export function replaceCandidates(p: Project, clipId: string): MediaItem[] {
  const f = findClip(p, clipId);
  if (!f || f.clip.kind === "text") return [];
  return p.media.filter((x) => x.id !== f.clip.mediaId && (f.track.kind === "video" ? x.hasVideo : x.hasAudio));
}

/** Swap the clip's media in place (one undo step). */
export async function replaceClipMedia(clipId: string, mediaId: string): Promise<boolean> {
  const p = getState().project;
  const media = p?.media.find((x) => x.id === mediaId);
  const r = await rpc("timeline.setClip", { clipId, patch: { mediaId } });
  if (!r) return false;
  select([clipId]);
  if (media) toast(tm.t("replace.done", { name: mediaName(media, templatesNow()) }), "info", { undo: true });
  return true;
}

/** Pick a file on disk, import it and put it in the clip's place. */
export async function replaceFromFile(clipId: string): Promise<boolean> {
  const added = ((await importMedia()) || []) as MediaItem[];
  const p = getState().project;
  if (!added.length || !p) return false;
  const fits = replaceCandidates(p, clipId);
  const pick = added.find((m) => fits.some((x) => x.id === m.id));
  if (!pick) {
    toast(tm.t("replace.noFit"), "error");
    return false;
  }
  return replaceClipMedia(clipId, pick.id);
}

/** The «Заменить на» menu: up to 14 recent fitting files, a file from disk, or Claude picks one. */
export function replaceMenu(p: Project, clipId: string, lang: Parameters<typeof durationLabel>[0]): MenuEntry[] {
  const f = findClip(p, clipId);
  if (!f) return [];
  const fits = replaceCandidates(p, clipId);
  const tpls = templatesNow();
  const items: MenuEntry[] = fits
    .slice(-14)
    .reverse()
    .map((x) => ({
      id: `r-${x.id}`,
      label: mediaName(x, tpls),
      icon: MEDIA_ICON[x.kind === "image" ? "image" : x.kind === "motion" ? "motion" : x.hasVideo ? "video" : "audio"],
      hint: x.kind === "image" ? undefined : durationLabel(lang, x.duration, tm.t("unit.s")),
      onSelect: () => void replaceClipMedia(clipId, x.id),
    }));
  if (!items.length) items.push({ id: "none", label: tm.t("replace.none"), disabled: true });
  items.push({ type: "separator" });
  items.push({ id: "file", label: tm.t("replace.file"), icon: "folder", onSelect: () => void replaceFromFile(clipId) });
  items.push({
    id: "ask",
    label: tm.t("replace.ask"),
    icon: "sparkle",
    agent: true,
    onSelect: () => {
      select([clipId]);
      void askClaude(tm.t("replace.prompt", { name: f.clip.name }));
    },
  });
  return items;
}
