// Transport HUD (DESIGN §5.5): a glass pill on the stage (.on-stage), centred 12 px above the bottom.
// |◁ ◁ ▶ ▷ ▷| · timecode «0:12,3 / 0:48» · loop · volume · full screen. Play is a 36 px paper circle
// that morphs ▶↔‖ over 140 ms. The timecode toggles Human/Pro on click, takes a typed time on
// double-click (or F2 / Shift+Enter on the focused timecode) and grows to 18/22 while scrubbing.
// Shortcuts stay global (App.tsx).
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { Icon, IconButton, Tooltip, cx } from "../../renderer-next";
import { getState, lastFrameTime, seek, setPlaying, stepFrames, toast, useStore } from "../store";
import { fmtHuman, fmtPro, setTimeMode, timeMode } from "./time";
import { parseTime } from "./viewer-actions";
import { vm } from "./viewer.messages";

/** Seeks closer than this while paused read as scrubbing (ruler drag, held arrow keys). */
const SCRUB_GAP_MS = 160;
const SCRUB_HOLD_MS = 320;

function useScrubbing(): boolean {
  const nonce = useStore((s) => s.seekNonce);
  const playing = useStore((s) => s.playing);
  const [on, setOn] = useState(false);
  const last = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const now = performance.now();
    const quick = now - last.current < SCRUB_GAP_MS;
    last.current = now;
    if (playing || !quick) return;
    setOn(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), SCRUB_HOLD_MS);
  }, [nonce, playing]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return on;
}

/** «0:12,3 / 0:48» (Human) or «00:00:12:08 / 00:00:48:00» (Pro). `.tc` holds only the running time. */
function Timecode({ fps, duration }: { fps: number; duration: number }) {
  const tm = vm.useT();
  const playhead = useStore((s) => s.playhead);
  const mode = useStore((s) => timeMode(s.prefs));
  const scrubbing = useScrubbing();
  const [edit, setEdit] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  const pro = mode === "pro";
  // after Enter / Esc in the field, the keyboard returns to the timecode (a blur does not steal it)
  useEffect(() => {
    if (edit !== null || !refocus.current) return;
    refocus.current = false;
    btn.current?.focus({ preventScroll: true });
  }, [edit]);
  const cur = pro ? fmtPro(playhead, fps) : fmtHuman(playhead);
  const end = pro ? fmtPro(duration, fps) : fmtHuman(duration, { tenths: false });
  const cut = pro ? cur.lastIndexOf(":") : -1;

  const openField = (asPro: boolean) => {
    setBad(false);
    setEdit(asPro ? fmtPro(playhead, fps) : fmtHuman(playhead));
  };
  const onClick = (e: MouseEvent) => {
    const next = pro ? "human" : "pro";
    setTimeMode(next);
    // a double click arrives as two clicks: the second toggle restores the mode, and the field opens
    if (e.detail === 2) openField(next === "pro");
  };
  // keyboard: F2 (or Shift/Alt+Enter) types a time; plain Enter / Space toggle the mode like a click
  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "F2" || (e.key === "Enter" && (e.shiftKey || e.altKey))) {
      e.preventDefault();
      e.stopPropagation();
      openField(pro);
    }
  };
  const commit = () => {
    if (edit === null) return;
    const t = parseTime(edit, fps, getState().playhead, pro);
    if (t === null) {
      setBad(true);
      toast(tm("tc.bad"), "error");
      return;
    }
    seek(t);
    refocus.current = true;
    setEdit(null);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      refocus.current = true;
      setEdit(null);
    }
  };

  if (edit !== null) {
    return (
      <span className="v-tc" data-editing="">
        <input
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          className="v-tc-input"
          value={edit}
          aria-label={tm("tc.edit")}
          aria-invalid={bad || undefined}
          spellCheck={false}
          onChange={(e) => (setEdit(e.target.value), setBad(false))}
          onKeyDown={onKey}
          onBlur={() => setEdit(null)}
          style={{ "--chars": Math.max(cur.length, 6) } as CSSProperties}
        />
        <span className="dur">/ {end}</span>
      </span>
    );
  }
  return (
    <Tooltip label={pro ? tm("tc.toHuman") : tm("tc.toPro")}>
      <button
        ref={btn}
        type="button"
        className="v-tc"
        data-scrubbing={scrubbing || undefined}
        data-mode={mode}
        aria-label={tm("tc.label", { t: cur, d: end })}
        aria-keyshortcuts="F2"
        onClick={onClick}
        onKeyDown={onButtonKey}
      >
        <span className="tc" style={{ "--chars": cur.length } as CSSProperties}>
          {cut > 0 ? (
            <>
              {cur.slice(0, cut)}
              <span className="ff">{cur.slice(cut)}</span>
            </>
          ) : (
            cur
          )}
        </span>
        <span className="dur">/ {end}</span>
      </button>
    </Tooltip>
  );
}

/** Volume: icon toggles mute; a small glass slider rises on hover or keyboard focus. */
function Volume({ volume, setVolume }: { volume: number; setVolume: (v: number) => void }) {
  const tm = vm.useT();
  const before = useRef(1);
  const muted = volume <= 0;
  return (
    <span className="v-vol">
      <IconButton
        icon={muted ? "volumeOff" : "volume"}
        label={muted ? tm("unmute") : tm("mute")}
        onClick={() => {
          if (muted) setVolume(before.current || 1);
          else {
            before.current = volume;
            setVolume(0);
          }
        }}
      />
      <span className="v-vol-pop">
        <input
          type="range"
          className="g-slider v-vol-slider"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          aria-label={tm("volume")}
          aria-valuetext={`${Math.round(volume * 100)} %`}
          style={{ "--val": `${volume * 100}%` } as CSSProperties}
          onChange={(e) => setVolume(Number(e.target.value))}
        />
      </span>
    </span>
  );
}

export interface TransportHudProps {
  fps: number;
  duration: number;
  loop: boolean;
  setLoop: (v: boolean) => void;
  volume: number;
  setVolume: (v: number) => void;
  fullscreen: boolean;
  onFullscreen: () => void;
}

export function TransportHud({ fps, duration, loop, setLoop, volume, setVolume, fullscreen, onFullscreen }: TransportHudProps) {
  const tm = vm.useT();
  const playing = useStore((s) => s.playing);
  return (
    <div className="transport v-hud g-glass on-stage" role="group" aria-label={tm("transport")} data-playing={playing || undefined}>
      <div className="v-hud-nav">
        <IconButton className="v-hud-skip" icon="skipStart" label={tm("start")} kbd="Home" onClick={() => seek(0)} />
        <IconButton icon="stepBack" label={tm("back")} kbd="Left" onClick={() => stepFrames(-1)} />
        <Tooltip label={playing ? tm("pause") : tm("play")} kbd="Space">
          <button type="button" className={cx("v-play", "play")} aria-label={playing ? tm("pause") : tm("play")} onClick={() => setPlaying(!getState().playing)}>
            <Icon className="v-play-i" name="play" size={18} data-on={!playing || undefined} />
            <Icon className="v-play-i" name="pause" size={18} data-on={playing || undefined} />
          </button>
        </Tooltip>
        <IconButton icon="stepFwd" label={tm("fwd")} kbd="Right" onClick={() => stepFrames(1)} />
        <IconButton className="v-hud-skip" icon="skipEnd" label={tm("end")} kbd="End" onClick={() => seek(lastFrameTime(getState().project))} />
      </div>
      <span className="v-hud-sep" aria-hidden="true" />
      <Timecode fps={fps} duration={duration} />
      <span className="v-hud-sep v-hud-opt" aria-hidden="true" />
      <div className="v-hud-tools">
        <IconButton className="v-hud-opt" icon="loop" label={tm("loop")} pressed={loop} onClick={() => setLoop(!loop)} />
        <span className="v-hud-opt">
          <Volume volume={volume} setVolume={setVolume} />
        </span>
        <IconButton icon={fullscreen ? "fullscreenExit" : "fullscreen"} label={fullscreen ? tm("fullscreen.exit") : tm("fullscreen")} onClick={onFullscreen} />
      </div>
    </div>
  );
}
