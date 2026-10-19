// The Spira window (sprint 5a): a full overlay over the workspace — the project stays mounted under it
// (Root makes it inert), Esc closes, the editor's keys never fire through it. Two views:
//   - the list (spira.list): «Новая спира», open; the empty text of note 19 §5 word for word; the
//     first-meeting line explains the word once per profile;
//   - the editor: «Спира · N узлов · M стадий», the name, save (spira.save; a newer file answers with a
//     reload prompt in words), the palette, the canvas with the estimate and the run under it, and on the
//     right the inspector or the run journal. Ctrl+Z / Ctrl+Shift+Z undo and redo the canvas (Т0).
// No motion of its own (note 27 Х1–Х4): opening is the person's hand (Т0), so the window is there at once;
// nothing moves at rest. The only motion is М14 on the canvas during a run; any input cuts it.
import { memo, useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { Button, IconButton, Segmented, TextField, useLang } from "../../renderer-next";
import { closeSpiraWindow, flag, setFlag } from "../shell/nav";
import { keyOf } from "../keys";
import { ddmm } from "./catalog";
import { stageCount } from "./graph";
import { SpiraCanvas } from "./SpiraCanvas";
import { SpiraInspector } from "./SpiraInspector";
import { SpiraJournal } from "./SpiraJournal";
import { SpiraPalette } from "./SpiraPalette";
import { SpiraRunBar } from "./SpiraRunBar";
import { createSpira, keepMine, loadCatalog, loadList, openSpira, redo, reloadDoc, renameDoc, saveDoc, setPane, showList, undo, useSpira } from "./spira-store";
import { sm } from "./spira.messages";
import { finishTightening } from "./tighten";
import "./spira.css";

/** The first-meeting line was shown on this profile (note 19 §1: one line, then never again). */
export const MET_FLAG = "gargona.spira.met";

function OpenError() {
  const t = sm.useT();
  const err = useSpira((s) => s.openError);
  if (!err) return null;
  return (
    <p className="sp-alert" role="alert" data-spira-open-error="">
      {err === "create" ? t("create.failed") : t("open.failed")}
    </p>
  );
}

function ListView({ first }: { first: boolean }) {
  const t = sm.useT();
  const list = useSpira((s) => s.list);
  const st = useSpira((s) => s.listState);
  const opening = useSpira((s) => s.opening);
  const ready = st === "ready";
  // the line has reached the screen: it never shows on this profile again (a window opened straight into
  // a Спира does not count, the person has not seen it yet)
  useEffect(() => {
    if (first) setFlag(MET_FLAG, "1");
  }, [first]);
  return (
    <>
      <header className="sp-bar">
        <h1 className="sp-title" data-spira-title="">
          {ready && list.length ? t("list.count", { n: list.length }) : t("list.title")}
        </h1>
        <span className="sp-flex" />
        <Button variant="primary" size="s" icon="plus" disabled={!!opening || st === "unavailable"} data-spira-new="" onClick={() => void createSpira(t("new.name"))}>
          {t("list.new")}
        </Button>
        <IconButton icon="close" label={t("close")} kbd="Esc" onClick={closeSpiraWindow} />
      </header>
      <div className="sp-list" data-spira-list="">
        {first && (
          <p className="sp-first" data-spira-first="">
            {t("list.first")}
          </p>
        )}
        <OpenError />
        {(st === "loading" || st === "idle") && <p className="sp-quiet">{t("list.loading")}</p>}
        {st === "unavailable" && (
          <p className="sp-quiet" role="status" data-spira-unavailable="">
            {t("list.unavailable")}
          </p>
        )}
        {st === "failed" && (
          <div className="sp-alert" role="alert">
            <p>{t("list.error")}</p>
            <Button size="s" onClick={() => void loadList()}>
              {t("list.retry")}
            </Button>
          </div>
        )}
        {ready && !list.length && (
          <p className="sp-empty" data-spira-empty="">
            {t("list.empty")}
          </p>
        )}
        {ready && list.length > 0 && (
          <ul className="sp-items">
            {list.map((s) => {
              const date = ddmm(s.updatedAt);
              const meta = [typeof s.knots === "number" ? t("head.knots", { n: s.knots }) : "", date ? t("list.changed", { date }) : ""].filter(Boolean).join(" · ");
              return (
                <li key={s.id} className="sp-item" data-spira-item="">
                  <button type="button" className="sp-item-main" disabled={!!opening} onClick={() => void openSpira(s.id)}>
                    <span className="sp-item-name">{s.name || t("untitled")}</span>
                    {meta && <span className="sp-item-meta">{meta}</span>}
                  </button>
                  <Button size="s" disabled={!!opening} data-spira-open="" onClick={() => void openSpira(s.id)}>
                    {t("list.open")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

function SaveState() {
  const t = sm.useT();
  const doc = useSpira((s) => s.doc);
  if (!doc) return null;
  const text = doc.saving ? t("save.saving") : doc.saveError === "failed" ? t("save.failed") : doc.dirty ? t("save.dirty") : t("save.saved");
  return (
    <span className="sp-save" role="status" data-spira-save={doc.saving ? "saving" : doc.saveError || (doc.dirty ? "dirty" : "saved")}>
      {text}
    </span>
  );
}

/** The right column: the selected Узел or the run journal. */
function RightPane() {
  const t = sm.useT();
  const pane = useSpira((s) => s.pane);
  return (
    <div className="sp-right">
      <div className="sp-right-tabs">
        <Segmented<"node" | "journal">
          size="s"
          label={t("pane.view")}
          value={pane}
          onChange={setPane}
          options={[
            { value: "node", label: t("pane.node") },
            { value: "journal", label: t("pane.journal") },
          ]}
        />
      </div>
      {pane === "journal" ? <SpiraJournal /> : <SpiraInspector />}
    </div>
  );
}

// the panes subscribe to what they show themselves: a drag on the canvas never re-renders the palette
const Palette = memo(SpiraPalette);
const Right = memo(RightPane);
const RunBar = memo(SpiraRunBar);
const Canvas = memo(SpiraCanvas);

function EditView() {
  const has = useSpira((s) => !!s.doc);
  if (!has) return null;
  return (
    <>
      <EditHeader />
      <Conflict />
      <div className="sp-editor">
        <Palette />
        <div className="sp-center">
          <Canvas />
          <RunBar />
        </div>
        <Right />
      </div>
    </>
  );
}

function Conflict() {
  const t = sm.useT();
  const conflict = useSpira((s) => s.doc?.saveError === "conflict");
  if (!conflict) return null;
  return (
    <div className="sp-alert sp-conflict" role="alert" data-spira-conflict="">
      <p>{t("save.conflict")}</p>
      <Button size="s" variant="primary" data-spira-reload="" onClick={() => void reloadDoc()}>
        {t("save.reload")}
      </Button>
      <Button size="s" variant="ghost" onClick={keepMine}>
        {t("save.keep")}
      </Button>
    </div>
  );
}

function EditHeader() {
  const t = sm.useT();
  const doc = useSpira((s) => s.doc);
  if (!doc) return null;
  const knots = doc.graph.nodes.length;
  const stages = stageCount(doc.graph);
  return (
    <>
      <header className="sp-bar">
        <Button variant="ghost" size="s" icon="chevronLeft" data-spira-back="" onClick={showList}>
          {t("list.title")}
        </Button>
        <h1 className="sp-title" data-spira-title="">
          {`${t("head.spira")} · ${t("head.knots", { n: knots })} · ${t("head.stages", { n: stages })}`}
        </h1>
        <div className="sp-name">
          <TextField size="s" value={doc.graph.name} placeholder={t("untitled")} aria-label={t("name.label")} maxLength={120} data-spira-name="" onChange={(e) => renameDoc(e.target.value.replace(/[\r\n\t]/g, " "))} />
        </div>
        <span className="sp-flex" />
        <SaveState />
        <Button size="s" kbd="Ctrl+S" disabled={doc.saving} data-spira-save-btn="" onClick={() => void saveDoc()}>
          {t("save")}
        </Button>
        <IconButton icon="close" label={t("close")} kbd="Esc" onClick={closeSpiraWindow} />
      </header>
    </>
  );
}

/** Mounted by Root while the window is open (nav.ts openSpiraWindow); `open`: a Спира to open at once. */
export function SpiraWindow({ open }: { open?: string }) {
  const t = sm.useT();
  const lang = useLang();
  const view = useSpira((s) => s.view);
  const root = useRef<HTMLDivElement | null>(null);
  // shown once per profile (the list writes the flag when the line is on the screen); it stays for this window
  const [first] = useState(() => flag(MET_FLAG) !== "1");
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    if (open) void openSpira(open);
    else showList();
    return () => {
      // back to what opened the window (the workspace is no longer inert by now)
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // the catalogue's words are the engine's, in the UI language: ask again when it changes
  useEffect(() => void loadCatalog(), [lang]);
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    // the editor under the window never hears a key pressed here (its Space, Delete, Ctrl+K, Ctrl+Z…)
    e.stopPropagation();
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const key = keyOf(e.nativeEvent);
    // a text field keeps its own undo
    const typing = !!(e.target as HTMLElement).closest?.("input, textarea, [contenteditable]");
    if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) {
      e.preventDefault();
      closeSpiraWindow();
    } else if (mod && !e.shiftKey && key === "s") {
      e.preventDefault();
      void saveDoc();
    } else if (mod && !e.shiftKey && key === "k" && view === "edit") {
      // note 15 §16.5: the palette by words (Ctrl+K) — focus goes to its search, the words in it selected
      e.preventDefault();
      const box = root.current?.querySelector<HTMLElement>("[data-spira-search]");
      const input = box?.matches("input") ? (box as HTMLInputElement) : box?.querySelector<HTMLInputElement>("input");
      input?.focus({ preventScroll: true });
      input?.select();
    } else if (mod && !typing && view === "edit" && ((key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (mod && !typing && view === "edit" && key === "z" && !e.shiftKey) {
      e.preventDefault();
      undo();
    }
  };
  return (
    <div
      ref={root}
      className="sp-window"
      role="dialog"
      aria-modal="true"
      aria-label={t("window")}
      tabIndex={-1}
      data-spira-window=""
      data-view={view}
      data-layer="modal"
      onKeyDown={onKeyDown}
      // any input cuts the Пряди's motion at once (note 27 Х4)
      onPointerDownCapture={finishTightening}
      onKeyDownCapture={finishTightening}
      onWheelCapture={finishTightening}
    >
      {view === "edit" ? <EditView /> : <ListView first={first} />}
    </div>
  );
}
