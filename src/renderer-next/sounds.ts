// The studio's in-app sounds (note 27 §3.5) and the gate that decides when one may play. The files are
// synthesised offline (assets/sounds/make-sounds.mjs), ≤ 300 ms, −27 LUFS: удар (strike), взгляд (look),
// свивание (coil).
//
// Scope (the plan's order, kept after the review of 18.10.2026): ВЗ.33 delivers the VIDEO set
// (assets/sounds/video, −14 LUFS, the 1 s logo) for the moments' videos and the film. In-app sounds are
// ВЗ.20 (P3, with a sound engineer; §3.5 names the in-app set удар, вылупление, кольцо). Until ВЗ.20 lands this build does not offer them: IN_APP_SOUNDS is
// off, Settings shows no switch, and nothing plays whatever a saved preference says. The gate and the
// controller's wiring stay ready, so ВЗ.20 swaps the files (look → hatch) and turns the constant on.
//
// The gate, as ВЗ.20 will ship it:
//   • OFF by default: Settings › Внешний вид › «Звуки студии» (UiPrefs.sounds) turns them on;
//   • quiet with reduced motion: under «Движение: Выкл» (or the system's reduced motion while no preset
//     is chosen) no sound plays — a sound belongs to a moment of the snake, and those moments are gone;
//   • never during playback (the creator is listening to the film), never for an error (§3.5), never the
//     only carrier of meaning (every sound has its text and aria-live already);
//   • one sound at a time and the same sound at most once per 400 ms (a 7-cut plan is one knock, not seven).
// The files reach the app through the renderer bundle (media-src 'self').
import strikeUrl from "../../assets/sounds/ui/strike.wav";
import lookUrl from "../../assets/sounds/ui/look.wav";
import coilUrl from "../../assets/sounds/ui/coil.wav";
import { getUiPrefs } from "./prefs";
import { isReducedMotion } from "./theme";

export type UiSound = "strike" | "look" | "coil";

/** The snake's verbs that have a sound: the knock of a cut, the look, the coil home («готово»). */
export function soundForVerb(verb: string): UiSound | null {
  return verb === "strike" || verb === "remove" ? "strike" : verb === "look" ? "look" : verb === "done" ? "coil" : null;
}
export const UI_SOUND_URLS: Record<UiSound, string> = { strike: strikeUrl, look: lookUrl, coil: coilUrl };

/** ВЗ.20: in-app sounds are offered (the switch in Settings, the gate open to the creator's preference). */
export const IN_APP_SOUNDS: boolean = false;
/** Tests (unpacked builds) exercise the gate as ВЗ.20 will ship it. */
let preview = false;
/** Are in-app sounds offered in this build? */
export function inAppSounds(): boolean {
  return IN_APP_SOUNDS || preview;
}

const GAP_MS = 400;
const last: Partial<Record<UiSound, number>> = {};
let current: HTMLAudioElement | null = null;
/** What the gate decided last (tests): played, or why not. */
let lastDecision: { sound: UiSound; played: boolean; reason?: string } | null = null;
/** Tests keep the speakers silent: the gate decides as usual, nothing reaches the audio device. */
let testMuted = false;

/** Is the film playing? The editor registers its store here (renderer-next knows no editor state). */
let playbackProbe: () => boolean = () => false;
export function setPlaybackProbe(fn: () => boolean): () => void {
  playbackProbe = fn;
  return () => {
    if (playbackProbe === fn) playbackProbe = () => false;
  };
}

/** Sounds are on: offered in this build (ВЗ.20) and the creator turned «Звуки студии» on (default off). */
export function soundsOn(): boolean {
  return inAppSounds() && getUiPrefs().sounds === true;
}

/** Why a sound would not play now ("" = it plays). */
export function soundBlocked(opts: { playing?: boolean } = {}): string {
  if (!inAppSounds()) return "later";
  if (!soundsOn()) return "off";
  if (isReducedMotion()) return "reduced-motion";
  if (opts.playing ?? playbackProbe()) return "playback";
  return "";
}

/** Plays one of the studio's sounds when the rules above allow it. Returns whether it played. */
export function playUiSound(sound: UiSound, opts: { playing?: boolean; force?: boolean } = {}): boolean {
  const why = opts.force ? (!inAppSounds() ? "later" : soundsOn() ? "" : "off") : soundBlocked(opts);
  const now = performance.now();
  const recent = !opts.force && now - (last[sound] ?? -Infinity) < GAP_MS;
  if (why || recent) {
    lastDecision = { sound, played: false, reason: why || "repeat" };
    return false;
  }
  last[sound] = now;
  if (testMuted) {
    lastDecision = { sound, played: true };
    return true;
  }
  try {
    current?.pause();
    const a = new Audio(UI_SOUND_URLS[sound]);
    a.volume = 1;
    current = a;
    void a.play().catch(() => {
      /* no audio device or autoplay policy: silence, never an error */
    });
  } catch {
    lastDecision = { sound, played: false, reason: "audio" };
    return false;
  }
  lastDecision = { sound, played: true };
  return true;
}

// Tests (unpacked builds only, 13 №346): the gate's last decision, without listening to the speakers.
if (typeof window !== "undefined" && !(window as unknown as { gargona?: { app?: { packaged?: boolean } } }).gargona?.app?.packaged)
  (window as unknown as Record<string, unknown>).__gargonaSounds = {
    last: () => lastDecision,
    urls: UI_SOUND_URLS,
    blocked: soundBlocked,
    on: soundsOn,
    play: playUiSound,
    mute: (v: boolean) => {
      testMuted = v;
    },
    /** open the gate as ВЗ.20 will ship it (this build keeps in-app sounds off) */
    preview: (v: boolean) => {
      preview = v;
    },
    offered: inAppSounds,
  };
