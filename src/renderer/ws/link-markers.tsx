// Link markers (note 22 §3.1, §4.2–4.4): someone's YouTube video on the timeline's «Links» lane — a
// note for the edit, not a clip (no frames, no sound, never exported). Here: the lane, the card with
// the official YouTube player beside it, the plate the viewer shows while the playhead is inside a
// marker, the export window when markers are on the timeline, the rights line at the first import and
// the one-time «What changed» after an older build.
//
// The player is a separate WebContentsView of the main process (ytOpen in src/main/index.ts): this
// card only reserves its slot, reports where it is and whether it is seen, and never starts, pauses,
// mutes or seeks it — the creator clicks play inside the player. The slot underneath always shows
// «YouTube player hidden in captures», so a window capture never holds YouTube's frames (§4.4).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Project, Reference } from "../../shared/types";
import { Button, Dialog, Icon, IconButton, Segmented, TextField, cx, toast as gToast, useLang } from "../../renderer-next";
import { draftToBrain, getState, rpc, setPlaying, toast, useStore } from "../store";
import { lm } from "./link-markers.messages";
import { YouTubeIcon, YouTubeLink } from "./youtube-brand";
import { isYouTubeVideoUrl } from "./youtube-url";
import "./link-markers.css";

export type LinkLayout = "full" | "pip" | "crop916";

/** What the engine keeps for a marker (research.ts LinkMarker) plus the reference it lives in. */
export interface LinkMarkerView {
  id: string;
  refId: string;
  videoId: string;
  url: string;
  in: number;
  out: number;
  timelineStart: number;
  caption: string;
  layout: LinkLayout;
  isShort: boolean;
  notes: { t: number; text: string }[];
  meta: { title: string | null; channel: string | null; license: string | null; duration: number | null; fetchedAt?: number } | null;
}

/** YouTube's metadata is never shown past 30 days (III.E.4.b); the engine refreshes or drops it. */
const META_TTL = 30 * 86400_000;

export function linkMarkersOf(p: Project | null | undefined): LinkMarkerView[] {
  const refs = (p?.references || []) as (Reference & { linkMarker?: any })[];
  const now = Date.now();
  return refs
    .filter((r) => r.role === "link-marker" && r.linkMarker && typeof r.linkMarker.videoId === "string")
    .map((r) => {
      const m = r.linkMarker as LinkMarkerView;
      const fresh = !!m.meta && typeof m.meta.fetchedAt === "number" && now - m.meta.fetchedAt <= META_TTL;
      return { ...m, meta: fresh ? m.meta : null, refId: r.id };
    })
    .sort((a, b) => a.timelineStart - b.timelineStart);
}

const titleOf = (m: LinkMarkerView) => m.meta?.title || m.caption || `YouTube ${m.videoId}`;

export { isYouTubeVideoUrl };

/**
 * A link marker from a link the creator pasted or copied (§3.1 p. 1): at the playhead, its card open.
 * The engine reads the in point from the link's t= and never downloads anything. No toast: the card is
 * the answer, and a toast over the card would keep the player from opening (nothing of ours over it).
 */
export async function addLinkMarkerFromUrl(url: string): Promise<boolean> {
  const m = await rpc<{ id: string }>("research.linkMarkerAdd", { url: url.trim(), timelineStart: getState().playhead, origin: "user_pasted" });
  if (!m?.id) return false;
  openLinkMarker(m.id);
  return true;
}

/** 75 → "1:15", 3723.4 → "1:02:03" (whole seconds; the player's own start parameter is whole too). */
export function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** "1:20", "80", "1:02:03", "80.5" → seconds; null when it is not a time. */
export function parseMmss(v: string): number | null {
  const s = v.trim().replace(",", ".");
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

// ───────────────────────────── which marker's card is open ─────────────────────────────

let openId: string | null = null;
const subs = new Set<() => void>();
export function openLinkMarker(id: string | null) {
  openId = id;
  for (const f of subs) f();
}
function useOpenId() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => openId,
  );
}

// ───────────────────────────── the Links lane ─────────────────────────────

/** Height of the Links lane (px); 0 when the project has no link markers (no lane at all). */
export const LINKS_LANE_H = 30;
/** Narrowest marker on the lane (px): YouTube's link (24 px icon + clear space) and a clickable chip. */
const LINK_ITEM_MIN_W = 64;

export function LinksLane({ project, pps }: { project: Project; pps: number }) {
  const t = lm.useT();
  const markers = useMemo(() => linkMarkersOf(project), [project]);
  const open = useOpenId();
  if (!markers.length) return null;
  return (
    <div className="tl-track tl-links" data-kind="links" style={{ height: LINKS_LANE_H }}>
      <div className="tl-trackhead" data-kind="links" title={t("lane.tip")}>
        <i className="tl-trackhead-stripe" aria-hidden="true" />
        <Icon name="link" size={14} className="tl-trackhead-glyph" />
        <span className="tl-trackhead-name">{t("lane")}</span>
      </div>
      <div className="tl-lane tl-links-lane" role="list" aria-label={t("lane")}>
        {markers.map((m) => (
          // The list item is the positioned wrapper. YouTube's icon is its own link to the video's page,
          // beside the chip and never inside the button that opens Gargona's card (branding: the icon
          // only ever opens YouTube); the button keeps its role for screen readers.
          <div key={m.id} role="listitem" className="tl-link-item" style={{ left: m.timelineStart * pps, width: Math.max(LINK_ITEM_MIN_W, (m.out - m.in) * pps) }}>
            <YouTubeLink className="tl-link-yt" videoId={m.videoId} isShort={m.isShort} width={24} label={t("card.ytLink", { title: titleOf(m) })} />
            <button
              type="button"
              className="tl-link"
              data-link-marker={m.id}
              data-open={open === m.id || undefined}
              aria-label={t("chip.label", { title: titleOf(m), in: mmss(m.in), out: mmss(m.out) })}
              onClick={() => openLinkMarker(open === m.id ? null : m.id)}
            >
              <span className="tl-link-title">{titleOf(m)}</span>
              <span className="tl-link-tc g-num">
                {mmss(m.in)}–{mmss(m.out)}
              </span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── the viewer plate (§3.1 p. 6) ─────────────────────────────

export function LinkMarkerPlate() {
  const t = lm.useT();
  const project = useStore((s) => s.project);
  const playhead = useStore((s) => s.playhead);
  const markers = useMemo(() => linkMarkersOf(project), [project]);
  const hit = markers.find((m) => playhead >= m.timelineStart && playhead < m.timelineStart + (m.out - m.in));
  if (!hit) return null;
  return (
    <div className="v-link-plate" data-link-plate={hit.id} aria-live="polite">
      <Icon name="link" size={14} />
      <span>{t("plate", { len: mmss(hit.out - hit.in) })}</span>
    </div>
  );
}

// ───────────────────────────── the card and the player ─────────────────────────────

type PlayerState = { open: boolean; playing: boolean; error?: string; reason?: string };

const ytApi = () => window.gargona?.ytPlayer;

/**
 * Something of ours would sit under the player: a modal dialog anywhere, or a menu, popover or toast
 * over the slot. The player is a separate surface on top of the page, so it closes instead of hiding them.
 */
function coveredByUi(slot: DOMRect): boolean {
  if (document.querySelector('[role="dialog"][aria-modal="true"], .modal-backdrop, .strip-backdrop')) return true;
  for (const el of document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"].g-select-list, .create-pop, .activity-pop, [role="tooltip"], .g-toast')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && r.left < slot.right && r.right > slot.left && r.top < slot.bottom && r.bottom > slot.top) return true;
  }
  return false;
}

function TimeField({ label, value, onCommit, id }: { label: string; value: number; onCommit: (v: number) => void; id: string }) {
  const [text, setText] = useState(mmss(value));
  useEffect(() => setText(mmss(value)), [value]);
  const commit = () => {
    const v = parseMmss(text);
    if (v === null || Math.abs(v - value) < 0.01) return setText(mmss(value));
    onCommit(v);
  };
  return (
    <label className="lm-time" htmlFor={id}>
      <span>{label}</span>
      <TextField id={id} size="s" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </label>
  );
}

export function LinkMarkerCard() {
  const t = lm.useT();
  const lang = useLang();
  const id = useOpenId();
  const project = useStore((s) => s.project);
  const stage = useStore((s) => s.stageMode);
  const marker = useMemo(() => linkMarkersOf(project).find((m) => m.id === id) || null, [project, id]);
  const slot = useRef<HTMLDivElement | null>(null);
  const [player, setPlayer] = useState<PlayerState>({ open: false, playing: false });
  const [policy, setPolicy] = useState<{ enabled: boolean } | null>(null);
  const [note, setNote] = useState("");
  const wanted = useRef(true);

  // The marker was removed (undo, another client): close the card.
  useEffect(() => {
    if (id && project && !marker) openLinkMarker(null);
  }, [id, project, marker]);
  useEffect(() => {
    setPolicy(null);
    if (!id) return;
    let live = true;
    void rpc<{ enabled: boolean }>("research.youtubePolicy", undefined, { silent: true }).then((p) => live && setPolicy(p || { enabled: true }));
    return () => {
      live = false;
    };
  }, [id]);
  // The page is hidden (the window minimised, another app full-screen over it): the player closes
  // (the main process also closes it on the window's minimize and hide).
  useEffect(() => {
    const onVis = () => document.visibilityState === "hidden" && void ytApi()?.close();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Player pushes: playing pauses the timeline (no live mix of YouTube's sound with our tracks).
  useEffect(() => {
    const off = window.gargona?.on?.("ytplayer", (s: PlayerState) => {
      setPlayer((p) => ({ ...p, ...s, error: s.error ?? (s.open ? undefined : p.error) }));
      if (s.playing && getState().playing) setPlaying(false);
    });
    return () => off?.();
  }, []);
  // The timeline starts while the player plays: the player is cued again (stops), never mixed.
  const playing = useStore((s) => s.playing);
  useEffect(() => {
    if (playing && player.playing && marker) void ytApi()?.cue(marker.in);
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  const boundsOf = () => {
    const el = slot.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  /** At least half of the slot is on screen, no dialog over it, not in stage mode. */
  const seen = useCallback(() => {
    const el = slot.current;
    if (!el || stage) return false;
    const r = el.getBoundingClientRect();
    if (coveredByUi(r)) return false;
    const w = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
    return r.width > 0 && r.height > 0 && (w * h) / (r.width * r.height) >= 0.5;
  }, [stage]);

  const showPlayer = useCallback(async () => {
    const api = ytApi();
    const b = boundsOf();
    if (!api || !marker || !b || !seen()) return;
    wanted.current = true;
    const r = await api.open({ videoId: marker.videoId, start: marker.in, end: marker.out, bounds: b });
    if (!r?.ok) setPlayer({ open: false, playing: false, error: r?.error || "failed" });
  }, [marker?.videoId, marker?.in, marker?.out, seen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open the player with the card (cued at the in point, never started); close it with the card.
  const videoKey = marker ? `${marker.id}:${marker.videoId}` : "";
  useEffect(() => {
    // Wait for the policy: opening before it arrives would load the embed twice (null → enabled).
    if (!videoKey || !policy?.enabled) return;
    setPlayer({ open: false, playing: false });
    const raf = requestAnimationFrame(() => void showPlayer());
    return () => {
      cancelAnimationFrame(raf);
      void ytApi()?.close();
    };
  }, [videoKey, policy?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the view on the slot; hidden, half off-screen or under a dialog → the main process closes it.
  useLayoutEffect(() => {
    if (!player.open) return;
    let raf = 0;
    const report = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const visible = seen();
        void ytApi()?.bounds({ bounds: visible ? boundsOf() : null, visible });
      });
    };
    const ro = new ResizeObserver(report);
    if (slot.current) ro.observe(slot.current);
    const mo = new MutationObserver(report);
    mo.observe(document.body, { childList: true, subtree: false, attributes: false });
    window.addEventListener("resize", report);
    document.addEventListener("scroll", report, true);
    const iv = window.setInterval(report, 1000);
    report();
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", report);
      document.removeEventListener("scroll", report, true);
      window.clearInterval(iv);
      cancelAnimationFrame(raf);
    };
  }, [player.open, seen]);

  if (!marker) return null;
  const upd = (patch: Record<string, unknown>) => void rpc("research.linkMarkerUpdate", { markerId: marker.id, ...patch });
  const title = titleOf(marker);
  const letter = () => {
    const text = t("letter", { title: marker.meta?.title || marker.caption || marker.url, link: marker.url, in: mmss(marker.in), out: mmss(marker.out) });
    void navigator.clipboard?.writeText(text).then(
      () => toast(t("letter.copied"), "info"),
      () => toast(text, "info"),
    );
  };
  const addFile = async () => {
    const paths: string[] = (await window.gargona?.dialog?.openMedia?.()) || [];
    if (!paths.length) return;
    const added = await rpc<any[]>("media.import", { paths });
    const m = Array.isArray(added) ? added[0] : null;
    if (m?.id) await rpc("timeline.addClip", { mediaId: m.id, start: marker.timelineStart, duration: Math.max(0.5, marker.out - marker.in) });
    toast(t("added.toast"), "info");
  };
  const off = policy?.enabled === false;
  const failed = !!player.error && !player.open;
  return (
    <aside className="lm-card" role="region" aria-label={t("card.region")} data-link-card={marker.id} lang={lang}>
      <header className="lm-head">
        {/* YouTube's attribution (III.F.2.a): the official icon, a link to the video's page. */}
        <YouTubeLink className="lm-yt" videoId={marker.videoId} isShort={marker.isShort} width={32} label={t("card.ytLink", { title })} />
        <div className="lm-titles">
          <span className="lm-kicker g-num">{t("card.kicker", { in: mmss(marker.in), out: mmss(marker.out) })}</span>
          <b className="lm-title" title={title}>
            {title}
          </b>
          {marker.meta?.channel && <span className="lm-channel">{marker.meta.channel}</span>}
        </div>
        <IconButton size="s" icon="trash" label={t("card.remove")} onClick={() => void rpc("research.linkMarkerRemove", { markerId: marker.id })} />
        <IconButton size="s" icon="close" label={t("card.close")} onClick={() => openLinkMarker(null)} />
      </header>
      <p className="lm-body">{t("card.body")}</p>
      {marker.meta?.license === "creativeCommon" && <p className="lm-note">{t("card.cc")}</p>}
      {marker.isShort && <p className="lm-note">{t("card.shorts")}</p>}
      {!marker.meta && <p className="lm-note lm-quiet">{t("card.noMeta")}</p>}
      <div className={cx("lm-player", marker.isShort && "lm-player-tall")} ref={slot} data-yt-slot="" data-open={player.open || undefined} aria-label={t("player.region")}>
        {/* Under the player (a separate surface): what any window capture sees in its place. */}
        <div className="lm-player-plate">
          <YouTubeIcon width={32} />
          <span>{off ? t("player.off") : failed ? t("player.failed") : t("player.hidden")}</span>
          {!off && !player.open && (
            <Button size="s" variant="secondary" onClick={() => void showPlayer()}>
              {t("player.show")}
            </Button>
          )}
        </div>
      </div>
      <p className="lm-hint">{t("player.hint")}</p>
      <div className="lm-row">
        <Button size="s" icon="skipStart" disabled={!player.open} onClick={() => void ytApi()?.cue(marker.in)}>
          {t("player.toIn")}
        </Button>
        <TimeField id={`lm-in-${marker.id}`} label={t("field.in")} value={marker.in} onCommit={(v) => upd({ in: v })} />
        <TimeField id={`lm-out-${marker.id}`} label={t("field.out")} value={marker.out} onCommit={(v) => upd({ out: v })} />
        <TimeField id={`lm-at-${marker.id}`} label={t("field.at")} value={marker.timelineStart} onCommit={(v) => upd({ timelineStart: v })} />
      </div>
      <label className="lm-field" htmlFor={`lm-cap-${marker.id}`}>
        <span>{t("field.caption")}</span>
        <TextField
          id={`lm-cap-${marker.id}`}
          size="s"
          defaultValue={marker.caption}
          key={`${marker.id}:${marker.caption}`}
          placeholder={t("field.caption.ph")}
          onBlur={(e) => e.target.value.trim() !== marker.caption && upd({ caption: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </label>
      <div className="lm-field">
        <span>{t("field.layout")}</span>
        <Segmented<LinkLayout>
          size="s"
          label={t("field.layout")}
          value={marker.layout}
          onChange={(v) => upd({ layout: v })}
          options={[
            { value: "full", label: t("layout.full") },
            { value: "pip", label: t("layout.pip") },
            { value: "crop916", label: t("layout.crop916") },
          ]}
        />
      </div>
      <div className="lm-notes">
        <span className="lm-notes-t">{t("notes.title")}</span>
        {marker.notes.map((n, i) => (
          <p key={i} className="lm-notes-row">
            <span className="g-num">{mmss(n.t)}</span> {n.text}
          </p>
        ))}
        <div className="lm-row">
          <TextField size="s" value={note} placeholder={t("note.ph")} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && note.trim() && (upd({ note, noteAt: marker.in }), setNote(""))} />
          <Button size="s" disabled={!note.trim()} onClick={() => (upd({ note, noteAt: marker.in }), setNote(""))}>
            {t("note.add")}
          </Button>
        </div>
      </div>
      <footer className="lm-actions">
        <Button size="s" variant="primary" icon="filePlus" onClick={() => void addFile()}>
          {t("act.addFile")}
        </Button>
        <Button size="s" icon="send" onClick={letter}>
          {t("act.ask")}
        </Button>
        <Button size="s" icon="nest" onClick={() => draftToBrain(t("replace.prompt", { link: marker.url, in: mmss(marker.in), out: mmss(marker.out) }))}>
          {t("act.replace")}
        </Button>
        <Button size="s" variant="ghost" icon="external" onClick={() => window.open(marker.url, "_blank")}>
          {t("act.open")}
        </Button>
      </footer>
    </aside>
  );
}

// ───────────────────────────── export with markers (§3.6) ─────────────────────────────

/** The export window's question when link markers are on the timeline (they are never rendered). */
export function LinkExportGate({ count, onCancel, onExport }: { count: number; onCancel: () => void; onExport: () => void }) {
  const t = lm.useT();
  return (
    <div className="lm-gate" data-link-export-gate="">
      <h3>{t("export.title")}</h3>
      <p>{t("export.body", { n: count })}</p>
      <div className="lm-gate-foot">
        <Button onClick={onCancel}>{t("export.cancel")}</Button>
        <Button variant="primary" data-link-export-go="" onClick={onExport}>
          {t("export.without")}
        </Button>
      </div>
    </div>
  );
}

// ───────────────────────────── the rights line and «What changed» ─────────────────────────────

const RIGHTS_FLAG = "gargona.rightsNotice";

/** Mounted once in the workspace: the card and the first-import rights line. */
export function LinkMarkersHost() {
  const t = lm.useT();
  const activity = useStore((s) => s.activity);
  const [more, setMore] = useState(false);
  const seenAt = useRef(Date.now());

  // A YouTube link pasted outside a text field (Ctrl+V on the timeline or the viewer) becomes a link
  // marker. Copied clips keep Ctrl+V for themselves (the timeline handles that key first).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target;
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const text = e.clipboardData?.getData("text/plain") || "";
      if (!isYouTubeVideoUrl(text)) return;
      e.preventDefault();
      void addLinkMarkerFromUrl(text);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // The first import on this computer gets one line (§3.13), as a toast in the usual place (it never
  // covers the viewer); «Подробнее» opens the whole notice.
  useEffect(() => {
    const e = activity[activity.length - 1];
    if (!e || !e.ok || e.at < seenAt.current || !/^media\.import(Url)?$/.test(e.method)) return;
    let shown = false;
    try {
      shown = localStorage.getItem(RIGHTS_FLAG) === "1";
      localStorage.setItem(RIGHTS_FLAG, "1");
    } catch {
      /* private storage: shown this session */
    }
    if (!shown) gToast({ text: t("rights.line"), tone: "info", icon: "info", duration: 12_000, action: { label: t("rights.more"), onClick: () => setMore(true) } });
  }, [activity]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <LinkMarkerCard />
      <Dialog
        open={more}
        onClose={() => setMore(false)}
        title={t("rights.title")}
        closeLabel={t("card.close")}
        footer={
          <Button variant="primary" onClick={() => setMore(false)}>
            {t("rights.ok")}
          </Button>
        }
      >
        <p className="lm-dialog-text" data-rights-notice="">
          {t("rights.body")}
        </p>
      </Dialog>
    </>
  );
}

/**
 * «What changed» (§3.13), once, on the first start after a build that downloaded YouTube videos (the
 * engine found its cache or its yt-dlp: research.whatsNew). Mounted by the shell on Home and in the
 * workspace, so a creator who starts on Home reads it there.
 */
export function WhatsNewDialog() {
  const t = lm.useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void rpc<{ show: boolean }>("research.whatsNew", undefined, { silent: true }).then((r) => r?.show && setOpen(true));
  }, []);
  const done = () => {
    setOpen(false);
    void rpc("research.whatsNew", { seen: true }, { silent: true });
  };
  return (
    <Dialog
      open={open}
      onClose={done}
      title={t("whatsnew.title")}
      closeLabel={t("card.close")}
      footer={
        <Button variant="primary" data-whatsnew-ok="" onClick={done}>
          {t("whatsnew.ok")}
        </Button>
      }
    >
      <p className="lm-dialog-text" data-whatsnew="">
        {t("whatsnew.body")}
      </p>
    </Dialog>
  );
}
