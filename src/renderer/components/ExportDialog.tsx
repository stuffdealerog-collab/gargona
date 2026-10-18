// Export (DESIGN §5.11): five preset cards (YouTube · Shorts·Reels · Telegram · Черновик · С альфой)
// mapped onto the engine presets, file name + folder, «Подробнее» (codec incl. HEVC, size, fps,
// bitrate, audio), «Проверить кадры перед экспортом» (Claude looks at 6 key frames and starts the
// export itself when they are fine), a size/time estimate, then progress (live frame, 2 px accent bar,
// «Экспортирую… 42 % · осталось ~20 с», Отменить, Свернуть), done (Показать в папке, Открыть,
// Поделиться в Telegram) and failure (a human reason, Попробовать снова, Сохранить журнал).
// CB-11: one click → one export; the start is disabled while that file renders.
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ExportJob, MediaItem } from "../../shared/types";
import { Button, Checkbox, Dialog, Icon, Pill, Progress, Segmented, Select, TextField, WaitElapsed, cx, fmt, useLang, useT, type IconName } from "../../renderer-next";
import { brainSend, useBrain } from "../brain";
import { getState, projectDuration, rpc, setPrefs, setState, toast, useStore } from "../store";
import { xm } from "../ws/dialogs.messages";
import * as X from "../ws/export-model";
import { openSettings } from "./SettingsDialog";
import { mediaName, useTemplates } from "../ws/side-templates";
import "../ws/dialogs.css";
import { LinkExportGate, linkMarkersOf } from "../ws/link-markers";
import { ExportChecks, useExportChecks } from "../ws/export-checks";

X.installExportWatch();

type Focus = { kind: "job"; id: string } | { kind: "check"; target: string } | { kind: "alpha" } | null;

const CARD_ICON: Record<X.CardId, IconName> = { youtube: "youtube", social: "aspect916", telegram: "telegram", draft: "speed", alpha: "trackMotion" };

/**
 * Which job the dialog shows when it opens: a running export, or one that ended while the dialog was
 * closed (minimised) and that the creator has not seen yet. Anything already seen starts a new export.
 */
function initialFocus(): Focus {
  const s = getState();
  const running = s.jobs.filter((j) => j.status === "running");
  if (running.length) return { kind: "job", id: running[running.length - 1].id };
  const c = X.getLocal();
  if (c.checking) return { kind: "check", target: c.checking.target };
  if (c.alpha && (c.alpha.status === "running" || Date.now() - (c.alpha.finishedAt || 0) < 120_000)) return { kind: "alpha" };
  const last = s.jobs[s.jobs.length - 1];
  if (last && last.finishedAt && Date.now() - last.finishedAt < 120_000 && !X.isAcknowledged(last.id)) return { kind: "job", id: last.id };
  return null;
}

/** Failures that trying again cannot fix: the dialog leads with «Изменить настройки». */
const NEEDS_CHANGE: readonly X.Reason[] = ["nospace", "access", "format"];

function pickMotion(media: MediaItem[]): string | null {
  const s = getState();
  const motion = media.filter((m) => m.kind === "motion");
  if (!motion.length) return null;
  if (s.selectedMedia && motion.some((m) => m.id === s.selectedMedia)) return s.selectedMedia;
  const p = s.project;
  for (const id of s.selection) {
    const c = p?.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
    if (c?.mediaId && motion.some((m) => m.id === c.mediaId)) return c.mediaId;
  }
  const onTl = p?.tracks.flatMap((t) => t.clips).find((c) => motion.some((m) => m.id === c.mediaId));
  return onTl?.mediaId || motion[0].id;
}

const shortPath = X.middlePath;

export default function ExportDialog() {
  const t = useT();
  const tx = xm.useT();
  const lang = useLang();
  const open = useStore((s) => s.showExport);
  const project = useStore((s) => s.project);
  const jobs = useStore((s) => s.jobs);
  const analysis = useStore((s) => s.analysis);
  const cliPath = useBrain((s) => s.cliPath);
  const brainBusy = useBrain((s) => s.running || s.sending || s.queue.length > 0);
  const checking = X.useLocal((l) => l.checking);
  // licences, credit lines and duties said before rendering (export.check; E2.2 with stream 3)
  const exportChecks = useExportChecks(open);
  const alphaJob = X.useLocal((l) => l.alpha);

  const media = project?.media || [];
  const motionMedia = useMemo(() => media.filter((m) => m.kind === "motion"), [media]);
  // compositions by the name the creator reads («Кинетический титр», not the engine's «Kinetic title»)
  const tpls = useTemplates();
  /** export.start refused at once (folder gone, no rights, disk full, file open): shown under «Папка». */
  const [startErr, setStartErr] = useState<{ text: string; raw: string } | null>(null);
  const [card, setCard] = useState<X.CardId>(() => X.defaultCard(getState().project));
  const [codec, setCodec] = useState<X.Codec>("h264");
  const [alphaFmt, setAlphaFmt] = useState<X.AlphaFormat>("mov");
  const [motionId, setMotionId] = useState<string | null>(() => pickMotion(getState().project?.media || []));
  const [name, setName] = useState(() => X.fileFor(getState().project?.name || "export", X.defaultCard(getState().project), "mov"));
  const [folder, setFolder] = useState(() => X.rememberedFolder(getState().project?.id) || X.defaultFolder(getState().project, null));
  const [details, setDetails] = useState(false);
  const [check, setCheck] = useState(X.checkPref);
  const [focus, setFocus] = useState<Focus>(initialFocus);
  /** The click is being handled (save dialog, Claude, encoder start): one click, one export (CB-11). */
  const [starting, setStarting] = useState(false);
  const [linkGate, setLinkGate] = useState<{ skipCheck: boolean } | null>(null);
  const startingRef = useRef(false);
  const [, tick] = useState(0);
  const detailsId = useId();

  // The projects root is the fallback folder of a project that was never saved.
  useEffect(() => {
    if (folder) return;
    let live = true;
    void rpc<{ root: string } | string>("projects.root", {}, { silent: true }).then((r) => {
      const root = typeof r === "string" ? r : r?.root;
      if (live && root) setFolder((f) => f || X.defaultFolder(getState().project, root));
    });
    return () => {
      live = false;
    };
  }, [folder]);

  // The name follows the card until the creator types one: the project for videos, the composition
  // for alpha; the extension always follows the card (alpha → .mov/.webm, others → .mp4).
  const nameTouched = useRef(false);
  useEffect(() => {
    if (!nameTouched.current) {
      const m = card === "alpha" ? getState().project?.media.find((x) => x.id === motionId) : null;
      setName(X.fileFor((m ? mediaName(m, tpls) : "").replace(/\.html?$/i, "") || getState().project?.name || "export", card, alphaFmt));
      return;
    }
    setName((n) => (X.hasSep(n) ? n : X.fileFor(n.replace(/\.(mp4|m4v|mov|mkv|webm)$/i, ""), card, alphaFmt)));
  }, [card, alphaFmt, motionId, tpls]);
  // a new folder, file or preset is a new try: the old refusal goes
  useEffect(() => setStartErr(null), [card, folder, name]);

  const duration = projectDuration(project);
  const motion = motionMedia.find((m) => m.id === motionId) || null;
  const hasMotion = motionMedia.length > 0;
  const target = X.resolveTarget(name, folder, card, alphaFmt);
  const running = jobs.filter((j) => j.status === "running");
  const busyHere = !!target && running.some((j) => X.samePath(j.outputPath, target));
  const fixed = X.fixedCodec(card);
  const preset = X.enginePreset(card, fixed ? "h264" : codec);
  const est = X.estimate(card, codec, alphaFmt, project, motion);
  const size = X.outputSize(card, project, motion);
  const fps = (card === "alpha" ? motion?.fps : 0) || project?.fps || 30;
  const tooBigForTelegram = card === "telegram" && est.bytes > X.TELEGRAM_LIMIT;
  const claudeOk = !!cliPath;
  const checkAllowed = card !== "draft" && card !== "alpha" && claudeOk;
  const useCheck = check && checkAllowed;
  const nothing = card === "alpha" ? !motion : !duration;

  const job = focus?.kind === "job" ? jobs.find((j) => j.id === focus.id) || null : null;

  // Mounted once and reopened (App may keep it mounted for the exit animation): start from what runs now.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) X.dismissExportToasts();
    if (open && !wasOpen.current) {
      setFocus(initialFocus());
      setCheck(X.checkPref());
    }
    wasOpen.current = open;
  }, [open]);

  // Claude started the export it checked: follow that job.
  useEffect(() => {
    if (focus?.kind !== "check") return;
    const j = [...jobs].reverse().find((x) => X.samePath(x.outputPath, focus.target));
    if (j && (j.status === "running" || j.startedAt > (checking?.at || 0) - 1000)) setFocus({ kind: "job", id: j.id });
  }, [jobs, focus, checking]);

  // A ticking clock for the ETA while something runs.
  const live = job?.status === "running" || (focus?.kind === "alpha" && alphaJob?.status === "running") || focus?.kind === "check";
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [live]);

  // A result the creator has seen here is not shown again on the next open (however the dialog
  // closes: ✕, Esc, Ctrl+, …): the next open starts a new export.
  const seen = useRef<{ job: string | null; alpha: boolean }>({ job: null, alpha: false });
  seen.current = { job: job && job.status !== "running" ? job.id : null, alpha: focus?.kind === "alpha" && !!alphaJob && alphaJob.status !== "running" };
  useEffect(
    () => () => {
      if (seen.current.job) X.acknowledge(seen.current.job);
      if (seen.current.alpha) X.clearAlpha();
    },
    [],
  );
  useEffect(() => {
    if (open) return;
    if (seen.current.job) X.acknowledge(seen.current.job);
    if (seen.current.alpha) X.clearAlpha();
  }, [open]);

  // The focused button goes away when the view changes (setup → progress → done / failed): keep the
  // focus inside the dialog (§9.3: dialogs trap focus), on the view's main action ([data-main]).
  // Body and footer are keyed by the view, so a button is never reused with another meaning.
  const viewKey = `${focus?.kind ?? "setup"}:${focus?.kind === "job" ? job?.status ?? "" : focus?.kind === "alpha" ? alphaJob?.status ?? "" : ""}`;
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const root = document.querySelector<HTMLElement>(".g-dialog.xp");
      if (!root) return;
      const a = document.activeElement;
      if (a && a !== document.body && (root.contains(a) || a.closest(".g-menu"))) return;
      const pick =
        root.querySelector<HTMLElement>("[data-main]:not(:disabled)") ||
        root.querySelector<HTMLElement>('.g-dialog-foot .g-btn[data-variant="primary"]:not(:disabled)') ||
        root.querySelector<HTMLElement>(".g-dialog-foot .g-btn:not(:disabled)") ||
        root;
      pick.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [viewKey, open]);

  const close = () => setState({ showExport: false });

  const start = async (skipCheck = false, linksConfirmed = false) => {
    if (startingRef.current) return;
    if (nothing) return;
    // Link markers are notes, never rendered (note 22 §3.6): say so once before the export starts.
    if (!linksConfirmed && card !== "alpha" && linkMarkersOf(getState().project).length) {
      setLinkGate({ skipCheck });
      return;
    }
    startingRef.current = true;
    setStarting(true);
    try {
      let path = target;
      if (!path) {
        const p = await window.gargona.dialog.saveExport(X.fileFor(name || project?.name || "export", card, alphaFmt));
        if (!p) return;
        path = p;
        setFolder(X.dirName(p));
        setName(X.baseName(p));
      }
      if (X.hasSep(name)) {
        // a whole path typed into the file field: show it as folder + name from now on
        nameTouched.current = true;
        setFolder(X.dirName(path));
        setName(X.baseName(path));
      }
      if (card === "alpha") {
        if (!motion) return;
        setFocus({ kind: "alpha" });
        void X.startAlphaExport(motion, path);
        return;
      }
      if (getState().jobs.some((j) => j.status === "running" && X.samePath(j.outputPath, path))) {
        toast(xm.t("busyFile.toast"), "error");
        return;
      }
      if (useCheck && !skipCheck) {
        // Never in «План» mode: the request itself allows exactly one action (export_start).
        const r = await brainSend(xm.t("check.prompt", { file: X.baseName(path) }), {
          plan: false,
          context: `When the frames look right, export with export_start {"outputPath": ${JSON.stringify(path)}, "preset": "${preset}"}. The creator is waiting for this export.`,
        });
        if (r.ok) {
          X.setChecking({ target: path, preset, queued: !!r.queued, at: Date.now() });
          setFocus({ kind: "check", target: path });
          setPrefs({ voicesTab: "brain", voicesCollapsed: false });
          return;
        }
      }
      const r = await window.gargona.rpc("export.start", { outputPath: path, preset });
      if (r.error) {
        // never a raw English toast: a human line under «Папка», the engine text under «Подробнее»
        const code = (r as { errorCode?: string }).errorCode;
        setStartErr({ text: X.startErrorText(r.error, X.dirName(path), code), raw: r.error });
        return;
      }
      const j = r.result as ExportJob | undefined;
      if (j) setFocus({ kind: "job", id: j.id });
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  const changeFolder = async () => {
    const pick = window.gargona.dialog.openFolder;
    if (pick) {
      const dir = await pick(folder || undefined);
      if (dir) {
        setFolder(dir);
        X.rememberFolder(project?.id, dir);
      }
      return;
    }
    const p = await window.gargona.dialog.saveExport(X.fileFor(name, card, alphaFmt));
    if (p) {
      setFolder(X.dirName(p));
      setName(X.baseName(p));
      X.rememberFolder(project?.id, X.dirName(p));
    }
  };

  const normalizeName = () => {
    if (!X.hasSep(name)) return;
    const dir = X.isAbsolute(name) ? X.dirName(name) : X.joinPath(folder, X.dirName(name));
    setFolder(dir);
    setName(X.fileFor(X.baseName(name), card, alphaFmt));
  };

  const newExport = () => {
    if (focus?.kind === "job" && job && job.status !== "running") X.acknowledge(job.id);
    if (focus?.kind === "alpha") X.clearAlpha();
    if (focus?.kind === "check") X.setChecking(null);
    setFocus(null);
  };

  /** Back to the setup with what the failed (or cancelled) export used, to change the file, folder or preset. */
  const editSettings = (path: string, enginePresetUsed: string | null) => {
    nameTouched.current = true;
    const nextCard = enginePresetUsed ? X.cardOf(enginePresetUsed, card, codec) : null;
    const nextFmt: X.AlphaFormat = /\.webm$/i.test(path) ? "webm" : "mov";
    if (nextCard) {
      setCard(nextCard.card);
      setCodec(nextCard.codec);
    } else {
      setCard("alpha");
      setAlphaFmt(nextFmt);
    }
    setFolder(X.dirName(path));
    setName(X.fixName(X.baseName(path), nextCard?.card ?? "alpha", nextFmt));
    newExport();
  };

  // ------------------------------------------------------------ title line
  const fpsText = tx("fps.value", { n: Math.round(fps * 100) / 100 });
  const sub = project ? [project.name, fmt.formatTimeHuman(lang, duration, false), `${project.width}×${project.height}`, tx("fps.value", { n: project.fps })].join(" · ") : undefined;

  // ------------------------------------------------------------ body by state
  let body: React.ReactNode;
  let footer: React.ReactNode;
  if (linkGate) {
    body = (
      <LinkExportGate
        count={linkMarkersOf(project).length}
        onCancel={() => setLinkGate(null)}
        onExport={() => {
          const g = linkGate;
          setLinkGate(null);
          void start(g.skipCheck, true);
        }}
      />
    );
    footer = null;
  } else if (focus?.kind === "job" && job) {
    const r = renderJob(job);
    body = r.body;
    footer = r.footer;
  } else if (focus?.kind === "check") {
    // The Brain went quiet and no export started: Claude found something to fix (or was stopped).
    const checkFinished = !brainBusy && Date.now() - (checking?.at || 0) > 4000;
    body = (
      <div className="xp-state" data-region="export">
        <div className="xp-state-row">
          <span className="xp-state-glyph" data-tone="agent" aria-hidden="true">
            <Icon name="gaze" size={20} />
          </span>
          <div className="xp-state-text">
            <h3 className="xp-state-title">{tx("checking.title")}</h3>
            <p>{checkFinished ? tx("checking.done") : checking?.queued ? tx("checking.queued") : tx("checking.text")}</p>
            <p className="xp-file" title={focus.target}>
              {X.baseName(focus.target)}
            </p>
          </div>
        </div>
        {!checkFinished && <div className="g-slit-bar xp-slit" aria-hidden="true" />}
        <WaitElapsed active={!checkFinished} className="xp-elapsed" />
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" icon="coil" onClick={() => setPrefs({ voicesTab: "brain", voicesCollapsed: false })}>
          {tx("checking.open")}
        </Button>
        <span className="g-spacer" />
        <Button onClick={newExport}>{tx("newExport")}</Button>
        <Button
          variant="primary"
          data-export-start=""
          data-main=""
          disabled={starting}
          onClick={() => {
            X.setChecking(null);
            setFocus(null);
            void start(true);
          }}
        >
          {tx("checking.skip")}
        </Button>
      </>
    );
  } else if (focus?.kind === "alpha" && alphaJob) {
    const r = renderAlpha(alphaJob);
    body = r.body;
    footer = r.footer;
  } else {
    body = renderSetup();
    footer = (
      <>
        <span className="xp-estimate g-num" aria-live="polite">
          {!nothing && tx("estimate", { size: X.fmtBytes(est.bytes), time: X.fmtDuration(est.seconds) })}
        </span>
        <span className="g-spacer" />
        <Button onClick={close}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          kbd="Enter"
          data-export-start=""
          data-main=""
          loading={starting}
          disabled={nothing || starting || busyHere}
          title={busyHere ? tx("busyFile") : undefined}
          onClick={() => void start()}
        >
          {starting ? tx("starting") : busyHere ? tx("busyFile") : t("export.run")}
        </Button>
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      size="export"
      className="xp"
      title={t("export.title")}
      subtitle={sub}
      closeLabel={t("common.close")}
      initialFocus="[data-main]"
      onSubmit={
        focus
          ? undefined
          : () => {
              // Enter picks an item in an open menu (codec, composition), not the export.
              if ((document.activeElement as HTMLElement | null)?.closest?.(".g-menu")) return;
              void start();
            }
      }
      footer={<Fragment key={viewKey}>{footer}</Fragment>}
    >
      <Fragment key={viewKey}>{body}</Fragment>
    </Dialog>
  );

  // ============================================================ parts

  function renderSetup() {
    const tip = card === "alpha" && !hasMotion ? tx("tip.alpha.none") : tx(`tip.${card}`);
    const otherRunning = running.filter((j) => !X.samePath(j.outputPath, target));
    const codecLabel = fixed ?? (codec === "hevc" ? "HEVC" : codec === "gpu" ? "H.264 · NVIDIA" : "H.264");
    const summary = tx("details.summary", {
      codec: card === "alpha" ? (alphaFmt === "mov" ? "ProRes 4444" : "WebM VP9") : codecLabel,
      fps: fpsText,
      rate: tx("bitrate.value", { n: est.mbps >= 100 ? Math.round(est.mbps / 10) * 10 : Math.round(est.mbps) }),
      audio: card === "alpha" ? tx("audio.none") : tx("audio.value"),
    });
    return (
      <div className="xp-setup" data-region="export">
        {!duration && card !== "alpha" && (
          <p className="xp-banner" role="status">
            <Icon name="info" size={16} />
            <span>{tx("empty")}</span>
          </p>
        )}
        {otherRunning.map((j) => (
          <div key={j.id} className="xp-other" data-job-id={j.id}>
            <Progress value={j.progress} label={tx("status.label")} className="xp-other-bar" />
            <span className="xp-other-text">{tx("running.other", { name: X.baseName(j.outputPath), p: X.fmtPercent(j.progress) })}</span>
            <Button size="s" variant="ghost" onClick={() => setFocus({ kind: "job", id: j.id })}>
              {tx("running.show")}
            </Button>
          </div>
        ))}
        <Cards value={card} onChange={setCard} hasMotion={hasMotion} project={project} />
        <p className="xp-tip">{tip}</p>

        <div className="xp-grid">
          <label className="xp-label" htmlFor="xp-file">
            {tx("file")}
          </label>
          <TextField id="xp-file" value={name} aria-label={tx("file.aria")} spellCheck={false} onChange={(e) => {
              nameTouched.current = true;
              setName(e.target.value);
            }}
            onBlur={normalizeName}
          />

          <span className="xp-label">{tx("folder")}</span>
          <div className="xp-folder" data-error={startErr ? "" : undefined}>
            <Icon name={startErr ? "error" : "folder"} size={16} />
            <span className="xp-folder-path" title={folder}>
              {folder ? shortPath(folder) : "—"}
            </span>
            <Button size="s" variant={startErr ? "secondary" : "ghost"} data-main={startErr ? "" : undefined} onClick={() => void changeFolder()}>
              {tx("folder.change")}
            </Button>
          </div>
          {startErr && (
            <div className="xp-start-err" role="alert">
              <p>{startErr.text}</p>
              <details>
                <summary>{tx("details")}</summary>
                <code>{startErr.raw}</code>
              </details>
            </div>
          )}
        </div>

        <div className="xp-details">
          <button type="button" className="xp-disclosure" aria-expanded={details} aria-controls={detailsId} onClick={() => setDetails(!details)}>
            <Icon name="chevronRight" size={14} className="xp-chev" />
            <span className="xp-disclosure-label">{tx("details")}</span>
            {!details && <span className="xp-disclosure-sum g-num">{summary}</span>}
          </button>
          {details && (
            <div id={detailsId} className="xp-detail-grid">
              {card === "alpha" ? (
                <>
                  <span className="xp-label">{tx("format")}</span>
                  <div>
                    <Segmented
                      label={tx("format")}
                      value={alphaFmt}
                      onChange={setAlphaFmt}
                      options={[
                        { value: "mov", label: tx("format.mov") },
                        { value: "webm", label: tx("format.webm") },
                      ]}
                    />
                  </div>
                  {motionMedia.length > 1 && (
                    <>
                      <span className="xp-label">{tx("composition")}</span>
                      <Select label={tx("composition")} value={motionId} onChange={setMotionId} options={motionMedia.map((m) => ({ value: m.id, label: mediaName(m, tpls) }))} />
                    </>
                  )}
                </>
              ) : (
                <>
                  <span className="xp-label">{tx("codec")}</span>
                  <div className="xp-codec">
                    {fixed ? (
                      <span className="xp-value">{tx("codec.fixed", { codec: fixed })}</span>
                    ) : (
                      <>
                        <Segmented
                          label={tx("codec")}
                          value={codec}
                          onChange={setCodec}
                          options={[
                            { value: "h264", label: tx("codec.h264") },
                            { value: "hevc", label: tx("codec.hevc") },
                            { value: "gpu", label: tx("codec.gpu") },
                          ]}
                        />
                        <span className="xp-hint">{tx(`codec.hint.${codec}`)}</span>
                      </>
                    )}
                  </div>
                </>
              )}
              <span className="xp-label">{tx("size")}</span>
              <span className="xp-value g-num">{card === "social" && project && project.width >= project.height ? tx("size.scaled", { size: `${size.w}×${size.h}` }) : `${size.w}×${size.h}`}</span>
              <span className="xp-label">{tx("fps")}</span>
              <span className="xp-value g-num">
                {fpsText}
                {card !== "alpha" && project && (
                  <>
                    {" · "}
                    <button
                      type="button"
                      className="g-link xp-inline-link"
                      onClick={() => {
                        close();
                        openSettings("project");
                      }}
                    >
                      {tx("fps.hint")}
                    </button>
                  </>
                )}
              </span>
              <span className="xp-label">{tx("bitrate")}</span>
              <span className="xp-value g-num">{tx("bitrate.value", { n: est.mbps >= 100 ? Math.round(est.mbps / 10) * 10 : Math.round(est.mbps) })}</span>
              <span className="xp-label">{tx("audio")}</span>
              <span className="xp-value">{card === "alpha" ? tx("audio.none") : tx("audio.value")}</span>
            </div>
          )}
        </div>

        {card !== "alpha" && <ExportChecks checks={exportChecks} />}

        <div className="xp-check" data-disabled={!checkAllowed || undefined}>
          <Checkbox
            checked={useCheck}
            disabled={!checkAllowed}
            onChange={(e) => {
              setCheck(e.target.checked);
              X.setCheckPref(e.target.checked);
            }}
            label={
              <span className="xp-check-label">
                {tx("check")}
                <Pill tone="agent" icon="gaze">
                  Claude
                </Pill>
              </span>
            }
          />
          <p className="xp-hint">
            {!claudeOk ? (
              <button
                type="button"
                className="xp-inline-link"
                onClick={() => {
                  close();
                  openSettings("claude");
                }}
              >
                {tx("check.off.claude")}
              </button>
            ) : card === "draft" ? (
              tx("check.off.draft")
            ) : card === "alpha" ? (
              tx("check.off.alpha")
            ) : (
              tx("check.hint")
            )}
          </p>
        </div>

        {tooBigForTelegram && (
          <p className="xp-warn" role="status">
            <Icon name="warning" size={16} />
            <span>{tx("tg.big")}</span>
          </p>
        )}
      </div>
    );
  }

  function renderJob(j: ExportJob) {
    const p = j.progress || 0;
    const ago = Date.now() - j.startedAt;
    const eta = p > 0.03 && j.phase !== "preparing" ? (ago * (1 - p)) / p / 1000 : null;
    const frameT = (j.durationSeconds || duration) * p;
    const frame = X.frameAt(project, analysis, j.status === "done" ? Math.max(0, duration - 0.5) : frameT);
    const reason = X.reasonOf(j.error);
    const rt = X.reasonText(reason);
    const vertical = j.preset === "social" || (project ? project.height > project.width : false);
    const poster = (
      <div className="xp-poster on-stage" data-vertical={vertical || undefined} data-job-id={j.id}>
        {frame ? <img src={window.gargona.mediaUrl(frame)} alt={tx("preview.alt")} /> : <Icon name="film" size={24} />}
        {j.status === "done" && (
          <span className="xp-poster-badge" data-tone="ok" aria-hidden="true">
            <Icon name="check" size={16} strokeWidth={2} />
          </span>
        )}
      </div>
    );
    if (j.status === "running") {
      const line = j.phase === "preparing" && p === 0 ? tx("preparing") : eta !== null ? t("export.progress", { p: Math.round(p * 100), t: X.fmtDuration(eta) }) : tx("progress.noEta", { p: X.fmtPercent(p) });
      return {
        body: (
          <div className="xp-state" data-region="export" data-export-job={j.id}>
            <div className="xp-state-row">
              {poster}
              <div className="xp-state-text">
                <h3 className="xp-state-title g-num" aria-live="polite">
                  {line}
                </h3>
                <p className="xp-file" title={j.outputPath}>
                  {X.baseName(j.outputPath)}
                </p>
                {j.phase === "preparing" && p === 0 ? <Progress label={tx("status.label")} /> : <Progress value={p} label={tx("status.label")} />}
                <p className="xp-hint">{tx("minimize.hint")}</p>
              </div>
            </div>
          </div>
        ),
        footer: (
          <>
            <Button variant="danger" data-export-cancel="" onClick={() => void rpc("export.cancel", { jobId: j.id })}>
              {t("export.cancel")}
            </Button>
            <span className="g-spacer" />
            <Button variant="primary" icon="chevronDown" data-main="" onClick={close}>
              {tx("minimize")}
            </Button>
          </>
        ),
      };
    }
    if (j.status === "done") {
      const took = j.finishedAt ? X.fmtDuration((j.finishedAt - j.startedAt) / 1000) : "";
      return {
        body: (
          <div className="xp-state" data-region="export" data-export-job={j.id}>
            <div className="xp-state-row">
              {poster}
              <div className="xp-state-text">
                <h3 className="xp-done-title">{tx("done.title")}</h3>
                <p className="xp-file" title={j.outputPath}>
                  {took ? tx("done.took", { file: X.baseName(j.outputPath), time: took }) : X.baseName(j.outputPath)}
                </p>
                <div className="xp-actions">
                  <Button variant="primary" icon="folder" data-main="" onClick={() => void window.gargona.showItem(j.outputPath)}>
                    {t("common.showInFolder")}
                  </Button>
                  {X.canOpenFile() && (
                    <Button icon="play" onClick={() => X.openFile(j.outputPath)}>
                      {t("common.open")}
                    </Button>
                  )}
                  <Button variant="ghost" icon="telegram" onClick={() => void X.shareToTelegram(j.outputPath, project?.name || "")}>
                    {t("share.tg")}
                  </Button>
                </div>
                <p className="xp-hint">{tx("share.hint")}</p>
              </div>
            </div>
          </div>
        ),
        footer: (
          <>
            <Button variant="ghost" icon="plus" onClick={newExport}>
              {tx("newExport")}
            </Button>
            <span className="g-spacer" />
            <Button onClick={close}>{t("common.close")}</Button>
          </>
        ),
      };
    }
    if (j.status === "error") {
      const change = NEEDS_CHANGE.includes(reason);
      return {
        body: <Failure jobId={j.id} path={j.outputPath} reason={rt.reason} fix={rt.fix} raw={j.error || ""} />,
        footer: (
          <>
            <Button variant="ghost" icon="download" onClick={() => X.saveTextFile(`gargona-export-${new Date().toISOString().slice(0, 10)}.txt`, X.jobLog(j))}>
              {tx("saveLog")}
            </Button>
            <span className="g-spacer" />
            <Button variant={change ? "primary" : "secondary"} icon="settings" data-export-edit="" data-main={change ? "" : undefined} onClick={() => editSettings(j.outputPath, j.preset)}>
              {tx("changeSettings")}
            </Button>
            <Button variant={change ? "secondary" : "primary"} icon="refresh" data-main={change ? undefined : ""} disabled={starting} onClick={() => retry(j)}>
              {t("common.retry")}
            </Button>
          </>
        ),
      };
    }
    return {
      body: (
        <div className="xp-state" data-region="export" data-export-job={j.id}>
          <div className="xp-state-row">
            <span className="xp-state-glyph" aria-hidden="true">
              <Icon name="close" size={20} />
            </span>
            <div className="xp-state-text">
              <h3 className="xp-state-title">{tx("cancelled.title")}</h3>
              <p>{tx("cancelled.text")}</p>
              <p className="xp-file">{X.baseName(j.outputPath)}</p>
            </div>
          </div>
        </div>
      ),
      footer: (
        <>
          <Button variant="ghost" icon="plus" data-export-new="" onClick={() => editSettings(j.outputPath, j.preset)}>
            {tx("newExport")}
          </Button>
          <span className="g-spacer" />
          <Button onClick={close}>{t("common.close")}</Button>
          <Button variant="primary" icon="refresh" data-main="" disabled={starting} onClick={() => retry(j)}>
            {tx("again")}
          </Button>
        </>
      ),
    };
  }

  function renderAlpha(a: X.AlphaJob) {
    if (a.status === "running") {
      return {
        body: (
          <div className="xp-state" data-region="export">
            <div className="xp-state-row">
              <span className="xp-state-glyph" aria-hidden="true">
                <Icon name="trackMotion" size={20} />
              </span>
              <div className="xp-state-text">
                <h3 className="xp-state-title" aria-live="polite">
                  {tx("alpha.rendering")}
                </h3>
                <p className="xp-file" title={a.path}>
                  {X.baseName(a.path)}
                </p>
                <Progress label={tx("status.label")} />
                <p className="xp-hint">{tx("alpha.hint")}</p>
              </div>
            </div>
          </div>
        ),
        footer: (
          <>
            <span className="g-spacer" />
            <Button variant="primary" icon="chevronDown" data-main="" onClick={close}>
              {tx("minimize")}
            </Button>
          </>
        ),
      };
    }
    if (a.status === "done") {
      return {
        body: (
          <div className="xp-state" data-region="export">
            <div className="xp-state-row">
              <span className="xp-state-glyph" data-tone="ok" aria-hidden="true">
                <Icon name="check" size={20} strokeWidth={2} />
              </span>
              <div className="xp-state-text">
                <h3 className="xp-done-title">{tx("done.title")}</h3>
                <p className="xp-file" title={a.path}>
                  {X.baseName(a.path)}
                </p>
                <div className="xp-actions">
                  <Button variant="primary" icon="folder" data-main="" onClick={() => void window.gargona.showItem(a.path)}>
                    {t("common.showInFolder")}
                  </Button>
                  {X.canOpenFile() && (
                    <Button icon="play" onClick={() => X.openFile(a.path)}>
                      {t("common.open")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ),
        footer: (
          <>
            <Button variant="ghost" icon="plus" onClick={newExport}>
              {tx("newExport")}
            </Button>
            <span className="g-spacer" />
            <Button onClick={close}>{t("common.close")}</Button>
          </>
        ),
      };
    }
    const reason = X.reasonOf(a.error);
    const rt = X.reasonText(reason);
    const change = NEEDS_CHANGE.includes(reason);
    return {
      body: <Failure path={a.path} reason={rt.reason} fix={rt.fix} raw={a.error || ""} />,
      footer: (
        <>
          <Button variant="ghost" icon="download" onClick={() => X.saveTextFile(`gargona-export-${new Date().toISOString().slice(0, 10)}.txt`, X.jobLog(null, { error: a.error, path: a.path, preset: "motion alpha" }))}>
            {tx("saveLog")}
          </Button>
          <span className="g-spacer" />
          <Button
            variant={change ? "primary" : "secondary"}
            icon="settings"
            data-export-edit=""
            data-main={change ? "" : undefined}
            onClick={() => {
              const m = motionMedia.find((x) => x.name === a.mediaName);
              if (m) setMotionId(m.id);
              editSettings(a.path, null);
            }}
          >
            {tx("changeSettings")}
          </Button>
          <Button
            variant={change ? "secondary" : "primary"}
            icon="refresh"
            data-main={change ? undefined : ""}
            onClick={() => {
              const m = motionMedia.find((x) => x.name === a.mediaName) || motion;
              if (m) void X.startAlphaExport(m, a.path);
            }}
          >
            {t("common.retry")}
          </Button>
        </>
      ),
    };
  }

  async function retry(j: ExportJob) {
    if (startingRef.current) return;
    if (getState().jobs.some((x) => x.status === "running" && X.samePath(x.outputPath, j.outputPath))) return;
    startingRef.current = true;
    setStarting(true);
    try {
      const nj = await rpc<ExportJob>("export.start", { outputPath: j.outputPath, preset: j.preset });
      if (nj) setFocus({ kind: "job", id: nj.id });
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }
}

/** The five preset cards: a radiogroup with roving focus (←/→, Home/End). */
function Cards({ value, onChange, hasMotion, project }: { value: X.CardId; onChange: (c: X.CardId) => void; hasMotion: boolean; project: { width: number; height: number } | null }) {
  const tx = xm.useT();
  const w = project?.width || 1920;
  const h = project?.height || 1080;
  const sub: Record<X.CardId, string> = {
    youtube: X.resLabel(w, h),
    social: "1080×1920",
    telegram: tx("card.telegram.sub"),
    // the engine's draft is 720p on the short side («быстро · 720p»), never larger than the project
    draft: tx("card.draft.sub", { res: ((d) => X.resLabel(d.w, d.h))(X.draftSize(w, h)) }),
    alpha: hasMotion ? tx("card.alpha.sub") : tx("card.alpha.none"),
  };
  const enabled = X.CARDS.filter((c) => c !== "alpha" || hasMotion);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    let i = enabled.indexOf(value);
    if (e.key === "Home") i = 0;
    else if (e.key === "End") i = enabled.length - 1;
    else i = (i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length;
    const next = enabled[i];
    onChange(next);
    (e.currentTarget.querySelector(`[data-card="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="xp-cards" role="radiogroup" aria-label={tx("cards.label")} onKeyDown={onKey}>
      {X.CARDS.map((c) => {
        const on = c === value;
        const disabled = c === "alpha" && !hasMotion;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            className={cx("xp-card", on && "is-on")}
            data-card={c}
            aria-label={`${tx(`card.${c}`)} · ${sub[c]}`}
            onClick={() => onChange(c)}
          >
            <Icon name={CARD_ICON[c]} size={16} active={on} />
            <span className="xp-card-name">{tx(`card.${c}`)}</span>
            <span className="xp-card-sub">{sub[c]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Failure: the human reason first, the raw encoder output behind «Показать подробности». */
function Failure({ jobId, path, reason, fix, raw }: { jobId?: string; path: string; reason: string; fix: string; raw: string }) {
  const tx = xm.useT();
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <div className="xp-state" data-region="export" data-export-job={jobId}>
      <div className="xp-state-row">
        <span className="xp-state-glyph" data-tone="danger" aria-hidden="true">
          <Icon name="warning" size={20} />
        </span>
        <div className="xp-state-text" role="alert">
          <h3 className="xp-state-title">
            {tx("failed.title")}: {reason}
          </h3>
          <p>{fix}</p>
          <p className="xp-file" title={path}>
            {X.baseName(path)}
          </p>
          {raw && (
            <>
              <button type="button" className="xp-disclosure xp-disclosure-inline" aria-expanded={show} aria-controls={id} onClick={() => setShow(!show)}>
                <Icon name="chevronRight" size={14} className="xp-chev" />
                <span className="xp-disclosure-label">{show ? tx("hideDetails") : tx("showDetails")}</span>
              </button>
              {show && (
                <pre id={id} className="xp-raw">
                  {raw}
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
