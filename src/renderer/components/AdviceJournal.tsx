// The connectors advice journal and «Почему не предложили?» (МП0б; note 26 §5.7): what Claude's advisor
// (connectors_advise) suggested, kept quiet about, or the creator hid — read from the engine's journal
// (~/.gargona/connectors-advice.jsonl, stream 1) — and one button that records a missed advice. The journal
// keeps no request text and no files; the creator's note here is their own words about what they expected
// (≤ 140 characters, optional). Without the journal in this build the section is not shown.
//
//   connectors.adviceLog {limit}                       → { entries: AdviceEntry[] }   newest last
//   connectors.whyNot    {note?, projectId?, mode?}    → { ok: true }                 one journal line
//
// No motion (27 Х1–Х3): rows appear by reading, the form opens in place.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, fmt, toast as gToast, useLang } from "../../renderer-next";
import { getState } from "../store";
import { advm } from "../ws/advice.messages";
import { VoSection } from "../ws/voices-shared";

export interface AdviceEntry {
  at: string | number;
  capability?: string | null;
  stage?: string | null;
  connector?: string | null;
  verdict?: string | null;
  reason?: string | null;
  shown?: boolean;
  clicked?: string | null;
  kind?: string | null;
}

type Call = (method: string, params?: unknown) => Promise<{ result?: any; error?: string }>;
const rpcCall: Call = (m, p) => window.gargona.rpc(m, p);
let call: Call = rpcCall;
const listeners = new Set<() => void>();

// Tests swap the journal's methods (window.__gargonaAdvice.mock); a packaged build never installs the hook.
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaAdvice = {
    mock: (fn: Call | null) => {
      call = fn || rpcCall;
      listeners.forEach((l) => l());
    },
  };

const VERDICTS = new Set(["not_needed", "use_connected", "use_cloud", "ask_line", "gap", "suggest", "blocked", "muted", "why_not"]);
/** The advisor's capabilities (src/mcp/connectors-tools.ts CAPABILITIES): each has its words in advm. */
const CAPABILITIES = new Set(["3d.blockout", "3d.object.final", "3d.title", "3d.light", "3d.material", "voice.tts", "voice.clone", "music.bed", "video.ai_shot", "image.still", "stock.footage", "brand.assets", "brief.import"]);
/** The connectors' names as the Heads tab shows them (connectors-tools.ts HEAD_LABELS; «own» has no name). */
const CONNECTORS: Readonly<Record<string, string>> = { tripo: "Tripo", blender: "Blender", elevenlabs: "ElevenLabs", higgsfield: "Higgsfield", gptimage: "ChatGPT" };
const unknownMethod = (e?: string) => !!e && /unknown command|unknown method|not available/i.test(e);
const id = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function entriesOf(r: any): AdviceEntry[] {
  const list = Array.isArray(r) ? r : Array.isArray(r?.entries) ? r.entries : [];
  return list.filter((e: any) => e && typeof e === "object" && (typeof e.at === "string" || typeof e.at === "number"));
}

export default function AdviceJournal() {
  const t = advm.useT();
  const lang = useLang();
  const [state, setStateJ] = useState<{ off?: boolean; error?: string; list: AdviceEntry[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const load = useCallback(async () => {
    const r = await call("connectors.adviceLog", { limit: 30 });
    if (r?.error) setStateJ(unknownMethod(r.error) ? { off: true, list: [] } : { error: r.error, list: [] });
    else setStateJ({ list: entriesOf(r?.result).slice(-30).reverse() });
  }, []);
  useEffect(() => {
    void load();
    const l = () => void load();
    listeners.add(l);
    return () => void listeners.delete(l);
  }, [load]);
  if (!state || state.off) return null;

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending) return;
    setSending(true);
    try {
      const p = getState().project;
      const r = await call("connectors.whyNot", { ...(note.trim() ? { note: note.trim().slice(0, 140) } : {}), ...(p?.id ? { projectId: p.id } : {}), ...(p?.mode ? { mode: p.mode } : {}) });
      if (r?.error) gToast({ text: t("whyNot.failed", { reason: String(r.error).replace(/\.$/, "") }), tone: "warn" });
      else {
        gToast({ text: t("whyNot.done"), tone: "ok" });
        setAsking(false);
        setNote("");
        void load();
      }
    } finally {
      setSending(false);
    }
  };

  const when = (at: string | number) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? "" : fmt.formatRelative(lang, d.getTime());
  };

  return (
    <VoSection id="vo-heads-advice" title={t("title")} meta={state.list.length || undefined} data-advice-journal="">
      <p className="vo-hint vo-pad">{t("lede")}</p>
      {state.error ? (
        <p className="vo-head-warn vo-pad" role="alert">
          {t("failed", { reason: state.error.replace(/\.$/, "") })}
        </p>
      ) : state.list.length ? (
        <ul className="adv-list">
          {state.list.map((e, i) => {
            // the journal's ids never reach the screen (27 §6.3): a capability and a connector by their
            // catalog words, a verdict by its words; an id this build does not know is left out
            const raw = id(e.kind === "why_not" ? "why_not" : e.verdict);
            const v = VERDICTS.has(raw) ? raw : "";
            const cap = id(e.capability);
            const what = [CAPABILITIES.has(cap) ? t(`cap.${cap}` as "cap.voice.tts") : "", CONNECTORS[id(e.connector)] ?? ""].filter(Boolean).join(" → ");
            return (
              <li key={`${e.at}-${i}`} className="adv-row" data-verdict={v || undefined}>
                <span className="adv-when g-num">{when(e.at)}</span>
                <span className="adv-what">{what || "—"}</span>
                <span className="adv-verdict">{v ? t(`verdict.${v}` as "verdict.gap") : ""}</span>
                {(e.shown || e.clicked) && <span className="adv-more">{[e.shown ? t("row.shown") : "", e.clicked ? t("row.clicked") : ""].filter(Boolean).join(" · ")}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="vo-hint vo-pad">{t("empty")}</p>
      )}
      {asking ? (
        <form className="adv-why" onSubmit={(e) => void send(e)} data-advice-why="">
          <p className="vo-hint">{t("whyNot.hint")}</p>
          <input className="g-input" autoFocus maxLength={140} value={note} placeholder={t("whyNot.ph")} aria-label={t("whyNot")} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setAsking(false))} />
          <div className="adv-why-actions">
            <Button size="s" variant="ghost" onClick={() => setAsking(false)}>
              {t("whyNot.cancel")}
            </Button>
            <Button size="s" type="submit" loading={sending} data-advice-why-send="">
              {t("whyNot.send")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="vo-pad">
          <Button size="s" variant="ghost" icon="help" data-advice-why-open="" onClick={() => setAsking(true)}>
            {t("whyNot")}
          </Button>
        </div>
      )}
    </VoSection>
  );
}
