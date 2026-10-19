/**
 * Provider router v0 (interface of E6.5): for a logical model, the ordered list of offerings that may
 * serve this request. An offering is a candidate only when
 *   - the model is enabled and an adapter for the provider is configured,
 *   - route_ok(provider, request) holds (note 23 axis 1) and the licence territory allows it,
 *   - its estimated cost fits the price of the reservation (switching providers only within the
 *     reservation: a fallback never costs more than the credits held for the job).
 * If the requested model has no candidate and the caller allows it, the first substitute model with
 * one is served instead; the job passport records the substitution (23 §3.6, text (д)). A client
 * allows one named substitute — the one it was shown with its price — never "any"; the loader keeps
 * every substitute at or below the price of the model it replaces.
 * Daily spend limits and provider outages are handled while submitting (jobs/service.ts).
 */
import { offeringOk, type LicenceContext, type OfferingDecision, type OfferingReason, type RouteRequest } from "../registry/route.ts";
import type { LogicalModel, Offering, Registry } from "../registry/types.ts";

export type RouterReason = OfferingReason | "over_reservation";

export interface RouterDecision extends Omit<OfferingDecision, "reason"> {
  reason: RouterReason;
}

export interface RouteCandidate {
  model: LogicalModel;
  offering: Offering;
  substitutedFrom: string | null;
  /** Our estimated cost of this job on this offering (the spend caps reserve it). */
  estCostUsd: number;
}

export interface RoutePlan {
  requested: LogicalModel;
  /** The model that will be served (the requested one or a substitute); null → no route. */
  served: LogicalModel | null;
  /** The job's price on the served model, in credits (what is reserved); null → no route. */
  servedCredits: number | null;
  substitutedFrom: string | null;
  candidates: RouteCandidate[];
  /** Every offering considered, for route.decided events. */
  decisions: RouterDecision[];
}

/** The job's price on a model and each offering's cost for it; null: the model cannot take this job. */
export type PriceOn = (model: LogicalModel) => { credits: number; costUsd: (o: Offering) => number } | null;

export interface PlanOptions {
  /** true: any listed substitute (catalogue view); a model id: only that substitute (a client's consent). */
  allowSubstitute: boolean | string;
  /** Provider ids with a configured adapter. */
  adapters: ReadonlySet<string>;
  licence?: LicenceContext;
  /** Default: the catalogue price (model.credits) and each offering's estimate as it is. */
  priceOn?: PriceOn;
}

const CATALOGUE: PriceOn = (m) => ({ credits: m.credits, costUsd: (o) => o.estCostUsd });

export function planRoute(reg: Registry, requested: LogicalModel, req: RouteRequest, opts: PlanOptions): RoutePlan {
  const decisions: RouterDecision[] = [];
  const priceOn = opts.priceOn ?? CATALOGUE;
  const consider = (model: LogicalModel, price: { credits: number; costUsd: (o: Offering) => number }): RouteCandidate[] => {
    const out: RouteCandidate[] = [];
    const ceilingUsd = price.credits * reg.creditUsd;
    for (const offering of model.offerings) {
      const d: RouterDecision = offeringOk(reg, model, offering, req, opts.licence);
      const estCostUsd = price.costUsd(offering);
      if (d.ok && !opts.adapters.has(offering.provider)) d.reason = "no_adapter";
      else if (d.ok && estCostUsd > ceilingUsd + 1e-9) d.reason = "over_reservation";
      d.ok = d.reason === "ok";
      decisions.push(d);
      if (d.ok) out.push({ model, offering, substitutedFrom: model.id === requested.id ? null : requested.id, estCostUsd });
    }
    return out;
  };
  const none = (): RoutePlan => ({ requested, served: null, servedCredits: null, substitutedFrom: null, candidates: [], decisions });
  const own = priceOn(requested);
  if (!own) return none();
  const mine = consider(requested, own);
  if (mine.length || !opts.allowSubstitute) {
    return { requested, served: mine.length ? requested : null, servedCredits: mine.length ? own.credits : null, substitutedFrom: null, candidates: mine, decisions };
  }
  const allowed = typeof opts.allowSubstitute === "string" ? requested.substitutes.filter((id) => id === opts.allowSubstitute) : requested.substitutes;
  for (const id of allowed) {
    const sub = reg.models.get(id);
    if (!sub) continue;
    // A substitute that cannot make this job, or would cost more than the model it replaces, is never offered.
    const price = priceOn(sub);
    if (!price || price.credits > own.credits) continue;
    const c = consider(sub, price);
    if (c.length) return { requested, served: sub, servedCredits: price.credits, substitutedFrom: requested.id, candidates: c, decisions };
  }
  return none();
}
