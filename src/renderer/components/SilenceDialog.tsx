// «Убрать паузы» (ВЗ.36; note 27 §2 row 3, §3.x М1): the creator's own local cut of the pauses. A
// threshold (pauses longer than, 0.6 s) and a breath margin (0.15 s) feed timeline.autoCutSilence {dryRun}
// — the engine answers with the very ranges it would cut and changes nothing — and the window draws them
// over the program's length (--hatch-remove). «Применить» (Enter) sends the SAME parameters without
// dryRun: one engine command, so one undo step brings everything back.
//
// Nothing here talks to Claude or to the cloud: the engine finds the pauses with its own FFmpeg on this
// computer, and the call comes from the creator (source "ui"), so it costs no credits and no Claude turn.
// No motion of its own (27 Х1–Х3): the Dialog's registered fade only; the preview is static and redrawn
// when an answer arrives; «Ищу паузы…» is a static line. The result is on the timeline at once (Х4).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Dialog, Slider, fmt, useLang, useT } from "../../renderer-next";
import { getState, toast, useStore } from "../store";
import { silenceMinSeconds } from "../ws/local-prefs";
import { sm } from "../ws/silence.messages";
import { fmtClock, timeMode } from "../ws/time";
import "../ws/silence.css";

/** What timeline.autoCutSilence {dryRun: true} answers. */
export interface SilencePlan {
  ranges: { start: number; end: number }[];
  cuts: number;
  removedSeconds: number;
  duration: number;
  durationAfter: number;
}

export const SILENCE_DEFAULTS = { minDuration: 0.6, padding: 0.15 } as const;
const MIN = { lo: 0.2, hi: 3, step: 0.1 };
const PAD = { lo: 0, hi: 0.5, step: 0.05 };
/** Quiet time after the last slider move before the preview is asked again. */
const DEBOUNCE_MS = 220;

let open = false;
/** The last values used in this session (the first open starts from Settings › Монтаж). */
let lastParams: { minDuration: number; padding: number } | null = null;
const listeners = new Set<() => void>();
const ping = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Opens the window (palette «Убрать паузы…», the chip of next steps). */
export function openSilenceDialog(): void {
  if (!getState().project) return;
  open = true;
  ping();
}

function closeSilenceDialog(): void {
  open = false;
  ping();
}

const clampTo = (v: number, lo: number, hi: number, step: number) => Math.round(Math.min(hi, Math.max(lo, v)) / step) * step;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The engine's parameters for a pair of slider values (the preview and «Применить» send exactly these). */
export function silenceParams(minDuration: number, padding: number): { minDuration: number; padding: number } {
  return { minDuration: r3(clampTo(minDuration, MIN.lo, MIN.hi, MIN.step)), padding: r3(clampTo(padding, PAD.lo, PAD.hi, PAD.step)) };
}

function planOf(x: any): SilencePlan | null {
  if (!x || typeof x !== "object" || !Array.isArray(x.ranges)) return null;
  const ranges = x.ranges.filter((r: any) => Number.isFinite(r?.start) && Number.isFinite(r?.end) && r.end > r.start).map((r: any) => ({ start: r.start, end: r.end }));
  return { ranges, cuts: Number(x.cuts) || ranges.length, removedSeconds: Number(x.removedSeconds) || 0, duration: Number(x.duration) || 0, durationAfter: Number(x.durationAfter) || 0 };
}

/** Mounted once in the workspace (App.tsx): the window over the editor and the Fast view. */
export function SilenceDialogHost() {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  return isOpen ? <SilenceWindow /> : null;
}

function SilenceWindow() {
  const t = sm.useT();
  const core = useT();
  const lang = useLang();
  const project = useStore((s) => s.project);
  const mode = useStore((s) => timeMode(s.prefs));
  const start = lastParams ?? silenceParams(silenceMinSeconds(), SILENCE_DEFAULTS.padding);
  const [minDuration, setMin] = useState(start.minDuration);
  const [padding, setPad] = useState(start.padding);
  const [plan, setPlan] = useState<SilencePlan | null>(null);
  const [planFor, setPlanFor] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [applying, setApplying] = useState(false);
  const seq = useRef(0);
  const params = silenceParams(minDuration, padding);
  const key = JSON.stringify(params);

  // the preview: asked again after the sliders rest and whenever the project changes (an edit by Claude
  // or an undo while the window is open), so «Применить» always cuts what is drawn
  useEffect(() => {
    const n = ++seq.current;
    setBusy(true);
    const id = window.setTimeout(async () => {
      const r = await window.gargona.rpc("timeline.autoCutSilence", { ...params, dryRun: true }).catch((e: unknown): { result?: any; error?: string } => ({ error: String((e as Error)?.message || e) }));
      if (n !== seq.current) return;
      setBusy(false);
      if (r.error) {
        setPlan(null);
        setPlanFor("");
        setError(/no unlocked clips with audio/i.test(r.error) ? t("noSpeech") : r.error);
        return;
      }
      setError("");
      setPlan(planOf(r.result));
      setPlanFor(key);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, project]);

  // the same hatch on the timeline under the window (the Transcript's removal preview, DESIGN §5.9); on
  // close the Transcript's own marks come back
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("gargona:removal-preview", { detail: { ranges: plan?.ranges || [], source: "silence" } }));
  }, [plan]);
  useEffect(
    () => () => {
      const back = (window as unknown as { __gargonaRemovalPreview?: unknown[] }).__gargonaRemovalPreview || [];
      window.dispatchEvent(new CustomEvent("gargona:removal-preview", { detail: { ranges: back, source: "transcript" } }));
    },
    [],
  );

  const ready = !busy && !!plan && planFor === key && !applying;
  const canApply = ready && plan!.cuts > 0;
  const sec = (v: number) => fmt.withUnit(lang, v, core("unit.s"), v < 10 ? 1 : 0);
  const clock = (v: number) => fmtClock(v, project?.fps || 30, mode, lang);

  const apply = async () => {
    if (!canApply || !plan) return;
    setApplying(true);
    lastParams = params;
    // exactly the previewed parameters, without dryRun: one engine command = one undo step
    const r = await window.gargona.rpc("timeline.autoCutSilence", params);
    setApplying(false);
    if (r.error) {
      setError(r.error);
      return;
    }
    closeSilenceDialog();
    const res = r.result || {};
    toast(t("done", { n: Number(res.cuts) || 0, s: sec(Number(res.removedSeconds) || 0) }), "info", { undo: true });
  };

  const total = plan?.duration || 0;
  return (
    <Dialog
      open
      onClose={() => {
        lastParams = params;
        closeSilenceDialog();
      }}
      title={t("title")}
      subtitle={t("lede")}
      size="np"
      className="sil"
      onSubmit={() => void apply()}
      initialFocus="[data-silence-min] input"
      footer={
        <>
          <span className="sil-undo">{t("undoHint")}</span>
          <Button onClick={() => closeSilenceDialog()} data-silence-cancel="">
            {t("cancel")}
          </Button>
          <Button variant="primary" icon="strike" kbd="Enter" disabled={!canApply} loading={applying} onClick={() => void apply()} data-silence-apply="">
            {t("apply")}
          </Button>
        </>
      }
    >
      <div className="sil-body" data-silence-dialog="" data-silence-state={error ? "error" : busy || planFor !== key ? "busy" : "ready"} data-silence-cuts={ready ? plan!.cuts : ""}>
        <div className="sil-row" data-silence-min="">
          <span className="sil-label">{t("min")}</span>
          <Slider label={t("min")} min={MIN.lo} max={MIN.hi} step={MIN.step} value={minDuration} defaultValue={SILENCE_DEFAULTS.minDuration} onChange={(v) => setMin(v)} format={sec} />
          <span className="sil-value">{sec(params.minDuration)}</span>
        </div>
        <div className="sil-row" data-silence-pad="">
          <span className="sil-label">{t("pad")}</span>
          <Slider label={t("pad")} min={PAD.lo} max={PAD.hi} step={PAD.step} value={padding} defaultValue={SILENCE_DEFAULTS.padding} onChange={(v) => setPad(v)} format={(v) => fmt.withUnit(lang, v, core("unit.s"), 2)} />
          <span className="sil-value">{fmt.withUnit(lang, params.padding, core("unit.s"), 2)}</span>
        </div>
        <div className="sil-bar" role="img" aria-label={t("preview")} data-silence-bar="">
          {total > 0 &&
            (plan?.ranges || []).map((r) => (
              <i key={`${r.start}-${r.end}`} className="sil-cut" data-silence-cut="" style={{ left: `${(r.start / total) * 100}%`, width: `max(1px, ${((r.end - r.start) / total) * 100}%)` }} />
            ))}
        </div>
        <p className="sil-summary" aria-live="polite" data-silence-summary="">
          {error ? (
            <span className="sil-error">{error}</span>
          ) : busy || planFor !== key || !plan ? (
            t("finding")
          ) : plan.cuts > 0 ? (
            <>
              <b>{t("found", { n: plan.cuts, s: sec(plan.removedSeconds) })}</b>
              <span className="sil-len">{t("length", { before: clock(plan.duration), after: clock(plan.durationAfter) })}</span>
            </>
          ) : (
            t("none", { s: sec(params.minDuration) })
          )}
        </p>
      </div>
    </Dialog>
  );
}
