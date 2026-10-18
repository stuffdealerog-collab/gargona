// The Brain island (DESIGN §5.6, §4.11): «⟲ Claude · Монтирует» header with План | Делать and the ⋯
// menu, a one-line summary of what Claude does while it runs, the thread (bubbles, step cards,
// checkpoints, the «Что я посмотрел» filmstrip, verification lines, answer chips, plan ledger),
// banners for a missing / silent Claude Code and the rate limit, and the composer.
// Styles: ws/brain.css. Strings: ws/brain.messages.ts. Tool labels: ws/brain-steps.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Chip, Icon, IconButton, MenuButton, Pill, fmt, toast, useLang, useT, type MenuEntry } from "../../renderer-next";
import type { ActivityEntry } from "../../shared/types";
import { brainCheck, brainReset, brainRunPlan, brainSend, brainStatusKind, brainUndoReset, toolLabel, useBrain, type BrainMessage } from "../brain";
import { draftToBrain, setPrefs, setState, useStore } from "../store";
import "../ws/brain.css";
import { bm } from "../ws/brain.messages";
import { parseReply } from "../ws/brain-reply";
import { Composer, SKILLS, skillHint } from "../ws/brain-composer";
import { ConnectionDialog, HistoryDialog, InstructionsDialog } from "../ws/brain-dialogs";
import { AuthCard, DesktopTurn, Turn, UserBubble, hhmm, useTick, type PlanState, type TurnContext } from "../ws/brain-parts";
import { ApprovalCards } from "../ws/brain-approval";
import { seconds, skillName } from "../ws/brain-steps";
import { isLookup } from "./ActivityPopover";

/** «Запускай» in every UI language: a request that runs the plan above it. */
const GO_WORDS = new Set(["ru", "uz", "en"].map((l) => bm.translate(l as "ru", "plan.go").toLowerCase()));

const STATUS_KEY = {
  offline: "status.offline",
  ready: "status.ready",
  starting: "status.starting",
  thinking: "status.thinking",
  writing: "status.writing",
  editing: "status.editing",
  looking: "status.looking",
  listening: "status.listening",
  reading: "status.reading",
  creating: "status.creating",
  stopping: "status.stopping",
  waiting: "status.waiting",
} as const;

const PHASE_KEY: Record<string, "now.starting" | "now.thinking" | "now.writing" | "now.compacting" | "now.stopping" | "now.finishing" | "now.waiting"> = {
  starting: "now.starting",
  thinking: "now.thinking",
  writing: "now.writing",
  compacting: "now.compacting",
  stopping: "now.stopping",
  finishing: "now.finishing",
  waiting: "now.waiting",
};

/** While Claude runs: what it does right now, in --text-3, with the time it has been at it. */
function NowLine() {
  useLang();
  const running = useBrain((s) => s.running);
  const phase = useBrain((s) => s.phase);
  const tools = useBrain((s) => s.runningTools);
  const turnId = useBrain((s) => s.turnId);
  const startedAt = useBrain((s) => s.messages.find((m) => m.role === "assistant" && m.turnId === s.turnId)?.at);
  const asking = useBrain((s) => s.approvals.some((a) => a.turnId === s.turnId));
  useTick(running, 1000);
  if (!running) return null;
  const last = tools[tools.length - 1];
  const label = asking ? bm.t("now.waiting") : last ? (tools.length > 1 ? bm.t("now.more", { label: toolLabel(last), n: tools.length - 1 }) : toolLabel(last)) : bm.t(PHASE_KEY[phase] || "now.thinking");
  const jump = () => (last ? document.querySelector(`[data-tool-id="${CSS.escape(last.id)}"]`) : document.querySelector(`.gb [data-turn-id="${CSS.escape(turnId || "")}"]`))?.scrollIntoView({ block: "center", behavior: "smooth" });
  return (
    <button type="button" className="gb-now" onClick={jump} title={bm.t("now.jump")}>
      <span className="gb-arc" aria-hidden="true" />
      <span className="gb-now-label">{label}</span>
      {startedAt && <span className="gb-now-time g-tc">{seconds(Math.max(0, Date.now() - startedAt) / 1000)}</span>}
    </button>
  );
}

/** Banners under the header: Claude Code missing or silent, the subscription limit. */
function Banners({ onSetup }: { onSetup: () => void }) {
  const lang = useLang();
  const checked = useBrain((s) => s.checked);
  const cliPath = useBrain((s) => s.cliPath);
  const running = useBrain((s) => s.running);
  const rate = useBrain((s) => s.rateLimit);
  const last = useBrain((s) => {
    for (let i = s.messages.length - 1; i >= 0; i--) if (s.messages[i].role === "assistant") return s.messages[i];
    return undefined;
  });
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    const ok = await brainCheck();
    setChecking(false);
    toast({ text: ok ? bm.t("err.ok") : bm.t("err.missing"), tone: ok ? "ok" : "error" });
  };
  if (checked && !cliPath) {
    return (
      <div className="gb-banner" data-tone="warn" role="status">
        <Icon name="warning" size={16} />
        <span className="gb-banner-text">{bm.t("err.missing")}</span>
        <Button size="s" variant="secondary" onClick={onSetup}>
          {bm.t("err.missingHow")}
        </Button>
      </div>
    );
  }
  const down = !running && last?.error && !last.auth && (last.errorKind === "cli" || last.errorKind === "network" || last.errorKind === "busy");
  if (down) {
    return (
      <div className="gb-banner" data-tone="danger" role="alert">
        <Icon name="error" size={16} />
        <span className="gb-banner-text">
          <b>{bm.t("err.down")}</b>
          <span className="gb-banner-reason" title={last!.error}>{last!.error}</span>
        </span>
        <Button size="s" variant="secondary" loading={checking} onClick={() => void check()}>
          {checking ? bm.t("err.checking") : bm.t("err.check")}
        </Button>
      </div>
    );
  }
  if (rate && rate.status === "rejected") {
    return (
      <div className="gb-banner" data-tone="warn" role="status">
        <Icon name="hourglass" size={16} />
        <span className="gb-banner-text">
          <b>{bm.t("rate.title")}</b>
          <span className="gb-banner-reason">
            {rate.resetsAt ? `${bm.t("rate.until", { time: hhmm(rate.resetsAt < 1e12 ? rate.resetsAt * 1000 : rate.resetsAt, lang) })} ` : ""}
            {bm.t("rate.text")}
          </span>
        </span>
        <Button size="s" variant="secondary" onClick={() => setPrefs({ model: "sonnet" })}>
          {bm.t("err.sonnet")}
        </Button>
      </div>
    );
  }
  return null;
}

export default function BrainPanel() {
  const lang = useLang();
  const messages = useBrain((s) => s.messages);
  const running = useBrain((s) => s.running);
  const authError = useBrain((s) => s.authError);
  const loggedIn = useBrain((s) => s.loggedIn);
  const cliPath = useBrain((s) => s.cliPath);
  const checked = useBrain((s) => s.checked);
  const sending = useBrain((s) => s.sending);
  const announce = useBrain((s) => s.announce);
  const resetAt = useBrain((s) => s.resetAt);
  const rateLimit = useBrain((s) => s.rateLimit);
  const statusKind = useBrain((s) => brainStatusKind(s));
  const clients = useStore((s) => s.clients);
  const activity = useStore((s) => s.activity);
  const project = useStore((s) => s.project);
  const agentMode = useStore((s) => s.prefs.agentMode);
  const ut = useT();
  const [undoUntil, setUndoUntil] = useState(0);
  const [dialog, setDialog] = useState<"instructions" | "history" | "connect" | null>(null);
  const [unseen, setUnseen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Claude Desktop's actions. The list keeps its identity while they stay the same: the creator's own
  // edits change `activity` too, and must not rebuild the thread (nor raise «↓ Новое»).
  const deskRef = useRef<{ key: string; list: ActivityEntry[] }>({ key: "", list: [] });
  const desktopEntries = useMemo(() => {
    // reads and lookups (projects.root, heads.get, notes.list…) stay in the activity log, not in the thread
    const list = activity.filter((e) => e.source === "claude" && e.client !== "Gargona Brain" && e.at >= resetAt && !/^playback\.|^selection\.|^editor\./.test(e.method) && (!e.ok || !isLookup(e.method)));
    const key = list.map((e) => e.id).join(",");
    if (key !== deskRef.current.key) deskRef.current = { key, list };
    return deskRef.current.list;
  }, [activity, resetAt]);

  // ── plan and question state of each Claude turn ──
  const lastId = messages[messages.length - 1]?.id;
  const turnInfo = useMemo(() => {
    const info = new Map<string, { plan: boolean; planState: PlanState; last: boolean }>();
    let lastAssistant = -1;
    for (let i = messages.length - 1; i >= 0; i--)
      if (messages[i].role === "assistant") {
        lastAssistant = i;
        break;
      }
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      let u: BrainMessage | undefined;
      for (let k = i - 1; k >= 0; k--)
        if (messages[k].role === "user") {
          u = messages[k];
          break;
        }
      const plan = !!u?.plan;
      let planState: PlanState = "ready";
      if (plan) {
        const nextUser = messages.slice(i + 1).find((x) => x.role === "user");
        const nextTurn = messages.slice(i + 1).find((x) => x.role === "assistant");
        if (nextUser && !nextUser.plan && GO_WORDS.has((nextUser.text || "").trim().toLowerCase())) {
          // «Запускай» ran this plan: its run is going, finished, or stopped / failed on the way.
          planState = !nextTurn || !nextTurn.done ? "running" : !nextTurn.error && !nextTurn.stopped ? "done" : "interrupted";
        } else if (nextUser || nextTurn) planState = "replaced"; // the creator asked for something else (a revised plan)
      }
      info.set(m.id, { plan, planState, last: i === lastAssistant && i === messages.length - 1 });
    }
    return info;
  }, [messages]);

  const focusComposer = useCallback((text?: string) => {
    if (text !== undefined) draftToBrain(text);
    else requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".gb .composer textarea")?.focus());
  }, []);

  const runPlan = useCallback(() => {
    stick.current = true;
    void brainRunPlan();
  }, []);
  const ctxBase = useMemo(
    () => ({
      onRunPlan: runPlan,
      onEditPlan: () => focusComposer(bm.t("plan.editDraft")),
      onAnswer: (text: string) => {
        stick.current = true;
        void brainSend(text);
      },
      onOwnAnswer: () => focusComposer(),
    }),
    [runPlan, focusComposer, lang], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ctxCache = useRef(new Map<string, TurnContext>());

  // A plan of the newest reply waiting for «Запустить» (Ctrl+Enter in the empty composer runs it).
  const waitingPlan = useMemo(() => {
    const last = messages[messages.length - 1];
    if (running || !last || last.role !== "assistant" || !last.done || last.error || last.stopped) return false;
    const inf = turnInfo.get(last.id);
    return !!inf?.plan && inf.planState === "ready";
  }, [messages, running, turnInfo]);
  const waitingAnswer = useMemo(() => {
    const last = messages[messages.length - 1];
    if (running || !last || last.role !== "assistant" || !last.done || last.error) return false;
    const text = last.items.filter((i) => i.type === "text").map((i) => (i as { text: string }).text).pop() || "";
    return !!parseReply(text, { question: true }).question;
  }, [messages, running]);

  // Merge in-app turns and desktop turns chronologically. Turns are memoized: only the live one re-renders.
  const items = useMemo(() => {
    const cache = ctxCache.current;
    const used = new Map<string, TurnContext>();
    const out: { at: number; el: React.ReactElement }[] = messages.map((m) => {
      if (m.role === "user") return { at: m.at, el: <div key={m.id} className="gb-row" data-msg-id={m.id}><UserBubble m={m} /></div> };
      const inf = turnInfo.get(m.id) || { plan: false, planState: "ready" as PlanState, last: false };
      const key = `${m.id}|${inf.plan}|${inf.planState}|${inf.last}|${lang}`;
      let ctx = cache.get(key);
      if (!ctx) ctx = { ...ctxBase, ...inf };
      used.set(key, ctx);
      return { at: m.at, el: <Turn key={m.id} m={m} live={running && m.id === lastId && !m.done} ctx={ctx} /> };
    });
    if (desktopEntries.length) {
      const groups: ActivityEntry[][] = [];
      for (const e of desktopEntries) {
        const g = groups[groups.length - 1];
        if (g && e.at - g[g.length - 1].at < 30000 && g[0].client === e.client) g.push(e);
        else groups.push([e]);
      }
      for (const g of groups) out.push({ at: g[0].at, el: <DesktopTurn key={`d${g[0].id}`} entries={g} /> });
    }
    // Contexts of turns that are gone (new conversation, another project) are dropped.
    ctxCache.current = used;
    return out.sort((a, b) => a.at - b.at).map((x) => x.el);
  }, [messages, running, desktopEntries, lastId, turnInfo, ctxBase, lang]);

  const empty = !messages.length && !desktopEntries.length;
  const emptyRef = useRef(empty);
  emptyRef.current = empty;
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => {
      if (emptyRef.current) return; // the welcome screen does not decide where a conversation sits
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      if (stick.current) setUnseen(false);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // Content that grows on its own (images, Markdown, cards) keeps the thread pinned: no jumps.
    const inner = el.firstElementChild;
    const ro = new ResizeObserver(() => {
      if (stick.current && !emptyRef.current) el.scrollTop = el.scrollHeight;
      else if (el.scrollHeight <= el.clientHeight + 4) setUnseen(false);
    });
    if (inner) ro.observe(inner);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, []);

  // What counts as «something new arrived»: a message (or Desktop action) appended, or the live
  // message growing / finishing. A rebuilt list (the creator's own edit, a language switch, the
  // same thread re-read) is not new, and a different conversation starts at its end.
  const lastMsg = messages[messages.length - 1];
  const lastSize = lastMsg ? lastMsg.items.reduce((n, it) => n + (it.type === "text" ? it.text.length : 40 + (it.images?.length || 0) * 400), 0) + (lastMsg.text?.length || 0) : 0;
  const seen = useRef({ first: "", len: 0, desk: 0, lastId: "", size: 0, done: true });
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const prev = seen.current;
    const first = messages[0]?.id || "";
    const now = { first, len: messages.length, desk: desktopEntries.length, lastId: lastMsg?.id || "", size: lastSize, done: !!lastMsg?.done || lastMsg?.role === "user" };
    seen.current = now;
    // The welcome screen reads from the top; a conversation follows its newest line unless the
    // creator scrolled up (then «↓ Новое» appears). A message the creator just sent always follows.
    if (empty) {
      el.scrollTop = 0;
      stick.current = true;
      setUnseen(false);
      return;
    }
    const appended = now.len > prev.len || now.desk > prev.desk;
    const grew = now.lastId === prev.lastId && now.size > prev.size && (!now.done || !prev.done);
    if (first !== prev.first || (appended && lastMsg?.role === "user" && now.lastId !== prev.lastId)) stick.current = true;
    if (stick.current) {
      el.scrollTop = el.scrollHeight;
      setUnseen(false);
    } else if (el.scrollHeight <= el.clientHeight + 4) setUnseen(false);
    else if (appended || grew) setUnseen(true);
  }, [items, empty]); // eslint-disable-line react-hooks/exhaustive-deps
  const toBottom = () => {
    const el = listRef.current;
    if (!el) return;
    stick.current = true;
    setUnseen(false);
    el.scrollTo({ top: el.scrollHeight, behavior: document.documentElement.dataset.motion === "reduce" ? "auto" : "smooth" });
  };

  const newThread = async () => {
    await brainReset();
    setUndoUntil(Date.now() + 8000);
    setTimeout(() => setUndoUntil(0), 8200);
    focusComposer();
  };

  const jumpTo = (m: BrainMessage) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(m.id)}"]`);
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.dataset.flash = "";
    setTimeout(() => delete el.dataset.flash, 1600);
  };

  const external = clients.filter((c) => c.name !== "Gargona Brain");
  const hasMedia = !!project?.media.length;
  const prompts = hasMedia ? [bm.t("empty.p1"), bm.t("empty.p2"), bm.t("empty.p4"), bm.t("empty.p3")] : [bm.t("empty.q1"), bm.t("empty.q2"), bm.t("empty.q3"), bm.t("empty.q4")];
  const connected = cliPath || external.length;
  const authShownInTurn = !!lastMsg && lastMsg.role === "assistant" && !!lastMsg.auth;
  const usage = rateLimit ? Math.max(rateLimit.fiveHour || 0, rateLimit.sevenDay || 0, rateLimit.utilization || 0) : 0;
  const kind = statusKind === "ready" && (waitingPlan || waitingAnswer) ? "waiting" : statusKind;

  const menuItems: MenuEntry[] = [
    { id: "new", label: bm.t("menu.new"), icon: "plus", disabled: sending || (!messages.length && !running), onSelect: () => void newThread() },
    { id: "history", label: bm.t("menu.history"), icon: "clock", onSelect: () => setDialog("history") },
    { id: "instructions", label: bm.t("menu.instructions"), icon: "text", onSelect: () => setDialog("instructions") },
    { type: "separator" },
    { type: "group", label: bm.t("menu.skills") },
    ...SKILLS.map((topic) => ({
      id: `skill:${topic}`,
      label: skillName(topic),
      textValue: skillName(topic),
      icon: "learn" as const,
      agent: true,
      hint: skillHint(topic),
      disabled: !cliPath,
      onSelect: () => {
        stick.current = true;
        // The bubble asks in the creator's words; the guide to read travels in the context (as with «/»).
        void brainSend(bm.t("skill.ask", { name: skillName(topic) }), {
          extra: { skill: { topic, rule: `Read gargona_guide("${topic}") and follow it for this request.` } },
          chips: [bm.t("skill.chip", { name: skillName(topic) })],
        });
      },
    })),
    { type: "separator" },
    { id: "connect", label: bm.t("menu.connect"), icon: "link", onSelect: () => setDialog("connect") },
    { id: "log", label: bm.t("menu.log"), icon: "list", onSelect: () => setState({ showActivity: true }) },
  ];

  return (
    <section className="gb" data-region="brain" data-status={kind} aria-label={bm.t("thread.label")}>
      <header className="gb-head">
        <span className="gb-title">
          <Icon name="coil" size={16} className="gb-title-coil" data-busy={running || undefined} />
          <b>{bm.t("title")}</b>
          <span className="gb-title-dot" aria-hidden="true">
            ·
          </span>
          <span className="gb-title-status" data-kind={kind}>
            {bm.t(STATUS_KEY[kind])}
          </span>
        </span>
        {usage >= 0.8 && (
          <Pill tone={usage >= 0.95 ? "danger" : "warn"} className="gb-usage" title={bm.t("usage.hint")}>
            {fmt.formatPercent(lang, Math.round(usage * 100))}
          </Pill>
        )}
        {/* «Сначала план» (note 27 §2.2, U4): a chip, not a «mode» — that word is for Pro, Fast and Auto */}
        <Chip kind="filter" pressed={agentMode === "plan"} icon="plan" className="gb-mode" data-plan-first="" title={agentMode === "plan" ? bm.t("mode.planHint") : bm.t("mode.doHint")} onClick={() => setPrefs({ agentMode: agentMode === "plan" ? "do" : "plan" })}>
          {ut("brain.mode.planFirst")}
        </Chip>
        <MenuButton items={menuItems} label={bm.t("menu.label")} align="end">
          <IconButton icon="more" label={bm.t("menu.label")} />
        </MenuButton>
      </header>
      <NowLine />
      <Banners onSetup={() => setDialog("connect")} />
      <div className="gb-thread" ref={listRef} tabIndex={0} aria-label={bm.t("thread.label")}>
        <div className="gb-thread-in">
          {undoUntil > Date.now() && !messages.length && (
            <div className="gb-note" role="status">
              <Icon name="checkpoint" size={14} />
              <span>{bm.t("newThread.done")}</span>
              <Button size="s" variant="ghost" onClick={() => (brainUndoReset() ? setUndoUntil(0) : toast({ text: bm.t("newThread.nothing") }))}>
                {bm.t("newThread.undo")}
              </Button>
            </div>
          )}
          {empty && (
            <div className="gb-empty">
              <span className="gb-empty-mark" aria-hidden="true">
                <Icon name="coil" size={28} />
              </span>
              <h2 className="gb-empty-title">{bm.t("empty.title")}</h2>
              <p className="gb-empty-text">{bm.t("empty.text")}</p>
              <div className="gb-empty-prompts">
                {prompts.map((s) => (
                  <button key={s} type="button" className="gb-prompt" onClick={() => focusComposer(s)} disabled={!connected}>
                    <span>{s}</span>
                    <Icon name="arrowUpRight" size={14} />
                  </button>
                ))}
              </div>
              {checked && !cliPath && (
                <div className="gb-alert" data-tone="agent">
                  <Icon name="link" size={16} className="gb-alert-icon" />
                  <div className="gb-alert-body">
                    <p className="gb-alert-text">{bm.t("empty.setup")}</p>
                    <div className="gb-alert-actions">
                      <Button size="s" variant="primary" onClick={() => setDialog("connect")}>
                        {bm.t("empty.setupBtn")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          {items}
          <ApprovalCards />
          {(authError || loggedIn === false) && !authShownInTurn && cliPath && <AuthCard />}
        </div>
      </div>
      <div className="gb-jump-anchor">
        {unseen && !empty && (
          <button type="button" className="gb-jump" onClick={toBottom} aria-label={bm.t("jump.label")}>
            <Icon name="arrowDown" size={14} />
            {bm.t("jump.new")}
          </button>
        )}
      </div>
      <div className="g-sr" aria-live="polite">
        {announce}
      </div>
      <Composer onRunPlan={waitingPlan ? runPlan : null} onSetup={() => setDialog("connect")} />
      <InstructionsDialog open={dialog === "instructions"} onClose={() => setDialog(null)} />
      <HistoryDialog
        open={dialog === "history"}
        onClose={() => setDialog(null)}
        onJump={jumpTo}
        canRestore={undoUntil > Date.now() && !messages.length}
        onRestore={() => {
          if (brainUndoReset()) setUndoUntil(0);
          setDialog(null);
        }}
      />
      <ConnectionDialog open={dialog === "connect"} onClose={() => setDialog(null)} />
    </section>
  );
}

