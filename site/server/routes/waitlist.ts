/**
 * Public waitlist and price survey (E8.7, R0.2): POST /api/waitlist, POST /api/waitlist/survey.
 * No session needed. Limited per IP (generously: many people share one carrier IP) and guarded by a
 * honeypot field; a filled honeypot gets a normal-looking answer and nothing is stored.
 */
import type { Hono } from "hono";
import { z } from "zod";
import type { PriceSurveyRequest, WaitlistResponse } from "../../src/shared/api-types.ts";
import { surveyCurrencyFor } from "../../src/shared/countries.ts";
import type { Deps } from "../deps.ts";
import { joinWaitlist, submitPriceSurvey, surveyProductFor } from "../domain/waitlist.ts";
import { randomToken } from "../lib/crypto.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, rateLimit, requestLocale, type AppEnv } from "../http.ts";

const joinSchema = z.object({
  country: z.string().trim().toUpperCase().max(2),
  email: z.string().trim().max(254).optional(),
  role: z.enum(["editor", "creator", "smm", "other"]).optional(),
  hasClaude: z.enum(["yes", "no", "unsure"]).optional(),
  quickPrice: z.enum(["1200", "1600", "1950", "no"]).optional(),
  consent: z.boolean().optional(),
  source: z.string().max(80).optional(),
  locale: z.string().max(8).optional(),
  website: z.string().max(200).optional(),
});

const surveySchema = z.object({
  ticket: z.string().min(16).max(64),
  currency: z.enum(["USD", "UZS", "RUB"]),
  tooCheap: z.number(),
  cheap: z.number(),
  expensive: z.number(),
  tooExpensive: z.number(),
});

export function waitlistRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.post("/api/waitlist", async (c) => {
    rateLimit(deps, RULES.waitlist, `waitlist:${c.get("ip")}`);
    const body = await jsonBody(c, joinSchema);
    const locale = body.locale ?? requestLocale(c);
    if (body.website) {
      // a bot filled the hidden field: same answer shape, nothing stored
      return c.json({
        ok: true,
        ticket: randomToken(24),
        noContact: false,
        currency: surveyCurrencyFor(body.country),
        product: surveyProductFor(body.hasClaude ?? null),
      } satisfies WaitlistResponse);
    }
    const res = joinWaitlist(deps, {
      country: body.country,
      email: body.email,
      consent: body.consent,
      role: body.role,
      hasClaude: body.hasClaude,
      quickPrice: body.quickPrice,
      source: body.source,
      locale: locale === "uz" || locale === "en" ? locale : "ru",
    });
    return c.json(res satisfies WaitlistResponse);
  });

  app.post("/api/waitlist/survey", async (c) => {
    rateLimit(deps, RULES.waitlistSurvey, `survey:${c.get("ip")}`);
    const body = await jsonBody(c, surveySchema);
    submitPriceSurvey(deps, body satisfies PriceSurveyRequest);
    return c.json({ ok: true });
  });
}
