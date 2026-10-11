/**
 * Scroll reveals: elements with [data-reveal] fade up once when they enter the viewport.
 * The hiding CSS applies only after this hook adds .mk-reveal-on, so nothing is hidden without JS,
 * and reduced motion shows everything at once (marketing.css).
 */
import { useEffect, useRef, useState, type RefObject } from "react";

export function useReveal(root: RefObject<HTMLElement | null>) {
  const io = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    const el = root.current;
    if (!el || !("IntersectionObserver" in window)) return;
    el.classList.add("mk-reveal-on");
    io.current = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.setAttribute("data-in", "");
            io.current?.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
    );
    return () => {
      io.current?.disconnect();
      io.current = null;
    };
  }, [root]);

  // (Re)observe anything not revealed yet: covers nodes that mount later (language or layout changes,
  // and lazily loaded parts that replace their posters without re-rendering the page).
  useEffect(() => {
    const el = root.current;
    if (!el || !io.current) return;
    const scan = () => el.querySelectorAll("[data-reveal]:not([data-in])").forEach((n) => io.current?.observe(n));
    scan();
    let raf = 0;
    const mo = new MutationObserver((records) => {
      // only new elements matter (the animations change text nodes every frame)
      const added = records.some((r) => Array.prototype.some.call(r.addedNodes, (n: Node) => n.nodeType === 1));
      if (added && !raf) raf = requestAnimationFrame(() => ((raf = 0), scan()));
    });
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      cancelAnimationFrame(raf);
    };
  });
}

/** True while the element is on screen (for starting and stopping CSS loops). */
export function useInView<T extends HTMLElement>(margin = "0px"): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [state, setState] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setState(true);
      return;
    }
    const obs = new IntersectionObserver((entries) => setState(entries.some((e) => e.isIntersecting)), { rootMargin: margin });
    obs.observe(el);
    return () => obs.disconnect();
  }, [margin]);
  return [ref, state];
}

