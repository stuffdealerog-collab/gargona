// #coach-tour — the snake-led spotlight tour (DESIGN §5.2) over a stand-in workspace. The «?» button in
// the toolbar re-opens it, as Help › «Пройти тур заново» does in the app.
//   #coach-tour?motion=full&step=2      start at a stop (0–4)
//   #coach-tour?closed=1                workspace only; press «?» to start
import { useEffect } from "react";
import { CoachTourHost, openCoachTour, workspaceTour } from "../../coach";
import { toast } from "../../ui";
import { hashParams } from "../io/shared";
import { pgIo } from "../io/messages";
import { WorkspaceMock } from "../io/WorkspaceMock";
import "../io/io.css";

export const meta = { title: "Тур со змеёй (§5.2)", order: 4 };

export default function CoachTourRoute() {
  const tp = pgIo.useT();
  useEffect(() => {
    const q = hashParams();
    if (q.get("closed") === "1") return;
    const id = window.setTimeout(() => openCoachTour("workspace", Number(q.get("step") ?? 0)), 120);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <>
      <WorkspaceMock onHelp={() => openCoachTour("workspace")} />
      <CoachTourHost
        tours={{ workspace: workspaceTour }}
        onClose={(_, r) => toast({ tone: r.completed ? "ok" : "info", text: r.completed ? tp("tour.done") : tp("tour.closed", { i: r.index + 1 }) })}
      />
    </>
  );
}
