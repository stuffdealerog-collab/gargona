// The Anthropic client of the cloud brain. Our API key lives only on the gateway (E7.1: "ключ только
// на шлюзе"): this refuses to run inside the Electron app, so the key can never be loaded on a
// creator's PC, and reads the key from the gateway's environment only.
import Anthropic from "@anthropic-ai/sdk";

export interface GatewayClientOptions {
  apiKey?: string;
  /** Request timeout; long agentic turns at higher effort can run for minutes. */
  timeoutMs?: number;
}

export function createGatewayClient(opts: GatewayClientOptions = {}): Anthropic {
  if (process.versions.electron) throw new Error("The cloud brain runs on the gateway only: Gargona's desktop app never holds our Anthropic key.");
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set on the gateway.");
  // Retries are the harness's own (CloudBrain.send): the spend-limit 429 must not be retried (E7.6).
  return new Anthropic({ apiKey, maxRetries: 0, timeout: opts.timeoutMs ?? 15 * 60 * 1000 });
}
