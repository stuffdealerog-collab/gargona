// The heads of the gorgon (DESIGN §5.8): what Claude can make with here, with live status as the slit
// eye and a job line while a head works. Creative heads only; other connected tools (mail, files,
// databases, deploy, docs) are listed apart and never used by the in-app Brain. Connecting a head is
// a guide (copy the command or open the official page): Gargona never stores third-party credentials.
import { useState } from "react";
import { Button, HEAD_ICON, Icon, MenuButton, Progress, SlitEye, Tooltip, fmt, toast as gToast, useLang, type EyeState, type IconName, type MenuEntry } from "../../renderer-next";
import { draftToBrain, rpc, setPrefs, setState, useStore, type HeadInfo } from "../store";
import { VoSection, useHeadJobs, useWidth, type HeadJob } from "../ws/voices-shared";
import { vm, type VoicesT } from "../ws/voices.messages";
import "../ws/voices.css";

type HeadView = HeadInfo & {
  kind?: string;
  creative?: boolean;
  blurb?: string;
  try?: string;
  setupKind?: "command" | "settings";
  registry?: { checked: boolean; checking: boolean; cli: boolean };
};

const BUILTIN = new Set(["edit", "motion", "ears", "eyes"]);
const KIND_ICON: Record<string, IconName> = {
  edit: "headEdit",
  motion: "headMotion",
  ears: "headEars",
  eyes: "headEyes",
  image: "headImage",
  video: "headVideo",
  voice: "headVoice",
  music: "headMusic",
  "3d": "head3d",
  design: "palette",
  game: "play",
  files: "folder",
  other: "heads",
};
const BLURB_KINDS = new Set(["edit", "motion", "ears", "eyes", "image", "video", "voice", "music", "3d", "design", "game", "files", "other"]);
/** Where a head is connected or signed in, when it is a known service. */
const PAGES: Record<string, string> = {
  higgsfield: "https://higgsfield.ai",
  elevenlabs: "https://claude.ai/settings/connectors",
  tripo: "https://www.tripo3d.ai",
  blender: "https://www.blender.org/download/",
};

const ok = (h: HeadView) => h.status === "ready" || h.status === "connected" || h.status === "configured";

function eyeOf(h: HeadView, working: boolean): EyeState {
  if (ok(h)) return working ? "working" : "open";
  if (h.status === "needs-auth" || h.status === "failed") return "half";
  return "closed";
}

function statusText(t: VoicesT, h: HeadView, working: boolean): string {
  if (working && ok(h)) return t("head.working");
  switch (h.status) {
    case "ready":
      return t("head.ready");
    case "connected":
      return t("head.connected");
    case "configured":
      return t("head.configured");
    case "needs-auth":
      return t("head.signin");
    case "failed":
      return t("head.failed");
    default:
      return t("head.missing");
  }
}

function nameOf(t: VoicesT, h: HeadView): string {
  return h.source === "built-in" && BUILTIN.has(h.id) ? t(`head.name.${h.id as "edit" | "motion" | "ears" | "eyes"}`) : h.label;
}

function blurbOf(t: VoicesT, lang: string, h: HeadView): string {
  const kind = BUILTIN.has(h.id) && h.source === "built-in" ? h.id : h.kind || "other";
  // English UI keeps the engine's own sentence (it names the service); RU and UZ read the kind.
  if (lang === "en" && h.blurb && !(h.source === "built-in")) return h.blurb;
  return BLURB_KINDS.has(kind) ? t(`head.blurb.${kind as "edit"}`) : h.blurb || h.role;
}

function tryPrompt(t: VoicesT, h: HeadView): string {
  const name = h.label;
  if (h.source === "built-in" && BUILTIN.has(h.id)) return t(`try.${h.id as "edit" | "motion" | "ears" | "eyes"}`);
  switch (h.kind) {
    case "image":
      return t("try.image", { name });
    case "video":
      return t("try.video", { name });
    case "voice":
      return t("try.voice", { name });
    case "music":
      return t("try.music", { name });
    case "3d":
      return t("try.3d", { name });
    default:
      return t("try.other", { name });
  }
}

function jobLine(t: VoicesT, lang: ReturnType<typeof useLang>, jobs: HeadJob[]): { text: string; progress?: number } {
  const known = jobs.filter((j) => typeof j.progress === "number");
  const progress = known.length ? known.reduce((a, j) => a + (j.progress as number), 0) / known.length : undefined;
  const pct = progress !== undefined ? ` · ${fmt.formatPercent(lang, Math.round(progress * 100))}` : "";
  return { text: `${t("head.jobs", { n: jobs.length })}${pct}`, progress };
}

function Guide({ h }: { h: HeadView }) {
  const t = vm.useT();
  const page = PAGES[h.id] || (h.setupKind === "settings" || h.status === "needs-auth" || h.source === "claude.ai" ? "https://claude.ai/settings/connectors" : undefined);
  const copy = () =>
    navigator.clipboard.writeText(h.setup || "").then(
      () => gToast({ text: t("head.guide.copied"), tone: "ok" }),
      () => gToast({ text: t("head.guide.copyFail"), tone: "warn" }),
    );
  let text: string;
  if (h.status === "needs-auth") text = t("head.guide.signin", { name: h.label });
  else if (h.status === "failed") text = t("head.guide.failed", { name: h.label });
  else if (h.setupKind === "settings" && h.setup) text = t("head.guide.settings", { path: h.setup });
  else text = t("head.guide.cmd");
  const command = h.status !== "needs-auth" && h.status !== "failed" && h.setupKind !== "settings" && h.setup ? h.setup : null;
  return (
    <div className="vo-guide" role="region" aria-label={t("head.how")}>
      <p className="vo-guide-text">{text}</p>
      {command && (
        <div className="vo-guide-cmd">
          <code>{command}</code>
        </div>
      )}
      <div className="vo-guide-actions">
        {command && (
          <Button size="s" icon="copy" onClick={() => void copy()}>
            {t("common.copy")}
          </Button>
        )}
        {page && (
          <Button size="s" variant="ghost" iconEnd="arrowUpRight" onClick={() => window.open(page, "_blank", "noopener")}>
            {t("head.guide.open")}
          </Button>
        )}
      </div>
      <p className="vo-guide-privacy">
        <Icon name="lock" size={12} />
        {t("head.guide.privacy")}
      </p>
    </div>
  );
}

function HeadCard({ h, jobs, onAsk }: { h: HeadView; jobs: HeadJob[]; onAsk: (text: string) => void }) {
  const t = vm.useT();
  const lang = useLang();
  const [guide, setGuide] = useState(false);
  const working = jobs.length > 0;
  const eye = eyeOf(h, working);
  const status = statusText(t, h, working);
  const name = nameOf(t, h);
  const icon = (h.source === "built-in" ? HEAD_ICON[h.id] : undefined) || KIND_ICON[h.kind || "other"] || HEAD_ICON[h.id] || "heads";
  const cost = h.source === "built-in" ? t("head.free") : h.source === "suggested" ? null : t("head.sub");
  const line = working ? jobLine(t, lang, jobs) : null;
  const connectable = h.source === "suggested" || h.status === "missing" || h.status === "needs-auth" || h.status === "failed";
  const taskItems: MenuEntry[] = jobs.length
    ? jobs.map((j) => ({ id: j.id, label: j.label, textValue: j.label, hint: typeof j.progress === "number" ? fmt.formatPercent(lang, Math.round(j.progress * 100)) : undefined, onSelect: () => setPrefs({ voicesTab: "brain", voicesCollapsed: false }) }))
    : [{ id: "none", label: t("head.noTasks"), disabled: true }];
  return (
    <article className="vo-head head-card" data-head={h.id} data-eye={eye} data-source={h.source} data-open={guide || undefined} aria-label={`${name} · ${status}`}>
      <div className="vo-head-top">
        <span className="vo-head-tile" aria-hidden="true">
          <Icon name={icon} size={16} />
        </span>
        <span className="vo-spacer" />
        <Tooltip label={status}>
          <span className="vo-head-eye" tabIndex={-1}>
            <SlitEye state={eye} size={16} label={status} />
          </span>
        </Tooltip>
      </div>
      <h4 className="vo-head-name head-name">{name}</h4>
      <span className="head-pill g-sr">{statusText(t, h, false)}</span>
      <p className="vo-head-blurb">{blurbOf(t, lang, h)}</p>
      {line ? (
        <div className="vo-head-job" data-job-id={jobs[0]?.id} aria-live="polite">
          <span className="vo-head-job-text">
            <Icon name="checkpoint" size={12} />
            {line.text}
          </span>
          <Progress tone="agent" value={line.progress} label={line.text} />
        </div>
      ) : h.status === "needs-auth" || h.status === "failed" ? (
        <p className="vo-head-warn">
          <Icon name="warning" size={12} />
          {status}
        </p>
      ) : cost ? (
        <p className="vo-head-cost">{cost}</p>
      ) : null}
      <div className="vo-head-actions">
        {connectable ? (
          <Button size="s" variant={guide ? "secondary" : "ghost"} iconEnd={guide ? "chevronUp" : "chevronDown"} aria-expanded={guide} onClick={() => setGuide(!guide)}>
            {t("head.how")}
          </Button>
        ) : (
          <>
            <Button size="s" variant="ghost" icon="coil" className="vo-ask" onClick={() => onAsk(tryPrompt(t, h))}>
              {t("head.try")}
            </Button>
            {working && (
              <MenuButton items={taskItems} label={t("head.tasks")}>
                <Button size="s" variant="ghost" iconEnd="chevronDown">
                  {t("head.tasks")}
                </Button>
              </MenuButton>
            )}
          </>
        )}
      </div>
      {guide && <Guide h={h} />}
    </article>
  );
}

/** `onAsk`: where «Попробовать» puts its prompt (default: the Brain composer; Home › Головы: the Home prompt). */
export default function Heads({ onAsk = draftToBrain }: { onAsk?: (text: string) => void } = {}) {
  const t = vm.useT();
  const [root, width] = useWidth<HTMLDivElement>();
  const compact = width > 0 && width < 380;
  const heads = useStore((s) => s.heads) as HeadView[];
  const [busy, setBusy] = useState(false);
  const jobs = useHeadJobs({ export: t("job.export"), stt: t("job.stt"), motion: t("job.motion") });
  const refresh = async () => {
    setBusy(true);
    const r = await rpc<HeadInfo[]>("heads.get", { refresh: true });
    if (r) setState({ heads: r });
    setBusy(false);
  };
  const built = heads.filter((h) => h.source === "built-in");
  const registry = built[0]?.registry;
  const creative = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative !== false);
  const other = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative === false);
  const suggested = heads.filter((h) => h.source === "suggested");
  const checking = busy || !!registry?.checking || (registry ? !registry.checked : false);
  const connectedN = [...built, ...creative].filter(ok).length;
  const workingN = [...built, ...creative].filter((h) => ok(h) && (jobs.get(h.id)?.length || 0) > 0).length;
  const summary = [t("heads.connected", { n: connectedN }), workingN ? t("heads.working", { n: workingN }) : null].filter(Boolean).join(" · ");
  const grid = (list: HeadView[]) => (
    <div className="vo-head-grid">
      {list.map((h) => (
        <HeadCard key={h.id} h={h} jobs={jobs.get(h.id) || []} onAsk={onAsk} />
      ))}
    </div>
  );
  return (
    <div className="vo-heads heads" data-region="heads" ref={root}>
      <header className="vo-heads-top">
        <div className="vo-heads-titles">
          <h3 className="vo-heads-title">{t("heads.title")}</h3>
          <p className="vo-heads-summary g-num" aria-live="polite">
            {summary}
          </p>
        </div>
        <span className="vo-spacer" />
        {compact ? (
          <Tooltip label={checking ? t("heads.checking") : t("heads.refresh")}>
            <Button size="s" variant="ghost" icon="refresh" loading={checking} disabled={busy} aria-label={checking ? t("heads.checking") : t("heads.refresh")} className="vo-heads-refresh" onClick={() => void refresh()} />
          </Tooltip>
        ) : (
          <Button size="s" variant="ghost" icon="refresh" loading={checking} disabled={busy} onClick={() => void refresh()}>
            {checking ? t("heads.checking") : t("heads.refresh")}
          </Button>
        )}
      </header>
      <div className="vo-heads-lede">
        <p>{t("heads.lede")}</p>
        <Button size="s" variant="ghost" icon="coil" className="vo-ask" onClick={() => onAsk(t("p.heads"))}>
          {t("heads.ideas")}
        </Button>
      </div>
      <VoSection id="vo-heads-builtin" title={t("heads.builtin")} meta={built.length || undefined}>
        {grid(built)}
      </VoSection>
      <VoSection id="vo-heads-connected" title={t("heads.connectedGroup")} meta={creative.length || undefined}>
        {creative.length ? grid(creative) : <p className="vo-hint vo-pad">{checking ? t("heads.empty.checking") : registry && !registry.cli ? t("heads.empty.nocli") : t("heads.empty.none")}</p>}
      </VoSection>
      {suggested.length > 0 && (
        <VoSection id="vo-heads-suggested" title={t("heads.suggested")} meta={suggested.length}>
          {grid(suggested)}
        </VoSection>
      )}
      {other.length > 0 && (
        <details className="vo-heads-other heads-other">
          <summary>
            <Icon name="chevronRight" size={14} className="vo-chev" />
            {t("heads.other", { n: other.length })}
          </summary>
          <p className="vo-hint">{t("heads.otherNote")}</p>
          <ul>
            {other.map((h) => (
              <li key={h.id} className="vo-head-other head-other">
                <span>{h.label}</span>
                <span className="vo-head-other-state">
                  <SlitEye state={eyeOf(h, false)} size={14} />
                  {statusText(t, h, false)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
