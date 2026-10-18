import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Clip, MediaItem, Project, Track } from "../../shared/types";
import { focusComposer, importMedia } from "../App";
import { Button, Chip, Icon, SLIT_MS, useT, waitText } from "../../renderer-next";
import { assetMediaUrl, getState, lastFrameTime, projectDuration, rpc, setPlaying, setPrefs, setState, subscribeStore, toast, useStore } from "../store";
import { ViewerHead, type Zoom } from "../ws/viewer-head";
import { TransportHud } from "../ws/viewer-hud";
import { NotesLayer, type FrameGeom } from "../ws/viewer-notes";
import { InkLasso } from "../ws/viewer-ink";
import { ZonesOverlay, PLATFORM_ZONES, type ZoneMode } from "../ws/viewer-zones";
import { LinkMarkerPlate } from "../ws/link-markers";
import { useToastBridge } from "../ws/viewer-toasts";
import { onFullscreenChange, onStageModeOff, toggleFullscreen, toggleStageMode } from "../ws/viewer-actions";
import { defaultSpeechLanguage } from "../ws/local-prefs";
import { setTranscribing } from "../ws/side-state";
import { vm } from "../ws/viewer.messages";
import "../ws/viewer.css";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/*
 * Viewer engine.
 *
 * Every video track owns a small pool of surfaces: 3 <video>, 2 <img> and 2 motion <iframe>s.
 * Exactly one surface of a track is "shown" (opacity = clip opacity); the others stay rendered
 * at opacity 0 so they keep decoding and painting off screen (a visibility:hidden cross-origin
 * iframe is throttled and never becomes ready, and a hidden layer costs a blank frame when it
 * appears). A new clip is loaded and seeked in a staged surface, and the shown surface only
 * changes once the staged one has presented the wanted frame (requestVideoFrameCallback) or
 * decoded its still / composition. The next clip of each track is pre-warmed the same way, so
 * clip boundaries never show black and never wait for a load. Video frames reach the compositor
 * without waiting for a style commit, so a surface hidden a moment ago is never sought to another
 * frame (it would flash), and a playing clip is paused just before its out point (it holds its last
 * frame until the cut is on screen instead of presenting the frame past it).
 *
 * Time: paused positions are whole frames and media seeks go to the frame centre. While playing
 * the clock follows the media on screen (topmost video, else audio): it waits while that media
 * starts or switches, and other media is pulled in sync by nudging playbackRate. A pause keeps the
 * frame on screen (also one the element presents right after the pause) and the playhead names it.
 * Overlays (text layers, motion seeks) follow `displayT`, the time all video layers have caught up to.
 */

const VIDEO_SLOTS = 3;
const STILL_SLOTS = 2;
const MOTION_SLOTS = 2;
const AUDIO_SLOTS = 2;
/** Show a staged surface anyway when it is not ready after this long (broken or very slow media), if it has a frame. */
const SWAP_TIMEOUT_MS = 1500;
/**
 * A surface hidden less than this long ago is not seeked to another frame: its opacity 0 may not have
 * reached the compositor yet, while a decoded video frame goes there directly (it would flash).
 */
const HIDE_GUARD_MS = 60;
/** After a pause the element may still present a frame it had queued: the playhead follows it this long. */
const PAUSE_SETTLE_MS = 120;
/** A track waiting this long for its next picture shows a small loading hint over the held one. */
const LOADING_HINT_MS = 400;
/**
 * Paused, settled and quiet this long: the frame loop sleeps (note 27 Х3, «в покое ноль кадров»). Any
 * change of the store, a media or composition event, a decoded still or a new layout wakes it.
 */
const LOOP_IDLE_MS = 500;
const MOTION_TIMEOUT_MS = 4000;
/** How long the clock may wait for the master media to start or switch before it runs free. */
const HOLD_MAX_MS = 300;
/** Overlays wait at most this long for the video layers to catch up after a seek. */
const DISPLAY_LAG_MAX_MS = 700;
const PREWARM_AHEAD_S = 3;
const DRIFT_HARD_S = 0.2;
const DRIFT_SOFT_S = 0.03;
/** A seek counts as landed after this long even when the presented timestamp is off-grid (VFR media). */
const VFR_GRACE_MS = 150;

type SurfKind = "video" | "image" | "motion" | "audio";

interface Surf {
  id: string;
  el: HTMLElement;
  kind: SurfKind;
  /** What is loaded: media URL, or the motion spec key ("" = empty). */
  key: string;
  used: number;
  loadAt: number;
  failed: boolean;
  // media (video / audio)
  want: number; // last seek target (NaN = none)
  wantSeq: number; // presSeq when that seek was issued
  seekAt: number;
  seekedFor: number; // target of the last real seek (want can also be adopted from the frame on screen)
  hiddenAt: number; // when this surface last stopped being the shown one
  endHold: string; // id of the clip whose last frame this element holds (paused just before the out point)
  /** Playing toward a cut: the out point in media time, the clip and one media frame. The element's own
   *  frame callback pauses it on the clip's last frame, so a busy main thread never lets it present the
   *  frame past the out point between two ticks. NaN / "" = no cut ahead. */
  stopAt: number;
  stopClip: string;
  stopFrame: number;
  pendingSeek: boolean; // seek waits for metadata
  presSeq: number; // presented frames (rVFC) / completed seeks (audio)
  presMT: number; // media time of the last presented frame
  syncNonce: number; // aligned to the clock after the last seek / play start
  gain: GainNode | null;
  gainTarget: number;
  rvfc: number;
  // still
  decoded: string;
  // motion
  readyKey: string;
  posted: number;
  /** The clip/time mapping this surface was last shown with (motion seeks follow it). */
  shownWant: Want | null;
}

interface Want {
  kind: SurfKind;
  key: string;
  clip: Clip;
  media: MediaItem;
  local: number; // seconds into the clip (timeline)
  src: number; // media / composition time
  k: number; // media frame index
  target: number; // frame-centre seek target
  mf: number; // media frame rate
  /** Media time span of the timeline frame (media faster than the timeline has several frames in it). */
  winS: number;
  winE: number;
}

interface Master {
  s: Surf;
  clip: Clip;
  mf: number;
}

interface Sync {
  settled: boolean;
  master: Master | null;
}

interface TrackRt {
  surfs: Surf[];
  shown: Surf | null;
  pend: Surf | null;
  pendKey: string;
  pendSince: number;
}

const SETTLED: Sync = { settled: true, master: null };
const STAGED = { opacity: 0 } as const;
/**
 * Staged stills stay at an invisible but non-zero opacity: a fully transparent layer is not rasterized,
 * so showing it would cost a raster pass (the outgoing clip runs on for a frame at the cut).
 */
const STILL_STAGED_OPACITY = "0.002";
const STAGED_STILL = { opacity: STILL_STAGED_OPACITY } as const;
const isMediaSurf = (s: Surf) => s.kind === "video" || s.kind === "audio";

/** Approximate the FFmpeg effect chain with CSS so the viewer matches the export. */
function cssForEffects(effects: Clip["effects"], scale: number, local = 0, duration = 1): { filter: string; transform: string; origin?: string; cover?: boolean } {
  const f: string[] = [];
  const t: string[] = [];
  let origin: string | undefined;
  let cover = false;
  for (const e of effects) {
    const q = e.params;
    switch (e.type) {
      case "eq":
        f.push(`brightness(${1 + (q.brightness ?? 0)}) contrast(${q.contrast ?? 1}) saturate(${q.saturation ?? 1})`);
        break;
      case "blur":
        if ((q.sigma ?? 0) > 0) f.push(`blur(${(q.sigma ?? 0) * scale}px)`);
        break;
      case "hue":
        f.push(`hue-rotate(${q.degrees ?? 0}deg)`);
        break;
      case "grayscale":
        f.push("grayscale(1)");
        break;
      case "sepia":
        f.push("sepia(1)");
        break;
      case "sharpen":
        f.push(`contrast(${1 + 0.1 * (q.amount ?? 1)})`);
        break;
      case "zoom":
        t.push(`scale(${Math.max(1, q.factor ?? 1.2)})`);
        origin = `${(q.x ?? 0.5) * 100}% ${(q.y ?? 0.5) * 100}%`;
        break;
      case "kenburns": {
        const zf = Math.max(1, q.zoomFrom ?? 1);
        const zt = Math.max(1, q.zoomTo ?? 1.25);
        const k = clamp(local / Math.max(0.001, duration), 0, 1);
        t.push(`scale(${zf + (zt - zf) * k})`);
        origin = `${(q.x ?? 0.5) * 100}% ${(q.y ?? 0.5) * 100}%`;
        cover = true;
        break;
      }
      case "flip":
        if (q.horizontal) t.push("scaleX(-1)");
        if (q.vertical) t.push("scaleY(-1)");
        break;
      case "rotate":
        t.push(`rotate(${q.degrees ?? 90}deg)`);
        break;
      default:
        break;
    }
  }
  return { filter: f.join(" "), transform: t.join(" "), origin, cover };
}

/** Clip fade envelope (video opacity and audio gain, like the export's fade/afade). */
function fadeOpacity(clip: Clip, local: number): number {
  let op = 1;
  if (clip.fadeIn > 0 && local < clip.fadeIn) op = Math.min(op, Math.max(0, local / clip.fadeIn));
  if (clip.fadeOut > 0 && clip.duration - local < clip.fadeOut) op = Math.min(op, Math.max(0, (clip.duration - local) / clip.fadeOut));
  return op;
}

type StyleKey = "filter" | "transform" | "transformOrigin" | "opacity" | "objectFit" | "width" | "height";
function setStyle(el: HTMLElement, key: StyleKey, v: string) {
  if (el.style[key] !== v) el.style[key] = v;
}

function motionKey(m: MediaItem): string {
  const mo = m.motion;
  return `${m.path}|${mo?.version ?? 0}|${JSON.stringify(mo?.params || {})}|${mo?.transparent !== false}|${mo?.background || ""}|${m.width}x${m.height}|${m.duration}|${m.fps}`;
}

function motionCfg(m: MediaItem, t: number) {
  // rev only makes every spec version a distinct URL; the runtime ignores it.
  return { duration: m.duration, fps: m.fps, width: m.width, height: m.height, params: m.motion?.params || {}, transparent: m.motion?.transparent !== false, background: m.motion?.background, mode: "preview", initialTime: t, rev: m.motion?.version ?? 0 };
}

const EPS = 1e-6;
function activeClip(track: Track, t: number): Clip | undefined {
  if (track.muted) return undefined;
  return track.clips.find((c) => c.mediaId && t >= c.start - EPS && t < c.start + c.duration - EPS);
}
function nextClip(track: Track, t: number): Clip | undefined {
  let best: Clip | undefined;
  for (const c of track.clips) if (c.mediaId && c.start > t + EPS && (!best || c.start < best.start)) best = c;
  return best;
}
function prevClip(track: Track, t: number, cur: Clip | undefined): Clip | undefined {
  const before = cur ? cur.start : t;
  let best: Clip | undefined;
  for (const c of track.clips) if (c.mediaId && c !== cur && c.start + c.duration <= before + EPS && (!best || c.start > best.start)) best = c;
  return best;
}
/** b continues a's media without a jump (a split clip). */
function contiguous(a: Clip, b: Clip): boolean {
  return a.mediaId === b.mediaId && a.speed === b.speed && Math.abs(a.inPoint + a.duration * a.speed - b.inPoint) < 0.05;
}
/** The presented frame (timestamp `pt`) is the one that contains `target`. */
function frameMatch(pt: number, target: number, mf: number): boolean {
  return isFinite(pt) && pt <= target + 1e-6 && target - pt < 1 / mf + 1e-4;
}
/**
 * The presented frame is a right picture for w: the frame that contains the target, or (media faster
 * than the timeline) another source frame inside the same timeline frame. Never a frame past the clip.
 */
function accepts(pt: number, w: Want): boolean {
  return frameMatch(pt, w.target, w.mf) || (isFinite(pt) && pt > w.winS + 1e-4 && pt < w.winE - 1e-3);
}

class Viewer {
  private tracks = new Map<string, TrackRt>();
  private refs = new Map<string, (el: HTMLElement | null) => void>();
  private t = 0;
  private displayT = 0;
  private lagSince = 0;
  private nonce = -1;
  private syncNonce = 0;
  private wasPlaying = false;
  private holdSince = 0;
  private master: Master | null = null;
  private lastMt = NaN;
  private mtSince = 0;
  /** While playing: how far ahead of the media clock the next composited frame is (≈ one frame interval). */
  private lead = 0;
  private dtAvg = 1 / 60;
  /** Measured frame-to-screen latency (rVFC expectedDisplayTime - callback time). */
  private latency = 1 / 60;
  /** Measured: a playing video presents the frame at currentTime + presAhead (timeline seconds). */
  private presAhead = 0.02;
  /** Last time the layers were synced to while playing (never goes back: no flip-flop at cuts). */
  private lastSync = 0;
  private raf = 0;
  private running = false;
  /** The frame loop stopped (paused, settled, quiet): wake() starts it again. */
  private sleeping = false;
  /** Last change that may move a picture (store, media, composition, layout). */
  private activeAt = 0;
  private settledLast = true;
  private reported = { time: NaN, playing: false };
  private unsubStore: (() => void) | null = null;
  private lastNow = 0;
  private lastStore = 0;
  private lastReport = 0;
  private ctx: AudioContext | null = null;
  private corsBroken = false;
  private dispListeners = new Set<() => void>();
  private dispFrame = -1;
  private dispValue = 0;
  /** When playback was paused by the user (the playhead follows a frame the element still presents). */
  private pausedAt = 0;
  /** This tick continues playback (no seek, no start). */
  private continuing = false;
  private boxEl: HTMLElement | null = null;
  /** Inspection hook: set to [] to record every seek / load (tests, flash measurements). */
  trace: { at: number; op: "seek" | "load"; id: string; key: string; target: number; hiddenAgo: number }[] | null = null;
  /** Inspection hook: the swap timeout (tests shorten it to exercise the slow-media path). */
  swapTimeout = SWAP_TIMEOUT_MS;
  loop = false;
  volume = 1;
  scale = 1;
  box = { w: 640, h: 360 };

  start() {
    window.addEventListener("message", this.onMessage);
    window.addEventListener("pointerdown", this.onGesture, true);
    window.addEventListener("keydown", this.onGesture, true);
    // only what step() reads can change the picture: a toast, a client's activity or the selection cannot
    let seen = getState();
    this.unsubStore = subscribeStore(() => {
      const s = getState();
      const moved = s.project !== seen.project || s.playing !== seen.playing || s.seekNonce !== seen.seekNonce || s.playhead !== seen.playhead;
      seen = s;
      if (moved) this.wake();
    });
    this.running = true;
    this.sleeping = false;
    this.activeAt = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.unsubStore?.();
    this.unsubStore = null;
    window.removeEventListener("message", this.onMessage);
    window.removeEventListener("pointerdown", this.onGesture, true);
    window.removeEventListener("keydown", this.onGesture, true);
  }

  /** Something may change the picture: run the frame loop again (it sleeps when nothing moves). */
  wake = () => {
    this.activeAt = performance.now();
    if (!this.running || !this.sleeping) return;
    this.sleeping = false;
    this.raf = requestAnimationFrame(this.tick);
  };

  /** Inspection hook: the frame loop is asleep (tests of Х3). */
  isSleeping() {
    return this.sleeping;
  }

  /** The loop still has work: playing, a picture on its way, a pause settling, or a change a moment ago. */
  private busy(now: number): boolean {
    if (this.wasPlaying || !this.settledLast || now - this.activeAt < LOOP_IDLE_MS) return true;
    if (this.pausedAt && now - this.pausedAt < PAUSE_SETTLE_MS * 2) return true;
    if (this.lagSince) return true;
    for (const rt of this.tracks.values()) {
      if (rt.pend) return true;
      for (const s of rt.surfs) {
        if (!isMediaSurf(s) || !s.key || s.failed) continue;
        const m = s.el as HTMLMediaElement;
        if (s.pendingSeek || m.seeking || !m.paused) return true;
      }
    }
    return false;
  }

  /** Overlays (text layers) subscribe to the displayed time. */
  subscribeDisplay = (l: () => void) => {
    this.dispListeners.add(l);
    return () => {
      this.dispListeners.delete(l);
    };
  };
  getDisplay = () => this.dispValue;
  /** The viewer box (carries the loading hint). */
  setBox = (el: HTMLElement | null) => {
    this.boxEl = el;
  };

  /** Stable ref callback per surface slot. */
  ref(trackId: string, kind: SurfKind, n: number) {
    const k = `${trackId}|${kind}|${n}`;
    let f = this.refs.get(k);
    if (!f) {
      f = (el: HTMLElement | null) => {
        this.register(trackId, kind, n, el);
      };
      this.refs.set(k, f);
    }
    return f;
  }

  /** Inspection hook for tests: what each track shows and why. */
  debug() {
    const now = performance.now();
    const out: any = { t: this.t, displayT: this.displayT, master: this.master?.s.id, tracks: {} };
    for (const [id, rt] of this.tracks) {
      out.tracks[id] = {
        shown: rt.shown?.id || null,
        pend: rt.pend?.id || null,
        surfs: rt.surfs.map((s) => {
          const m = isMediaSurf(s) ? (s.el as HTMLMediaElement) : null;
          return { id: s.id, key: s.key.slice(-40), op: s.el.style.opacity, want: s.want, seekedFor: s.seekedFor, presMT: s.presMT, presSeq: s.presSeq, hiddenAgo: now - s.hiddenAt, ct: m?.currentTime, paused: m?.paused, rs: m?.readyState, seeking: m?.seeking, failed: s.failed, gain: s.gain ? s.gainTarget : null, vol: m?.volume, muted: m?.muted, decoded: !!s.decoded, ready: s.readyKey === s.key && !!s.key };
        }),
      };
    }
    return out;
  }

  private register(trackId: string, kind: SurfKind, n: number, el: HTMLElement | null) {
    const id = `${kind}${n}`;
    let rt = this.tracks.get(trackId);
    if (!el) {
      if (!rt) return;
      const i = rt.surfs.findIndex((s) => s.id === id);
      if (i >= 0) {
        const s = rt.surfs[i];
        rt.surfs.splice(i, 1);
        if (rt.shown === s) rt.shown = null;
        if (rt.pend === s) rt.pend = null;
        if (isMediaSurf(s)) (s.el as HTMLMediaElement).pause();
        try {
          s.gain?.disconnect();
        } catch {
          /* ignore */
        }
      }
      if (!rt.surfs.length) this.tracks.delete(trackId);
      return;
    }
    if (!rt) {
      rt = { surfs: [], shown: null, pend: null, pendKey: "", pendSince: 0 };
      this.tracks.set(trackId, rt);
    }
    const old = rt.surfs.find((s) => s.id === id);
    if (old && old.el === el) return;
    if (old) rt.surfs.splice(rt.surfs.indexOf(old), 1);
    const s: Surf = { id, el, kind, key: "", used: 0, loadAt: 0, failed: false, want: NaN, wantSeq: 0, seekAt: 0, seekedFor: NaN, hiddenAt: -1e9, endHold: "", stopAt: NaN, stopClip: "", stopFrame: 0, pendingSeek: false, presSeq: 0, presMT: NaN, syncNonce: -1, gain: null, gainTarget: NaN, rvfc: 0, decoded: "", readyKey: "", posted: NaN, shownWant: null };
    this.wire(s);
    rt.surfs.push(s);
  }

  private wire(s: Surf) {
    if (!isMediaSurf(s)) return;
    const m = s.el as HTMLMediaElement;
    m.addEventListener("loadedmetadata", () => {
      if (s.pendingSeek) {
        s.pendingSeek = false;
        s.wantSeq = s.presSeq;
        s.seekAt = performance.now();
        s.seekedFor = s.want;
        m.currentTime = s.want;
      }
    });
    m.addEventListener("error", () => this.onMediaError(s));
    for (const ev of ["loadedmetadata", "loadeddata", "canplay", "seeked", "playing", "pause", "waiting", "ended", "error"]) m.addEventListener(ev, this.wake);
    const v = m as HTMLVideoElement;
    if (s.kind === "video" && typeof v.requestVideoFrameCallback === "function") {
      const loop = (now: number, md: VideoFrameCallbackMetadata) => {
        s.presSeq++;
        s.presMT = md.mediaTime;
        this.wake();
        // the clip's last frame is on screen and the next one would be past the out point: stop here, frame
        // exact (the tick's own early pause below can come a frame late under load)
        if (s.stopClip && !v.paused && !v.seeking && isFinite(s.stopAt) && md.mediaTime + s.stopFrame * 1.5 >= s.stopAt - 1e-4) {
          v.pause();
          s.endHold = s.stopClip;
        }
        // how long a frame prepared now takes to reach the screen (drives the cut lead while playing)
        const lat = (md.expectedDisplayTime - now) / 1000;
        if (lat >= 0 && lat < 0.1) this.latency += (lat - this.latency) * 0.1;
        // how far the presented frame runs ahead of currentTime while playing (decides when a clip's last frame is due)
        if (!v.paused && !v.seeking && v.playbackRate > 0) {
          const ahead = (md.mediaTime - v.currentTime) / v.playbackRate;
          if (ahead > -0.05 && ahead < 0.15) this.presAhead += (ahead - this.presAhead) * 0.15;
        }
        s.rvfc = v.requestVideoFrameCallback(loop);
      };
      s.rvfc = v.requestVideoFrameCallback(loop);
      v.addEventListener("loadeddata", () => {
        v.cancelVideoFrameCallback(s.rvfc);
        s.rvfc = v.requestVideoFrameCallback(loop);
      });
    } else {
      m.addEventListener("seeked", () => {
        s.presSeq++;
        s.presMT = m.currentTime;
      });
    }
  }

  private onMediaError(s: Surf) {
    const m = s.el as HTMLMediaElement;
    const url = s.key;
    if (!url) return;
    if (m.crossOrigin === null || this.corsBroken) {
      s.failed = true;
      return;
    }
    // Media is loaded in CORS mode so it can be routed through WebAudio (gain above 100 %).
    // If that is what failed, fall back to plain loading (and element volume) for good.
    fetch(url, { mode: "cors" }).then(
      (r) => {
        r.body?.cancel().catch(() => {});
        if (s.key === url) s.failed = true;
      },
      () => {
        this.corsBroken = true;
        if (s.key !== url) return;
        m.removeAttribute("crossorigin");
        s.want = NaN;
        m.src = url;
      },
    );
  }

  private onGesture = () => {
    if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
  };

  private onMessage = (e: MessageEvent) => {
    if (!e.data || e.data.type !== "gargona-ready") return;
    this.wake();
    const now = performance.now();
    for (const rt of this.tracks.values())
      for (const s of rt.surfs)
        if (s.kind === "motion" && s.key && (s.el as HTMLIFrameElement).contentWindow === e.source && now - s.loadAt > 10) {
          s.readyKey = s.key;
          s.posted = NaN; // seeks posted while the document loaded were lost
        }
  };

  private tick = (now: number) => {
    try {
      this.step(now);
    } catch (err) {
      console.error("[viewer]", err);
    }
    if (!this.running) return;
    if (this.busy(now)) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    // Nothing moves: sleep until something changes (Х3). The control server learns the resting time once.
    this.sleeping = true;
    this.lastNow = 0;
    if (this.reported.time !== this.t || this.reported.playing) this.report(false);
  };

  private report(playing: boolean) {
    this.reported = { time: this.t, playing };
    window.gargona.rpc("playback.report", { time: this.t, playing });
  }

  private step(now: number) {
    const s = getState();
    const project = s.project;
    const fps = project?.fps || 30;
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    if (dt > 0) this.dtAvg += (Math.min(dt, 0.05) - this.dtAvg) * 0.1;
    let seeked = false;
    if (s.seekNonce !== this.nonce) {
      this.nonce = s.seekNonce;
      this.t = s.playhead;
      this.syncNonce++;
      this.holdSince = 0;
      seeked = true;
    }
    const dur = projectDuration(project);
    let playing = s.playing && !!project;
    if (playing) {
      if (!this.wasPlaying) {
        this.syncNonce++;
        this.holdSince = 0;
      }
      let t = this.t;
      if (!seeked && this.wasPlaying) {
        const m = this.master;
        const mt = m ? this.clockOf(m) : NaN;
        if (m && m.s.endHold) t += dt; // the master holds its last frame for the cut: the clock runs on
        else if (m && this.healthy(m, mt, now) && Math.abs(mt - t) < 0.5) {
          t = Math.max(t, mt); // follow the media on screen, never backwards
          this.holdSince = 0;
        } else if (m && !m.s.failed && (!this.holdSince || now - this.holdSince < HOLD_MAX_MS)) {
          if (!this.holdSince) this.holdSince = now; // wait for it to start / switch
        } else t += dt;
      }
      // stop when the next frame on screen would already be past the end; a stop keeps one display frame of
      // margin, because a paused element still presents the frame it had queued (a frame past the out point)
      const ahead = !seeked && this.wasPlaying ? this.leadTime() : 0;
      const margin = !this.loop && ahead > 0 ? this.dtAvg : 0;
      if (dur > 0 && t + ahead + margin >= dur - EPS) {
        if (this.loop) {
          t = 0;
          this.syncNonce++;
          this.holdSince = 0;
          seeked = true;
        } else {
          t = lastFrameTime(project); // hold the last frame instead of the empty end
          playing = false;
          setPlaying(false);
          setState({ playhead: t });
          this.wasPlaying = false;
        }
      }
      this.t = t;
    } else if (this.wasPlaying && !seeked) {
      // Paused: stay on the frame that is on screen instead of jumping to the clock.
      this.t = this.adoptDisplayed(project, fps);
      this.pausedAt = now;
      setState({ playhead: this.t });
    } else if (!seeked && this.pausedAt && now - this.pausedAt < PAUSE_SETTLE_MS) {
      // The paused element can still present a frame it had queued: the pause keeps that picture, and the
      // playhead / timecode name it (otherwise the next step would land on the frame already shown).
      const t = this.adoptDisplayed(project, fps);
      if (t !== this.t) {
        this.t = t;
        setState({ playhead: t });
      }
    }
    if (seeked || playing) this.pausedAt = 0;

    // Cuts and overlays are decided for the moment the next frame reaches the screen, not for "now":
    // otherwise the outgoing clip shows a frame past its out point for one vsync at every cut.
    const continuing = playing && !seeked && this.wasPlaying;
    this.continuing = continuing;
    this.lead = continuing ? this.leadTime() : 0;
    let t = this.t + this.lead;
    if (continuing) t = Math.max(t, this.lastSync);
    if (dur > 0) t = Math.min(t, dur - 0.5 / fps); // stay inside the last frame (the end itself shows nothing)
    this.lastSync = t;
    let settled = true;
    let vMaster: Master | null = null;
    let aMaster: Master | null = null;
    if (project) {
      const masters: (Master | null)[] = [];
      const later: { rt: TrackRt; track: Track; clip?: Clip; w: Want | null; i: number }[] = [];
      project.tracks.forEach((track, i) => {
        if (track.kind === "text") return;
        const rt = this.tracks.get(track.id);
        if (!rt) return;
        const { clip, w } = this.resolve(track, project, t);
        if (!w || w.kind !== "video") return void later.push({ rt, track, clip, w, i });
        const r = this.syncTrack(rt, track, project, t, clip, w, playing, now, false);
        if (!r.settled) settled = false;
        masters[i] = r.master;
      });
      // The other layers change together with the video layers: after a jump, while a video layer still
      // waits for its frame, titles, stills and gaps keep matching the picture that is on screen.
      let hold = false;
      if (!playing && !settled) {
        if (!this.lagSince) this.lagSince = now;
        hold = now - this.lagSince <= DISPLAY_LAG_MAX_MS;
      }
      for (const x of later) {
        const r = this.syncTrack(x.rt, x.track, project, t, x.clip, x.w, playing, now, hold && x.track.kind === "video");
        if (!r.settled) settled = false;
        masters[x.i] = r.master;
      }
      project.tracks.forEach((track, i) => {
        const m = masters[i];
        if (!m) return;
        if (track.kind === "video") vMaster = m; // topmost video wins
        else if (!aMaster) aMaster = m;
      });
    } else for (const rt of this.tracks.values()) this.hideAll(rt, now);
    this.master = vMaster || aMaster;

    if (playing || settled) {
      this.displayT = t;
      this.lagSince = 0;
    } else if (this.displayT !== t) {
      if (!this.lagSince) this.lagSince = now;
      else if (now - this.lagSince > DISPLAY_LAG_MAX_MS) this.displayT = t;
    }
    this.postMotion();
    this.publishDisplay(fps);
    this.loadingHint(now);

    if (playing && now - this.lastStore > 33) {
      this.lastStore = now;
      setState({ playhead: this.t });
    }
    if (now - this.lastReport > 250) {
      this.lastReport = now;
      this.report(playing);
    }
    this.settledLast = settled;
    this.wasPlaying = playing;
  }

  /**
   * A track keeps its previous picture while the next one loads: say so when that takes a while — a slit
   * for the first 5 s of the wait, then a static «идёт N с» (27 §3.1). The loop runs anyway while a
   * picture is pending; the caption's text changes at most once a second.
   */
  private loadingHint(now: number) {
    const el = this.boxEl;
    if (!el) return;
    // the oldest wait that shows the hint: the slit starts LOADING_HINT_MS after it began, the caption
    // takes over SLIT_MS later and counts the whole wait
    let since = Infinity;
    for (const rt of this.tracks.values()) if (rt.pend && now - rt.pendSince > LOADING_HINT_MS) since = Math.min(since, rt.pendSince);
    const waiting = since !== Infinity;
    if (el.hasAttribute("data-loading") !== waiting) el.toggleAttribute("data-loading", waiting);
    const secs = waiting && now - since >= LOADING_HINT_MS + SLIT_MS ? Math.floor((now - since) / 1000) : -1;
    if (secs !== this.loadingSecs) {
      this.loadingSecs = secs;
      const cap = el.querySelector<HTMLElement>(".v-loading-time");
      if (cap) cap.textContent = secs >= 0 ? waitText(secs) : "";
    }
  }
  private loadingSecs = -1;

  /** Media time between "now" and the moment the frame being prepared is on screen. */
  private leadTime(): number {
    // Measured: the full rVFC latency cuts one frame early, a bare rAF interval lets the outgoing clip run
    // a vsync past its out point; half the latency lands the cut on the frame boundary.
    return clamp(this.latency * 0.5 + this.dtAvg * 0.25, 0.004, 0.03);
  }

  private clockOf(m: Master): number {
    const el = m.s.el as HTMLMediaElement;
    return m.clip.start + (el.currentTime - m.clip.inPoint) / m.clip.speed;
  }

  /** Master media is running and its clock advances. */
  private healthy(m: Master, mt: number, now: number): boolean {
    const el = m.s.el as HTMLMediaElement;
    if (m.s.failed || el.paused || el.seeking || el.ended || el.readyState < 3 || m.s.syncNonce !== this.syncNonce) return false;
    if (mt !== this.lastMt) {
      this.lastMt = mt;
      this.mtSince = now;
      return true;
    }
    return now - this.mtSince < 500; // a stuck decoder must not freeze the clock forever
  }

  private adoptDisplayed(project: Project | null, fps: number): number {
    let t = this.t;
    const m = this.master;
    if (m) {
      let tc = NaN;
      if (m.s.kind === "video" && isFinite(m.s.presMT)) {
        const dk = Math.round(m.s.presMT * m.mf);
        tc = m.clip.start + ((dk + 0.5) / m.mf - m.clip.inPoint) / m.clip.speed;
      } else tc = this.clockOf(m);
      if (isFinite(tc) && Math.abs(tc - t) < 0.5) t = clamp(tc, m.clip.start, m.clip.start + m.clip.duration - 1 / fps);
    }
    const last = Math.round(lastFrameTime(project) * fps);
    return clamp(Math.floor(t * fps + 1e-6), 0, Math.max(0, last)) / fps;
  }

  private wantFor(track: Track, project: Project, clip: Clip, media: MediaItem, t: number): Want | null {
    const fps = project.fps || 30;
    const local = t - clip.start;
    const mf = media.fps > 0 ? media.fps : fps;
    const src = clip.inPoint + local * clip.speed;
    const base = { clip, media, local, mf, winS: 0, winE: 0 };
    if (track.kind === "audio") {
      if (!media.hasAudio || media.kind === "image" || media.kind === "motion") return null;
    } else {
      if (media.kind === "image") return { ...base, kind: "image", key: assetMediaUrl(media), src: 0, k: 0, target: 0 };
      if (media.kind === "motion") return { ...base, kind: "motion", key: motionKey(media), src: clamp(src, 0, media.duration), k: 0, target: 0 };
      if (!media.hasVideo) return null;
    }
    const lastK = media.duration > 0 ? Math.max(0, Math.ceil(media.duration * mf - 1e-6) - 1) : Number.MAX_SAFE_INTEGER;
    const k = clamp(Math.floor(src * mf + 1e-4), 0, lastK);
    const tf = Math.floor(t * fps + 1e-6) / fps;
    const winS = Math.max(clip.inPoint, clip.inPoint + (tf - clip.start) * clip.speed);
    const winE = Math.min(clip.inPoint + clip.duration * clip.speed, clip.inPoint + (tf + 1 / fps - clip.start) * clip.speed);
    return { ...base, kind: track.kind === "audio" ? "audio" : "video", key: assetMediaUrl(media), src, k, target: (k + 0.5) / mf, winS, winE };
  }

  /** What the track must show at t. */
  private resolve(track: Track, project: Project, t: number): { clip?: Clip; w: Want | null } {
    const clip = activeClip(track, t);
    const media = clip ? project.media.find((m) => m.id === clip.mediaId) : undefined;
    return { clip, w: clip && media ? this.wantFor(track, project, clip, media, t) : null };
  }

  /** `hold`: only prepare what is coming and keep the current picture (layers change together). */
  private syncTrack(rt: TrackRt, track: Track, project: Project, t: number, clip: Clip | undefined, w: Want | null, playing: boolean, now: number, hold: boolean): Sync {
    let r = SETTLED;
    if (hold) {
      if (w && (w.kind === "image" || w.kind === "motion")) this.stage(rt, w, now);
    } else if (!w) this.hideAll(rt, now);
    else if (w.kind === "video" || w.kind === "audio") {
      // a split clip goes on in the same element; any other cut ends this element's picture
      const nx = clip && nextClip(track, clip.start + clip.duration - 1e-3);
      const seamless = !!clip && !!nx && Math.abs(nx.start - (clip.start + clip.duration)) < 1e-3 && contiguous(clip, nx);
      r = this.syncMedia(rt, w, playing, now, seamless);
    }
    else if (w.kind === "image") r = this.syncStill(rt, w, now);
    else r = this.syncMotion(rt, w, now);
    this.prewarm(rt, track, project, t, clip, playing, now);
    return r;
  }

  /** Load a still / composition into a staged surface without showing it yet. */
  private stage(rt: TrackRt, w: Want, now: number) {
    const list = rt.surfs.filter((x) => x.kind === w.kind);
    if (list.some((x) => x.key === w.key)) return;
    const s = this.lru(list, [rt.shown, rt.pend], now);
    if (!s) return;
    s.used = now;
    if (w.kind === "image") this.load(s, w.key, now);
    else this.loadMotion(s, w, now);
  }

  private hideAll(rt: TrackRt, now: number) {
    this.show(rt, null, now);
    rt.pend = null;
    rt.pendKey = "";
  }

  /** Make `s` the visible surface of the track (all others go to opacity 0 and stop). */
  private show(rt: TrackRt, s: Surf | null, now: number) {
    if (rt.shown === s) return;
    if (rt.shown) rt.shown.hiddenAt = now;
    rt.shown = s;
    for (const x of rt.surfs) {
      if (x === s) continue;
      setStyle(x.el, "opacity", x.kind === "image" ? STILL_STAGED_OPACITY : "0");
      if (isMediaSurf(x)) this.quiet(x);
    }
  }

  private quiet(s: Surf) {
    const m = s.el as HTMLMediaElement;
    s.endHold = "";
    s.stopClip = "";
    s.stopAt = NaN;
    if (!m.paused) m.pause();
    if (!m.muted) m.muted = true;
  }

  private pending(rt: TrackRt, s: Surf, key: string, now: number) {
    if (rt.pend !== s || rt.pendKey !== key) {
      rt.pend = s;
      rt.pendKey = key;
      rt.pendSince = now;
    }
  }

  /** Hidden a moment ago: its opacity 0 may not be on screen yet (see HIDE_GUARD_MS). */
  private justHidden(s: Surf, now: number): boolean {
    return now - s.hiddenAt < HIDE_GUARD_MS;
  }

  /** A free surface: an empty one, else the least recently used; a just-hidden one only if nothing else (never if `strict`). */
  private lru(list: Surf[], exclude: (Surf | null)[], now: number, strict = false): Surf | null {
    let best: Surf | null = null;
    let fallback: Surf | null = null;
    for (const x of list) {
      if (exclude.includes(x)) continue;
      if (this.justHidden(x, now)) {
        if (!fallback || x.used < fallback.used) fallback = x;
        continue;
      }
      if (!x.key) return x;
      if (!best || x.used < best.used) best = x;
    }
    return best || (strict ? null : fallback);
  }

  private load(s: Surf, key: string, now: number) {
    this.trace?.push({ at: now, op: "load", id: s.id, key: key.slice(-24), target: NaN, hiddenAgo: now - s.hiddenAt });
    s.key = key;
    s.loadAt = now;
    s.failed = false;
    s.want = NaN;
    s.wantSeq = s.presSeq;
    s.seekedFor = NaN;
    s.endHold = "";
    s.stopClip = "";
    s.stopAt = NaN;
    s.pendingSeek = false;
    s.presMT = NaN;
    s.syncNonce = -1;
    s.decoded = "";
    s.readyKey = "";
    s.posted = NaN;
    s.shownWant = null;
    if (isMediaSurf(s)) {
      const m = s.el as HTMLMediaElement;
      if (this.corsBroken && !s.gain && m.crossOrigin !== null) m.removeAttribute("crossorigin");
      m.muted = true;
      m.src = key;
    } else if (s.kind === "image") {
      const img = s.el as HTMLImageElement;
      img.src = key;
      img.decode().then(
        () => {
          if (s.key === key) s.decoded = key;
          this.wake();
        },
        () => {
          if (s.key === key) {
            s.decoded = key;
            s.failed = true;
          }
          this.wake();
        },
      );
    }
  }

  private loadMotion(s: Surf, w: Want, now: number) {
    this.load(s, w.key, now);
    s.posted = w.src;
    (s.el as HTMLIFrameElement).src = window.gargona.motionUrl(w.media.path, motionCfg(w.media, w.src));
  }

  private seekTo(s: Surf, target: number, now: number) {
    const m = s.el as HTMLMediaElement;
    this.trace?.push({ at: now, op: "seek", id: s.id, key: s.key.slice(-24), target, hiddenAgo: now - s.hiddenAt });
    s.want = target;
    s.seekedFor = target;
    s.endHold = "";
    s.stopClip = "";
    s.stopAt = NaN;
    if (m.readyState < 1) {
      s.pendingSeek = true; // applied on loadedmetadata
      return;
    }
    s.pendingSeek = false;
    s.wantSeq = s.presSeq;
    s.seekAt = now;
    m.currentTime = target;
  }

  /**
   * Parked on w without a seek (the frame was already on screen), but the element has since presented
   * another frame: one it still had queued when it was paused. It has to be sought back.
   */
  private drifted(s: Surf, w: Want): boolean {
    const m = s.el as HTMLMediaElement;
    return s.kind === "video" && s.want === w.target && s.seekedFor !== w.target && !s.pendingSeek && !m.seeking && m.readyState >= 2 && s.presSeq > s.wantSeq && !accepts(s.presMT, w);
  }

  /** Staged/paused media shows the wanted frame (or, while playing, a frame close to where it must start). */
  private mediaReady(s: Surf, w: Want, playing: boolean, now: number): boolean {
    const m = s.el as HTMLMediaElement;
    if (!s.key || s.failed || s.pendingSeek || m.seeking || m.readyState < 2) return false;
    if (s.kind === "audio") return true;
    if (playing) return !m.paused || (isFinite(s.presMT) && Math.abs(s.presMT - w.src) < 0.25 + 1 / w.mf);
    // an off-grid presented frame is accepted only after a real seek to it (VFR media), never after an adopted park
    return s.want === w.target && s.presSeq > s.wantSeq && (accepts(s.presMT, w) || (s.seekedFor === w.target && now - s.seekAt > VFR_GRACE_MS));
  }

  /** The shown element already is (or is heading) where it must be. */
  private onTarget(s: Surf, w: Want, playing: boolean): boolean {
    const m = s.el as HTMLMediaElement;
    if (playing && !m.paused) return Math.abs(m.currentTime - w.src) < 0.3;
    if (playing && s.endHold === w.clip.id) return true; // holding the last frame for the cut
    if (s.want === w.target) {
      if (s.kind === "audio" || s.pendingSeek || m.seeking || s.presSeq <= s.wantSeq) return true; // on its way
      if (playing || !this.drifted(s, w)) return true;
    }
    return m.readyState >= 2 && !m.seeking && accepts(s.presMT, w);
  }

  /** Seek / drift control for one media element. */
  private position(s: Surf, w: Want, playing: boolean, isMaster: boolean, now: number) {
    const m = s.el as HTMLMediaElement;
    if (!s.key || s.failed) return;
    const rate = clamp(w.clip.speed, 0.0625, 16);
    if (playing && !m.paused) {
      if (!m.seeking) s.want = NaN; // running: no longer parked on a seek target
      const diff = w.src - this.lead * w.clip.speed - m.currentTime; // against the media clock, not the display lead
      let r = rate;
      if (s.syncNonce !== this.syncNonce) {
        // first tick after a seek / play start / loop: one hard alignment
        if (!m.seeking && Math.abs(diff) > 1 / w.mf) this.seekTo(s, w.src, now);
        s.syncNonce = this.syncNonce;
      } else if (!m.seeking) {
        if (isMaster) {
          if (Math.abs(diff) > 0.5) this.seekTo(s, w.src, now);
        } else if (Math.abs(diff) > DRIFT_HARD_S) this.seekTo(s, w.src, now);
        else if (Math.abs(diff) > DRIFT_SOFT_S) r = rate * (1 + clamp(diff * 0.5, -0.05, 0.05)); // pull in gently
      }
      if (Math.abs(m.playbackRate - r) > 1e-3) m.playbackRate = r;
      return;
    }
    if (Math.abs(m.playbackRate - rate) > 1e-3) m.playbackRate = rate;
    if (s.pendingSeek) {
      s.want = w.target;
      return;
    }
    // Let a running seek finish first: scrubbing then shows intermediate frames instead of none.
    if (m.seeking) return;
    if (s.want === w.target) {
      // parked exactly on the frame: aligned (unless a queued frame replaced it after the park: seek back once)
      if (!playing && this.drifted(s, w)) this.seekTo(s, w.target, now);
      s.syncNonce = this.syncNonce;
      return;
    }
    if (s.kind === "audio") {
      if (Math.abs(m.currentTime - w.src) > (playing ? 0.1 : 0.25)) this.seekTo(s, w.src, now);
      else s.want = w.target;
      s.syncNonce = this.syncNonce;
      return;
    }
    // About to start playing: a staged element parked close to the start frame just starts there
    // (the clock waits for it); a seek here would cost a long-GOP decode at every cut.
    const near = m.readyState >= 2 && (accepts(s.presMT, w) || (playing && isFinite(s.presMT) && Math.abs(s.presMT - w.src) < 0.25));
    if (near) {
      // already showing that frame (e.g. right after a pause): no seek
      s.want = w.target;
      s.wantSeq = s.presSeq - 1;
    } else this.seekTo(s, w.target, now);
    s.syncNonce = this.syncNonce;
  }

  private ensureCtx(): AudioContext | null {
    if (this.corsBroken) return null;
    try {
      if (!this.ctx) this.ctx = new AudioContext({ latencyHint: "interactive" });
      if (this.ctx.state !== "running") {
        this.ctx.resume().catch(() => {});
        return null;
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  /** Clip volume x fade x master volume. Gains above 1 go through a WebAudio GainNode. */
  private applyGain(s: Surf, w: Want) {
    const m = s.el as HTMLMediaElement;
    const gain = Math.max(0, w.clip.volume * fadeOpacity(w.clip, w.local) * this.volume);
    if (!s.gain && m.crossOrigin !== null && m.readyState >= 1 && !s.failed) {
      const ctx = this.ensureCtx();
      if (ctx) {
        try {
          const src = ctx.createMediaElementSource(m);
          const g = ctx.createGain();
          src.connect(g);
          g.connect(ctx.destination);
          s.gain = g;
          s.gainTarget = NaN;
        } catch {
          /* stay on element volume */
        }
      }
    }
    const muted = gain <= 0;
    if (m.muted !== muted) m.muted = muted;
    if (s.gain && this.ctx) {
      if (m.volume !== 1) m.volume = 1;
      if (Math.abs(s.gainTarget - gain) > 1e-4 || !isFinite(s.gainTarget)) {
        if (!isFinite(s.gainTarget)) s.gain.gain.value = gain;
        else s.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.008);
        s.gainTarget = gain;
      }
    } else {
      const v = clamp(gain, 0, 1);
      if (Math.abs(m.volume - v) > 0.002) m.volume = v;
    }
  }

  private applyVisual(s: Surf, w: Want) {
    const el = s.el;
    const op = fadeOpacity(w.clip, w.local).toFixed(3);
    if (s.kind === "motion") {
      // Fit the composition into the viewer box like the export does (contain, centered).
      const box = this.box;
      const sc = Math.min(box.w / w.media.width, box.h / w.media.height);
      setStyle(el, "width", `${w.media.width}px`);
      setStyle(el, "height", `${w.media.height}px`);
      setStyle(el, "transformOrigin", "0 0");
      setStyle(el, "transform", `translate(${(box.w - w.media.width * sc) / 2}px, ${(box.h - w.media.height * sc) / 2}px) scale(${sc})`);
      setStyle(el, "opacity", op);
      return;
    }
    if (s.kind === "audio") return;
    const css = cssForEffects(w.clip.effects, this.scale, w.local, w.clip.duration);
    setStyle(el, "objectFit", css.cover ? "cover" : "contain");
    setStyle(el, "filter", css.filter);
    setStyle(el, "transform", css.transform);
    setStyle(el, "transformOrigin", css.origin || "50% 50%");
    setStyle(el, "opacity", op);
  }

  private syncMedia(rt: TrackRt, w: Want, playing: boolean, now: number, seamless: boolean): Sync {
    const shown = rt.shown;
    // an element holding its clip's last frame (see below) stays put until the cut; a seek / pause ends that
    if (shown && shown.endHold && (!this.continuing || shown.endHold !== w.clip.id)) shown.endHold = "";
    const list = rt.surfs.filter((x) => x.kind === w.kind);
    const onScreen = shown && shown.kind === w.kind && shown.key === w.key && !shown.failed ? shown : null;
    let cand: Surf | null = onScreen && this.onTarget(onScreen, w, playing) ? onScreen : null;
    // a staged element already holding that frame (pre-warmed next clip) beats seeking in place
    if (!cand) cand = list.find((x) => x !== shown && x.key === w.key && !x.failed && this.mediaReady(x, w, playing, now)) || null;
    if (!cand) {
      const same = list.filter((x) => x !== shown && x.key === w.key && !x.failed);
      cand = onScreen || same.find((x) => x.want === w.target) || same.find((x) => !this.justHidden(x, now)) || same[0] || this.lru(list, [shown], now);
    }
    if (!cand) return SETTLED;
    if (cand.key !== w.key) this.load(cand, w.key, now);
    cand.used = now;
    // nothing but the chosen element may run (an old picture freezes on its last frame)
    for (const x of rt.surfs) if (x !== cand && isMediaSurf(x)) this.quiet(x);
    const m = cand.el as HTMLMediaElement;
    if (!playing && !m.paused) m.pause();
    const held = !!cand.endHold && cand.endHold === w.clip.id;
    if (!held) this.position(cand, w, playing, this.master?.s === cand, now);
    // A cut while playing (not a split): when the element is about to present the frame past the out point it
    // is paused, so it holds the clip's last frame until the next picture is on screen. Left running it would
    // present that frame first (video frames reach the compositor without waiting for the cut's commit).
    if (playing && !held && !seamless && w.kind === "video" && cand === shown && !m.paused && !m.seeking) {
      const due = w.clip.start + (m.currentTime - w.clip.inPoint) / w.clip.speed + this.presAhead; // frame presented next
      if (w.clip.start + w.clip.duration - due <= Math.max(this.dtAvg, 0.008) + 0.002) {
        m.pause();
        cand.endHold = w.clip.id;
      }
    }
    // Arm the frame-exact stop for this cut (rVFC, see wire()); a split of the same media plays through.
    if (playing && !seamless && w.kind === "video" && cand === shown) {
      cand.stopAt = w.clip.inPoint + w.clip.duration * w.clip.speed;
      cand.stopClip = w.clip.id;
      cand.stopFrame = 1 / (w.mf || 30);
    } else if (cand.stopClip) {
      cand.stopClip = "";
      cand.stopAt = NaN;
    }
    const master: Master = { s: cand, clip: w.clip, mf: w.mf };
    if (cand !== shown) {
      this.pending(rt, cand, w.key, now);
      // after the timeout a slow element is shown at whatever frame it has, never before it has one (black)
      const hasFrame = isFinite(cand.presMT) && m.readyState >= 2;
      const ok = w.kind === "audio" || this.mediaReady(cand, w, playing, now) || cand.failed || (now - rt.pendSince > this.swapTimeout && hasFrame);
      if (!ok) return { settled: false, master };
      this.show(rt, cand, now);
    }
    rt.pend = null;
    rt.pendKey = "";
    this.applyVisual(cand, w);
    this.applyGain(cand, w);
    if (playing && m.paused && !cand.failed && !cand.endHold) m.play().catch(() => {});
    return { settled: cand.failed || this.mediaReady(cand, w, playing, now) || w.kind === "audio", master };
  }

  private syncStill(rt: TrackRt, w: Want, now: number): Sync {
    const shown = rt.shown;
    const list = rt.surfs.filter((x) => x.kind === "image");
    const cand = (shown && shown.kind === "image" && shown.key === w.key ? shown : list.find((x) => x.key === w.key)) || this.lru(list, [shown], now);
    if (!cand) return SETTLED;
    if (cand.key !== w.key) this.load(cand, w.key, now);
    cand.used = now;
    for (const x of rt.surfs) if (isMediaSurf(x)) this.quiet(x);
    if (cand !== shown) {
      this.pending(rt, cand, w.key, now);
      // decode() always settles (a broken file counts as decoded): until then the previous picture stays
      if (cand.decoded !== w.key) return { settled: false, master: null };
      this.show(rt, cand, now);
    }
    rt.pend = null;
    rt.pendKey = "";
    this.applyVisual(cand, w);
    return SETTLED;
  }

  private syncMotion(rt: TrackRt, w: Want, now: number): Sync {
    const shown = rt.shown;
    const list = rt.surfs.filter((x) => x.kind === "motion");
    const cand = (shown && shown.kind === "motion" && shown.key === w.key ? shown : list.find((x) => x.key === w.key)) || this.lru(list, [shown], now);
    if (!cand) return SETTLED;
    if (cand.key !== w.key) this.loadMotion(cand, w, now);
    cand.used = now;
    for (const x of rt.surfs) if (isMediaSurf(x)) this.quiet(x);
    if (cand !== shown) {
      // keep the previous picture (or the previous version of this composition) until the new document is ready
      this.pending(rt, cand, w.key, now);
      if (cand.readyKey !== w.key && now - rt.pendSince <= MOTION_TIMEOUT_MS) return SETTLED;
      this.show(rt, cand, now);
    }
    rt.pend = null;
    rt.pendKey = "";
    this.applyVisual(cand, w);
    cand.shownWant = w;
    return SETTLED;
  }

  /**
   * Motion compositions seek to the displayed time (in step with the video layers). A composition that
   * is still on screen while its next version loads keeps following too.
   */
  private postMotion() {
    for (const rt of this.tracks.values()) {
      const s = rt.shown;
      const w = s && s.kind === "motion" ? s.shownWant : null;
      if (!s || !w) continue;
      const c = w.clip;
      const compT = clamp(c.inPoint + (this.displayT - c.start) * c.speed, 0, w.media.duration);
      if (Math.abs(s.posted - compT) <= 1e-4) continue;
      s.posted = compT;
      (s.el as HTMLIFrameElement).contentWindow?.postMessage({ type: "gargona-seek", t: compT }, "*");
    }
  }

  private prewarm(rt: TrackRt, track: Track, project: Project, t: number, cur: Clip | undefined, playing: boolean, now: number) {
    const reserved: (Surf | null)[] = [rt.shown, rt.pend];
    const fps = project.fps || 30;
    const next = nextClip(track, t);
    const dur = projectDuration(project);
    if (next && (!playing || next.start - t <= PREWARM_AHEAD_S)) {
      // paused, the playhead can only reach the first whole frame of the clip
      const at = playing ? next.start : Math.min(next.start + next.duration - 1e-4, Math.max(next.start, Math.ceil(next.start * fps - 1e-6) / fps));
      this.prime(rt, track, project, next, at, cur && contiguous(cur, next), reserved, now);
    } else if (playing && this.loop && dur - t <= PREWARM_AHEAD_S) {
      const first = activeClip(track, 0);
      if (first && first !== cur) this.prime(rt, track, project, first, 0, false, reserved, now);
    } else if (playing && !this.loop && track.kind === "video" && dur - t <= PREWARM_AHEAD_S) {
      // the frame playback stops on: held ready, so the stop never waits for a seek back (long GOP)
      const lf = lastFrameTime(project);
      const end = activeClip(track, lf);
      if (end) this.prime(rt, track, project, end, lf, false, reserved, now);
    }
    if (!playing && track.kind === "video") {
      const prev = prevClip(track, t, cur);
      if (prev) {
        const lastF = Math.max(prev.start, (Math.ceil((prev.start + prev.duration) * fps - 1e-6) - 1) / fps);
        this.prime(rt, track, project, prev, lastF, !!cur && contiguous(prev, cur), reserved, now);
      }
    }
  }

  /** Load a clip into a free staged surface and park it on the frame at `at`. */
  private prime(rt: TrackRt, track: Track, project: Project, clip: Clip, at: number, continues: boolean | undefined, reserved: (Surf | null)[], now: number) {
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!media) return;
    const w = this.wantFor(track, project, clip, media, at);
    if (!w) return;
    const list = rt.surfs.filter((x) => x.kind === w.kind);
    if (w.kind === "video" || w.kind === "audio") {
      // a split clip simply continues in the shown element
      if (continues && rt.shown && rt.shown.key === w.key) return;
      // A surface hidden a moment ago is left alone unless it already holds this frame: seeking it to
      // another frame now would flash that frame (e.g. the next clip's first frame at a jump).
      // (A just-hidden one with this media is waited for rather than loading the media into another element.)
      const free = list.filter((x) => !reserved.includes(x) && !x.failed);
      const same = free.filter((x) => x.key === w.key);
      const s = same.length ? same.find((x) => x.want === w.target) || same.find((x) => !this.justHidden(x, now)) : this.lru(free, [], now, true);
      if (!s) return;
      reserved.push(s);
      if (s.key !== w.key) this.load(s, w.key, now);
      s.used = Math.max(s.used, now - 1);
      this.quiet(s);
      const m = s.el as HTMLMediaElement;
      if (s.pendingSeek) s.want = w.target;
      else if (!m.seeking && s.want !== w.target) {
        if (m.readyState >= 2 && accepts(s.presMT, w)) {
          s.want = w.target;
          s.wantSeq = s.presSeq - 1;
        } else if (s.kind === "video" || Math.abs(m.currentTime - w.src) > 0.1) this.seekTo(s, w.target, now);
        else s.want = w.target;
      } else if (this.drifted(s, w) && !this.justHidden(s, now)) this.seekTo(s, w.target, now);
      return;
    }
    const have = list.find((x) => x.key === w.key);
    if (have) {
      if (!reserved.includes(have)) reserved.push(have);
      have.used = Math.max(have.used, now - 1);
      return;
    }
    const s = this.lru(list, reserved, now);
    if (!s) return;
    reserved.push(s);
    s.used = now - 1;
    if (w.kind === "image") this.load(s, w.key, now);
    else this.loadMotion(s, w, now);
  }

  private publishDisplay(fps: number) {
    const f = Math.floor(this.displayT * fps + 1e-4);
    if (f === this.dispFrame) return;
    this.dispFrame = f;
    this.dispValue = this.displayT;
    for (const l of this.dispListeners) l();
  }
}

/** Title / text clips at the displayed time. */
function TextLayers({ vw, scale }: { vw: Viewer; scale: number }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const t = useSyncExternalStore(vw.subscribeDisplay, vw.getDisplay);
  const textTracks = project?.tracks.filter((tr) => tr.kind === "text" && !tr.muted) || [];
  return (
    <>
      {textTracks.map((tr) =>
        tr.clips
          .filter((c) => c.text && t >= c.start - EPS && t < c.start + c.duration - EPS)
          .map((c) => {
            const st = c.text!.style;
            return (
              <div
                key={c.id}
                className={`text-layer ${selection.includes(c.id) ? "selected" : ""}`}
                style={{
                  left: `${st.x * 100}%`,
                  top: `${st.y * 100}%`,
                  transform: `translate(${-st.x * 100}%, ${-st.y * 100}%)`,
                  fontSize: st.fontSize * scale,
                  color: st.color,
                  fontWeight: st.bold ? 700 : 400,
                  background: st.box ? st.boxColor : "transparent",
                  padding: st.box ? st.fontSize * 0.25 * scale : 0,
                  opacity: fadeOpacity(c, t - c.start),
                  zIndex: 100,
                }}
              >
                {c.text!.content}
              </div>
            );
          }),
      )}
    </>
  );
}

// ───────────────────────────── the viewer island (DESIGN §5.5) ─────────────────────────────
// Chrome only: everything below arranges the frame box, the head row, the transport HUD and the
// overlays around the engine above. The engine decides what is on screen; nothing here does.

const PREFS_KEY = "gargona.viewer";
/** Stage mode / full screen: HUD, notes and the head pill hide after this long without input. */
const IDLE_MS = 2000;
/** The transport HUD: 44 px pill, 12 px above the bottom of the stage, plus 4 px of air. */
const HUD_RESERVE = 60;

function loadViewerPrefs(): { zones: ZoneMode; volume: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    const zones: ZoneMode = ["off", "safe", "shorts", "reels", "tiktok"].includes(raw.zones) ? raw.zones : "off";
    const volume = typeof raw.volume === "number" && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 1;
    return { zones, volume };
  } catch {
    return { zones: "off", volume: 1 };
  }
}
function saveViewerPrefs(p: { zones: ZoneMode; volume: number }) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

/** `.app[data-stage-mode]` (the shell's Stage mode, F / Ctrl+.). */
function useStageMode(island: HTMLElement | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const app = island?.closest(".app");
    if (!app) return;
    const read = () => setOn(app.hasAttribute("data-stage-mode"));
    read();
    const mo = new MutationObserver(read);
    mo.observe(app, { attributes: true, attributeFilter: ["data-stage-mode"] });
    return () => mo.disconnect();
  }, [island]);
  return on;
}

/** The document is full screen (viewer-actions toggleFullscreen: whole window + stage mode). */
function useFullscreen(): boolean {
  const [on, setOn] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const read = () => {
      setOn(!!document.fullscreenElement);
      onFullscreenChange();
    };
    read();
    document.addEventListener("fullscreenchange", read);
    return () => document.removeEventListener("fullscreenchange", read);
  }, []);
  return on;
}

/** `data-idle` on the island after IDLE_MS without pointer or key input (CSS hides stage HUDs). */
function useIdle(island: HTMLElement | null) {
  useEffect(() => {
    if (!island) return;
    let last = performance.now();
    let timer = 0;
    let idle = false;
    const check = () => {
      timer = 0;
      const d = performance.now() - last;
      if (d >= IDLE_MS) {
        idle = true;
        island.setAttribute("data-idle", "");
      } else timer = window.setTimeout(check, IDLE_MS - d + 16);
    };
    const poke = () => {
      last = performance.now();
      if (idle) {
        idle = false;
        island.removeAttribute("data-idle");
      }
      if (!timer) timer = window.setTimeout(check, IDLE_MS);
    };
    const opts = { passive: true, capture: true } as const;
    window.addEventListener("pointermove", poke, opts);
    window.addEventListener("pointerdown", poke, opts);
    window.addEventListener("keydown", poke, opts);
    window.addEventListener("wheel", poke, opts);
    poke();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", poke, opts);
      window.removeEventListener("pointerdown", poke, opts);
      window.removeEventListener("keydown", poke, opts);
      window.removeEventListener("wheel", poke, opts);
      island.removeAttribute("data-idle");
    };
  }, [island]);
}

const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes("Files");

/** Drop on the viewer: import, put it on an empty timeline, transcribe footage with speech. */
async function dropFiles(files: FileList) {
  const paths: string[] = [];
  for (const f of Array.from(files)) {
    const p = window.gargona.pathForFile(f);
    if (p) paths.push(p);
  }
  if (!paths.length) return;
  const wasEmpty = projectDuration(getState().project) === 0;
  const added = ((await importMedia(paths)) || []) as MediaItem[];
  if (!added.length) return;
  toast(vm.t("drop.done", { n: added.length }));
  if (wasEmpty) for (const m of added) await rpc("timeline.addClip", { mediaId: m.id }, { silent: true });
  const speech = added.filter((m) => m.kind !== "image" && m.kind !== "motion" && m.hasVideo && m.hasAudio);
  if (!speech.length) return;
  toast(vm.t("drop.stt"), "claude");
  // the creator's speech language (project, else Settings): Uzbek has its own model and is never
  // auto-detected right; the Media tile shows «Расшифровываю…» meanwhile
  const language = getState().project?.speechLanguage || defaultSpeechLanguage();
  void (async () => {
    for (const m of speech) {
      setTranscribing(m.id, true);
      try {
        await rpc("media.transcribe", { mediaId: m.id, ...(language ? { language } : {}) }, { silent: true });
      } finally {
        setTranscribing(m.id, false);
      }
    }
  })();
}

/**
 * «Открыть пример»: a short example in the empty project, made locally from the motion templates (no
 * media, no Claude, no credits): a kinetic title, a lower third and a caption — ordinary clips (three
 * undo steps), so the creator changes or deletes them like any other.
 */
let exampleBusy = false;
export async function openExample() {
  // a second click while it builds adds nothing (one example per click, never two)
  if (exampleBusy) return;
  exampleBusy = true;
  try {
    const t = vm.t;
    const fps = getState().project?.fps || 30;
    const at = (s: number) => Math.round(s * fps) / fps;
    const r = [
      await rpc("motion.fromTemplate", { template: "kinetic-title", params: { text: t("example.title"), subtitle: t("example.subtitle") }, start: 0, duration: 4, preview: false }, { silent: true }),
      await rpc("motion.fromTemplate", { template: "lower-third", params: { name: t("example.name"), role: t("example.role") }, start: at(4), duration: 3.5, preview: false }, { silent: true }),
      await rpc("timeline.addText", { content: t("example.text"), start: at(5), duration: 2.5 }, { silent: true }),
    ];
    const made = r.filter((x) => x !== undefined).length;
    if (made === r.length) toast(t("example.done"));
    else if (made) toast(t("example.partial", { n: made, total: r.length }), "error");
    else toast(t("example.failed"), "error");
  } finally {
    exampleBusy = false;
  }
}

/**
 * The empty project's one «drop here» zone (ВЗ.2, note 27 §2.7 U2): the viewer holds it; the media panel
 * and the timeline say one quiet line each. Chips: «Открыть пример» and «Спросить Claude».
 */
function EmptyStage() {
  const tm = vm.useT();
  return (
    <div className="preview-empty v-empty">
      <div className="g-empty v-empty-zone" data-drop-zone="">
        <Icon name="film" size={32} />
        <h3 className="g-empty-title">{tm("empty.title")}</h3>
        <p className="g-empty-text">{tm("empty.text")}</p>
        <div className="g-empty-actions">
          <Button variant="primary" icon="download" kbd="Ctrl+I" onClick={() => void importMedia()}>
            {tm("empty.import")}
          </Button>
        </div>
        <div className="v-empty-chips">
          <Chip icon="film" data-empty-example="" onClick={() => void openExample()}>
            {tm("empty.example")}
          </Chip>
          <Chip icon="coil" className="v-ask-claude" data-empty-ask="" onClick={() => focusComposer()}>
            {tm("empty.ask")}
          </Chip>
        </div>
      </div>
    </div>
  );
}

export default function Preview() {
  const t = useT();
  const tm = vm.useT();
  const project = useStore((s) => s.project);
  const noteMode = useStore((s) => s.noteMode);
  const vwRef = useRef<Viewer | null>(null);
  if (!vwRef.current) vwRef.current = new Viewer();
  const vw = vwRef.current;
  const saved = useMemo(loadViewerPrefs, []);
  const [volume, setVolume] = useState(saved.volume);
  const [loop, setLoop] = useState(false);
  const [zones, setZones] = useState<ZoneMode>(saved.zones);
  const [zoom, setZoomState] = useState<Zoom>("fit");
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOver, setDragOver] = useState(false);
  const [island, setIsland] = useState<HTMLDivElement | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [frameEl, setFrameEl] = useState<HTMLDivElement | null>(null);
  const [marks, setMarks] = useState<HTMLDivElement | null>(null);
  const [float, setFloat] = useState<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ w: 640, h: 360 });
  const stageMode = useStageMode(island);
  useEffect(() => {
    if (!island || island.parentElement?.closest('[data-region="viewer"]')) return;
    island.setAttribute("data-region", "viewer");
    island.setAttribute("data-island", "viewer");
  }, [island]);
  const fullscreen = useFullscreen();
  // full screen always runs in stage mode, so stage mode alone sets the dark-room look
  const immersive = stageMode;
  useEffect(() => {
    if (!stageMode) onStageModeOff();
  }, [stageMode]);
  vw.volume = volume;
  vw.loop = loop;
  useToastBridge();
  useIdle(immersive ? island : null);

  useEffect(() => {
    vw.start();
    (window as any).__viewer = vw; // inspection hook for the viewer tests
    return () => vw.stop();
  }, [vw]);

  useEffect(() => saveViewerPrefs({ zones, volume }), [zones, volume]);

  useEffect(() => {
    const el = stageEl;
    if (!el) return;
    const measure = () => setStage({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [stageEl]);

  const setFrameRef = useCallback(
    (el: HTMLDivElement | null) => {
      vw.setBox(el);
      setFrameEl(el);
    },
    [vw],
  );
  const setZoom = (z: Zoom) => {
    setZoomState(z);
    setPan({ x: 0, y: 0 });
  };

  const W = project?.width || 1920;
  const H = project?.height || 1080;
  // frame box: Fit leaves room for the HUD when the stage is tall enough; stage mode uses it all
  const pads = immersive ? { t: 16, s: 16, b: 16 } : { t: 12, s: 16, b: stage.h >= 260 ? HUD_RESERVE : clamp((stage.h - 140) * 0.5, 12, HUD_RESERVE) };
  const availW = Math.max(1, stage.w - pads.s * 2);
  const availH = Math.max(1, stage.h - pads.t - pads.b);
  let boxW: number;
  let boxH: number;
  if (zoom === "fit") {
    boxW = Math.max(1, Math.floor(Math.min(availW, (availH * W) / H)));
    boxH = Math.max(1, Math.floor((boxW * H) / W));
  } else {
    const dpr = window.devicePixelRatio || 1;
    boxW = Math.max(1, Math.round((W * zoom) / dpr));
    boxH = Math.max(1, Math.round((H * zoom) / dpr));
  }
  const maxPan = { x: Math.max(0, (boxW - stage.w) / 2 + 32), y: Math.max(0, (boxH - stage.h) / 2 + 32) };
  const px = zoom === "fit" ? 0 : clamp(pan.x, -maxPan.x, maxPan.x);
  const py = zoom === "fit" ? 0 : clamp(pan.y, -maxPan.y, maxPan.y);
  const left = Math.round((stage.w - boxW) / 2 + px);
  const top = Math.round(zoom === "fit" ? pads.t + (availH - boxH) / 2 : (stage.h - boxH) / 2 + py);
  const scale = boxW / W;
  vw.scale = scale;
  vw.box = { w: boxW, h: boxH };
  // a new frame size, volume or loop may change the picture: the sleeping frame loop looks again
  useEffect(() => vw.wake(), [vw, boxW, boxH, volume, loop]);
  const duration = projectDuration(project);
  const fps = project?.fps || 30;
  const mediaTracks = project?.tracks.filter((tr) => tr.kind !== "text") || [];
  const vertical = Math.abs(W / H - 9 / 16) < 0.02;
  const zonesShown: ZoneMode = PLATFORM_ZONES.includes(zones) && !vertical ? "off" : zones;
  // floating panels (composer, note card, ask box) stay clear of the HUD
  const geom: FrameGeom = { left, top, w: boxW, h: boxH, sw: stage.w, sh: Math.max(160, stage.h - (immersive ? 8 : HUD_RESERVE)) };

  // pan a zoomed frame: drag (left or middle button) or the wheel
  const panning = useRef<{ x0: number; y0: number; px: number; py: number } | null>(null);
  const limits = useRef(maxPan);
  limits.current = maxPan;
  const clampPan = (x: number, y: number) => ({ x: clamp(x, -limits.current.x, limits.current.x), y: clamp(y, -limits.current.y, limits.current.y) });
  useEffect(() => {
    const el = stageEl;
    if (!el || zoom === "fit") return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      const dy = e.shiftKey ? 0 : e.deltaY;
      setPan((p) => clampPan(p.x - dx, p.y - dy));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [stageEl, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const onStageDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom === "fit" || noteMode || e.altKey || (e.button !== 0 && e.button !== 1)) return;
    if ((e.target as Element).closest(".v-hud, .note-form, .v-note-card, button, input, textarea, a, [role='menu']")) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    panning.current = { x0: e.clientX, y0: e.clientY, px, py };
  };
  const onStageMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = panning.current;
    if (p) setPan(clampPan(p.px + e.clientX - p.x0, p.py + e.clientY - p.y0));
  };
  const onStageUp = () => {
    panning.current = null;
  };

  return (
    <div
      ref={setIsland}
      className="preview v-island"
      data-immersive={immersive || undefined}
      data-zoomed={zoom !== "fit" || undefined}
      data-noting={noteMode || undefined}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!island?.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragOver(false);
        void dropFiles(e.dataTransfer.files);
      }}
    >
      <ViewerHead zones={zones} setZones={setZones} zoom={zoom} setZoom={setZoom} onStage={toggleStageMode} onFullscreen={toggleFullscreen} immersive={immersive} />
      <div
        ref={setStageEl}
        className="preview-stage v-stage on-stage"
        data-stage=""
        onPointerDown={onStageDown}
        onPointerMove={onStageMove}
        onPointerUp={onStageUp}
        onPointerCancel={onStageUp}
      >
        <div ref={setFrameRef} className="preview-box" data-frame="" style={{ left, top, width: boxW, height: boxH }}>
          {mediaTracks.map((tr, i) =>
            tr.kind === "video" ? (
              <div key={tr.id} className="layer-set" style={{ zIndex: i + 1 }}>
                {Array.from({ length: VIDEO_SLOTS }, (_, n) => (
                  <video key={`v${n}`} ref={vw.ref(tr.id, "video", n)} className="layer" style={STAGED} preload="auto" playsInline crossOrigin="anonymous" />
                ))}
                {Array.from({ length: STILL_SLOTS }, (_, n) => (
                  <img key={`i${n}`} ref={vw.ref(tr.id, "image", n)} className="layer still" style={STAGED_STILL} alt="" draggable={false} />
                ))}
                {Array.from({ length: MOTION_SLOTS }, (_, n) => (
                  <iframe key={`f${n}`} ref={vw.ref(tr.id, "motion", n)} className="layer motion" style={STAGED} title="motion" tabIndex={-1} sandbox="allow-scripts allow-same-origin" />
                ))}
              </div>
            ) : (
              <div key={tr.id} className="audio-set">
                {Array.from({ length: AUDIO_SLOTS }, (_, n) => (
                  <audio key={`a${n}`} ref={vw.ref(tr.id, "audio", n)} preload="auto" crossOrigin="anonymous" />
                ))}
              </div>
            ),
          )}
          <TextLayers vw={vw} scale={scale} />
          <div ref={setMarks} className="v-frame-ui">
            <ZonesOverlay mode={zonesShown} />
            <LinkMarkerPlate />
            <div className="v-seen" aria-hidden="true">
              <i data-c="tl" />
              <i data-c="tr" />
              <i data-c="bl" />
              <i data-c="br" />
            </div>
            <div className="v-loading" role="status" aria-label={tm("loading")}>
              <i />
            </div>
            <span className="v-loading-time" aria-hidden="true" />
          </div>
        </div>
        {!duration && <EmptyStage />}
        <div ref={setFloat} className="v-float" style={{ left, top, width: boxW, height: boxH }} />
        <TransportHud fps={fps} duration={duration} loop={loop} setLoop={setLoop} volume={volume} setVolume={setVolume} fullscreen={fullscreen} onFullscreen={toggleFullscreen} />
        {dragOver && (
          <div className="v-drop" aria-hidden="true">
            <div className="v-drop-card">
              <Icon name="download" size={20} />
              <b>{t("viewer.drop")}</b>
              <span>{tm("drop.sub")}</span>
            </div>
          </div>
        )}
      </div>
      <NotesLayer g={geom} marks={marks} float={float} />
      <InkLasso stage={stageEl} frame={frameEl} g={geom} marks={marks} float={float} />
    </div>
  );
}
