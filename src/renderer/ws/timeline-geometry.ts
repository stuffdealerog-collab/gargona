// Timeline geometry shared with the presence engine (DESIGN §6.5): where a time is on screen.
// CONTRACT (S4): the timeline stream calls setTimelineGeometry() after every layout change
// (zoom, scroll, resize); the presence stream reads timeToClientX(). Owned by the timeline stream.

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

export function setTimelineGeometry(g: TimelineGeometry | null): void {
  geo = g;
}

export function getTimelineGeometry(): TimelineGeometry | null {
  return geo;
}

/** Client x of a timeline time, or null when the timeline is not mounted. */
export function timeToClientX(t: number): number | null {
  return geo ? geo.originX + t * geo.pps : null;
}
