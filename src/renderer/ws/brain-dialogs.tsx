// Sheets of the Brain ⋯ menu (DESIGN §5.6): studio instructions (sent with every request), the
// conversation history of this project (and its earlier conversations, which History can bring
// back), and the Claude connection (Claude Code, Claude Desktop).
import { useEffect, useState } from "react";
import { Button, Chip, Dialog, Icon, Pill, fmt, toast, useLang } from "../../renderer-next";
import { STUDIO_INSTRUCTIONS_MAX, brainArchives, brainCheck, brainLogin, brainRestoreArchive, getStudioInstructions, setStudioInstructions, useBrain, type BrainMessage } from "../brain";
import { setPrefs, setState, useStore } from "../store";
import { bm } from "./brain.messages";
import { hhmm } from "./brain-parts";
import { isServiceClient } from "./client-names";
import { ClaudeInstallInline } from "./settings-components";

// ─────────────────────────────────────────────────────────── studio instructions

export function InstructionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useLang();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  useEffect(() => {
    if (!open) return;
    const v = getStudioInstructions();
    setText(v);
    setSaved(v);
  }, [open]);
  const dirty = text.trim() !== saved.trim();
  const save = () => {
    setStudioInstructions(text);
    toast({ text: text.trim() ? bm.t("instr.saved") : bm.t("instr.cleared"), tone: "ok" });
    onClose();
  };
  const addExample = (s: string) => setText((t) => (t.trim() ? `${t.replace(/\s+$/, "")}${/[.!?;]$/.test(t.trim()) ? "" : ";"} ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s).slice(0, STUDIO_INSTRUCTIONS_MAX));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={bm.t("instr.title")}
      subtitle={bm.t("instr.sub")}
      size="np"
      dirty={dirty}
      confirmClose={{ question: bm.t("confirm.close"), cancel: bm.t("confirm.keep"), close: bm.t("confirm.discard") }}
      closeLabel={bm.t("close")}
      initialFocus=".gb-instr-area"
      footer={
        <>
          <span className="gb-instr-count g-tc">{bm.t("instr.count", { n: text.length })}</span>
          <span className="g-spacer" />
          <Button variant="secondary" onClick={onClose}>
            {bm.t("instr.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={!dirty}>
            {bm.t("instr.save")}
          </Button>
        </>
      }
    >
      <textarea
        className="g-textarea gb-instr-area"
        data-agent=""
        value={text}
        maxLength={STUDIO_INSTRUCTIONS_MAX}
        placeholder={bm.t("instr.ph")}
        aria-label={bm.t("instr.title")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (dirty) save();
          }
        }}
        rows={6}
      />
      <div className="gb-instr-examples">
        {(["instr.ex1", "instr.ex2", "instr.ex3", "instr.ex4"] as const).map((k) => (
          <Chip key={k} icon="plus" onClick={() => addExample(bm.t(k))}>
            {bm.t(k)}
          </Chip>
        ))}
      </div>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────── history

export function HistoryDialog({ open, onClose, onJump, canRestore, onRestore }: { open: boolean; onClose: () => void; onJump: (m: BrainMessage) => void; canRestore: boolean; onRestore: () => void }) {
  const lang = useLang();
  const messages = useBrain((s) => s.messages);
  const running = useBrain((s) => s.running);
  const project = useStore((s) => s.project);
  const asks = messages.filter((m) => m.role === "user" && m.text && !m.auto);
  // Earlier conversations of this project (New thread keeps them on disk): read when the sheet opens.
  const [archives, setArchives] = useState<BrainArchive[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void brainArchives().then((list) => live && setArchives(list));
    return () => {
      live = false;
    };
  }, [open, project?.id]);
  const restore = async (a: BrainArchive) => {
    setBusy(a.file);
    const r = await brainRestoreArchive(a.file);
    setBusy(null);
    if (r.ok) {
      toast({ text: bm.t("hist.restored", { date: dayTime(a.updatedAt, lang) }), tone: "agent", icon: "clock" });
      onClose();
    } else toast({ text: r.errorKind === "busy" ? bm.t("hist.busy") : bm.t("hist.restoreFail"), tone: "error" });
  };
  return (
    <Dialog open={open} onClose={onClose} title={bm.t("hist.title")} subtitle={project?.name ? `${project.name} · ${bm.t("hist.sub")}` : bm.t("hist.sub")} size="np" closeLabel={bm.t("close")}>
      {asks.length ? (
        <ol className="gb-hist">
          {asks.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className="gb-hist-row"
                onClick={() => {
                  onClose();
                  onJump(m);
                }}
              >
                <time className="g-tc">{dayTime(m.at, lang)}</time>
                <span className="gb-hist-text">{m.text}</span>
                {m.plan && <Pill tone="agent">{bm.t("turn.planTag")}</Pill>}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="gb-dialog-p gb-dim">{bm.t("hist.empty")}</p>
      )}
      {archives.length > 0 && (
        <section className="gb-hist-earlier" aria-label={bm.t("hist.earlier")}>
          <h3 className="gb-hist-head">{bm.t("hist.earlier")}</h3>
          <ol className="gb-hist">
            {archives.map((a) => (
              <li key={a.file} className="gb-hist-arch">
                <time className="g-tc">{dayTime(a.updatedAt, lang)}</time>
                <span className="gb-hist-text" title={a.firstText}>
                  {a.firstText || a.lastText || "—"}
                </span>
                <span className="gb-hist-count g-num">{bm.t("hist.turns", { n: a.turns })}</span>
                <Button size="s" variant="ghost" icon="undo" title={bm.t("hist.openTip")} loading={busy === a.file} disabled={running || (!!busy && busy !== a.file)} onClick={() => void restore(a)}>
                  {bm.t("hist.open")}
                </Button>
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="gb-hist-foot">
        <Icon name="info" size={14} />
        <span>{bm.t("hist.archived")}</span>
        {canRestore && (
          <Button size="s" variant="ghost" icon="undo" onClick={onRestore}>
            {bm.t("hist.restore")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function dayTime(at: number, lang: string): string {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return hhmm(at, lang);
  return `${fmt.formatDate(lang as "ru", at, "short")} ${hhmm(at, lang)}`;
}

// ─────────────────────────────────────────────────────────── Claude connection

export function ConnectionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const lang = useLang();
  const cliPath = useBrain((s) => s.cliPath);
  const cliVersion = useBrain((s) => s.cliVersion);
  const loggedIn = useBrain((s) => s.loggedIn);
  const clients = useStore((s) => s.clients);
  const install = useStore((s) => s.install);
  const bridge = useStore((s) => s.bridge);
  const [busy, setBusy] = useState(false);
  const [needsRestart, setNeedsRestart] = useState(false);
  const external = clients.filter((c) => !isServiceClient(c.name));
  const doInstall = async () => {
    setBusy(true);
    try {
      const r = await window.gargona.installClaudeDesktop();
      toast({ text: r.message, tone: r.ok ? "ok" : "error" });
      setNeedsRestart(r.ok && r.claudeRunning);
      setState({ install: await window.gargona.installStatus() });
    } catch (e: any) {
      toast({ text: String(e?.message || e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const doRestart = async () => {
    if (!window.confirm(bm.t("conn.restartAsk"))) return;
    const r = await window.gargona.restartClaudeDesktop();
    toast({ text: r.message, tone: r.ok ? "ok" : "error" });
    setNeedsRestart(false);
  };
  const copyCmd = () =>
    navigator.clipboard.writeText("npm install -g @anthropic-ai/claude-code").then(
      () => toast({ text: bm.t("conn.copied"), tone: "ok" }),
      () => toast({ text: bm.t("step.copyFail"), tone: "error" }),
    );
  const ago = (t: number) => {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return bm.t("conn.ago", { time: s < 60 ? fmt.withUnit(lang, s, bm.t("unit.s"), 0) : fmt.withUnit(lang, Math.round(s / 60), bm.t("unit.min"), 0) });
  };
  return (
    <Dialog open={open} onClose={onClose} title={bm.t("conn.title")} subtitle={bm.t("conn.sub")} size="np" closeLabel={bm.t("close")} className="connections">
      <dl className="gb-facts">
        <dt>{bm.t("conn.code")}</dt>
        <dd>
          {cliPath ? (
            <>
              <Pill tone="ok">{bm.t("conn.installed")}</Pill>
              {cliVersion && <span className="g-tc gb-dim">{cliVersion}</span>}
              {loggedIn === false && <Pill tone="warn">{bm.t("conn.signedOut")}</Pill>}
              {loggedIn && <Pill>{bm.t("conn.signedIn")}</Pill>}
            </>
          ) : (
            <Pill tone="warn">{bm.t("conn.notInstalled")}</Pill>
          )}
        </dd>
        <dt>{bm.t("conn.desktop")}</dt>
        <dd>{install?.desktopInstalled ? <Pill tone="ok">{bm.t("conn.registered")}</Pill> : <Pill>{bm.t("conn.notRegistered")}</Pill>}</dd>
        <dt>{bm.t("conn.port")}</dt>
        <dd className="g-tc">{bridge?.port ?? "—"}</dd>
      </dl>
      {external.length > 0 && (
        <div className="gb-conn-clients">
          <span className="gb-conn-label">{bm.t("conn.clients")}</span>
          {external.map((c) => (
            <div key={c.id} className="gb-conn-client">
              <span className="gb-live-dot" aria-hidden="true" />
              <b>{c.name}</b>
              <span className="gb-dim">
                {bm.t("conn.calls", { n: c.calls })} · {ago(c.lastSeen)}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="gb-conn-actions">
        <Button variant="primary" icon="link" loading={busy} disabled={busy} onClick={() => void doInstall()}>
          {install?.desktopInstalled ? bm.t("conn.reconnectDesktop") : bm.t("conn.connectDesktop")}
        </Button>
        {(needsRestart || (install?.desktopInstalled && !external.length)) && (
          <Button variant="secondary" icon="refresh" onClick={() => void doRestart()}>
            {bm.t("conn.restart")}
          </Button>
        )}
        {cliPath && loggedIn === false && (
          <Button variant="secondary" icon="key" onClick={async () => toast({ text: (await brainLogin()).message })}>
            {bm.t("conn.signin")}
          </Button>
        )}
        {/* A customer has no Node.js: Claude Code installs in one click (Settings › Components › Claude Code). */}
        {!cliPath && (window.gargona?.components ? <ClaudeInstallInline onDone={() => void brainCheck()} /> : (
          <Button variant="secondary" icon="copy" onClick={() => void copyCmd()}>
            {bm.t("conn.copyCmd")}
          </Button>
        ))}
        <Button
          variant="ghost"
          icon="list"
          onClick={() => {
            onClose();
            setState({ showActivity: true });
          }}
        >
          {bm.t("conn.log")}
        </Button>
        <Button
          variant="ghost"
          icon="quote"
          onClick={() => {
            onClose();
            setPrefs({ voicesTab: "transcript" });
          }}
        >
          {bm.t("conn.transcript")}
        </Button>
      </div>
      {!cliPath && !window.gargona?.components && <pre className="gb-mono">npm install -g @anthropic-ai/claude-code</pre>}
      {!!install?.locations?.length && (
        <div className="gb-conn-files">
          <span className="gb-conn-label">{bm.t("conn.files")}</span>
          {install.locations.map((l) => (
            <div key={l.path} className="gb-mono gb-conn-file" title={l.path}>
              <Icon name={l.registered ? "check" : "dot"} size={14} />
              <span>
                {l.kind === "msix" ? bm.t("conn.store") : bm.t("conn.classic")}: {l.path}
              </span>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
