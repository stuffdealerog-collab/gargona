// Prop forwarding for wrappers that clone their child (Tooltip, MenuButton, ContextMenu). Each
// wrapper passes what it received from an outer wrapper down to its child, so they nest either way:
//   <Tooltip label="…"><MenuButton items={…}><Button>…</Button></MenuButton></Tooltip>
//   <MenuButton items={…}><Tooltip label="…"><Button>…</Button></Tooltip></MenuButton>
// Event handlers chain (child first, then the wrapper); refs fan out to every owner.
import { useCallback, type Ref, type RefCallback } from "react";
import { cx } from "./floating";

type Props = Record<string, unknown>;
type Fn = (...args: unknown[]) => unknown;

/** Assign `value` to a callback or object ref. */
export function setRef<T>(ref: Ref<T> | undefined | null, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref && typeof ref === "object") (ref as { current: T | null }).current = value;
}

/** One stable callback ref that feeds every ref given (re-created only when one of them changes). */
export function useComposedRef<T>(...refs: (Ref<T> | undefined | null)[]): RefCallback<T> {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((el: T | null) => refs.forEach((r) => setRef(r, el)), refs);
}

/**
 * Merge `outer` onto `base`: on* handlers chain (base first), className joins, style merges, any
 * other defined value from `outer` wins. `ref` is left out: compose refs with useComposedRef.
 */
export function mergeProps(base: Props, outer: Props): Props {
  const out: Props = { ...base };
  for (const k of Object.keys(outer)) {
    if (k === "ref" || k === "children") continue;
    const a = base[k], b = outer[k];
    if (b === undefined) continue;
    if (/^on[A-Z]/.test(k) && typeof a === "function" && typeof b === "function") {
      out[k] = (...args: unknown[]) => {
        (a as Fn)(...args);
        (b as Fn)(...args);
      };
    } else if (k === "className" && typeof a === "string" && typeof b === "string") out[k] = cx(a, b);
    else if (k === "style" && a && typeof a === "object" && typeof b === "object") out[k] = { ...(a as object), ...(b as object) };
    else out[k] = b;
  }
  return out;
}
