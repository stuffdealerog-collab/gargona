import { CURRENCIES, type Currency } from "../../src/config/plans.ts";
import type { PublicProvider, ProviderId } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { createCryptoPayProvider } from "./cryptopay.ts";
import { createLavaProvider } from "./lava.ts";
import { createMockProvider } from "./mock.ts";
import { createStarsProvider } from "./stars.ts";
import { createTributeProvider } from "./tribute.ts";
import type { PaymentProvider } from "./types.ts";

export interface ProviderRegistry {
  all(): PaymentProvider[];
  /** Only enabled providers are returned; disabled ones behave as if they did not exist. */
  get(id: string): PaymentProvider | null;
  enabled(): PaymentProvider[];
  publicList(): PublicProvider[];
}

export function createProviderRegistry(deps: BaseDeps, extra: PaymentProvider[] = []): ProviderRegistry {
  const list: PaymentProvider[] = [
    createMockProvider(deps),
    createTributeProvider(deps),
    createLavaProvider(deps),
    createStarsProvider(deps),
    createCryptoPayProvider(deps),
    ...extra,
  ];
  const byId = new Map<ProviderId, PaymentProvider>(list.map((p) => [p.id, p]));
  return {
    all: () => list,
    get: (id) => {
      const p = byId.get(id as ProviderId);
      return p && p.enabled ? p : null;
    },
    enabled: () => list.filter((p) => p.enabled),
    publicList: () =>
      list
        .filter((p) => p.enabled)
        .map((p) => ({
          id: p.id,
          plans: p.plans(),
          currencies: p.currencies(),
          chargeCurrencies: Object.fromEntries(CURRENCIES.map((c) => [c, p.chargeCurrency(c)])) as Record<Currency, string>,
          recurring: p.recurring,
          test: p.test,
        })),
  };
}
