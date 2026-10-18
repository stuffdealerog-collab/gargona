// Product events from the interface (E19.8 with stream 3's engine, src/engine/events.ts): the consent at
// the beta entry (the first start of the QA build) and in Settings › Основные, and the interface's own
// events — events.track with the catalogue's `ui: true` names: motion.preset, motion.snake, motion.peak,
// input.latency. Nothing is sent before the creator's tick (the engine also refuses without it); the
// interface asks the engine once and stays quiet after a «no». Every value sent is measured: a field the
// interface cannot measure is left out (the engine's catalogue makes every prop optional).
import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, getUiPrefs, subscribeUiPrefs } from "../../renderer-next";
import { getState, subscribeStore } from "../store";
import { getRegion } from "../region";
import { tm } from "./telemetry.messages";

interface EventsStatus {
  recording: boolean;
  consent: { given: boolean; at: number } | null;
  recorded: number;
}
interface CatalogEvent {
  name: string;
  description: string;
  sentBy: "ui" | "engine";
}

let status: EventsStatus | null = null;
const statusListeners = new Set<() => void>();

async function readStatus(): Promise<EventsStatus | null> {
  const r = await window.gargona.rpc("events.status", {});
  status = r && !r.error && r.result ? (r.result as EventsStatus) : null;
  statusListeners.forEach((l) => l());
  return status;
}

/** The creator's answer (from the dialog or Settings); the engine records it with the time. */
export async function setConsent(given: boolean): Promise<void> {
  await window.gargona.rpc("events.setConsent", { given });
  await readStatus();
}

/** Send an interface event of the catalogue. Silent and free without consent (nothing leaves the page). */
export function track(name: "motion.preset" | "motion.snake" | "motion.peak" | "input.latency" | "task.done" | "camera.shot", props: Record<string, number | boolean | string>): void {
  if (!status?.recording) return;
  void window.gargona.rpc("events.track", { name, props });
}

// ── what the interface reports by itself ──

let started = false;
/** Starts the interface's own events once (Root mounts it): preset changes, the snake, input latency. */
export function startUiTelemetry() {
  if (started || typeof window === "undefined") return;
  started = true;
  void readStatus();
  let motion = getUiPrefs().motion;
  subscribeUiPrefs(() => {
    const m = getUiPrefs().motion;
    if (m === motion) return;
    motion = m;
    track("motion.preset", { preset: m });
  });
  let presence = getState().prefs.presence;
  subscribeStore(() => {
    const p = getState().prefs.presence;
    if (p === presence) return;
    const hidden = p === "highlights" || p === "off";
    const was = presence === "highlights" || presence === "off";
    presence = p;
    if (hidden !== was) track("motion.snake", { action: hidden ? "hide" : "show" });
  });
  startLatency();
}

// ── peaks (27 Х4, §6.4): «любой ввод обрывает пик» — how long a peak ran and whether input cut it ──

let peaksActive = 0;
/**
 * Watch one interface peak from its start: it ends by itself (`end` resolves) or the creator's input
 * (a trusted key or pointer press) cuts it — then `cut()` finishes it at once (27 §3.4: the peak ends
 * within a frame and the action goes through). Reports motion.peak with the measured time either way.
 */
export function watchPeak(peak: string, o: { end: Promise<unknown>; cut: () => void }): void {
  const t0 = performance.now();
  peaksActive++;
  let done = false;
  const finish = (interrupted: boolean) => {
    if (done) return;
    done = true;
    peaksActive = Math.max(0, peaksActive - 1);
    window.removeEventListener("keydown", onInput, true);
    window.removeEventListener("pointerdown", onInput, true);
    if (interrupted) o.cut();
    track("motion.peak", { peak, interrupted, ms: Math.round(performance.now() - t0) });
  };
  // a lone Shift, Ctrl or Alt also cuts a peak (27 §3.4 «пропуск без эффекта»)
  const onInput = (e: Event) => {
    if (e.isTrusted) finish(true);
  };
  window.addEventListener("keydown", onInput, true);
  window.addEventListener("pointerdown", onInput, true);
  o.end.then(
    () => finish(false),
    () => finish(false),
  );
}

/**
 * Input-to-frame latency (27 §6.4: p95 ≤ 50 ms) from the Event Timing API, over EVERY trusted key and pointer
 * press: the API reports only presses of 16 ms or more (its lowest threshold), so the others are counted
 * as presses under 16 ms and enter the percentile as 16 (an upper bound). Summed up every 5 minutes with
 * ≥ 20 presses, per state (idle, playback, a peak running). No timer that draws, no rAF. Lost presses are
 * not measurable from the page: the field is left out.
 */
function startLatency() {
  if (typeof PerformanceObserver === "undefined") return;
  const FLOOR = 16;
  const slow: number[] = [];
  let presses = 0;
  let during: "idle" | "playback" | "peak" = "idle";
  let since = performance.now();
  const flush = () => {
    if (presses >= 20) {
      const fast = Math.max(0, presses - slow.length);
      const s = [...slow].sort((a, b) => a - b);
      const at = Math.min(presses - 1, Math.floor(presses * 0.95));
      const p95 = at < fast ? FLOOR : s[Math.min(s.length - 1, at - fast)];
      const max = s.length ? s[s.length - 1] : FLOOR;
      track("input.latency", { p95, max, samples: presses, during });
    }
    slow.length = 0;
    presses = 0;
    since = performance.now();
  };
  const stateNow = (): typeof during => (peaksActive > 0 ? "peak" : getState().playing ? "playback" : "idle");
  const onPress = (e: Event) => {
    if (!e.isTrusted) return;
    const now = stateNow();
    if (now !== during) {
      flush();
      during = now;
    } else if (performance.now() - since > 5 * 60_000) flush();
    presses++;
  };
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as PerformanceEventTiming[]) {
        if (!/^(keydown|pointerdown)$/.test(e.name)) continue;
        // a slow press counted by onPress before its timing arrives: never more slow ones than presses
        if (slow.length < presses) slow.push(Math.max(FLOOR, Math.round(e.duration)));
      }
    });
    po.observe({ type: "event", buffered: false, durationThreshold: FLOOR } as PerformanceObserverInit);
    window.addEventListener("keydown", onPress, { capture: true, passive: true });
    window.addEventListener("pointerdown", onPress, { capture: true, passive: true });
  } catch {
    /* no Event Timing: no latency events */
  }
}

// ── the consent screen at the beta entry ──

const ASK_EVENT = "gargona:telemetry-ask";
/** The beta entry asked in this session already («Не сейчас» asks again at the next start, not now). */
let askedThisSession = false;
/** Show the consent screen (tests; Settings could reuse it). */
export function askConsent() {
  window.dispatchEvent(new CustomEvent(ASK_EVENT));
}
if (typeof window !== "undefined") (window as any).__gargonaTelemetry = { ask: askConsent, status: () => status, read: readStatus };

/** Events of the catalogue (src/engine/events.ts) with a text in telemetry.messages ("ev.<name>"). */
const EVENT_TEXTS = new Set(["consent.given", "app.install", "app.session", "session.end", "project.created", "project.opened", "media.imported", "export.done", "fast.started", "fast.drafts", "fast.chosen", "fast.pro", "fast.stopped", "export.failed", "task.done", "motion.peak", "motion.snake", "motion.preset", "input.latency", "camera.shot"]);

/** An event of the catalogue in the creator's language (the engine's description is English, for the export). */
function eventText(e: CatalogEvent, t: ReturnType<typeof tm.useT>): string {
  return EVENT_TEXTS.has(e.name) ? t(`ev.${e.name}` as "ev.app.install") : e.description;
}

function Catalog() {
  const t = tm.useT();
  const [list, setList] = useState<CatalogEvent[] | null>(null);
  useEffect(() => {
    void window.gargona.rpc("events.catalog", {}).then((r: any) => setList(Array.isArray(r?.result?.events) ? r.result.events : []));
  }, []);
  if (!list) return null;
  return (
    <ul className="tc-list" data-telemetry-catalog="">
      {list.map((e) => (
        // the event's name (as the export writes it) stays in the data, not in the creator's text
        <li key={e.name} data-event={e.name}>
          <span className="tc-desc">{eventText(e, t)}</span> <span className="tc-by">{e.sentBy === "ui" ? t("list.ui") : t("list.engine")}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Mounted once (Root): the first start of the beta build asks once — on Home or in the workspace, never over
 * Setup, onboarding or activation (`active`); askConsent() opens it on purpose.
 */
export function BetaConsentHost({ active = true }: { active?: boolean }) {
  const t = tm.useT();
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState(false);
  const [showList, setShowList] = useState(false);
  useEffect(() => {
    const ask = () => {
      setGiven(!!status?.recording);
      setOpen(true);
    };
    window.addEventListener(ASK_EVENT, ask);
    return () => window.removeEventListener(ASK_EVENT, ask);
  }, []);
  // the beta entry: a QA build whose creator has not answered yet (the engine keeps the answer). «Не сейчас»
  // and closing the dialog keep the question open (consent stays null): it comes back at the next start,
  // never twice in one session.
  // In the ru_by profile telemetry is off by default (note 23 §3.9, R1.1): the question does not open by
  // itself there; the switch in Settings › Основные stays, off until the creator turns it on.
  useEffect(() => {
    if (!active || askedThisSession || window.gargona.app?.channel !== "qa" || getRegion() === "ru_by") return;
    void readStatus().then((s) => {
      if (s && s.consent === null && !askedThisSession) {
        askedThisSession = true;
        askConsent();
      }
    });
  }, [active]);
  const done = async (answer: boolean) => {
    await setConsent(answer);
    setOpen(false);
  };
  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title={t("title")}
      subtitle={t("sub")}
      className="tc"
      footer={
        <>
          <Button onClick={() => setOpen(false)} data-telemetry-later="">
            {t("later")}
          </Button>
          <Button variant="primary" data-telemetry-go="" onClick={() => void done(given)}>
            {t("go")}
          </Button>
        </>
      }
    >
      <div className="tc-body" data-telemetry-consent="" data-default="off">
        <p className="tc-text">{t("body")}</p>
        <Checkbox label={t("check")} checked={given} onChange={(e) => setGiven(e.currentTarget.checked)} data-telemetry-check="" />
        <p className="tc-hint">{t("check.hint")}</p>
        <button type="button" className="g-link tc-link" onClick={() => setShowList((v) => !v)}>
          {showList ? t("hide") : t("list")}
        </button>
        {showList && <Catalog />}
      </div>
    </Dialog>
  );
}

/** Settings › Основные: the switch, the open list, export and delete (the creator's data, on request). */
export function ConsentSettings() {
  const t = tm.useT();
  const [, force] = useState(0);
  const [note, setNote] = useState("");
  const [showList, setShowList] = useState(false);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    statusListeners.add(l);
    void readStatus();
    return () => void statusListeners.delete(l);
  }, []);
  const on = !!status?.recording;
  const exportAll = async () => {
    const r = await window.gargona.rpc("events.export", {});
    if (!r || r.error) return;
    const blob = new Blob([JSON.stringify(r.result, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gargona-events.json";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const del = async () => {
    const r = await window.gargona.rpc("events.delete", {});
    if (r && !r.error) setNote(t("set.deleted", { n: r.result?.removed ?? 0 }));
    await readStatus();
  };
  return (
    <div className="tc-set" data-telemetry-settings="" data-on={on || undefined} data-region={getRegion() || undefined}>
      <Checkbox label={t("set.label")} checked={on} onChange={(e) => void setConsent(e.currentTarget.checked)} />
      <p className="tc-hint">
        {t("set.hint")}
        {status ? ` · ${t("set.recorded", { n: status.recorded })}` : ""}
        {note ? ` · ${note}` : ""}
      </p>
      <div className="tc-actions">
        <button type="button" className="g-link" onClick={() => setShowList((v) => !v)}>
          {showList ? t("hide") : t("list")}
        </button>
        <button type="button" className="g-link" onClick={() => void exportAll()}>
          {t("set.export")}
        </button>
        <button type="button" className="g-link" onClick={() => void del()}>
          {t("set.delete")}
        </button>
      </div>
      {showList && <Catalog />}
    </div>
  );
}
