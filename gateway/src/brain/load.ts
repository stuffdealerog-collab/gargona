/**
 * Loads stream 5's cloud brain (cloud/brain/src) at run time and wires it to the gateway: the
 * registry's route_ok as its region policy, the gateway's database as its conversation store, our
 * Anthropic client from the gateway's environment (ANTHROPIC_API_KEY, read by createGatewayClient).
 * Only with GATEWAY_BRAIN=live: the brain then spends real money on Anthropic's API (caps: the
 * journal's per-user limits and the spend limits of provider "anthropic").
 *
 * The brain package keeps its own dependencies (cloud/brain/node_modules, `npm install` there); the
 * gateway does not import it at compile time (brain/types.ts mirrors what it uses).
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { routeOk } from "../registry/route.ts";
import type { Registry } from "../registry/types.ts";
import type { SqlDb } from "../storage/db.ts";
import { SqlConversationStore } from "./conversations.ts";
import type { BrainModule, BrainRequest } from "./types.ts";

export interface LoadBrainOptions {
  /** cloud/brain (the package root). */
  dir: string;
  db: SqlDb;
  registry: Registry;
  now?: () => number;
  /** JSONL usage log of the brain (E7.2 / spend review). */
  usageFile?: string | null;
  /** Tests: an Anthropic client with a fake fetch instead of createGatewayClient(). */
  client?: unknown;
  /** Extra CloudTaskService options (relay timeouts, brain defaults) — passed through. */
  serviceOptions?: Record<string, unknown>;
}

type AnyModule = Record<string, any>;

export async function loadBrainModule(o: LoadBrainOptions): Promise<BrainModule> {
  const base = pathToFileURL(path.join(o.dir, "src") + path.sep);
  const load = (file: string): Promise<AnyModule> => import(new URL(file, base).href) as Promise<AnyModule>;
  const [service, contract, registryRegion, client, usage, config] = await Promise.all([
    load("service.ts"),
    load("contract.ts"),
    load("registry-region.ts"),
    load("client.ts"),
    load("usage-log.ts"),
    load("config.ts"),
  ]);
  const registry = o.registry;
  const now = o.now ?? Date.now;
  const svc = new service.CloudTaskService({
    ...o.serviceOptions,
    client: o.client ?? client.createGatewayClient(),
    conversations: new SqlConversationStore(o.db, { now }),
    region: registryRegion.registryRegionPolicy((provider: string, req: Parameters<typeof routeOk>[2]) => routeOk(registry, provider, req), { now }),
    ...(o.usageFile ? { usage: new usage.JsonlUsageSink(o.usageFile) } : {}),
    now,
  });
  return {
    service: svc,
    parse: (body: unknown) => contract.parseCloudTaskRequest(body) as BrainRequest,
    frame: (e) => contract.sseFrame(e) as string,
    units: (req) => (config.routeTask({ kind: req.kind }).config.units as number) * (config.taskCount(req.maxTasks) as number),
    unitBudgetUsd: config.TASK_BUDGET_USD as number,
    limits: contract.CLOUD_TASK_LIMITS,
    contract: contract.CLOUD_TASK_CONTRACT as number,
  };
}
