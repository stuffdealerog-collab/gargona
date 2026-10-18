// Review notes on the frame (DESIGN §5.5, §5.14). The creator's hand is vermilion: regions (2 px
// --note-fill, --r-xs) with a tag (--on-note on --note-fill, --t-caption 550). Claude's reply hangs
// off the region as a lilac thread line ending in a reply chip. Resolved notes collapse to a grey pin.
// Note mode (N or «Заметки»): drag a box (or click for the whole frame), then the composer
// «Что не так?» — Enter sends, Shift+Enter breaks the line, Esc cancels; «Отправить Claude» (default)
// pins the note and asks Claude to fix it, «Только заметка» only pins it.
//
// Two layers: marks live inside the frame box (.preview-box .v-frame-ui: clipped to the picture,
// isolated, never over modals); the capture surface, the composer and the expanded note card live in
// the stage's float layer (same rect as the frame, may spill into the letterbox).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ReviewNote } from "../../shared/types";
import { Button, Icon, IconButton, Kbd, Segmented, useT } from "../../renderer-next";
import { getState, rpc, toast, useStore } from "../store";
import { fmtClock, timeMode } from "./time";
import { askClaudeAboutNote, claudeFailText } from "./viewer-actions";
import { vm } from "./viewer.messages";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Notes show while the playhead is this close to their time (seconds). */
const NEAR_S = 0.75;
const COMPOSER_W = 344;
const COMPOSER_H = 186;
const CARD_W = 300;
/** Tag and reply chip widths (CSS caps them at 280 / 260 px); never narrower than this. */
const MIN_LABEL_W = 72;
const CHOICE_KEY = "gargona.viewer.noteChoice";
const NO_NOTES: ReviewNote[] = [];

type Region = { x: number; y: number; w: number; h: number };
type Choice = "claude" | "note";
export interface FrameGeom {
  /** frame box inside the stage (px) */
  left: number;
  top: number;
  w: number;
  h: number;
  /** stage size (px) */
  sw: number;
  sh: number;
}

function loadChoice(): Choice {
  try {
    return localStorage.getItem(CHOICE_KEY) === "note" ? "note" : "claude";
  } catch {
    return "claude";
  }
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * A floating panel next to a frame region, kept inside the stage: below the region, else above, else
 * to the right, else to the left; when nothing fits, the place that covers the region least.
 * Coordinates are frame px (the float layer has the frame's rect).
 */
export function placeNear(g: FrameGeom, r: Region | undefined, w: number, h: number): { left: number; top: number } {
  const minX = -g.left + 8;
  const maxX = Math.max(minX, g.sw - g.left - w - 8);
  const minY = -g.top + 8;
  const maxY = Math.max(minY, g.sh - g.top - h - 8);
  if (!r) return { left: clamp(g.w / 2 - w / 2, minX, maxX), top: clamp(g.h * 0.42 - h / 2, minY, maxY) };
  const x0 = r.x * g.w;
  const y0 = r.y * g.h;
  const x1 = (r.x + r.w) * g.w;
  const y1 = (r.y + r.h) * g.h;
  const tries = [
    { left: clamp(x0, minX, maxX), top: y1 + 10, fits: (p: { top: number; left: number }) => p.top <= maxY },
    { left: clamp(x0, minX, maxX), top: y0 - h - 10, fits: (p: { top: number; left: number }) => p.top >= minY },
    { left: x1 + 10, top: clamp(y0, minY, maxY), fits: (p: { top: number; left: number }) => p.left <= maxX },
    { left: x0 - w - 10, top: clamp(y0, minY, maxY), fits: (p: { top: number; left: number }) => p.left >= minX },
  ];
  for (const t of tries) if (t.fits(t)) return { left: t.left, top: t.top };
  let best = { left: minX, top: minY };
  let least = Infinity;
  for (const t of tries) {
    const p = { left: clamp(t.left, minX, maxX), top: clamp(t.top, minY, maxY) };
    const ox = Math.max(0, Math.min(x1, p.left + w) - Math.max(x0, p.left));
    const oy = Math.max(0, Math.min(y1, p.top + h) - Math.max(y0, p.top));
    if (ox * oy < least) {
      least = ox * oy;
      best = p;
    }
  }
  return best;
}

/**
 * Where each open region note's tag and Claude's reply chip land on the frame (the frame box clips,
 * so on narrow frames — 9:16 at 220 px — everything must fit the room it actually has):
 *  · the tag hangs off the region's left edge, or its right edge when that leaves more room;
 *  · the reply chip hangs off whichever edge has more room; from a region near the bottom it rises,
 *    stacked above the tag on the tag's side;
 *  · tags win: a chip that would cover any tag (or an earlier chip, or the whole-frame stack)
 *    collapses to a compact coil button (on its side, else the other side); with no room at all
 *    the thread is left out and the tag carries a small coil (the card shows the reply).
 */
export interface NoteLayout {
  inside: boolean;
  up: boolean;
  stacked: boolean;
  tagRight: boolean;
  replyLeft: boolean;
  tagMax: number;
  replyMax: number;
  chip: "full" | "compact" | "hidden";
}
type Box = { l: number; t: number; r: number; b: number };
/** Boxes are estimates: touching (≤ 3 px) is not a collision. */
const hit = (a: Box, b: Box) => a.l < b.r - 3 && b.l < a.r - 3 && a.t < b.b - 3 && b.t < a.b - 3;
let measure: CanvasRenderingContext2D | null | undefined;
/** Caption text width (12 px, 550): cheap and close enough for collision checks. */
function textW(text: string): number {
  if (measure === undefined) measure = document.createElement("canvas").getContext("2d");
  if (!measure) return text.length * 6.6;
  measure.font = "550 12px Inter, system-ui, sans-serif";
  return measure.measureText(text).width;
}

export function layoutNotes(notes: ReviewNote[], g: FrameGeom): Map<string, NoteLayout> {
  const out = new Map<string, NoteLayout>();
  const taken: Box[] = [];
  const open = notes.filter((n) => n.status !== "resolved");
  const whole = open.filter((n) => !n.region);
  if (whole.length) {
    let w = 0;
    for (const n of whole) w = Math.max(w, 34 + textW(n.text) + (n.reply ? 48 + textW(n.reply) : 0));
    taken.push({ l: 10, t: 10, r: 10 + Math.min(w, g.w - 20), b: 10 + whole.length * 28 });
  }
  const chips: { n: ReviewNote; box: (w: number, left: boolean) => Box; full: number; left: boolean }[] = [];
  for (const n of open) {
    if (!n.region) continue;
    const x0 = n.region.x * g.w;
    const x1 = (n.region.x + n.region.w) * g.w;
    const y0 = n.region.y * g.h;
    const y1 = (n.region.y + n.region.h) * g.h;
    const inside = y0 < 30;
    const up = y1 > g.h - 56;
    const tagRight = g.w - x0 < 140 && x1 > g.w - x0;
    const stacked = up && !inside;
    const replyLeft = stacked ? !tagRight : g.w - x0 > x1;
    const tagMax = Math.max(MIN_LABEL_W, Math.floor((tagRight ? x1 : g.w - x0) - 6));
    const replyMax = Math.max(MIN_LABEL_W, Math.floor((replyLeft ? g.w - x0 : x1) - 6));
    const tw = Math.min(tagMax, 280, 34 + textW(n.text));
    const tl = tagRight ? (inside ? x1 - 6 - tw : x1 - tw) : inside ? x0 + 6 : x0;
    const tt = inside ? y0 + 6 : y0 - 24;
    taken.push({ l: tl, t: tt, r: tl + tw, b: tt + 22 });
    out.set(n.id, { inside, up, stacked, tagRight, replyLeft, tagMax, replyMax, chip: "full" });
    if (!n.reply) continue;
    const ct = stacked ? y0 - 58 : up ? y0 - 40 : y1 + 14;
    chips.push({
      n,
      left: replyLeft,
      full: Math.min(replyMax, 260, 36 + textW(n.reply)),
      box: (w, left) => (left ? { l: x0, t: ct, r: x0 + w, b: ct + 24 } : { l: x1 - w, t: ct, r: x1, b: ct + 24 }),
    });
  }
  const free = (b: Box) => !taken.some((o) => hit(o, b));
  for (const c of chips) {
    const l = out.get(c.n.id);
    if (!l) continue;
    const tries: [NoteLayout["chip"], boolean, Box][] = [
      ["full", c.left, c.box(c.full, c.left)],
      ["compact", c.left, c.box(24, c.left)],
      ["compact", !c.left, c.box(24, !c.left)],
    ];
    const ok = tries.find(([, , b]) => free(b));
    if (!ok) {
      l.chip = "hidden";
      continue;
    }
    l.chip = ok[0];
    l.replyLeft = ok[1];
    taken.push(ok[2]);
  }
  return out;
}

function NoteComposer({ draft, g, onClose }: { draft: { region?: Region; time: number }; g: FrameGeom; onClose: () => void }) {
  const tm = vm.useT();
  const t = useT();
  const fps = useStore((s) => s.project?.fps || 30);
  const mode = useStore((s) => timeMode(s.prefs));
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<Choice>(loadChoice);
  const [busy, setBusy] = useState(false);
  const w = Math.min(COMPOSER_W, g.sw - 16);
  const pos = placeNear(g, draft.region, w, COMPOSER_H);

  const pick = (c: Choice) => {
    setChoice(c);
    try {
      localStorage.setItem(CHOICE_KEY, c);
    } catch {
      /* ignore */
    }
  };
  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const n = await rpc<ReviewNote>("notes.add", { time: draft.time, region: draft.region, text: body });
    setBusy(false);
    if (!n) return; // rpc() already said why
    onClose();
    if (choice === "claude") {
      const r = await askClaudeAboutNote(n);
      if (r.ok) toast(tm("note.sent"), "claude");
      else toast(r.errorKind === "auth" ? claudeFailText(r) : tm("note.offline"), "error");
    } else toast(tm("note.pinned"));
  };

  return (
    <form
      className="note-form v-composer"
      style={{ left: pos.left, top: pos.top, width: w }}
      onPointerDown={stop}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label={tm("note.title", { t: fmtClock(draft.time, fps, mode) })}
    >
      <div className="v-composer-head">
        <span className="v-note-dot" aria-hidden="true" />
        <span className="v-composer-title">{tm("note.title", { t: fmtClock(draft.time, fps, mode) })}</span>
        <IconButton icon="close" size="s" label={t("common.cancel")} onClick={onClose} />
      </div>
      <textarea
        autoFocus
        rows={2}
        className="g-textarea v-composer-text"
        data-agent={choice === "claude" || undefined}
        value={text}
        placeholder={t("note.prompt")}
        aria-label={t("note.prompt")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void submit();
            return;
          }
          if (e.key !== "Escape") return;
          // Esc here only cancels the draft (not note mode, not Claude)
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <Segmented<Choice>
        className="v-composer-choice"
        label={tm("note.where")}
        value={choice}
        onChange={pick}
        options={[
          { value: "claude", label: t("note.send"), icon: "coil" },
          { value: "note", label: t("note.only"), icon: "notePin" },
        ]}
      />
      <div className="v-composer-foot">
        <span className="v-composer-keys" aria-hidden="true">
          <Kbd>⇧</Kbd>
          <Kbd>⏎</Kbd> {tm("note.k.line")} · <Kbd>Esc</Kbd> {tm("note.k.cancel")}
        </span>
        <Button type="submit" variant="primary" size="s" kbd="Enter" disabled={!text.trim()} loading={busy}>
          {choice === "claude" ? tm("note.submit.claude") : tm("note.submit.note")}
        </Button>
      </div>
    </form>
  );
}

/** The expanded note (click on a tag, pin or reply chip): full text, Claude's reply, actions. */
function NoteCard({ n, index, g, onClose }: { n: ReviewNote; index: number; g: FrameGeom; onClose: () => void }) {
  const tm = vm.useT();
  const fps = useStore((s) => s.project?.fps || 30);
  const mode = useStore((s) => timeMode(s.prefs));
  const ref = useRef<HTMLDivElement>(null);
  const w = Math.min(CARD_W, g.sw - 16);
  const h = 120 + (n.reply ? 64 : 0) + Math.min(4, Math.ceil(n.text.length / 38)) * 20;
  const pos = placeNear(g, n.region, w, h);
  const open = n.status === "open";

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(".v-note-card-actions button")?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (ref.current?.contains(el) || el?.closest?.(`[data-note-id="${CSS.escape(n.id)}"]`)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [n.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    await fn();
    onClose();
  };
  return (
    <div
      ref={ref}
      className="v-note-card"
      role="group"
      aria-label={tm("note.tag", { i: String(index), text: n.text })}
      data-status={n.status}
      style={{ left: pos.left, top: pos.top, width: w }}
      onPointerDown={stop}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="v-note-card-head">
        <span className="v-note-num" data-status={n.status}>
          {n.status === "open" ? index : <Icon name="check" size={12} />}
        </span>
        <span className="v-note-card-time">{n.region ? fmtClock(n.time, fps, mode) : `${fmtClock(n.time, fps, mode)} · ${tm("note.whole")}`}</span>
        <IconButton icon="close" size="s" label={tm("note.close")} onClick={onClose} />
      </div>
      <p className="v-note-card-text" data-line="">
        {n.text}
      </p>
      {n.reply && (
        <div className="v-note-card-reply" data-line="">
          <span className="v-note-card-who">
            <Icon name="coil" size={14} /> {tm("note.reply")}
          </span>
          <p>{n.reply}</p>
        </div>
      )}
      <div className="v-note-card-actions">
        {open ? (
          <Button size="s" icon="check" onClick={() => act(() => rpc("notes.resolve", { noteId: n.id }))}>
            {tm("note.resolve")}
          </Button>
        ) : (
          <Button size="s" icon="refresh" onClick={() => act(() => rpc("notes.resolve", { noteId: n.id, reopen: true }))}>
            {tm("note.reopen")}
          </Button>
        )}
        {open && (
          <Button
            size="s"
            variant="ghost"
            icon="coil"
            className="v-to-claude"
            onClick={() =>
              act(async () => {
                const r = await askClaudeAboutNote(n);
                if (r.ok) toast(tm("note.sent"), "claude");
                else toast(claudeFailText(r), "error");
              })
            }
          >
            {tm("note.toClaude")}
          </Button>
        )}
        <span className="v-spacer" />
        <IconButton icon="trash" size="s" label={tm("note.delete")} onClick={() => act(() => rpc("notes.remove", { noteId: n.id }))} />
      </div>
    </div>
  );
}

export interface NotesLayerProps {
  g: FrameGeom;
  /** .v-frame-ui inside the frame box (marks) */
  marks: HTMLElement | null;
  /** the stage's float layer over the frame (capture, composer, cards) */
  float: HTMLElement | null;
}

export function NotesLayer({ g, marks, float }: NotesLayerProps) {
  const tm = vm.useT();
  const notes = useStore((s) => s.project?.notes);
  const playhead = useStore((s) => s.playhead);
  const noteMode = useStore((s) => s.noteMode);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draft, setDraft] = useState<{ region?: Region; time: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // A note picked on the Board («gargona:note-focus», after its seek) flashes its region for 1,6 s.
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    let timer = 0;
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ noteId?: string }>).detail?.noteId;
      if (!id) return;
      window.clearTimeout(timer);
      setFocusId(id);
      timer = window.setTimeout(() => setFocusId(null), 1600);
    };
    window.addEventListener("gargona:note-focus", on);
    return () => {
      window.removeEventListener("gargona:note-focus", on);
      window.clearTimeout(timer);
    };
  }, []);
  const tagRefs = useRef(new Map<string, HTMLElement>());
  const dragRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const all = notes || NO_NOTES;
  const order = useMemo(() => new Map([...all].sort((a, b) => a.time - b.time).map((n, i) => [n.id, i + 1])), [all]);
  const near = all.filter((n) => Math.abs(n.time - playhead) < NEAR_S);
  const layout = layoutNotes(
    [...near].sort((a, b) => (order.get(a.id) || 0) - (order.get(b.id) || 0)),
    g,
  );
  const openNote = openId ? all.find((n) => n.id === openId) : undefined;

  // leaving note mode drops an unsent draft
  useEffect(() => {
    if (!noteMode) {
      setDraft(null);
      setDrag(null);
      dragRef.current = null;
    }
  }, [noteMode]);
  // a note that left the playhead's neighbourhood or was deleted closes its card
  useEffect(() => {
    if (openId && !near.some((n) => n.id === openId)) setOpenId(null);
  }, [openId, near.map((n) => n.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeCard = () => {
    const el = openId ? tagRefs.current.get(openId) : null;
    setOpenId(null);
    el?.focus({ preventScroll: true });
  };

  const pos = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
  };
  const rectStyle = (r: Region): CSSProperties => ({ left: r.x * g.w, top: r.y * g.h, width: r.w * g.w, height: r.h * g.h });
  const tagRef = (id: string) => (el: HTMLElement | null) => {
    if (el) tagRefs.current.set(id, el);
    else tagRefs.current.delete(id);
  };

  const regionNotes: ReactNode[] = [];
  const stack: ReactNode[] = [];
  for (const n of near) {
    const i = order.get(n.id) || 0;
    const expanded = openId === n.id;
    if (n.status === "resolved") {
      const pin = (
        <button
          key={n.id}
          ref={tagRef(n.id)}
          type="button"
          className="v-note-pin"
          data-note-id={n.id}
          data-status="resolved"
          data-focused={focusId === n.id || undefined}
          aria-label={tm("note.resolvedTag", { text: n.text })}
          aria-expanded={expanded}
          title={n.text}
          style={n.region ? { left: n.region.x * g.w, top: n.region.y * g.h } : undefined}
          onPointerDown={stop}
          onClick={() => setOpenId(expanded ? null : n.id)}
        >
          <Icon name="check" size={12} />
        </button>
      );
      if (n.region) regionNotes.push(pin);
      else stack.push(pin);
      continue;
    }
    const L = layout.get(n.id);
    const replyInTag = !!n.reply && L?.chip === "hidden";
    const tag = (
      <button
        ref={tagRef(n.id)}
        type="button"
        className="v-note-tag"
        aria-label={replyInTag ? `${tm("note.tag", { i: String(i), text: n.text })} · ${tm("note.reply")}` : tm("note.tag", { i: String(i), text: n.text })}
        aria-expanded={expanded}
        onPointerDown={stop}
        onClick={() => setOpenId(expanded ? null : n.id)}
      >
        {n.author === "claude" ? <Icon name="coil" size={12} className="v-tag-claude" /> : <b>{i}</b>}
        <span>{n.text}</span>
        {replyInTag && <Icon name="coil" size={12} className="v-tag-replied" />}
      </button>
    );
    const reply = n.reply && L?.chip !== "hidden" ? (
      <span className="v-note-thread" data-up={L?.up || undefined} data-stacked={L?.stacked || undefined} data-left={L?.replyLeft || undefined}>
        <i className="v-thread-line" aria-hidden="true" />
        <button
          type="button"
          className="v-reply"
          data-compact={L?.chip === "compact" || undefined}
          aria-label={`${tm("note.reply")}: ${n.reply}`}
          title={L?.chip === "compact" ? n.reply : undefined}
          onPointerDown={stop}
          onClick={() => setOpenId(expanded ? null : n.id)}
        >
          <Icon name="coil" size={12} />
          <span>{n.reply}</span>
        </button>
      </span>
    ) : null;
    if (n.region) {
      regionNotes.push(
        <div
          key={n.id}
          className="note-box v-note"
          data-note-id={n.id}
          data-author={n.author}
          data-presence-ring=""
          data-tag-in={L?.inside || undefined}
          data-tag-right={L?.tagRight || undefined}
          data-open={expanded || undefined}
          data-focused={focusId === n.id || undefined}
          style={{ ...rectStyle(n.region), "--tag-max": `${L?.tagMax ?? 280}px`, "--reply-max": `${L?.replyMax ?? 260}px` } as CSSProperties}
        >
          {tag}
          {reply}
        </div>,
      );
    } else {
      stack.push(
        <div key={n.id} className="v-note-whole" data-note-id={n.id} data-author={n.author} data-presence-ring="" data-focused={focusId === n.id || undefined}>
          {tag}
          {reply}
        </div>,
      );
    }
  }

  const marksUi = (
    <>
      {regionNotes}
      {stack.length > 0 && <div className="v-note-stack">{stack}</div>}
    </>
  );

  const floatUi = (
    <>
      {noteMode && (
        <div
          className="note-capture v-capture"
          onPointerDown={(e) => {
            if (draft || e.button !== 0) return;
            try {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            } catch {
              /* synthetic pointer (automation): no capture needed */
            }
            const p = pos(e);
            dragRef.current = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
            setDrag(dragRef.current);
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            const p = pos(e);
            dragRef.current = { ...d, x1: p.x, y1: p.y };
            setDrag(dragRef.current);
          }}
          onPointerUp={(e) => {
            const d = dragRef.current;
            if (!d) return;
            const p = pos(e);
            const x1 = p.x;
            const y1 = p.y;
            dragRef.current = null;
            const w = Math.abs(x1 - d.x0);
            const h = Math.abs(y1 - d.y0);
            const region = w > 0.01 && h > 0.01 ? { x: Math.min(d.x0, x1), y: Math.min(d.y0, y1), w, h } : undefined;
            setDraft({ region, time: getState().playhead });
            setDrag(null);
          }}
        >
          {drag && <div className="v-note-draw" style={rectStyle({ x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) })} />}
          {draft?.region && <div className="v-note-draw" data-fixed="" style={rectStyle(draft.region)} />}
          {!drag && !draft && (
            <div className="v-note-hint" title={tm("note.hint")}>
              <Icon name="notePin" size={14} />
              <span className="v-note-hint-t">{tm("note.hint")}</span>
            </div>
          )}
        </div>
      )}
      {draft && <NoteComposer key={`${draft.time}`} draft={draft} g={g} onClose={() => setDraft(null)} />}
      {openNote && <NoteCard key={openNote.id} n={openNote} index={order.get(openNote.id) || 0} g={g} onClose={closeCard} />}
    </>
  );

  return (
    <>
      {marks && createPortal(marksUi, marks)}
      {float && createPortal(floatUi, float)}
    </>
  );
}

/** «Заметки (N)» in the head row: toggles note mode, shows the open count in vermilion. */
export function useOpenNotes(): number {
  return useStore((s) => (s.project?.notes || []).filter((n) => n.status === "open").length);
}

