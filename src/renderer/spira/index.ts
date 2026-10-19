// «Спира» in the window (sprint 5a): the window over the workspace and the global ask card.
//   Root mounts <SpiraWindow> while nav.ts says the window is open, and <SpiraAskHost> always.
//
// Dev-only hook for test/spira-ui.mjs (a packaged build never installs it: no page script can swap the
// engine call, push a question or open the window behind the person's back):
//   window.__gargonaSpira.mock(fn | null)  — the engine call (method, params) → {result | error}
//   window.__gargonaSpira.event(e)         — an event as the "spira" channel would bring it
//   window.__gargonaSpira.open(id?) / close() / reset() / state() / asks() / graph()
import { closeSpiraWindow, openSpiraWindow } from "../shell/nav";
import { emitSpira, mockSpiraCall } from "./api";
import { getSpira, resetSpira } from "./spira-store";
import { dropAsk, pushAsk, waitingAsks } from "./SpiraAskHost";

export { SpiraWindow } from "./SpiraWindow";
export { SpiraAskHost } from "./SpiraAskHost";
export { resetSpira };

if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as unknown as { __gargonaSpira: unknown }).__gargonaSpira = {
    mock: mockSpiraCall,
    event: emitSpira,
    push: pushAsk,
    done: dropAsk,
    asks: waitingAsks,
    open: (id?: string) => openSpiraWindow(id ? { id } : {}),
    close: closeSpiraWindow,
    reset: resetSpira,
    state: () => {
      const s = getSpira();
      return {
        view: s.view,
        listState: s.listState,
        list: s.list.length,
        catalogState: s.catalogState,
        catalog: s.catalog.length,
        doc: s.doc ? { id: s.doc.id, name: s.doc.graph.name, nodes: s.doc.graph.nodes.length, version: s.doc.version, dirty: s.doc.dirty, saveError: s.doc.saveError } : null,
        selected: s.selected,
        selectedStrand: s.selectedStrand,
        estimate: !!s.estimate && s.estimateSeq === s.estSeq,
        run: s.run ? { runId: s.run.runId, phase: s.run.phase, spent: s.run.spent, reserved: s.run.reserved, stage: s.run.stage, nodes: Object.fromEntries(Object.entries(s.run.nodes).map(([k, v]) => [k, v.status])) } : null,
        pane: s.pane,
        budget: s.budget,
        runs: s.runs.length,
      };
    },
    /** The open graph as it would be saved (a deep copy). */
    graph: () => (getSpira().doc ? JSON.parse(JSON.stringify(getSpira().doc!.graph)) : null),
  };
