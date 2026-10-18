// Approval cards (E3.1): a call of Claude's that needs the creator's yes waits here — files outside the
// project, the network, installing, starting programs, code Gargona cannot read, a big overwrite, or
// spending a head's money. «Разрешить» allows once; «Да, для этого разговора» remembers the narrow key
// (a folder, a host, a program, the exact code); spending offers «Да, и ещё N раза в этом ходе»; what
// cannot be read offers only «Разрешить один раз». The main process (main/brain.ts answerApproval)
// decides what a remembered yes covers. The presence layer rests on [data-approval-id] while it waits.
import { useState } from "react";
import { Button, Icon, useLang, type IconName } from "../../renderer-next";
import { brainAnswerApproval, useBrain, type ApprovalRequest, type AskKind } from "../brain";
import { bm } from "./brain.messages";
import { headLabel } from "./brain-steps";

const KIND_ICON: Record<AskKind, IconName> = {
  outside: "folder",
  network: "globe",
  install: "download",
  spend: "card",
  process: "command",
  opaque: "warning",
  script: "warning",
  overwrite: "file",
  head: "heads",
  final: "head3d",
};

/**
 * Who asks: the head of an MCP tool, or what a built-in tool does. A head's card title starts with the
 * label the Brain gave it by identity (main/brain.ts), so «Своё» keeps its own name and mark — a server
 * called «tripo-free» is never shown as «Tripo 3D».
 */
function askerOf(req: Pick<ApprovalRequest, "tool" | "title" | "kind">): string {
  const tool = req.tool;
  const m = tool.match(/^mcp__(.+?)__/);
  if (m && m[1] !== "gargona" && req.kind !== "final") {
    const named = /^([^:\n]{1,120}):\s/.exec(req.title || "");
    if (named) return named[1];
  }
  if (m) return m[1] === "gargona" ? "Gargona" : headLabel(m[1]);
  if (/^(Bash|PowerShell)$/.test(tool)) return bm.t("approve.head.command");
  if (/^(WebFetch|WebSearch)$/.test(tool)) return bm.t("approve.head.web");
  return bm.t("approve.head.files");
}

function ApprovalCard({ req }: { req: ApprovalRequest }) {
  const [busy, setBusy] = useState(false);
  const answer = (allow: boolean, remember: boolean) => {
    if (busy) return;
    setBusy(true);
    void brainAnswerApproval(req.id, allow, remember);
  };
  const price = req.kind === "spend" && req.price ? bm.t("approve.price", { price: req.price }) : "";
  // Spending lists the files it hands over in detail (a remembered «yes» covers only that set).
  const what = req.detail || "";
  return (
    <div className="g-card gb-approval" data-approval-id={req.id} data-kind={req.kind} role="group" aria-label={bm.t("approve.title", { head: askerOf(req) })}>
      <header className="gb-approval-head">
        <Icon name={KIND_ICON[req.kind] || "approve"} size={16} />
        <span>{bm.t("approve.title", { head: askerOf(req) })}</span>
      </header>
      <p className="gb-approval-title">{req.title}</p>
      {price && <p className="gb-approval-price">{price}</p>}
      {what && <pre className="gb-approval-detail">{what}</pre>}
      {req.kind === "overwrite" && <p className="gb-approval-note">{bm.t("approve.overwriteNote")}</p>}
      {req.kind === "head" && <p className="gb-approval-note">{bm.t("approve.headNote")}</p>}
      {req.kind === "final" && <p className="gb-approval-note">{bm.t("approve.finalNote")}</p>}
      {req.remember === "never" && <p className="gb-approval-note">{bm.t("approve.onceNote")}</p>}
      <footer className="gb-approval-actions">
        <Button size="s" variant="agent" disabled={busy} data-answer="allow" onClick={() => answer(true, false)}>
          {req.remember === "never" ? bm.t("approve.once") : bm.t("approve.allow")}
        </Button>
        {req.remember === "conversation" && (
          <Button size="s" variant="secondary" disabled={busy} data-answer="remember" onClick={() => answer(true, true)}>
            {bm.t("approve.conversation")}
          </Button>
        )}
        {req.remember === "turn" && (
          <Button size="s" variant="secondary" disabled={busy} data-answer="remember" onClick={() => answer(true, true)}>
            {bm.t("approve.turn", { n: req.rememberCalls ?? 3 })}
          </Button>
        )}
        <Button size="s" variant="ghost" disabled={busy} data-answer="deny" onClick={() => answer(false, false)}>
          {bm.t("approve.no")}
        </Button>
      </footer>
    </div>
  );
}

/** The open questions of the shown project's conversation, and the spending still allowed this turn. */
export function ApprovalCards() {
  useLang();
  const approvals = useBrain((s) => s.approvals);
  const projectId = useBrain((s) => s.projectId);
  const grants = useBrain((s) => s.spendGrants);
  const turnId = useBrain((s) => s.turnId);
  const mine = approvals.filter((a) => !projectId || !a.projectId || a.projectId === projectId);
  const left = grants.filter((g) => g.turnId === turnId && g.left > 0);
  if (!mine.length && !left.length) return null;
  return (
    <div className="gb-approvals">
      {mine.map((a) => (
        <ApprovalCard key={a.id} req={a} />
      ))}
      {left.map((g) => (
        <p key={g.key} className="gb-approval-grant" role="status">
          <Icon name="card" size={14} />
          {bm.t("approve.grants", { head: headLabel(g.key.replace(/^spend:mcp__/, "")), n: g.left })}
        </p>
      ))}
    </div>
  );
}
