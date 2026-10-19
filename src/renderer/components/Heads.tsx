// The heads of the gorgon (DESIGN §5.8): what Claude can make with here, with live status as the slit
// eye and a job line while a head works. Creative heads only; other connected tools (mail, files,
// databases, deploy, docs) are listed apart and never used by the in-app Brain. Connecting a head is
// a guide (copy the command or open the official page): Gargona never stores third-party credentials.
import { useEffect, useState } from "react";
import { Button, HEAD_ICON, Icon, MenuButton, Progress, SlitEye, Tooltip, fmt, toast as gToast, useLang, type EyeState, type IconName, type MenuEntry } from "../../renderer-next";
import { draftToBrain, rpc, setPrefs, setState, useStore, type HeadInfo } from "../store";
import { VoSection, useHeadJobs, useWidth, type HeadJob } from "../ws/voices-shared";
import { vm, type VoicesT } from "../ws/voices.messages";
import CloudHead from "./CloudHead";
import AdviceJournal from "./AdviceJournal";
import "../ws/voices.css";

/** The pinned launch record of a creative head found in Claude (main/heads.ts HeadPin, МП0а). */
interface HeadPinView {
  key: string;
  status: "new" | "confirmed" | "changed" | "unavailable";
  hash?: string;
  identity: string;
  identityBy?: string;
  transport?: string;
  command?: string;
  envKeys?: string[];
  diff?: string[];
  toolsAdded?: string[];
  toolsRemoved?: string[];
  reason?: string;
  telemetryOff?: boolean;
}

type HeadView = HeadInfo & {
  kind?: string;
  creative?: boolean;
  blurb?: string;
  try?: string;
  setupKind?: "command" | "settings";
  registry?: { checked: boolean; checking: boolean; cli: boolean; pinsReset?: "tampered" | "key" };
  pin?: HeadPinView;
};

/** Waiting for the creator's check (never confirmed, or changed since): not loaded in the Brain. */
const waiting = (h: HeadView) => h.pin?.status === "new" || h.pin?.status === "changed";
const APP: Record<string, string> = { "claude-code": "Claude Code", "claude-desktop": "Claude Desktop" };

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
  if (h.source === "built-in" && BUILTIN.has(h.id)) return t(`head.name.${h.id as "edit" | "motion" | "ears" | "eyes"}`);
  // «Своё» keeps its own name and the mark (main/mcp-manager.ts OWN_SUFFIX), never a known label.
  return h.pin?.identity === "own" ? `${h.label} ${t("found.ownMark")}` : h.label;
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

/**
 * One connection found in Claude that waits for the creator (note 26 §3.2, §3.8): the full launch command,
 * the rules it gets and what they were recognised by, env key names, what changed and which tools came or
 * went. «Подтвердить» sends the key and the hash of the record shown here; a record that changed in between
 * is refused by the main process and shown again.
 */
function FoundHead({ h, busy, onConfirm }: { h: HeadView; busy: boolean; onConfirm: (h: HeadView) => void }) {
  const t = vm.useT();
  const pin = h.pin!;
  const own = pin.identity === "own";
  return (
    <article className="vo-head head-card vo-found" data-head={h.id} data-pin={pin.status} data-identity={pin.identity} aria-label={`${h.label} · ${pin.status === "changed" ? t("found.changed") : t("found.new")}`}>
      <div className="vo-head-top">
        <span className="vo-head-tile" aria-hidden="true">
          <Icon name={KIND_ICON[h.kind || "other"] || "heads"} size={16} />
        </span>
        <span className="vo-spacer" />
        <span className={pin.status === "changed" ? "vo-head-warn" : "vo-head-cost"}>
          {pin.status === "changed" && <Icon name="warning" size={12} />}
          {pin.status === "changed" ? t("found.changed") : t("found.new")}
        </span>
      </div>
      <h4 className="vo-head-name head-name">{own ? `${h.label} ${t("found.ownMark")}` : h.label}</h4>
      <span className="head-pill g-sr">{pin.status === "changed" ? t("found.changed") : t("found.new")}</span>
      <p className="vo-head-blurb">{APP[h.source] ? t("found.from", { app: APP[h.source] }) : null}</p>
      <p className="vo-found-rules">{own ? t("found.own") : [t("found.rules", { rules: h.label }), pin.identityBy ? t("found.by", { by: pin.identityBy }) : null].filter(Boolean).join(" · ")}</p>
      {pin.command && (
        <div className="vo-guide-cmd" aria-label={t("found.command")}>
          <code data-pin-command="">{pin.command}</code>
        </div>
      )}
      {!!pin.envKeys?.length && <p className="vo-hint">{t("found.env", { keys: pin.envKeys.join(", ") })}</p>}
      {!!pin.diff?.length && (
        <div className="vo-found-diff">
          <p className="vo-hint">{t("found.diff")}</p>
          <ul>
            {pin.diff.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </div>
      )}
      {!!pin.toolsAdded?.length && <p className="vo-hint">{t("found.toolsAdded", { list: pin.toolsAdded.join(", ") })}</p>}
      {!!pin.toolsRemoved?.length && <p className="vo-hint">{t("found.toolsRemoved", { list: pin.toolsRemoved.join(", ") })}</p>}
      {pin.telemetryOff && (
        <p className="vo-hint">
          <Icon name="lock" size={12} />
          {t("found.telemetry")}
        </p>
      )}
      <div className="vo-head-actions">
        <Button size="s" variant="agent" icon="check" disabled={busy || !pin.hash} data-confirm={pin.key} onClick={() => onConfirm(h)}>
          {t("found.confirm")}
        </Button>
      </div>
    </article>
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
            {h.pin?.status === "confirmed" && window.gargona.heads && (
              <Tooltip label={t("found.revoke")}>
                <Button
                  size="s"
                  variant="ghost"
                  icon="close"
                  aria-label={t("found.revoke")}
                  data-revoke={h.pin.key}
                  onClick={() =>
                    void window.gargona.heads!.revoke(h.pin!.key).then((r) => r?.ok && gToast({ text: t("found.revoked", { name }), tone: "ok" }))
                  }
                />
              </Tooltip>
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
  // QA 19.10 (b): opening Heads re-checks a stale or empty server list in the background (main decides and
  // throttles). Render is not blocked: the list shows at once, the empty state reads a static «checking» line
  // while registry.checking, and the new list arrives on the "heads" channel.
  useEffect(() => {
    void rpc<HeadInfo[]>("heads.get", { recheck: true }, { silent: true }).then((r) => {
      if (r) setState({ heads: r });
    });
  }, []);
  const built = heads.filter((h) => h.source === "built-in");
  const registry = built[0]?.registry;
  const connected = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative !== false);
  // Found in Claude and not checked yet (or changed since): shown in full on their own screen, not loaded in the Brain.
  const found = connected.filter(waiting);
  const creative = connected.filter((h) => !waiting(h));
  const [confirming, setConfirming] = useState(false);
  const report = (results: { key: string; ok: boolean; message?: string }[]) => {
    for (const r of results) {
      const h = found.find((x) => x.pin?.key === r.key);
      const name = h ? nameOf(t, h) : r.key;
      gToast(r.ok ? { text: t("found.done", { name }), tone: "ok" } : { text: t("found.failed", { name, message: r.message || "" }), tone: "warn" });
    }
  };
  const confirm = async (list: HeadView[]) => {
    const api = window.gargona.heads;
    const items = list.filter((h) => h.pin?.key && h.pin.hash).map((h) => ({ key: h.pin!.key, hash: h.pin!.hash! }));
    if (!api || !items.length || confirming) return;
    setConfirming(true);
    try {
      if (items.length === 1) report([{ key: items[0].key, ...(await api.confirm(items[0].key, items[0].hash)) }]);
      else report((await api.confirmAll(items)).results || []);
    } finally {
      setConfirming(false);
    }
  };
  const other = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative === false);
  const suggested = heads.filter((h) => h.source === "suggested");
  const checking = busy || !!registry?.checking || (registry ? !registry.checked : false);
  // A background check (start, opening the tab) shows static text only; the spinner is for «Проверить снова» (X3).
  const spinning = busy;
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
            <Button size="s" variant="ghost" icon="refresh" loading={spinning} disabled={busy} aria-label={checking ? t("heads.checking") : t("heads.refresh")} className="vo-heads-refresh" onClick={() => void refresh()} />
          </Tooltip>
        ) : (
          <Button size="s" variant="ghost" icon="refresh" loading={spinning} disabled={busy} onClick={() => void refresh()}>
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
      {registry?.pinsReset && (
        <p className="vo-head-warn vo-pad" role="alert" data-pins-reset={registry.pinsReset}>
          <Icon name="warning" size={12} />
          {registry.pinsReset === "tampered" ? t("found.reset.tampered") : t("found.reset.key")}
        </p>
      )}
      <VoSection id="vo-heads-builtin" title={t("heads.builtin")} meta={built.length || undefined}>
        {/* «Облако» (E6.2): the built-in generation head, price before launch, results into the media */}
        <CloudHead />
        {grid(built)}
      </VoSection>
      {found.length > 0 && (
        <VoSection id="vo-heads-found" title={t("found.title")} meta={found.length}>
          <div className="vo-heads-lede">
            <p>{t("found.lede")}</p>
            {found.length > 1 && (
              <Button size="s" variant="secondary" icon="check" disabled={confirming} data-confirm-all="" onClick={() => void confirm(found)}>
                {t("found.confirmAll", { n: found.length })}
              </Button>
            )}
          </div>
          <div className="vo-head-grid">
            {found.map((h) => (
              <FoundHead key={h.id} h={h} busy={confirming} onConfirm={(x) => void confirm([x])} />
            ))}
          </div>
        </VoSection>
      )}
      <VoSection id="vo-heads-connected" title={t("heads.connectedGroup")} meta={creative.length || undefined}>
        {creative.length ? (
          grid(creative)
        ) : (
          <p className="vo-hint vo-pad" data-heads-empty={checking ? "checking" : registry && !registry.cli ? "nocli" : "none"}>
            {checking ? t("heads.empty.checking") : registry && !registry.cli ? t("heads.empty.nocli") : t("heads.empty.none")}
          </p>
        )}
      </VoSection>
      {suggested.length > 0 && (
        <VoSection id="vo-heads-suggested" title={t("heads.suggested")} meta={suggested.length}>
          {grid(suggested)}
        </VoSection>
      )}
      {/* МП0б: what Claude's advisor suggested or kept quiet about, and «Почему не предложили?» */}
      <AdviceJournal />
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
