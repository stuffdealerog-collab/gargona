// Sprint 5a «Спира»: the main process's wiring of the engine host (Contract D, stream spira-main): what
// registerSpiraCommands (src/engine/spira/commands.ts, stream spira-engine) needs from the app.
//
//   approveOnce     the person's yes in the Спира window becomes cloud-confirm's one-time ticket (13 №403, №443):
//                   a run Claude started asks once per paid instance, never twice and never not at all
//   importPaths     command-guard's importPathsDecision on the open project's folders (13 №445): files inside
//                   come in; secrets, Gargona's data and Claude's settings are refused without a question;
//                   files from outside the project wait for one question (kind "import") through the handle,
//                   and its yes holds for the same folders for the rest of that run (№435: one answer per question)
//   claude          a Claude step through the Brain (brain.ts spiraTask): the creator's Claude Code or the cloud
//                   brain; null while neither can take it (the run waits). Decision (review of 5a): a Claude
//                   step on the cloud brain is the plan's budget (the cloud brain bills USD against the plan,
//                   never credits), so it is free for the Спира's meter like the creator's own Claude — no
//                   claudeQuote here; the engine's paid path for it (claude-nodes.ts) is a spira-engine handoff
//   head / heads    a head step through the Brain (brain.ts headTask): only a confirmed, unchanged head. The
//                   engine asks the person's yes for the step at every run (kind "head", journaled node.permit)
//                   and says so (SpiraHeadTask.approved): the wiring asks no second question; its own question
//                   is only a fallback for an engine that does not say. Spending only with the step's tick
//                   (SpiraHeadTask.spend). Files the head already imported come back as media, not as files
//   stop            «Стоп» (spira.cancel, a run that ends stopped) reaches a running Claude or head step: the
//                   Brain stops its process (cancelSpira), and the step ends the run as stopped
//   claudeMode      which brain would take a Claude step now
//   idempotentPaid  cloud.generate makes one job per idempotency key (src/main/cloud.ts, №448): a cut-off paid
//                   call is resent with the same key and never makes a second job
//   available       cloud.balance
//   tools           versions of FFmpeg, the whisper model and the motion runtime (the cache keys)
import { execFile } from "node:child_process";
import path from "node:path";
import type { CommandContext, Engine } from "../engine/engine";
import { assetFolder } from "../engine/assets";
import { binariesInfo } from "../engine/ffmpeg";
import type { SpiraHandle, SpiraWiring } from "../engine/spira/commands";
import type { SpiraLang } from "../engine/spira/texts";
import type { SpiraCallContext, SpiraClaudeTask, SpiraHeadInfo, SpiraHeadResult, SpiraHeadTask } from "../engine/spira/types";
import { sttModelFor } from "../shared/stt";
import type { HeadTaskQuery, HeadTaskResult, SpiraTaskQuery, SpiraTaskResult } from "./brain";
import { cloudConfirmFor } from "./cloud-confirm";
import { canon, importPathsDecision, type ToolScope } from "./command-guard";

/** What the wiring needs of the Brain (brain.ts; tests pass a fake). */
export interface SpiraBrain {
  spiraMode(): "claude" | "cloud" | "none";
  spiraTask(q: SpiraTaskQuery): Promise<SpiraTaskResult | null>;
  headTask(q: HeadTaskQuery): Promise<HeadTaskResult>;
  /** «Стоп» for a run's running steps (no runId: every run). */
  cancelSpira?(runId?: string): number | void;
}

/** What the wiring reads of the heads (heads.ts HeadsRegistry.list). */
export interface SpiraHeadsSource {
  list(): Array<{ id: string; label: string; source: string; creative: boolean; status: string; pin?: { status: string; identity?: string } }>;
}

export interface SpiraWiringDeps {
  engine: Engine;
  /** The in-app Brain, when it started (read at every step: it may start later than the commands). */
  brain: () => SpiraBrain | null | undefined;
  heads?: SpiraHeadsSource | null;
  /** The handle registerSpiraCommands returned (late-bound: the wiring is made before it exists). */
  handle: () => SpiraHandle | null | undefined;
  lang?: () => SpiraLang;
  /** The motion runtime's version for the cache keys (index.ts: the app's and its Chromium's). */
  motionRuntime?: () => string;
}

/** Runs whose import yeses are kept at once (the oldest goes). */
const MAX_RUNS_KEPT = 64;
/** Heads a catalog lists at most. */
const MAX_HEADS = 64;
const SYSTEM: CommandContext = { source: "system", client: "Спира" };

const TEXTS = {
  importAsk: {
    ru: "Спира хочет добавить в проект файлы не из папки проекта:\n{files}\nРазрешить в этом запуске?",
    uz: "Spira loyiha papkasidan tashqaridagi fayllarni loyihaga qoʻshmoqchi:\n{files}\nShu ishga tushirishda ruxsat berasizmi?",
    en: "The Spira wants to bring files from outside the project folder into the project:\n{files}\nAllow for this run?",
  },
  importNo: {
    ru: "Файлы не из папки проекта не добавлены: вы не разрешили.",
    uz: "Loyiha papkasidan tashqaridagi fayllar qoʻshilmadi: siz ruxsat bermadingiz.",
    en: "The files from outside the project folder were not added: you did not allow it.",
  },
  headAsk: {
    ru: "Узел «{node}» запустит голову «{head}»{spend}. Файлы проекта, которые получит этот шаг, уйдут в «{head}». Запустить в этом запуске?",
    uz: "«{node}» tuguni «{head}» boshini ishga tushiradi{spend}. Bu qadam oladigan loyiha fayllari «{head}» ga yuboriladi. Shu ishga tushirishda ruxsat berasizmi?",
    en: "The knot «{node}» will run the head «{head}»{spend}. The project files this step gets go to «{head}». Run it in this run?",
  },
  headSpend: {
    ru: " и может потратить ваши кредиты в ней",
    uz: " va undagi kreditlaringizni sarflashi mumkin",
    en: " and may spend your credits there",
  },
  headFree: {
    ru: " без трат (платные вызовы запрещены)",
    uz: " sarf-xarajatsiz (pullik chaqiruvlar taqiqlangan)",
    en: " without spending (paid calls are refused)",
  },
  headNo: {
    ru: "Голова «{head}» не запущена: вы не разрешили.",
    uz: "«{head}» boshi ishga tushirilmadi: siz ruxsat bermadingiz.",
    en: "The head «{head}» did not run: you did not allow it.",
  },
  // the Brain's refusals of a head step (brain.ts headTask, English for Claude) as the person reads them
  head_changed: {
    ru: "Голова «{head}» изменилась после того, как вы её подтвердили: проверьте её в «Головах».",
    uz: "«{head}» boshi siz tasdiqlaganingizdan keyin oʻzgardi: uni «Boshlar» boʻlimida tekshiring.",
    en: "The head «{head}» changed since you confirmed it: check it in Heads.",
  },
  head_unconfirmed: {
    ru: "Голова «{head}» ещё не подтверждена в «Головах»: спира запускает только подтверждённые головы.",
    uz: "«{head}» boshi «Boshlar» boʻlimida hali tasdiqlanmagan: spira faqat tasdiqlangan boshlarni ishga tushiradi.",
    en: "The head «{head}» is not confirmed in Heads yet: a Spira runs only confirmed heads.",
  },
  not_creative: {
    ru: "«{head}» — не творческая голова: спира её не запускает.",
    uz: "«{head}» ijodiy bosh emas: spira uni ishga tushirmaydi.",
    en: "«{head}» is not a creative head: a Spira does not run it.",
  },
  api_key: {
    ru: "Голова «{head}» не запущена: со своим ключом Anthropic API или облачным аккаунтом другие серверы не подключаются (они получили бы ключ).",
    uz: "«{head}» boshi ishga tushirilmadi: oʻz Anthropic API kalitingiz yoki bulut akkaunti bilan boshqa serverlar ulanmaydi (ular kalitni olgan boʻlardi).",
    en: "The head «{head}» did not run: with your own Anthropic API key or a cloud account no other server is loaded (it would receive the key).",
  },
  failed: {
    ru: "Шаг головы «{head}» не удался{detail}",
    uz: "«{head}» boshi qadami bajarilmadi{detail}",
    en: "The step of the head «{head}» failed{detail}",
  },
} as const;

/** The Brain's head refusals the person reads in their language (the code stays the error's code). */
const HEAD_REFUSALS = ["head_changed", "head_unconfirmed", "not_creative", "api_key", "failed"] as const;

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));
const line = (s: unknown, max = 120) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]+/g, " ")
    .slice(0, max);

/** A refusal callers read by its code ("<code>: <the person's words>", the spira.* commands' style). */
function refusal(code: string, text: string): Error {
  const e: any = new Error(`${code}: ${text}`);
  e.code = code;
  return e;
}

/**
 * The engine's own halt (types.ts SpiraHalt): the run ends waiting or stopped with this reason instead of
 * failing the step. Loaded when it is needed, like index.ts loads the engine (the wiring only runs with it).
 */
function halt(reason: string, status: "waiting" | "stopped", vars: Record<string, unknown> = {}): Error {
  try {
    const { SpiraHalt } = require("../engine/spira/types") as typeof import("../engine/spira/types");
    return new SpiraHalt(reason, status, vars);
  } catch {
    return refusal(reason, reason);
  }
}

/**
 * The open project's folders as a Studio scope: its file's folder and its assets folder (an unsaved
 * project: its workspace folder), plus `extra` files (a head step's inputs). Paths here import at once.
 */
export function spiraScope(engine: Engine, extra: string[] = []): ToolScope {
  const p = engine.project;
  const assets = assetFolder(p, engine.cacheDir);
  const own = p.path ? [path.dirname(path.resolve(p.path)), assets] : [assets];
  return { roots: [...own, ...extra.filter((f) => typeof f === "string" && path.isAbsolute(f))], writeRoots: own, urls: new Set(), hosts: new Set() };
}

/** The wiring registerSpiraCommands takes (Contract D). */
export function spiraWiring(deps: SpiraWiringDeps): SpiraWiring {
  const { engine } = deps;
  const lang = (): SpiraLang => {
    try {
      const l = deps.lang?.();
      return l === "uz" || l === "en" ? l : "ru";
    } catch {
      return "ru";
    }
  };

  // ---------------------------------------------------------------- imports (13 №445)

  /** Keys the person allowed per run («import:<folder>»): the same folders in the same run are not asked again. */
  const grants = new Map<string, Set<string>>();
  /** A question being asked now, by run and keys: a second import of the same files waits for the same answer. */
  const asking = new Map<string, Promise<boolean>>();
  /**
   * The person's yes for a head step, per run, node and head: only the fallback for an engine that does not
   * say it asked (SpiraHeadTask.approved); the engine's own yes is journaled and survives a crash.
   */
  const headYes = new Set<string>();
  /**
   * «Стоп» in order: the sequence number of each run's last stop and of the last «Стоп всё». A step that
   * began before a stop ends the run as stopped; a step of the same run resumed after it runs as usual.
   */
  let stopSeq = 0;
  let stopAllAt = 0;
  const stops = new Map<string, number>();

  /** «Стоп» for a run (or every run): the Brain stops the run's running step processes. */
  const stopSteps = (runId?: string) => {
    const seq = ++stopSeq;
    if (runId) {
      stops.delete(runId);
      stops.set(runId, seq);
      while (stops.size > MAX_RUNS_KEPT) stops.delete(stops.keys().next().value as string);
    } else stopAllAt = seq;
    try {
      deps.brain()?.cancelSpira?.(runId);
    } catch {
      /* a Brain that cannot stop leaves the step to its own timeout */
    }
  };
  /** Taken when a step starts: true once «Стоп» reaches its run after that. */
  const stopCheck = (runId: unknown): (() => boolean) => {
    const id = typeof runId === "string" ? runId : "";
    const from = stopSeq;
    return () => stopAllAt > from || (stops.get(id) ?? -1) > from;
  };

  try {
    // a run that ended forgets its yeses (a new run asks again); a run being stopped stops its running steps
    engine.on("spira.run", (e: any) => {
      const st = e?.status;
      if (typeof e?.runId !== "string") return;
      if (st === "stopping" || st === "stopped") stopSteps(e.runId);
      if (st !== "done" && st !== "stopped" && st !== "failed") return;
      grants.delete(e.runId);
      for (const k of [...headYes]) if (k.startsWith(`${e.runId}|`)) headYes.delete(k);
    });
    // «Стоп» / «Стоп всё» (spira.cancel from the window or graph_cancel): the engine stops a run only before its
    // next instance and says «stopping» (spira.run above), so a step running now is stopped there; the activity
    // line (it names the run or "all") stays as a second path for an engine that does not say it
    engine.on("activity", (a: any) => {
      if (a?.method !== "spira.cancel" || a.ok === false) return;
      const m = /^Spira stop (all|[A-Za-z0-9_-]{1,64}):/.exec(String(a.summary || ""));
      if (m) stopSteps(m[1] === "all" ? undefined : m[1]);
    });
  } catch {
    /* an engine without events keeps them until the cap */
  }

  async function importPaths(paths: string[], run: SpiraCallContext): Promise<true | string> {
    const l = lang();
    const d = importPathsDecision(Array.isArray(paths) ? paths : [], spiraScope(engine));
    if (d.allow) return true;
    // never: secrets, Gargona's data, Claude's settings (no question); or the folders are unknown
    if (!d.ask) return d.message;
    const runId = typeof run?.runId === "string" ? run.runId : "";
    const keys = [...new Set(d.ask.keys)].sort();
    const have = runId ? grants.get(runId) : undefined;
    if (have && keys.length && keys.every((k) => have.has(k))) return true;
    const h = deps.handle();
    if (!h) return TEXTS.importNo[l];
    const qk = `${runId}|${keys.join("|")}`;
    let p = asking.get(qk);
    if (!p) {
      const files = String(d.ask.detail || "")
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 5)
        .map((f) => `• ${line(f, 200)}`)
        .join("\n");
      p = h.ask({ runId, kind: "import", text: fill(TEXTS.importAsk[l], { files }) }).finally(() => asking.delete(qk));
      asking.set(qk, p);
    }
    const yes = (await p) === true;
    if (!yes) return TEXTS.importNo[l];
    if (runId) {
      const set = grants.get(runId) ?? new Set<string>();
      for (const k of keys) set.add(k);
      grants.delete(runId);
      grants.set(runId, set);
      while (grants.size > MAX_RUNS_KEPT) grants.delete(grants.keys().next().value as string);
    }
    return true;
  }

  // ---------------------------------------------------------------- heads

  function headsList(): SpiraHeadInfo[] {
    let list: ReturnType<SpiraHeadsSource["list"]> = [];
    try {
      list = deps.heads?.list() || [];
    } catch {
      list = [];
    }
    return list
      .filter((h) => h && h.creative && h.source !== "built-in" && h.source !== "suggested" && typeof h.id === "string")
      .slice(0, MAX_HEADS)
      .map((h) => ({ name: h.id, type: h.pin?.identity || "own", label: line(h.label || h.id), connected: h.pin?.status === "confirmed" && !/^(failed|needs-auth|missing)$/.test(String(h.status)) }));
  }

  async function head(q: SpiraHeadTask): Promise<SpiraHeadResult | null> {
    const b = deps.brain();
    if (!b || !q || typeof q.head !== "string") return null;
    const stopped = stopCheck(q.runId);
    const l = lang();
    const info = headsList().find((h) => h.name === q.head);
    const label = info?.label || line(q.head, 60);
    // the step's tick «may spend the head's credits» (policy.thirdPartySpend[head], checked by the engine)
    const spend = q.spend === true;
    const key = `${q.runId}|${q.node}|${q.head}`;
    // the engine asked the person for this step in this run (kind "head", journaled: a resume after a crash
    // does not ask again) and says so: no second question (№435, head-node.ts). Only an engine that does not
    // say it asked gets the wiring's own question, once per run and step.
    const approve =
      q.approved === true
        ? async (): Promise<boolean> => true
        : async (): Promise<boolean> => {
            if (headYes.has(key)) return true;
            const h = deps.handle();
            if (!h) return false;
            // the Узел by its label in the text (never its id), and by its id for the window's card
            const nodeLabel = line(typeof q.label === "string" && q.label ? q.label : label, 120);
            const yes = (await h.ask({ runId: q.runId, kind: "head", node: line(q.node, 64), nodeLabel, head: q.head, text: fill(TEXTS.headAsk[l], { node: nodeLabel, head: label, spend: spend ? TEXTS.headSpend[l] : TEXTS.headFree[l] }) })) === true;
            // a yes holds for this step in this run; a no or no answer is asked again next time
            if (yes) headYes.add(key);
            return yes;
          };
    // the head gets project media by their files (only media of this project; other paths stay out)
    const files: string[] = [];
    const inputs = (Array.isArray(q.inputs) ? q.inputs : []).map((it) => {
      if (it && typeof it.mediaId === "string") {
        const m = engine.project.media.find((x) => x.id === it.mediaId);
        if (m?.path) {
          files.push(m.path);
          return { ...it, path: m.path };
        }
      }
      return it;
    });
    const scope = spiraScope(engine, files);
    if (stopped()) throw halt("stopped", "stopped");
    const r = await b.headTask({ runId: q.runId, node: q.node, head: q.head, instruction: String(q.instruction || ""), expect: typeof q.expect === "string" ? q.expect : undefined, maxTokens: q.maxTokens, inputs, roots: scope.roots, writeRoots: scope.writeRoots ?? [], spend, approve, projectId: engine.project?.id });
    if (!r.ok) {
      // «Стоп» reached the step: the run ends stopped (a resume runs the step again)
      if (r.code === "cancelled" || stopped()) throw halt("stopped", "stopped");
      // not there now (not installed, signed out, not listed): the run waits
      if (r.code === "unavailable" || r.code === "head_missing") return null;
      // the head was called and the step ended without its result: it may have spent, so the person decides
      if (r.code === "interrupted") throw halt("head_interrupted", "waiting", { head: label });
      if (r.code === "declined") throw refusal("head_declined", fill(TEXTS.headNo[l], { head: label }));
      // anything else fails the step, in the person's language (the Brain's English stays for the log)
      if ((HEAD_REFUSALS as readonly string[]).includes(r.code)) {
        const detail = r.code === "failed" && r.message ? `: ${line(r.message, 300)}` : ".";
        throw refusal(r.code, fill(TEXTS[r.code as (typeof HEAD_REFUSALS)[number]][l], { head: label, detail }));
      }
      throw refusal(r.code, r.message);
    }
    // only media that are in the project now
    const mediaIds = r.mediaIds.filter((id) => engine.project.media.some((m) => m.id === id));
    // a file that is a project medium already (the head imported it, or an input) is not imported again: that
    // would ask the person about a file in the project, and a «no» would fail a step that is already paid for
    const have = new Set<string>();
    for (const m of engine.project.media) {
      if (typeof m?.path !== "string" || !m.path) continue;
      have.add(path.resolve(m.path).toLowerCase());
      try {
        have.add(canon(m.path).toLowerCase());
      } catch {
        /* the path alone */
      }
    }
    const fresh = (Array.isArray(r.files) ? r.files : []).filter((f) => {
      if (typeof f !== "string") return false;
      let c = path.resolve(f).toLowerCase();
      try {
        c = canon(f).toLowerCase();
      } catch {
        /* the path alone */
      }
      return !have.has(c) && !have.has(path.resolve(f).toLowerCase());
    });
    return { text: r.text, ...(mediaIds.length ? { mediaIds } : {}), ...(fresh.length ? { files: fresh } : {}), ...(typeof r.usd === "number" ? { usd: r.usd } : {}) };
  }

  // ---------------------------------------------------------------- tools (cache keys)

  let ff: { bin: string; version: string } | null = null;
  const ffmpegVersion = (): Promise<string | undefined> => {
    const info = binariesInfo();
    if (!info) return Promise.resolve(undefined);
    if (ff && ff.bin === info.ffmpeg) return Promise.resolve(ff.version);
    return new Promise((resolve) => {
      try {
        execFile(info.ffmpeg, ["-version"], { timeout: 10_000, windowsHide: true }, (_err, stdout) => {
          const m = /ffmpeg version (\S+)/i.exec(String(stdout || ""));
          if (m) ff = { bin: info.ffmpeg, version: m[1].slice(0, 80) };
          resolve(m ? ff!.version : undefined);
        });
      } catch {
        resolve(undefined);
      }
    });
  };

  return {
    approveOnce: (t) => cloudConfirmFor(engine).approveOnce(t),
    importPaths,
    async claude(q: SpiraClaudeTask) {
      const b = deps.brain();
      if (!b) return null;
      const stopped = stopCheck(q.runId);
      // the engine's free path (no idempotency key): «Стоп» ends the run as stopped, not waiting for Claude
      const free = !q.idempotencyKey;
      if (free && stopped()) throw halt("stopped", "stopped");
      // a Claude step spends no credits: the cloud brain's allowance for it is 0 (no generation; the step itself
      // is the plan's budget — see the decision at the top)
      const r = await b.spiraTask({ runId: q.runId, node: q.node, hook: q.hook, instruction: q.instruction, maxTokens: q.maxTokens, inputs: q.inputs, ...(q.contextCut ? { contextCut: true } : {}), projectId: engine.project?.id, lang: lang(), maxCredits: 0 });
      if (!r && free && stopped()) throw halt("stopped", "stopped");
      // cut: the answer was cut at the step's cap (its API cost is then not known; the engine says so)
      return r ? { text: r.text, ...(typeof r.usd === "number" ? { usd: r.usd } : {}), ...(r.cut ? { cut: true } : {}) } : null;
    },
    head,
    heads: headsList,
    claudeMode: () => {
      try {
        return deps.brain()?.spiraMode() ?? "none";
      } catch {
        return "none";
      }
    },
    idempotentPaid: true,
    async available() {
      if (!engine.listCommands().includes("cloud.balance")) return 0;
      try {
        const b = await engine.dispatch("cloud.balance", {}, SYSTEM);
        return typeof b?.total === "number" && Number.isFinite(b.total) ? b.total : 0;
      } catch {
        return 0;
      }
    },
    async tools() {
      const ffmpeg = await ffmpegVersion();
      let motionRuntime: string | undefined;
      try {
        motionRuntime = deps.motionRuntime?.() || undefined;
      } catch {
        motionRuntime = undefined;
      }
      return { ...(ffmpeg ? { ffmpeg } : {}), whisper: `faster-whisper ${sttModelFor()}`, ...(motionRuntime ? { motionRuntime } : {}) };
    },
    lang,
  };
}
