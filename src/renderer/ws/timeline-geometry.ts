// Timeline geometry shared with the presence engine (DESIGN §6.5): where a time is on screen.
// CONTRACT (S4): the timeline stream calls setTimelineGeometry() after every layout change
// (zoom, scroll, resize, island move) and setTimelineGeometry(null) on unmount; the presence stream
// reads timeToClientX(). Owned by the timeline stream (components/Timeline.tsx publishes it).

export interface TimelineGeometry {
  /** client x (px) of t = 0 on the lanes, after horizontal scroll */
  originX: number;
  /** pixels per second */
  pps: number;
  /** visible client x range of the lanes */
  left: number;
  right: number;
}

let geo: TimelineGeometry | null = null;
const listeners = new Set<(g: TimelineGeometry | null) => void>();

const same = (a: TimelineGeometry | null, b: TimelineGeometry | null) =>
  a === b || (!!a && !!b && Math.abs(a.originX - b.originX) < 0.01 && Math.abs(a.pps - b.pps) < 1e-6 && Math.abs(a.left - b.left) < 0.01 && Math.abs(a.right - b.right) < 0.01);

export function setTimelineGeometry(g: TimelineGeometry | null): void {
  if (same(geo, g)) return;
  geo = g;
  listeners.forEach((l) => l(geo));
}

export function getTimelineGeometry(): TimelineGeometry | null {
  return geo;
}

/** Client x of a timeline time, or null when the timeline is not mounted. */
export function timeToClientX(t: number): number | null {
  return geo ? geo.originX + t * geo.pps : null;
}

/** Timeline time under a client x (may be off the visible range), or null when not mounted. */
export function clientXToTime(x: number): number | null {
  return geo && geo.pps > 0 ? Math.max(0, (x - geo.originX) / geo.pps) : null;
}

/** Called whenever the geometry changes (scroll, zoom, resize, unmount). Returns an unsubscribe. */
export function subscribeTimelineGeometry(cb: (g: TimelineGeometry | null) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
