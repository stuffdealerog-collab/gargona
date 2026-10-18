// New Project sheet (§5.4): one 560 px sheet for every way to start. Name (preselected), format
// tiles with platform names, frame rate and quality, how to start (Пустой / Из идеи / По
// референсу / Шаблон) with a panel per mode, folder. Creates through projects.create, imports
// picked files with media.import, then hands the app a CreateIntent (prompt for the Brain,
// references to study, template, layout to open).
import { useEffect, useMemo, useRef, useState } from "react";
import { Mark } from "../brand";
import { useI18n } from "../i18n";
import { Icon, type IconName } from "../icons";
import { Button, Checkbox, Dialog, Segmented, Select, TextArea, TextField, cx, toast } from "../ui";
import { folderPicker, homeApi, mediaUrl, pickMedia } from "./api";
import { defaultTemplates } from "./catalog";
import { formatSpec, FORMATS, FPS_OPTIONS, joinPath, nameFromPrompt, nextUntitledNumber, parseReference, QUALITIES, qualityLabel, shortPath, sizeFor, sizeText, type FpsOption, type Quality } from "./formats";
import { hm } from "./messages";
import { FormatGlyph, Poster } from "./Poster";
import type { CreatedProject, CreateIntent, FormatId, ReferenceLink, TemplateItem } from "./types";

export type SheetMode = "blank" | "idea" | "ref" | "template";

export interface NewProjectInit {
  format?: FormatId;
  mode?: SheetMode;
  /** idea text (from the Home prompt) */
  prompt?: string;
  /** reference links to study */
  refs?: string[];
  templateId?: string;
  /** blank: open the OS file picker right after creating («Из файлов») */
  pickFiles?: boolean;
}

export interface NewProjectSheetProps {
  open: boolean;
  onClose: () => void;
  initial?: NewProjectInit;
  /** projects root (projects.list → root); the folder row shows root/<name> */
  root?: string | null;
  /** existing project names, for «Без названия N» */
  existingNames?: readonly string[];
  templates?: TemplateItem[];
  /** folder picker; default: window.gargona.dialog.openFolder when the preload has it */
  onPickFolder?: (() => Promise<string | null>) | null;
  onCreated: (r: { project: CreatedProject; intent: CreateIntent }) => void;
}

const MAX_REFS = 5;

export function NewProjectSheet({ open, onClose, initial, root, existingNames = [], templates, onPickFolder, onCreated }: NewProjectSheetProps) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const tpls = useMemo(() => templates ?? defaultTemplates(lang), [templates, lang]);
  const untitledBase = t("np.untitled", { n: "" }).trim();
  const defaultName = () => (initial?.prompt ? nameFromPrompt(initial.prompt) : t("np.untitled", { n: nextUntitledNumber(existingNames, untitledBase) }));

  const [name, setName] = useState("");
  const [format, setFormat] = useState<FormatId>("9:16");
  const [quality, setQuality] = useState<Quality>("1080");
  const [fps, setFps] = useState<FpsOption>("30");
  const [mode, setMode] = useState<SheetMode>("idea");
  const [idea, setIdea] = useState("");
  const [refs, setRefs] = useState<string[]>([""]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [pickFiles, setPickFiles] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<false | "create" | "study" | "skip">(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const picker = onPickFolder === undefined ? folderPicker() : onPickFolder;

  // reset every time the sheet opens
  useEffect(() => {
    if (!open) return;
    const tpl = initial?.templateId ? tpls.find((x) => x.id === initial.templateId) : undefined;
    setName(defaultName());
    setFormat(tpl?.format ?? initial?.format ?? "9:16");
    setQuality("1080");
    setFps("30");
    setMode(initial?.mode ?? (initial?.refs?.length ? "ref" : initial?.templateId ? "template" : "idea"));
    setIdea(initial?.prompt ?? "");
    setRefs(initial?.refs?.length ? initial.refs.slice(0, MAX_REFS) : [""]);
    setTemplateId(tpl?.id ?? null);
    setPickFiles(!!initial?.pickFiles);
    setFolder(null);
    setBusy(false);
    setError(null);
    setTouched(false);
    requestAnimationFrame(() => nameRef.current?.select());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const tpl = mode === "template" && templateId ? tpls.find((x) => x.id === templateId) ?? null : null;
  const locked = !!tpl;
  const size = sizeFor(format, quality);
  const parsed = refs.map((r) => (r.trim() ? parseReference(r) : null));
  const badRef = refs.map((r, i) => !!r.trim() && !parsed[i]);
  const goodRefs = parsed.filter((r): r is ReferenceLink => !!r);
  const dirty = touched || idea.trim().length > 0 || refs.some((r) => r.trim());
  const parent = folder ?? root ?? null;
  const cleanName = name.trim();

  const estimate = useMemo(() => {
    if (!goodRefs.length) return tm("np.est.none");
    const channels = goodRefs.filter((r) => r.kind === "youtube-channel").length;
    const videosN = channels * 10 + goodRefs.filter((r) => r.kind === "youtube-video").length;
    const postsN = goodRefs.filter((r) => r.kind === "telegram").length * 50;
    // Only Telegram posts are read; YouTube videos become link markers (nothing is downloaded, note 22).
    const m = Math.max(1, Math.round(postsN * 0.01));
    const videos = channels ? t("count.lastVideos", { n: videosN }) : t("count.videos", { n: videosN });
    const posts = t("count.posts", { n: postsN });
    if (videosN && postsN) return t("ref.estimate", { videos, posts, m });
    if (videosN) return tm("np.est.videos", { videos });
    return tm("np.est.posts", { posts, m });
  }, [goodRefs.map((r) => r.url).join("|"), lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (study: boolean | undefined, kind: "create" | "study" | "skip") => {
    if (busy) return;
    if (!cleanName) {
      setError(tm("np.name.empty"));
      nameRef.current?.focus();
      return;
    }
    if (mode === "ref" && badRef.some(Boolean)) return;
    setBusy(kind);
    setError(null);
    const brief = mode === "idea" ? idea.trim() : mode === "template" ? tpl?.prompt ?? tpl?.name : undefined;
    try {
      const project = await homeApi.create({ name: cleanName, format, width: size.width, height: size.height, fps: Number(fps), brief: brief || undefined, folder: folder ?? undefined });
      let files: string[] | undefined;
      if (mode === "blank" && pickFiles) {
        const picked = await pickMedia();
        if (picked.length) {
          files = picked;
          toast({ tone: "info", text: tm("np.files.picked", { n: picked.length }) });
          await homeApi.importMedia(picked).catch(() => undefined);
        }
      }
      const intent: CreateIntent = {
        mode: mode === "blank" && pickFiles ? "files" : mode,
        format,
        prompt: mode === "idea" ? idea.trim() || undefined : undefined,
        agentMode: "plan",
        references: mode === "ref" ? goodRefs : undefined,
        study: mode === "ref" ? !!study : undefined,
        templateId: tpl?.id,
        files,
        layout: mode === "blank" ? "edit" : "create",
      };
      onCreated({ project, intent });
      onClose();
    } catch (e) {
      setError(tm("np.error", { reason: e instanceof Error ? e.message : String(e) }));
      setBusy(false);
    }
  };

  const startModes: { id: SheetMode; icon: IconName; label: string; agent?: boolean }[] = [
    { id: "blank", icon: "file", label: tm("np.m.blank") },
    { id: "idea", icon: "ink", label: t("mode.idea"), agent: true },
    { id: "ref", icon: "dossier", label: tm("np.m.ref"), agent: true },
    { id: "template", icon: "templates", label: t("mode.template") },
  ];

  const footer =
    mode === "ref" ? (
      <>
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <span className="g-spacer" />
        <Button onClick={() => create(false, "skip")} loading={busy === "skip"} disabled={!!busy && busy !== "skip"}>
          {tm("np.skipStudy")}
        </Button>
        <Button variant="agent" kbd="Enter" icon="dossier" onClick={() => create(true, "study")} loading={busy === "study"} disabled={(!!busy && busy !== "study") || !goodRefs.length}>
          {tm("np.study")}
        </Button>
      </>
    ) : (
      <>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" kbd="Enter" onClick={() => create(undefined, "create")} loading={busy === "create"} disabled={!!busy && busy !== "create"}>
          {busy === "create" ? tm("np.creating") : t("np.create")}
        </Button>
      </>
    );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="np"
      title={t("np.title")}
      subtitle={tm("np.sub")}
      closeLabel={t("common.close")}
      dirty={dirty && !busy}
      confirmClose={{ question: t("confirm.close"), cancel: t("common.cancel"), close: t("common.close") }}
      onSubmit={() => (mode === "ref" ? goodRefs.length && create(true, "study") : create(undefined, "create"))}
      initialFocus="#gh-np-name"
      className="gh-np"
      footer={footer}
    >
      <div className="gh-np-grid">
        <label className="gh-np-label" htmlFor="gh-np-name">
          {t("np.name")}
        </label>
        <TextField
          id="gh-np-name"
          ref={nameRef}
          size="l"
          value={name}
          invalid={!!error && !cleanName}
          onChange={(e) => {
            setName(e.target.value);
            setTouched(true);
            if (error) setError(null);
          }}
          autoComplete="off"
          spellCheck={false}
        />

        <span className="gh-np-label gh-np-fmtlabel" id="gh-np-fmt">
          {t("np.format")}
          <small className="g-num">{sizeText(size.width, size.height)}</small>
        </span>
        <div className="gh-np-formats" role="radiogroup" aria-labelledby="gh-np-fmt">
          {FORMATS.map((f) => {
            const on = f.id === format;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                disabled={locked && !on}
                className="gh-np-fmt"
                onClick={() => setFormat(f.id)}
                onKeyDown={(e) => {
                  const i = FORMATS.findIndex((x) => x.id === format);
                  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
                  if (!d || locked) return;
                  e.preventDefault();
                  const next = FORMATS[(i + d + FORMATS.length) % FORMATS.length];
                  setFormat(next.id);
                  (e.currentTarget.parentElement?.querySelector(`[data-f="${next.id}"]`) as HTMLElement | null)?.focus();
                }}
                data-f={f.id}
              >
                <FormatGlyph format={f.id} box={32} />
                <span className="gh-np-fmt-ratio">{f.id}</span>
                <span className="gh-np-fmt-name">{t(f.platforms)}</span>
              </button>
            );
          })}
        </div>
        {locked && (
          <>
            <span />
            <p className="gh-np-note">
              <Icon name="lock" size={12} /> {tm("np.tpl.locks")}
            </p>
          </>
        )}

        <span className="gh-np-label" id="gh-np-fps">
          {t("np.fps")}
        </span>
        <div className="gh-np-inline">
          <Segmented<FpsOption> label={t("np.fps")} value={fps} onChange={setFps} options={FPS_OPTIONS.map((v) => ({ value: v, label: v }))} />
          <span className="gh-np-unit">{tm("np.fps.unit")}</span>
          <span className="gh-np-spacer" />
          <span className="gh-np-sublabel">{t("np.quality")}</span>
          <Select<Quality> size="s" label={t("np.quality")} value={quality} onChange={setQuality} options={QUALITIES.map((q) => ({ value: q, label: qualityLabel(q) }))} className="gh-np-quality" />
        </div>

        <span className="gh-np-label" id="gh-np-start">
          {t("np.start")}
        </span>
        <div className="gh-np-modes" role="radiogroup" aria-labelledby="gh-np-start">
          {startModes.map((m) => {
            const on = m.id === mode;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                className="gh-np-mode"
                data-agent={m.agent || undefined}
                data-m={m.id}
                onClick={() => setMode(m.id)}
                onKeyDown={(e) => {
                  const i = startModes.findIndex((x) => x.id === mode);
                  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  const next = startModes[(i + d + startModes.length) % startModes.length];
                  setMode(next.id);
                  (e.currentTarget.parentElement?.querySelector(`[data-m="${next.id}"]`) as HTMLElement | null)?.focus();
                }}
              >
                <Icon name={m.icon} size={16} active={on} />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        {mode === "idea" && (
          <>
            <label className="gh-np-label gh-np-top" htmlFor="gh-np-idea">
              {tm("np.idea")}
            </label>
            <div className="gh-np-panel">
              <TextArea id="gh-np-idea" agent value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={t("np.idea.ph")} rows={3} />
              <p className="gh-np-hint" data-agent="">
                <Mark size={14} tone="agent" />
                {tm("np.idea.hint")}
              </p>
            </div>
          </>
        )}

        {mode === "ref" && (
          <>
            <span className="gh-np-label gh-np-top">{tm("np.refs")}</span>
            <div className="gh-np-panel">
              {refs.map((r, i) => (
                <div key={i} className="gh-np-ref">
                  <TextField
                    agent
                    icon={parsed[i]?.kind === "telegram" ? "telegram" : parsed[i] ? "youtube" : "link"}
                    value={r}
                    invalid={badRef[i]}
                    placeholder={tm("np.refs.ph")}
                    aria-label={`${tm("np.refs")} ${i + 1}`}
                    onChange={(e) => setRefs((x) => x.map((y, j) => (j === i ? e.target.value : y)))}
                    onClear={() => setRefs((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : [""]))}
                    clearLabel={tm("prompt.remove")}
                    end={parsed[i] ? <span className="gh-np-ref-handle">{parsed[i]!.handle}</span> : undefined}
                  />
                  {badRef[i] && (
                    <p className="g-field-error">
                      <Icon name="error" size={14} />
                      {tm("np.refs.bad")}
                    </p>
                  )}
                </div>
              ))}
              {refs.length < MAX_REFS && (
                <Button variant="ghost" size="s" icon="plus" className="gh-np-addref" onClick={() => setRefs((x) => [...x, ""])}>
                  {tm("np.refs.add")}
                </Button>
              )}
              <p className="gh-np-est" data-ready={goodRefs.length > 0 || undefined}>
                <Icon name="gaze" size={16} />
                <span>{estimate}</span>
              </p>
              <p className="gh-np-rule">{t("dossier.rule")}</p>
            </div>
          </>
        )}

        {mode === "template" && (
          <>
            <span className="gh-np-label gh-np-top">{t("mode.template")}</span>
            <div className="gh-np-tpls" role="radiogroup" aria-label={t("mode.template")}>
              {tpls.map((x) => {
                const on = x.id === templateId;
                return (
                  <button
                    key={x.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={cx("gh-np-tpl")}
                    onClick={() => {
                      setTemplateId(x.id);
                      setFormat(x.format);
                    }}
                  >
                    <Poster src={mediaUrl(x.poster)} aspect={formatSpec(x.format).ratio} hoverMotion="drift" loop={mediaUrl(x.loop)}>
                      <span className="g-tile-badge gh-dur">{x.format}</span>
                    </Poster>
                    <span className="gh-np-tpl-name">{x.name}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {mode === "blank" && (
          <>
            <span />
            <div className="gh-np-panel gh-np-blank">
              <Checkbox label={t("np.pickFiles")} checked={pickFiles} onChange={(e) => setPickFiles(e.target.checked)} />
              <p className="gh-np-hint">{tm("np.blank.hint")}</p>
            </div>
          </>
        )}

        <span className="gh-np-label">{t("np.folder")}</span>
        <div className="gh-np-folder">
          <Icon name="folder" size={16} />
          <span className="gh-np-path" title={parent ? joinPath(parent, cleanName || "…") : undefined}>
            {parent ? shortPath(joinPath(parent, cleanName || "…")) : cleanName || "…"}
          </span>
          {picker && (
            <Button
              variant="ghost"
              size="s"
              onClick={async () => {
                const f = await picker();
                if (f) {
                  setFolder(f);
                  setTouched(true);
                }
              }}
            >
              {t("common.edit")}
            </Button>
          )}
        </div>
      </div>
      {error && cleanName && (
        <p className="g-field-error gh-np-error" role="alert">
          <Icon name="error" size={14} />
          {error}
        </p>
      )}
    </Dialog>
  );
}
