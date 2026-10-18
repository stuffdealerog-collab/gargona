/**
 * Telegram bot update handler (POST /api/telegram/webhook, secret-token header checked by the route).
 *   /start                 welcome + buttons
 *   /start link_<CODE>    confirm linking the desktop app (inline buttons, then approve)
 *   /start login_<CODE>   confirm a website sign-in
 *   /start buy, /buy      Stars invoice for Pro · month (30-day Stars subscription)
 *   /status, /help
 *   pre_checkout_query     validates our Stars invoice payload
 *   successful_payment / refunded_payment → payments/process.ts (the amount must match the order;
 *                          while STARS_ENABLED is off a payment update is journaled but not fulfilled — К0-0)
 * Replies use the user's Telegram language_code (ru / uz / en).
 */
import { PLANS, type PaidPlanId } from "../../src/config/plans.ts";
import { createFormatters } from "../../src/i18n/dicts.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import { formatUserCode, normalizeUserCode } from "../../src/shared/codes.ts";
import type { Deps } from "../deps.ts";
import { describeBrowser, findBotLogin, setBotLoginResult } from "../auth/bot-login.ts";
import { approveDeviceLink, denyDeviceLink, findLinkByUserCode } from "../domain/devices.ts";
import { audit } from "../domain/audit.ts";
import { entitlementState, getEntitlement } from "../domain/entitlements.ts";
import { accountCheckoutBlock } from "../domain/regions.ts";
import { findIdentity, findOrCreateUserByIdentity, linkIdentity, setUserLocale } from "../domain/users.ts";
import { uuid } from "../lib/crypto.ts";
import { sendAlert } from "../lib/alerts.ts";
import { HttpError, PaymentMismatchError } from "../lib/errors.ts";
import { journalUnfulfilled, processEvent } from "../payments/process.ts";
import { STARS_PAYLOAD_PREFIX, STARS_SUBSCRIPTION_PERIOD, starsEventFromUpdate } from "../payments/stars.ts";
import { escapeHtml, type TgCallbackQuery, type TgMessage, type TgPreCheckoutQuery, type TgUpdate, type TgUser } from "./client.ts";
import { botLocale, botText } from "./messages.ts";

export async function handleBotUpdate(deps: Deps, update: TgUpdate): Promise<void> {
  if (!deps.telegram) return;
  const payment = starsEventFromUpdate(update);
  if (payment && payment.kind !== "refunded" && !deps.providers.get("stars")) {
    // К0-0: Stars are off, so no invoice of ours can have been paid; a payment update now is forged
    // (someone has the webhook secret) or left over (a renewal of an old Stars subscription). Nothing is
    // granted, but the update is kept in webhook_events so the charge can be reconciled and refunded.
    if (journalUnfulfilled(deps, payment, "stars_disabled", JSON.stringify(update))) {
      void sendAlert(deps, "Stars payment update while Stars are disabled: not fulfilled", { eventId: payment.eventId });
    }
    return;
  }
  if (payment) return handlePayment(deps, update, payment);
  if (update.pre_checkout_query) return handlePreCheckout(deps, update.pre_checkout_query);
  if (update.callback_query) {
    await handleCallback(deps, update.callback_query);
    return;
  }
  const msg = update.message;
  if (msg?.text && msg.from && msg.chat.type === "private") await handleText(deps, msg, msg.from);
}

function userFromTelegram(deps: Deps, from: TgUser) {
  const locale = botLocale(from.language_code);
  const displayName = [from.first_name, from.last_name].filter(Boolean).join(" ") || null;
  return findOrCreateUserByIdentity(deps, "telegram", String(from.id), {
    displayName,
    username: from.username ?? null,
    locale,
    verified: true,
  }).user;
}

function send(deps: Deps, chatId: number, text: string, extra: Record<string, unknown> = {}) {
  return deps.telegram!.call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
}

function siteUrl(deps: Deps, path = "/", locale?: Locale) {
  const u = new URL(path, deps.config.PUBLIC_URL);
  if (locale) u.searchParams.set("lang", locale);
  return u.toString();
}

/** Telegram allows only https URLs in inline buttons; in local http development we omit them. */
function urlButton(deps: Deps, text: string, url: string) {
  return url.startsWith("https://") ? [{ text, url }] : [];
}

async function handleText(deps: Deps, msg: TgMessage, from: TgUser) {
  const locale = botLocale(from.language_code);
  const t = botText(locale);
  const text = (msg.text ?? "").trim();
  const [command, ...rest] = text.split(/\s+/);
  const arg = rest.join(" ");
  const cmd = command.split("@")[0].toLowerCase();

  if (cmd === "/start" && arg.startsWith("link_")) return askLink(deps, msg.chat.id, arg.slice(5), locale);
  if (cmd === "/start" && arg.startsWith("login_")) return askLogin(deps, msg.chat.id, arg.slice(6), locale);
  if ((cmd === "/start" && arg === "buy") || cmd === "/buy") return sendStarsInvoice(deps, msg.chat.id, from, "pro_month");
  if (cmd === "/status") return sendStatus(deps, msg.chat.id, from);
  if (cmd === "/start") {
    rememberContact(deps, from);
    const buttons = [
      ...urlButton(deps, t.openSite, siteUrl(deps, "/", locale)),
      ...(deps.providers.get("stars") ? [{ text: t.buyStars, callback_data: "buy:pro_month" }] : []),
    ];
    return send(deps, msg.chat.id, escapeHtml(t.welcome), buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {});
  }
  return send(deps, msg.chat.id, escapeHtml(t.help));
}

/**
 * Who wrote /start to the bot: the owner picks a code's recipient by numeric Telegram id from this list, and
 * the bot can send a code only to people who wrote first (Obsidian «24 Кабинет» §4.3, §4.5). Only the id, the
 * @username as a label and the language for the message are kept.
 */
function rememberContact(deps: Deps, from: TgUser): void {
  const now = deps.now();
  deps.db
    .prepare(
      `INSERT INTO bot_contacts (tg_id, username, language_code, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(tg_id) DO UPDATE SET username = excluded.username, language_code = excluded.language_code, last_seen_at = excluded.last_seen_at`,
    )
    .run(String(from.id), from.username ?? null, from.language_code ?? null, now, now);
}

async function askLink(deps: Deps, chatId: number, rawCode: string, locale: Locale) {
  const t = botText(locale);
  const code = normalizeUserCode(rawCode);
  const link = code ? findLinkByUserCode(deps, code) : null;
  if (!code || !link) return send(deps, chatId, escapeHtml(t.linkNotFound));
  if (link.status === "expired") return send(deps, chatId, escapeHtml(t.linkExpired));
  if (link.status !== "pending") return send(deps, chatId, escapeHtml(t.linkUsed));
  const line = `${link.device_name} · ${link.platform} · Gargona ${link.app_version} · ${formatUserCode(link.user_code)}`;
  return send(deps, chatId, t.linkAsk(escapeHtml(line)), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: t.linkConfirm, callback_data: `lk:ok:${code}` },
          { text: t.linkDeny, callback_data: `lk:no:${code}` },
        ],
      ],
    },
  });
}

async function askLogin(deps: Deps, chatId: number, code: string, locale: Locale) {
  const t = botText(locale);
  const row = /^[A-Z0-9]{6,16}$/.test(code) ? findBotLogin(deps, code) : null;
  if (!row || row.status !== "pending") return send(deps, chatId, escapeHtml(t.loginExpired));
  const host = new URL(deps.config.PUBLIC_URL).host;
  return send(deps, chatId, escapeHtml(t.loginAsk(host, describeBrowser(row.ua))), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: t.loginConfirm, callback_data: `lg:ok:${code}` },
          { text: t.linkDeny, callback_data: `lg:no:${code}` },
        ],
      ],
    },
  });
}

async function handleCallback(deps: Deps, q: TgCallbackQuery) {
  const locale = botLocale(q.from.language_code);
  const t = botText(locale);
  const data = q.data ?? "";
  const chatId = q.message?.chat.id;
  const messageId = q.message?.message_id;
  const edit = async (text: string) => {
    if (chatId && messageId) {
      await deps.telegram!.call("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML" }).catch(() => undefined);
    }
  };
  await deps.telegram!.call("answerCallbackQuery", { callback_query_id: q.id }).catch(() => undefined);

  const [kind, action, code] = data.split(":");
  try {
    if (kind === "lk" && code) {
      const link = findLinkByUserCode(deps, code);
      if (!link) return edit(escapeHtml(t.linkNotFound));
      if (action === "no") {
        denyDeviceLink(deps, code, null);
        return edit(escapeHtml(t.linkDenied));
      }
      const user = userFromTelegram(deps, q.from);
      approveDeviceLink(deps, code, user.id);
      return edit(escapeHtml(t.linkDone(link.device_name)));
    }
    if (kind === "lg" && code) {
      const row = findBotLogin(deps, code);
      if (!row || row.status !== "pending") return edit(escapeHtml(t.loginExpired));
      if (action === "no") {
        setBotLoginResult(deps, code, "denied", null);
        return edit(escapeHtml(t.loginDenied));
      }
      let userId: number;
      if (row.link_user_id) {
        linkIdentity(deps, row.link_user_id, "telegram", String(q.from.id), { username: q.from.username ?? null, verified: true });
        userId = row.link_user_id;
      } else {
        userId = userFromTelegram(deps, q.from).id;
      }
      setUserLocale(deps, userId, locale);
      setBotLoginResult(deps, code, "approved", userId);
      return edit(escapeHtml(t.loginDone));
    }
    if (kind === "buy" && chatId) {
      const plan = action as PaidPlanId;
      return sendStarsInvoice(deps, chatId, q.from, PLANS[plan]?.stars ? plan : "pro_month");
    }
  } catch (err) {
    if (err instanceof HttpError) {
      const map: Partial<Record<string, string>> = {
        device_limit: t.deviceLimit(deps.config.DEVICE_LIMIT, siteUrl(deps, "/app/devices", locale)),
        device_link_expired: t.linkExpired,
        device_link_used: t.linkUsed,
        device_link_denied: t.linkDenied,
        device_code_invalid: t.linkNotFound,
        identity_taken: t.identityTaken,
      };
      return edit(escapeHtml(map[err.code] ?? t.error));
    }
    deps.log.error("bot callback failed", { error: String(err) });
    return edit(escapeHtml(t.error));
  }
}

async function sendStatus(deps: Deps, chatId: number, from: TgUser) {
  const locale = botLocale(from.language_code);
  const t = botText(locale);
  const fmt = createFormatters(locale);
  const identity = findIdentity(deps, "telegram", String(from.id));
  const ent = identity ? getEntitlement(deps, identity.user_id) : null;
  const state = entitlementState(ent, deps.now());
  let text: string;
  if (!ent || state === "none") text = t.statusNone;
  else if (state === "expired") text = t.statusExpired;
  else if (state === "grace") text = t.statusGrace(fmt.date(ent.valid_until));
  else if (ent.tier === "trial") text = t.statusTrial(fmt.date(ent.period_end));
  else text = t.statusActive(t.planName(ent.plan), fmt.date(ent.period_end));
  const buttons = urlButton(deps, t.openSite, siteUrl(deps, "/app", locale));
  return send(deps, chatId, escapeHtml(text), buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {});
}

async function sendStarsInvoice(deps: Deps, chatId: number, from: TgUser, plan: PaidPlanId) {
  const locale = botLocale(from.language_code);
  const t = botText(locale);
  const stars = PLANS[plan].stars;
  if (!deps.providers.get("stars") || !stars) return send(deps, chatId, escapeHtml(t.starsUnavailable));
  const user = userFromTelegram(deps, from);
  // R0.4: Stars are a checkout too — not for a declared country or profile in Russia, Belarus or a closed territory
  // (Telegram tells us no IP; the site's own checkout also checks that)
  const block = accountCheckoutBlock(deps, user.id);
  if (block) {
    audit(deps, "checkout.region_refused", { actor: user.id, meta: { detail: block.detail, provider: "stars" } });
    return send(deps, chatId, escapeHtml(t.checkoutRegion));
  }
  const checkoutId = uuid();
  deps.db
    .prepare(
      "INSERT INTO checkouts (id, user_id, provider, plan, currency, amount_minor, status, provider_ref, created_at) VALUES (?, ?, 'stars', ?, 'XTR', ?, 'pending', ?, ?)",
    )
    .run(checkoutId, user.id, plan, stars, checkoutId, deps.now());
  await deps.telegram!.call("sendInvoice", {
    chat_id: chatId,
    title: t.invoiceTitle(plan),
    description: t.invoiceDescription(plan),
    payload: `${STARS_PAYLOAD_PREFIX}${checkoutId}`,
    currency: "XTR",
    prices: [{ label: t.invoiceTitle(plan), amount: stars }],
    ...(plan === "pro_month" ? { subscription_period: STARS_SUBSCRIPTION_PERIOD } : {}),
  });
}

async function handlePreCheckout(deps: Deps, q: TgPreCheckoutQuery) {
  const t = botText(botLocale(q.from.language_code));
  const id = q.invoice_payload.startsWith(STARS_PAYLOAD_PREFIX) ? q.invoice_payload.slice(STARS_PAYLOAD_PREFIX.length) : "";
  const checkout = id
    ? (deps.db.prepare("SELECT provider, amount_minor, status, user_id FROM checkouts WHERE id = ?").get(id) as
        | { provider: string; amount_minor: number; status: string; user_id: number }
        | undefined)
    : undefined;
  // R0.4 at the last step too: the profile may have changed since the invoice (or the link came from the site)
  const block = checkout ? accountCheckoutBlock(deps, checkout.user_id) : null;
  if (checkout && block) {
    audit(deps, "checkout.region_refused", { actor: checkout.user_id, meta: { detail: block.detail, provider: "stars" } });
    await deps.telegram!.call("answerPreCheckoutQuery", { pre_checkout_query_id: q.id, ok: false, error_message: t.checkoutRegion });
    return;
  }
  const ok =
    Boolean(deps.providers.get("stars")) &&
    q.currency === "XTR" &&
    checkout?.provider === "stars" &&
    checkout.amount_minor === q.total_amount &&
    checkout.status !== "failed" &&
    checkout.status !== "cancelled";
  await deps.telegram!.call("answerPreCheckoutQuery", {
    pre_checkout_query_id: q.id,
    ok,
    ...(ok ? {} : { error_message: t.precheckoutError }),
  });
}

async function handlePayment(deps: Deps, update: TgUpdate, event: NonNullable<ReturnType<typeof starsEventFromUpdate>>) {
  const msg = update.message!;
  const from = msg.from!;
  const locale = botLocale(from.language_code);
  const t = botText(locale);
  let result;
  try {
    result = processEvent(deps, event, JSON.stringify(update));
  } catch (err) {
    if (err instanceof PaymentMismatchError && err.firstRefusal) {
      void sendAlert(deps, "Stars payment does not match its order: refused", { eventId: event.eventId, ...err.details });
    }
    throw err;
  }
  if (result.status === "duplicate" || !result.userId) return;
  const ent = getEntitlement(deps, result.userId);
  const date = ent ? createFormatters(locale).date(ent.period_end) : "";
  const text = event.kind === "refunded" ? t.refunded : event.kind === "subscription_renewed" ? t.renewed(date) : t.paid(date);
  await send(deps, msg.chat.id, escapeHtml(text)).catch(() => undefined);
}

/** Register the webhook and localized command lists (run once: npm run telegram:setup). */
export async function setupTelegram(deps: Pick<Deps, "telegram" | "config">): Promise<void> {
  if (!deps.telegram) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  await deps.telegram.call("setWebhook", {
    url: `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/api/telegram/webhook`,
    secret_token: deps.config.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query", "pre_checkout_query"],
    drop_pending_updates: false,
  });
  for (const lang of ["ru", "uz", "en"] as const) {
    const c = botText(lang).commands;
    await deps.telegram.call("setMyCommands", {
      commands: [
        { command: "start", description: c.start },
        { command: "status", description: c.status },
        { command: "buy", description: c.buy },
        { command: "help", description: c.help },
      ],
      ...(lang === "en" ? {} : { language_code: lang }),
    });
  }
}
