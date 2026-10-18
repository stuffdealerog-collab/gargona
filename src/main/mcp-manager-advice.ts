// МП0б: the connections advisor's side in the editor (note 26 §5.1, §5.7, §8.3). The MCP tool
// connectors_advise (src/mcp/connectors-tools.ts) calls the engine command heads.advise: the editor adds
// what Claude cannot know (connected heads, the project's mode, which brain asks, whether Gargona Cloud
// exists), computes the verdict from the static map and writes one journal line. The creator's window
// reads the journal (connectors.adviceLog) and records «Почему не предложили?» (connectors.whyNot).
//
//   - The journal: <GARGONA_HOME>/connectors-advice.jsonl, kept 90 days. A line: time, project, mode,
//     brain, capability, stage, connector, verdict, reason code, whether a card was shown (v0 shows none),
//     what the creator clicked. Never the request's text, Claude's line of why, prompts or files. Lines
//     are chained by hashes (prev, h), so an edited line shows as a break (verify; 26 §7.9).
//   - connectors.* are the creator's: refused to every other source here and over the bridge (control
//     server UI_ONLY); heads.advise is for Claude (any client) and the editor.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CommandContext, Engine } from "../engine/engine";
import { gargonaHome } from "../shared/paths";
import { adviseVerdict, isAdviceHead, type AdviceHead, type AdviseContext, type AdviseResult } from "../mcp/connectors-tools";

export const ADVICE_FILE = "connectors-advice.jsonl";
export const ADVICE_KEEP_DAYS = 90;
const GENESIS = "sha256:0";
const MAX_LINES = 20_000;

export interface AdviceRow {
  /** ISO time. */
  at: string;
  kind: "advice" | "why_not";
  project?: string;
  mode?: string;
  /** Which brain asked: claude (the app's Brain), cloud, desktop, code, other; ui for the creator's own lines. */
  brain?: string;
  capability?: string | null;
  stage?: string | null;
  connector?: string | null;
  verdict: string;
  reason?: string | null;
  shown: boolean;
  clicked?: string | null;
  /** «Почему не предложили?»: the creator's own words about what they expected (≤ 140). */
  note?: string;
  prev: string;
  h: string;
}

const hashOf = (prev: string, row: Omit<AdviceRow, "h">) => `sha256:${crypto.createHash("sha256").update(`${prev}\n${JSON.stringify(row)}`).digest("hex")}`;

/** The advice journal: append-only JSONL with a hash chain, pruned to 90 days. */
export class AdviceJournal {
  constructor(
    readonly file: string = path.join(gargonaHome(), ADVICE_FILE),
    private readonly now: () => number = Date.now,
    /** Lines kept at most (tests: a small cap); a prune keeps 90% of it. */
    private readonly maxLines: number = MAX_LINES,
  ) {}

  private lines(): string[] {
    try {
      return fs.readFileSync(this.file, "utf8").split(/\r?\n/).filter(Boolean);
    } catch {
      return [];
    }
  }

  private parse(l: string): AdviceRow | null {
    try {
      const j = JSON.parse(l);
      return j && typeof j === "object" && typeof j.at === "string" && typeof j.verdict === "string" ? (j as AdviceRow) : null;
    } catch {
      return null;
    }
  }

  /** Rows of the last 90 days, oldest first (at most `limit` newest). */
  read(limit = 200): AdviceRow[] {
    const oldest = this.now() - ADVICE_KEEP_DAYS * 86_400_000;
    const rows = this.lines()
      .map((l) => this.parse(l))
      .filter((r): r is AdviceRow => !!r && Date.parse(r.at) >= oldest);
    return rows.slice(-Math.max(1, Math.min(1000, Math.floor(limit) || 200)));
  }

  /** Append one line (its `prev` is the last line's hash). Lines older than 90 days go first. */
  append(row: Omit<AdviceRow, "at" | "prev" | "h">): AdviceRow {
    let lines = this.lines();
    const oldest = this.now() - ADVICE_KEEP_DAYS * 86_400_000;
    const first = lines.length ? this.parse(lines[0]) : null;
    if ((first && Date.parse(first.at) < oldest) || lines.length >= this.maxLines) {
      // Pruned whole: the first kept line keeps its own prev (the chain starts there).
      // to 90% of the cap: the whole-file rewrite then comes once per ~10% of the cap in appends, not on every one
      lines = lines.filter((l) => {
        const r = this.parse(l);
        return !!r && Date.parse(r.at) >= oldest;
      }).slice(-Math.max(1, Math.floor(this.maxLines * 0.9)));
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, lines.length ? `${lines.join("\n")}\n` : "");
      fs.renameSync(tmp, this.file);
    }
    const last = lines.length ? this.parse(lines[lines.length - 1]) : null;
    const base: Omit<AdviceRow, "h"> = { at: new Date(this.now()).toISOString(), ...row, prev: last?.h || GENESIS };
    const full: AdviceRow = { ...base, h: hashOf(base.prev, base) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, `${JSON.stringify(full)}\n`);
    return full;
  }

  /** The chain from the first kept line: the index of the first line that does not match, or ok. */
  verify(): { ok: boolean; rows: number; broken?: number } {
    const lines = this.lines();
    let prev: string | null = null;
    for (const [i, l] of lines.entries()) {
      const r = this.parse(l);
      if (!r) return { ok: false, rows: lines.length, broken: i };
      const { h, ...rest } = r;
      if ((prev !== null && r.prev !== prev) || hashOf(r.prev, rest) !== h) return { ok: false, rows: lines.length, broken: i };
      prev = h;
    }
    return { ok: true, rows: lines.length };
  }
}

/** Which brain a bridge client is (the journal's `brain`). */
export function brainOfClient(ctx: CommandContext): string {
  if (ctx.source === "ui") return "ui";
  const c = String(ctx.client || "").toLowerCase();
  if (c === "gargona cloud") return "cloud";
  if (c === "gargona brain") return "claude";
  if (c.includes("desktop")) return "desktop";
  if (c.includes("code")) return "code";
  return "other";
}

/** A head of the registry as the advisor reads it (heads.ts Head: where it was found, its status, its pin). */
export interface AdviceHeadRow {
  source: string;
  status: string;
  pin?: { status: string; identity: string };
}

/**
 * The identified heads the asking brain can call now (brainOfClient). The app's Brain (and the creator's own
 * panel, which advises for it): only heads confirmed for it — heads.ts loads nothing else in the Brain, so a
 * new or changed («Изменено — проверьте») head is not «connected» there. Claude Desktop / Claude Code: the
 * heads in their own config, and claude.ai connectors (both reach them). The cloud brain: none. Another
 * client: every head found that some brain can load.
 */
export function adviceHeadsFor(brain: string, heads: readonly AdviceHeadRow[]): AdviceHead[] {
  const out = new Set<AdviceHead>();
  for (const h of heads) {
    const id = h.pin?.identity;
    if (!isAdviceHead(id) || id === "own") continue;
    if (h.status !== "connected" && h.status !== "configured" && h.status !== "ready") continue;
    const callable =
      brain === "claude" || brain === "ui"
        ? h.pin?.status === "confirmed"
        : brain === "desktop"
          ? h.source === "claude-desktop" || h.source === "claude.ai"
          : brain === "code"
            ? h.source === "claude-code" || h.source === "claude.ai"
            : brain !== "cloud" && h.pin?.status !== "unavailable";
    if (callable) out.add(id);
  }
  return [...out];
}

export interface AdviceDeps {
  journal?: AdviceJournal;
  /** Identified heads the asking brain (brainOfClient) can call now (adviceHeadsFor over the heads registry). */
  connected: (brain: string) => AdviceHead[];
  /** Gargona Cloud generations exist in this build (cloud.generate is registered). */
  cloud: () => boolean;
  /** Advice the creator hid ("capability" or "capability:head"); none before the catalogue (МП1). */
  muted?: () => string[];
  lang?: () => string | undefined;
}

const clean = (v: unknown, n: number) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, n)
    : "";

/**
 * Engine commands of the advisor: heads.advise (Claude's connectors_advise; any source), and the creator's
 * connectors.adviceLog {limit} → {entries} (newest last) and connectors.whyNot {note?} → {ok}.
 */
export function registerAdviceCommands(engine: Engine, deps: AdviceDeps): AdviceJournal {
  const journal = deps.journal ?? new AdviceJournal();
  engine.registerCommand("heads.advise", {
    mutates: false,
    handler: (q: any, ctx: CommandContext): AdviseResult => {
      const brain = brainOfClient(ctx);
      const p = engine.project;
      const context: AdviseContext = {
        // The cloud brain loads no connected service; the app's Brain and Claude Desktop / Code do.
        connected: brain === "cloud" ? [] : deps.connected(brain).filter(isAdviceHead),
        mode: p.mode ?? "pro",
        brain: brain === "ui" ? "claude" : (brain as AdviseContext["brain"]),
        cloud: deps.cloud(),
        muted: deps.muted?.() ?? [],
        lang: deps.lang?.(),
      };
      const r = adviseVerdict({ capability: q?.capability, stage: q?.stage, connector: q?.connector, asked: q?.asked === true }, context);
      try {
        journal.append({ kind: "advice", project: p.id, mode: context.mode ?? undefined, brain, capability: r.capability, stage: r.stage || null, connector: r.connector, verdict: r.verdict, reason: r.reason, shown: false, clicked: null });
      } catch (e: any) {
        console.error(`[gargona] advice journal: ${e?.message || e}`);
      }
      return r;
    },
  });
  const creatorOnly = (method: string, ctx: CommandContext) => {
    if (ctx.source !== "ui") throw new Error(`${method} is the creator's, in Gargona's window (Heads › Журнал советов).`);
  };
  engine.registerCommand("connectors.adviceLog", {
    mutates: false,
    handler: (q: any, ctx: CommandContext) => {
      creatorOnly("connectors.adviceLog", ctx);
      const rows = journal.read(Number(q?.limit) || 30);
      return { entries: rows.map(({ prev, h, ...r }) => (void prev, void h, r)) };
    },
  });
  engine.registerCommand("connectors.whyNot", {
    mutates: false,
    handler: (q: any, ctx: CommandContext) => {
      creatorOnly("connectors.whyNot", ctx);
      const p = engine.project;
      const note = clean(q?.note, 140);
      journal.append({ kind: "why_not", project: p.id, mode: clean(q?.mode, 12) || p.mode || "pro", brain: "ui", capability: null, stage: null, connector: null, verdict: "why_not", reason: null, shown: false, clicked: null, ...(note ? { note } : {}) });
      return { ok: true };
    },
  });
  return journal;
}
