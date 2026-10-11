/** Minimal Telegram Bot API client (https://core.telegram.org/bots/api) over fetch. */
import type { Logger } from "../lib/log.ts";

export class TelegramApiError extends Error {
  readonly method: string;
  readonly errorCode: number | undefined;
  constructor(method: string, description: string, errorCode?: number) {
    super(`${method}: ${description}`);
    this.method = method;
    this.errorCode = errorCode;
  }
}

export interface TelegramClient {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export function createTelegramClient(token: string, apiBase: string, fetchImpl: typeof fetch, log: Logger): TelegramClient {
  const base = `${apiBase.replace(/\/+$/, "")}/bot${token}`;
  return {
    async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const res = await fetchImpl(`${base}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; error_code?: number };
      if (!data.ok) {
        log.warn("Telegram API error", { method, code: data.error_code, description: data.description });
        throw new TelegramApiError(method, data.description ?? `HTTP ${res.status}`, data.error_code);
      }
      return data.result as T;
    },
  };
}

// ── the subset of Bot API types we read ──────────────────────────────────────
export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TgSuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  subscription_expiration_date?: number;
  is_recurring?: boolean;
  is_first_recurring?: boolean;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
}

export interface TgRefundedPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
}

export interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  date: number;
  text?: string;
  successful_payment?: TgSuccessfulPayment;
  refunded_payment?: TgRefundedPayment;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgPreCheckoutQuery {
  id: string;
  from: TgUser;
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
  pre_checkout_query?: TgPreCheckoutQuery;
}

/** Escape text for parse_mode=HTML. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
