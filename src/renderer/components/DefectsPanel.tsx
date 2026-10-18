// «Брак» (E1.4 UI; note 17 §2, §6.7, §8.8; note 27 М4, §2.4): the master's findings as one list — the
// status line, findings by impact, «Исправить» (Enter), «Исправить выбранные», «Это намеренно» (one click,
// a reason if wanted, for the project or for the style), «Покажи, как руками», «Бесполезно». F8 /
// Shift+F8 walk the open findings by time (by e.code: every layout). Without motion: rows change by events.
//
// The data is gargona.craft-panel/1 (src/craft/core/panel.ts, stream 4) served by the engine's
// craft.panel; the actions are craft.fix / craft.mark / craft.unmark / craft.feedback (stream 1, see
// src/craft/docs/defects-panel.md «Handoffs»; src/main/craft-commands.ts). «Проверить кадры» is the engine's
// fresh review (craft.panel {fresh: true}); «Исправить» is craft.fix: the editor's cuts run in one undo step
// and the fixes only Claude can make come back as ONE prompt, sent as one message. An older engine without
// the craft.* commands keeps the fallback: «Проверить кадры» asks Claude (craft_review pins the findings as
// notes on the frames) and «Исправить» hands the finding to Claude.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { Button, Icon, IconButton, MenuButton, toast as gToast, type MenuEntry } from "../../renderer-next";
import { brainSend } from "../brain";
import { getState, rpc, seek, useStore } from "../store";
import { fmtClock, timeMode } from "../ws/time";
import { dm } from "../ws/defects.messages";
import { track } from "../ws/telemetry";
import "../ws/defects.css";

/** The part of gargona.craft-panel/1 the interface reads (src/craft/core/panel.ts PanelState). */
export interface DefectAction {
  id: "fix" | "manual" | "intentional" | "unmark" | "useless";
  label: string;
  detail?: string | null;
  by?: "claude" | "user" | "engine";
  auto?: boolean;
  cost?: string | null;
  needsReason?: boolean;
  remember?: Array<"project" | "style">;
  markId?: string | null;
}
export interface DefectItem {
  id: string;
  code: string;
  codeRu: string;
  title: string;
  severity: "critical" | "major" | "minor" | "question" | "unsure";
  word: string;
  time: [number, number] | null;
  measured: string;
  why: string;
  state: "open" | "fixing" | "fixed" | "failed" | "intentional";
  stone: boolean;
  intentional: { scope: "project" | "style"; reason: string | null; markId: string | null } | null;
  actions: DefectAction[];
  noteId: string | null;
}
export interface DefectPanelState {
  status: "not-ready" | "attention" | "ready" | "unchecked";
  headline: string;
  counts: { critical: number; major: number; minor: number; question: number; unsure: number; intentional: number; fixed: number; open: number };
  items: DefectItem[];
  order: string[];
  unchecked: string[];
}

type Load = { panel: DefectPanelState | null; engine: boolean };

/** The last panel shown (F8 from anywhere walks it; the tab's badge counts it) and its project. */
let lastPanel: DefectPanelState | null = null;
let lastFor: string | null = null;
let current: string | null = null;
const listeners = new Set<() => void>();
const ping = () => listeners.forEach((l) => l());

/** Tests: a panel to show instead of the engine's (window.__gargonaDefects.mock), until mock(null). */
let mockPanel: DefectPanelState | null = null;
/** Tests: the mocked panel as the engine's (craft.fix answered by `mockFix`), not the legacy path. */
let mockEngine = false;
let mockFix: ((params: { ids: string[] }) => Promise<{ result?: any; error?: string }>) | null = null;
/** Tests: behave as an older engine without the craft.* commands (window.__gargonaDefects.legacy). */
let legacy = false;
// The test hook is not part of a customer build: a packaged app never lets a page script swap the panel.
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaDefects = {
    mock: (p: DefectPanelState | null, o: { engine?: boolean; fix?: typeof mockFix } = {}) => {
      mockPanel = p;
      mockEngine = !!p && !!o.engine;
      mockFix = (p && o.fix) || null;
      lastPanel = p;
      current = null;
      ping();
    },
    current: () => current,
    legacy: (on: boolean) => {
      legacy = !!on;
      lastPanel = null;
      lastFor = null;
      ping();
    },
  };

const unknownCommand = (e: unknown) => /unknown command/i.test(String(e || ""));

async function loadPanel(): Promise<Load> {
  if (mockPanel) return { panel: mockPanel, engine: mockEngine };
  if (legacy) return { panel: null, engine: false };
  const r = await window.gargona.rpc("craft.panel", {});
  if (r && !r.error && r.result && Array.isArray(r.result.items)) return { panel: r.result as DefectPanelState, engine: true };
  return { panel: null, engine: !(r?.error && unknownCommand(r.error)) };
}

let loading: Promise<Load> | null = null;
/** Read the panel for the open project now (one read at a time; the tab's badge and the panel share it). */
function refreshPanel(projectId: string | null): Promise<Load> {
  if (loading) return loading;
  loading = loadPanel()
    .then((l) => {
      lastPanel = l.panel;
      lastFor = projectId;
      ping();
      return l;
    })
    .finally(() => (loading = null));
  return loading;
}

const WORD_KEY: Record<string, "word.defect" | "word.template" | "word.genre" | "word.question" | "word.unsure"> = {
  брак: "word.defect",
  шаблонно: "word.template",
  "ниже уровня жанра": "word.genre",
  вопрос: "word.question",
  "не уверен": "word.unsure",
};

function headline(p: DefectPanelState | null, t: ReturnType<typeof dm.useT>): string {
  if (!p || p.status === "unchecked") return t("status.unchecked");
  if (p.status === "ready") return t("status.ready");
  if (p.status === "not-ready") return t("status.notReady", { n: Math.max(1, p.counts.critical) });
  const important = p.counts.critical + p.counts.major;
  if (important) return t("status.important", { n: important });
  const templates = p.items.filter((i) => i.state === "open" && (i.word === "шаблонно" || i.word === "ниже уровня жанра")).length;
  if (templates && templates === p.counts.open) return t("status.template", { n: templates });
  return t("status.open", { n: p.counts.open });
}

function when(i: DefectItem, t: ReturnType<typeof dm.useT>): string {
  const s = getState();
  if (!i.time) return t("whole");
  return t("at", { t: fmtClock(i.time[0], s.project?.fps || 30, timeMode(s.prefs)) });
}

/**
 * The price of a fix as the button shows it (note 17 §6.7 «Исправить» с ценой, §9 «цена видна на кнопке»):
 * the panel's `cost` — «входит в задачу» for a defect, credits, «кредиты генерации» — and, without one, a
 * creative step that counts as a task (17 §9).
 */
export function costLabel(cost: string | null | undefined, t: (k: any, p?: any) => string = dm.t): string {
  const c = (cost || "").trim();
  if (!c) return t("cost.task");
  if (/входит в задачу/i.test(c)) return t("cost.included");
  const n = creditsOf(c);
  if (n !== null) return t("cost.credits", { n });
  if (/кредиты генерации/i.test(c)) return t("cost.generation");
  return c;
}
function creditsOf(c: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s*(?:кр|cr|kr)(?![a-zа-яё])/i.exec(c);
  return m ? Number(m[1].replace(",", ".")) : null;
}

/** The price of fixing several findings at once (the batch button and its Enter): one sum, not N labels. */
export function batchCostLabel(items: DefectItem[], t: (k: any, p?: any) => string = dm.t): string {
  let credits = 0;
  let generation = false;
  let tasks = 0;
  const other = new Set<string>();
  for (const i of items) {
    const fixA = i.actions.find((a) => a.id === "fix");
    if (!fixA) continue; // «Покажи, как руками» costs nothing
    const c = (fixA.cost || "").trim();
    const n = c ? creditsOf(c) : null;
    if (!c) tasks++;
    else if (/входит в задачу/i.test(c)) continue;
    else if (n !== null) credits += n;
    else if (/кредиты генерации/i.test(c)) generation = true;
    else other.add(c);
  }
  const parts: string[] = [];
  if (credits) parts.push(t("cost.credits", { n: Math.round(credits * 10) / 10 }));
  if (generation) parts.push(t("cost.generation"));
  parts.push(...other);
  if (tasks) parts.push(t("cost.tasks", { n: tasks }));
  return parts.length ? parts.join(" + ") : t("cost.included");
}

/** What one finding asks Claude to do (the engine has no craft.fix yet, or the fix is Claude's). */
function askLine(i: DefectItem, kind: "fix" | "manual"): string {
  const t = dm.t;
  const a = i.actions.find((x) => x.id === kind);
  const at = i.time ? ` ${t("at", { t: i.time[0].toFixed(1) + " s" })}` : "";
  return t(kind === "fix" ? "fix.prompt" : "manual.prompt", { code: i.codeRu, title: i.title, at, detail: a?.detail || i.why });
}

/** What several findings ask Claude to do: one line, or a numbered batch. */
function askText(items: DefectItem[], kind: "fix" | "manual"): string {
  const t = dm.t;
  return items.length === 1 ? askLine(items[0], kind) : [t("fix.batch.prompt", { n: items.length }), ...items.map((i, n) => `${n + 1}. ${askLine(i, kind)}`)].join("\n");
}
const whatOf = (items: DefectItem[]) => (items.length === 1 ? `${items[0].codeRu} ${items[0].title}` : dm.t("fix.many", { n: items.length }));

/**
 * Hand findings to Claude in ONE message (a batch is one turn, not N): Claude's fixes and the «Покажи, как
 * руками» explanations together. Two sends in a row would lose the second — the brain takes one message
 * at a time («Already sending.») — so the parts always travel as one text.
 */
function askClaude(parts: Array<{ items: DefectItem[]; kind: "fix" | "manual" }>, price?: string) {
  const t = dm.t;
  const live = parts.filter((p) => p.items.length);
  if (!live.length) return;
  void brainSend(live.map((p) => askText(p.items, p.kind)).join("\n\n"), { plan: false });
  const what = whatOf(live.flatMap((p) => p.items));
  gToast({ text: price ? t("fix.sent.price", { what, price }) : t("fix.sent", { what }), tone: "agent" });
}

/** When the creator first saw each finding (task 5 of note 27 §2.1: fix a finding of the master). */
const seenAt = new Map<string, number>();

/**
 * «Исправить» (a button, Enter, or the batch): the engine's craft.fix when it has one; only when it does
 * not know the command does Claude get the findings (one message). An engine refusal or a partial fix
 * is shown, never retried by Claude (that would be a second, paid attempt). The toast repeats the price
 * the button showed, so a fix by Enter says it too.
 */
async function fix(items: DefectItem[], engine: boolean, refresh: () => void) {
  if (!items.length) return;
  const t = dm.t;
  const first = seenAt.get(items[0].id);
  if (first) track("task.done", { task: "5", ms: Math.max(0, performance.now() - first) });
  const toFix = items.filter((i) => i.actions.some((a) => a.id === "fix"));
  const manual = items.filter((i) => !i.actions.some((a) => a.id === "fix") && i.actions.some((a) => a.id === "manual"));
  const price = toFix.length > 1 ? batchCostLabel(toFix) : toFix.length ? costLabel(toFix[0].actions.find((a) => a.id === "fix")?.cost) : "";
  if (engine) {
    const params = { ids: items.map((i) => i.id) };
    const r = mockFix ? await mockFix(params) : await window.gargona.rpc("craft.fix", params);
    if (r && !r.error) {
      const res = r.result || {};
      const failed: unknown[] = Array.isArray(res.failed) ? res.failed : [];
      const byEngine: unknown[] = Array.isArray(res.engine) ? res.engine : [];
      const ids = (list: unknown): Set<string> => new Set((Array.isArray(list) ? list : []).flatMap((x: any) => (Array.isArray(x?.findingIds) ? x.findingIds : [])));
      const what = whatOf(items);
      // the fixes only Claude can make (the engine's prompt; the price was on the button) and «Покажи, как
      // руками» (the creator's own fixes, explained by Claude, free): ONE message with both
      const prompt = typeof res.prompt === "string" && res.prompt.trim() ? res.prompt.trim() : "";
      const byHand = ids(res.manual);
      const hand = items.filter((i) => byHand.has(i.id));
      const text = [prompt, hand.length ? askText(hand, "manual") : ""].filter(Boolean).join("\n\n");
      if (text) void brainSend(text, { plan: false });
      if (!prompt && hand.length) gToast({ text: t("fix.sent", { what: whatOf(hand) }), tone: "agent" });
      if (failed.length) gToast({ text: t("fix.partial", { n: failed.length, total: items.length }), tone: "warn" });
      else if (prompt && byEngine.length) gToast({ text: t("fix.mixed", { n: byEngine.length, price: price || t("cost.included") }), tone: "agent" });
      else if (prompt) gToast({ text: price ? t("fix.sent.price", { what, price }) : t("fix.sent", { what }), tone: "agent" });
      else if (byEngine.length || !hand.length) gToast({ text: price ? t("fix.started.price", { what, price }) : t("fix.started", { what }), tone: "agent" });
      refresh();
      return;
    }
    if (!unknownCommand(r?.error)) {
      gToast({ text: t("fix.refused", { reason: String(r?.error || "—").replace(/\.$/, "") }), tone: "warn" });
      refresh();
      return;
    }
  }
  askClaude(
    [
      { items: toFix, kind: "fix" },
      { items: manual, kind: "manual" },
    ],
    toFix.length ? price : "",
  );
}

async function markIntentional(i: DefectItem, scope: "project" | "style", engine: boolean, refresh: () => void, reason?: string) {
  const t = dm.t;
  if (engine) {
    const r = await window.gargona.rpc("craft.mark", { findingId: i.id, scope, ...(reason ? { reason } : {}) });
    if (r && !r.error) {
      gToast({ text: t("intentional.done"), tone: "info" });
      refresh();
      return;
    }
    if (!unknownCommand(r?.error)) {
      gToast({ text: t("intentional.refused", { reason: String(r?.error || "—").replace(/\.$/, "") }), tone: "warn" });
      return;
    }
  }
  // Without the engine's marks nothing remembers it: the note on the frame closes with the creator's word,
  // and the toast says only that (the master finds it again on the next check).
  if (i.noteId) {
    await rpc("notes.resolve", { noteId: i.noteId, reply: `${t("intentional")}${reason ? `: ${reason}` : ""}` });
    gToast({ text: t("intentional.noteClosed"), tone: "info" });
  } else gToast({ text: t("intentional.later"), tone: "info" });
  refresh();
}

/**
 * «Проверить кадры» / «Проверить снова»: the engine's fresh review of the timeline (craft.panel {fresh}); an
 * engine without it (or a test's mocked panel) asks Claude to run craft_review, as before. A refusal is shown,
 * never handed to Claude (a second, paid way to the same check).
 */
async function checkFrames(engine: boolean, projectId: string | null, done: (l: Load) => void): Promise<void> {
  const t = dm.t;
  if (engine && !mockPanel && !legacy) {
    const r = await window.gargona.rpc("craft.panel", { fresh: true });
    if (r && !r.error && r.result && Array.isArray(r.result.items)) {
      lastPanel = r.result as DefectPanelState;
      lastFor = projectId;
      ping();
      done({ panel: lastPanel, engine: true });
      return;
    }
    if (!unknownCommand(r?.error)) {
      gToast({ text: t("check.failed", { reason: String(r?.error || "—").replace(/.$/, "") }), tone: "warn" });
      return;
    }
  }
  void brainSend(t("check.prompt"), { plan: false });
}

/** F8 / Shift+F8 from anywhere in the workspace (App's keyboard): the next / previous open finding. */
export function stepDefect(dir: 1 | -1): boolean {
  const p = lastPanel;
  if (!p || !p.order.length) return false;
  const o = p.order;
  const i = current ? o.indexOf(current) : -1;
  current = i < 0 ? (dir > 0 ? o[0] : o[o.length - 1]) : o[(i + dir + o.length) % o.length];
  const item = p.items.find((x) => x.id === current);
  if (item?.time) seek(item.time[0]);
  ping();
  return true;
}

/**
 * Open findings count for the tab's badge. The panel is read once per project even while the tab is
 * closed (and again after edits, debounced), so the count is there before the tab is opened.
 */
export function useDefectCount(): number {
  const [, force] = useState(0);
  const projectId = useStore((s) => s.project?.id ?? null);
  const revision = useStore((s) => s.project);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    if (!projectId) return;
    // the first read of a project at once; edits re-read after a pause (the panel builds from the last review)
    const id = window.setTimeout(() => void refreshPanel(projectId), lastFor === projectId ? 1500 : 0);
    return () => window.clearTimeout(id);
  }, [projectId, revision]);
  if (mockPanel) return mockPanel.counts.open;
  return lastFor === projectId ? lastPanel?.counts.open ?? 0 : 0;
}

function Row({ i, selected, focused, onToggle, onFocus, engine, refresh }: { i: DefectItem; selected: boolean; focused: boolean; onToggle: () => void; onFocus: () => void; engine: boolean; refresh: () => void }) {
  const t = dm.useT();
  const ref = useRef<HTMLLIElement | null>(null);
  // «Почему (по желанию)»: an inline field; Enter or the button saves the mark for the project
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    if (focused) ref.current?.focus({ preventScroll: false });
  }, [focused]);
  const fixA = i.actions.find((a) => a.id === "fix");
  const manual = i.actions.find((a) => a.id === "manual");
  const intent = i.actions.find((a) => a.id === "intentional");
  const unmark = i.actions.find((a) => a.id === "unmark");
  const useless = i.actions.find((a) => a.id === "useless");
  const word = WORD_KEY[i.word] ? t(WORD_KEY[i.word]) : i.word;
  const price = fixA ? costLabel(fixA.cost, t) : "";
  // «Для моего стиля» only where the panel offers it (a defect is marked for the project only) and only
  // when the engine can remember it: without craft.mark the note closes and nothing is remembered
  const scopes = intent?.remember?.length ? intent.remember : ["project", "style"];
  const intentItems: MenuEntry[] = [
    { id: "project", label: t("intentional.project"), onSelect: () => void markIntentional(i, "project", engine, refresh) },
    ...(engine && scopes.includes("style") ? [{ id: "style", label: t("intentional.style"), onSelect: () => void markIntentional(i, "style", engine, refresh) }] : []),
    { id: "reason", label: t("intentional.reason"), onSelect: () => setReason("") },
  ];
  const onKey = (e: RKeyboardEvent<HTMLLIElement>) => {
    if (e.target !== e.currentTarget) return;
    // Enter — «Исправить» (note 27 §2.4; by e.code, so NumpadEnter too); a modifier leaves it to the host
    if ((e.code === "Enter" || e.code === "NumpadEnter") && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (fixA || manual)) {
      e.preventDefault();
      e.stopPropagation();
      void fix([i], engine, refresh);
    }
  };
  return (
    <li
      ref={ref}
      className="df-row"
      tabIndex={0}
      data-finding={i.id}
      data-severity={i.severity}
      data-state={i.state}
      data-current={focused || undefined}
      data-stone={i.stone || undefined}
      onFocus={onFocus}
      onKeyDown={onKey}
    >
      <div className="df-row-head">
        {i.state === "open" && (fixA || manual) && (
          <input type="checkbox" className="g-check df-check" checked={selected} aria-label={t("select", { what: `${i.codeRu} ${i.title}` })} onChange={onToggle} />
        )}
        <span className="df-word" data-severity={i.severity}>{word}</span>
        <b className="df-code">{i.codeRu}</b>
        <span className="df-title">{i.title}</span>
        <button type="button" className="df-time" onClick={() => i.time && seek(i.time[0])} disabled={!i.time}>
          {when(i, t)}
        </button>
      </div>
      {i.measured && <p className="df-measured">{i.measured}</p>}
      {i.why && <p className="df-why">{i.why}</p>}
      {reason !== null && i.state === "open" && (
        <form
          className="df-reason"
          onSubmit={(e) => {
            e.preventDefault();
            void markIntentional(i, "project", engine, refresh, reason.trim() || undefined);
            setReason(null);
          }}
        >
          <input className="g-input" autoFocus value={reason} placeholder={t("intentional.reason")} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setReason(null))} />
          <Button size="s" type="submit" icon="approve">
            {t("intentional")}
          </Button>
        </form>
      )}
      {i.state !== "open" && <p className="df-state">{t(`state.${i.state}` as "state.fixed")}{i.intentional?.reason ? ` · ${i.intentional.reason}` : ""}</p>}
      <div className="df-actions">
        {fixA && i.state === "open" && (
          <Button size="s" variant="primary" icon="wand" kbd="Enter" title={fixA.detail || undefined} aria-label={t("fix.aria", { price })} data-fix-price={price} onClick={() => void fix([i], engine, refresh)}>
            {t("fix")}
            <span className="df-cost">{price}</span>
          </Button>
        )}
        {manual && i.state === "open" && (
          <Button size="s" icon="hand" title={manual.detail || undefined} onClick={() => askClaude([{ items: [i], kind: "manual" }])}>
            {t("manual")}
          </Button>
        )}
        {intent && i.state === "open" && (
          <MenuButton items={intentItems} label={t("intentional")}>
            <Button size="s" variant="ghost" icon="approve" iconEnd="chevronDown" data-intentional="">
              {t("intentional")}
            </Button>
          </MenuButton>
        )}
        {unmark && (
          <Button size="s" variant="ghost" icon="undo" onClick={() => void rpc("craft.unmark", { markId: unmark.markId }).then(refresh)}>
            {t("unmark")}
          </Button>
        )}
        {useless && i.state === "open" && (
          <IconButton
            icon="close"
            size="s"
            label={t("useless")}
            onClick={() =>
              void window.gargona.rpc("craft.feedback", { findingId: i.id, outcome: "useless" }).then(() => gToast({ text: t("useless.done"), tone: "info" }))
            }
          />
        )}
      </div>
    </li>
  );
}

export default function DefectsPanel() {
  const t = dm.useT();
  const projectId = useStore((s) => s.project?.id);
  const revision = useStore((s) => s.project);
  const [load, setLoad] = useState<Load>({ panel: lastFor === (projectId ?? null) ? lastPanel : null, engine: true });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [, force] = useState(0);
  const refresh = useCallback(() => {
    void refreshPanel(getState().project?.id ?? null).then(setLoad);
  }, []);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  // a new project or an edit: read the panel again (debounced; the engine builds it from the last review)
  useEffect(() => {
    const id = window.setTimeout(refresh, 600);
    return () => window.clearTimeout(id);
  }, [projectId, revision, refresh]);
  const p = mockPanel ?? load.panel;
  for (const i of p?.items ?? []) if (!seenAt.has(i.id)) seenAt.set(i.id, performance.now());
  const engine = mockPanel ? mockEngine : legacy ? false : load.engine;
  const source = mockPanel ? "mock" : engine ? "engine" : "legacy";
  const check = () => {
    if (checking) return;
    setChecking(true);
    void checkFrames(engine, projectId ?? null, setLoad).finally(() => setChecking(false));
  };
  const open = p?.items.filter((i) => i.state === "open") ?? [];
  const chosen = open.filter((i) => sel.has(i.id) && i.actions.some((a) => a.id === "fix" || a.id === "manual"));
  const batchPrice = chosen.length > 1 ? batchCostLabel(chosen, t) : "";
  const tone = !p || p.status === "unchecked" ? "muted" : p.status === "ready" ? "ok" : p.status === "not-ready" ? "danger" : "note";
  return (
    <div className="df" data-defects="" data-status={p?.status ?? "unchecked"} data-source={source} aria-busy={checking || undefined}>
      <header className="df-head">
        <Icon name={p?.status === "ready" ? "checkCircle" : p?.status === "not-ready" ? "warning" : "gaze"} size={16} />
        <h3 className="df-headline" data-tone={tone} aria-live="polite">
          {headline(p, t)}
        </h3>
        <span className="df-flex" />
        <Button size="s" variant={p && p.status !== "unchecked" ? "ghost" : "secondary"} icon="look" loading={checking} disabled={checking} data-defects-check="" onClick={check}>
          {checking ? t("checking") : p && p.status !== "unchecked" ? t("recheck") : t("check")}
        </Button>
      </header>
      {(!p || p.status === "unchecked") && <p className="df-hint">{t("check.hint")}</p>}
      {p && p.unchecked.length > 0 && <p className="df-hint">{t("unchecked", { list: p.unchecked.join(", ") })}</p>}
      {p && p.items.length > 0 && (
        <ul className="df-list" aria-label={t("title")}>
          {p.items.map((i) => (
            <Row
              key={i.id}
              i={i}
              selected={sel.has(i.id)}
              focused={current === i.id}
              onFocus={() => {
                current = i.id;
              }}
              onToggle={() =>
                setSel((s) => {
                  const n = new Set(s);
                  if (n.has(i.id)) n.delete(i.id);
                  else n.add(i.id);
                  return n;
                })
              }
              engine={engine}
              refresh={refresh}
            />
          ))}
        </ul>
      )}
      {chosen.length > 1 && (
        <div className="df-batch">
          <Button size="s" variant="primary" icon="wand" aria-label={`${t("fix.selected", { n: chosen.length })} · ${batchPrice}`} data-fix-price={batchPrice} onClick={() => void fix(chosen, engine, refresh).then(() => setSel(new Set()))}>
            {t("fix.selected", { n: chosen.length })}
            <span className="df-cost">{batchPrice}</span>
          </Button>
        </div>
      )}
      {p && p.order.length > 0 && <p className="df-keys">{t("keys")}</p>}
    </div>
  );
}


