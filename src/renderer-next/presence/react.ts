// React binding: one presence per workspace root.
//
//   const rootRef = useRef<HTMLDivElement>(null);
//   const presence = usePresenceEngine(rootRef, { mode: prefs.presence, onState: setAgentState });
//   useLayoutEffect(() => presence?.snapshot(), [presence, project.timeline]);   // rect cache for FLIP
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPresence } from "./controller";
import type { Presence, PresenceOptions } from "./types";

export function usePresenceEngine(rootRef: RefObject<HTMLElement | null>, opts: PresenceOptions = {}): Presence | null {
  const [presence, setPresence] = useState<Presence | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const o = optsRef.current;
    const p = createPresence(root, { ...o, onState: (s) => optsRef.current.onState?.(s) });
    setPresence(p);
    return () => {
      p.destroy();
      setPresence(null);
    };
    // the clock, container and nest are fixed for the engine's lifetime
  }, [rootRef]);
  useEffect(() => {
    if (presence && opts.mode) presence.setMode(opts.mode);
  }, [presence, opts.mode]);
  useEffect(() => {
    if (presence && opts.tempo) presence.setTempo(opts.tempo);
  }, [presence, opts.tempo]);
  useEffect(() => {
    if (presence && opts.follow !== undefined) presence.setFollow(opts.follow);
  }, [presence, opts.follow]);
  return presence;
}
