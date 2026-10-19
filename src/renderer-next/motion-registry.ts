// The register of every animation the app ships (note 27, rule Х1 and «Проверка каталога»): each one
// has an id from the catalogue and the one job it does — cause and effect of an action, a change of
// state, the progress of a long operation, or what Claude is doing. An animation that is not here
// does not ship: test/logic-ui.mjs reads the built CSS (@keyframes) and every .animate() call in the
// source (a «motion-id: <key>» comment next to it, or «motion-id (file): <key>» in the file's header)
// and fails on anything unregistered, on anything from «Отклонено и почему», and on any endless loop.
//
// Dependency-free on purpose (the test imports it as it ships).

export type MotionJob = "cause" | "state" | "progress" | "claude" | "boot";

export interface MotionEntry {
  /** Id in note 27 «Проверка каталога» (М1…М24), or the catalogue's named row. */
  id: string;
  job: MotionJob;
  /** What it shows, in a few words. */
  shows: string;
}

const E = (id: string, job: MotionJob, shows: string): MotionEntry => ({ id, job, shows });

/** CSS @keyframes that may ship, by name. */
export const CSS_MOTION: Record<string, MotionEntry> = {
  // menus, popovers, dialogs, toasts, drawers, scrims: a change of state, ≤ --dur-slow (capped by the preset)
  "g-pop-in": E("status-change", "state", "a menu or popover opens"),
  "g-pop-in-up": E("status-change", "state", "a menu opens upwards"),
  "g-pop-out": E("status-change", "state", "a menu closes"),
  "g-fade-in": E("status-change", "state", "something appears by opacity"),
  "g-fade-out": E("status-change", "state", "something leaves by opacity"),
  "g-dialog-in": E("status-change", "state", "a dialog opens"),
  "g-dialog-out": E("status-change", "state", "a dialog closes"),
  "g-toast-in": E("М2", "state", "a toast with a result"),
  "ws-fade-in": E("status-change", "state", "a workspace element appears"),
  "ws-fade-out": E("status-change", "state", "the «done» pill leaves after its hold"),
  "ws-pill-in": E("status-change", "state", "Claude's status pill appears"),
  "ws-scrim-in": E("status-change", "state", "a drawer's scrim"),
  "ws-drawer-left": E("status-change", "state", "the Claude drawer opens"),
  "ws-drawer-right": E("status-change", "state", "the side drawer opens"),
  "cmdk-in": E("palette", "state", "the palette opens: opacity ≤ 80 ms (§2.4)"),
  "fv-in": E("М15", "state", "a new draft of «Быстрый» appears: one change of opacity, 0.16 s"),
  "xp-pop": E("М2", "state", "the export is done: the badge appears"),
  "g-slit": E("slit", "progress", "an operation without a percent: ≤ 5 s, then still"),
  "gb-spin": E("М5", "claude", "a running step of Claude's plan: ≤ 5 s, then a still arc"),
  // Claude at work (lilac)
  "tl-afterglow": E("afterglow", "claude", "what Claude changed (1.6 s; 0.8 s in «Студийный»)"),
  "tl-agent-in": E("claude-line", "claude", "the Claude line appears while Claude edits"),
  "tl-agent-out": E("claude-line", "claude", "the Claude line leaves"),
  "tl-ink": E("М8", "claude", "the range Claude touched, on the ruler"),
  "tl-look": E("petrify", "claude", "where Claude looked on the timeline"),
  "v-seen": E("petrify", "claude", "Claude looked at the frame (brackets)"),
  "v-seen-reduced": E("petrify", "claude", "the same, fast variant and «Выкл»"),
  "gb-land": E("М23", "claude", "the frames Claude looked at land in «Что я посмотрел»"),
  "gb-jump-in": E("claude-line", "claude", "«к правке» appears next to Claude's answer"),
  "gb-ph-in": E("status-change", "state", "an example in Claude's empty field (after a blur, never on a timer)"),
  "gph-in": E("presence", "claude", "the badge of the island Claude drives"),
  "sd-dot-in": E("afterglow", "claude", "the «changed by Claude» dot in the Inspector"),
  // the creator's notes
  "v-note-in": E("М9", "state", "a note pinned on the frame"),
  "integ-note-focus": E("М9", "cause", "a note picked on the Board flashes its region"),
  "v-pop": E("status-change", "state", "a card over the viewer"),
  "v-fade": E("status-change", "state", "an overlay over the viewer"),
  // Home, onboarding, activation, Setup, coach (state changes; the intro is kept as is)
  "gh-rise": E("home", "state", "the home appears by one change of opacity"),
  "ob-ws-in": E("onboarding", "state", "the sample workspace of onboarding"),
  "ob-caption-in": E("onboarding", "state", "an onboarding caption"),
  "ob-ask-in": E("onboarding", "state", "the onboarding ask card"),
  "ob-flick": E("snake-verbs", "claude", "the nest's tongue flicks once on a step"),
  "ct-card-in": E("coach", "state", "a tour card"),
  "ct-flick": E("snake-verbs", "claude", "the tour snake's tongue flicks once"),
  "act-enter": E("activation", "state", "the activation screen"),
  "act-cell-in": E("activation", "state", "a code cell is filled"),
  "act-qr-in": E("activation", "state", "the QR code appears"),
  "act-pop": E("М13", "state", "activation succeeded"),
  "act-vt-in": E("activation", "state", "activation step in"),
  "act-vt-out": E("activation", "state", "activation step out"),
  "gs-overlay-in": E("setup", "state", "the preparation screen over the studio"),
  "gs-eye-open": E("setup", "state", "the studio is ready: the eye opens"),
  "gs-crown-in": E("setup", "state", "the crown of heads appears"),
  "gs-tick-pop": E("setup", "state", "a tool finished installing"),
  "gs-rise": E("setup", "state", "the preparation title"),
  "gs-fade": E("setup", "state", "preparation texts"),
  "gs-card-in": E("setup", "state", "tool cards"),
  "gs-done-ring": E("setup", "state", "a tool is ready"),
  "gs-stage-in": E("setup", "state", "a stage line"),
  "gs-ind": E("ВЗ.28", "progress", "a download without a size: 3 passes, then still"),
  "gs-ready": E("setup", "state", "«Открыть студию» is ready"),
  "gs-pill-in": E("setup", "state", "a status pill"),
  "gs-ring-turn": E("ВЗ.28", "progress", "the ring without a percent: 3 turns, then still"),
  "set-stuck": E("status-change", "state", "the settings header's shadow by scroll (no time)"),
  // the boot intro (#g-boot): «Интро — оставить»
  "gb-p": E("intro", "boot", "the strand"),
  "gb-p-short": E("intro", "boot", "the short strand of later launches"),
  "gb-p-done": E("intro", "boot", "the strand's end"),
  "gb-spark": E("intro", "boot", "the head's spark"),
  "gb-out": E("intro", "boot", "the floor leaves"),
  "gb-in": E("intro", "boot", "the lock-up appears"),
  "gb-bloom": E("intro", "boot", "the floor light"),
  "gb-ink": E("intro", "boot", "the mark takes its colour"),
  "gb-pop": E("intro", "boot", "the head"),
  "gb-open": E("intro", "boot", "the eye opens"),
  "gb-eyelit": E("intro", "boot", "the eye lights"),
  "gb-flick": E("intro", "boot", "the tongue"),
  "gb-rise": E("intro", "boot", "the word mark"),
  "gb-line": E("intro", "boot", "the subline"),
  "gb-handoff": E("intro", "boot", "the hand-off to Home"),
};

/** element.animate() call sites, by the key in their «motion-id» comment. */
export const JS_MOTION: Record<string, MotionEntry> = {
  intro: E("intro", "boot", "the launch intro (Intro.tsx)"),
  "member-card": E("М13", "state", "the member card at its first show on a profile: flips in, stone while the snake writes the number, comes alive (ВЗ.12, ≤ 1.1 s, cut by any input)"),
  "snake-coil": E("snake-verbs", "claude", "the snake coils into its nest / uncoils"),
  "snake-blink": E("snake-verbs", "claude", "one blink on a change of state"),
  "onboarding-hop": E("onboarding", "cause", "the nest answers a step change"),
  "onboarding-step": E("onboarding", "state", "an onboarding step in / out"),
  "setup-leave": E("setup", "state", "the preparation screen hands over to the studio"),
  "theme-fade": E("theme", "state", "a theme change: one change of opacity, 0.2 s"),
  "seam-flash": E("seam-flash", "cause", "the creator's ripple: the seam flashes 80 ms"),
  // the Spira window (sprint 5a, spira/tighten.ts): the only motion of the canvas; the person's hand is Т0
  // Decision (spira-ui review, sprint 5a): a stage's Пряди tighten TOGETHER as one 0.24 s motion (same start,
  // duration and easing), stages one after another. No cascade (note 27 §1.3: a cascade only at Т3 ≤ 300 ms,
  // never in «Студийный»), the binding 0.24 s holds for any count of Пряди, and Х2 holds: the stage is the one
  // thing that moves. The earlier per-Прядь sequence squeezed 3+ Пряди to 200/120/60 ms each and was a cascade.
  "spira-tighten": E("М14", "progress", "a stage of a Спира's run starts: its Пряди draw taut together, one 0.24 s motion per stage, stages one at a time (SVG, no beads, Т2)"),
  "spira-first-run": E("М14", "progress", "the first run on a profile (Х5, Т3): its first stage's Пряди tighten once at --dur-peak; any input finishes it"),
};

/** «Отклонено и почему» (note 27): CSS keyframes that must never ship again, with the reason. */
export const REJECTED_MOTION: Record<string, string> = {
  "g-crown-pulse": "pulse of the crown (М10): a loop without news (Х3)",
  "g-hatch": "moving hatch (М3): a loop without news (Х3)",
  "tl-hatch": "moving hatch of a generating clip (М3, Х3)",
  "vo-hatch": "moving hatch of a storyboard shot (М3, Х3)",
  "g-breathe": "breathing nest (Х3)",
  "gb-breathe": "breathing coil in Claude's head row (Х3)",
  "ws-breathe": "breathing status pill (Х3)",
  "tl-breathe": "breathing Claude line glyph (Х3)",
  "ct-breathe": "breathing tour head (Х3)",
  "gh-hairline": "breathing hairline of the empty home frame (М20, Х1, Х3)",
  "g-skel": "flickering skeleton (Х3)",
  "g-scan": "scanning eye (scan line, Х1)",
  "ob-scan": "scanning eye in onboarding (Х1)",
  "gh-pulse": "pulsing live dot (Х3)",
  "ws-blink": "blinking save dot (Х3)",
  "gb-blink": "blinking caret (Х3)",
  "ct-blink": "blinking tour pupil (Х3)",
  "act-ping": "pinging activation dot (Х3)",
  "ob-hint": "pulsing onboarding hint (Х3)",
  "ob-bob": "bobbing onboarding hint (Х3)",
  "gh-drift": "poster drift / zoom on hover (Х1, Х4)",
  "g-mcard-sweep": "glint across the member card (rejected in redaction 2)",
};

/** Rejected motions written in code, found by what they did (regular expressions over src/renderer*). */
export const REJECTED_CODE: { pattern: string; why: string }[] = [
  { pattern: String.raw`clipPath:\s*\[\s*` + "`circle\\(", why: "circular theme reveal (Х1, Х4)" },
  { pattern: String.raw`className="v-glow"|<FrameGlow\b`, why: "frame glow around the viewer (Х1)" },
  { pattern: String.raw`translateX\(-5px\)`, why: "shaking an input on an error (errors say why, without shaking)" },
  { pattern: String.raw`setInterval\(\(\) => setPhIndex`, why: "placeholder examples rotating on a timer (Х3)" },
];
