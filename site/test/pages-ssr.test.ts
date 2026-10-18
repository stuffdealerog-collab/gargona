/**
 * E15.2 + R0.3: the Founders, pricing, download and «Где что работает» pages, prerendered the way the production server
 * does it (src/entry-prerender.tsx), in ru, uz and en — no browser, no network. The R0.3 blocks (src/content/legal,
 * stream 2) appear word for word; the Founders page carries the amount, «+ налог вашей страны» and the prices of
 * plans.ts, which stay the placeholders of 04 §3.6 (13 №324) until G1–G3.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { FOUNDERS as FoundersTable, PlanDef } from "../src/config/plans.ts";
import type { WhereItWorks } from "../src/content/legal/index.ts";
import type { LegalSet } from "../src/content/legal/types.ts";

/** What test/fixtures/pages-ssr.tsx exports (the server tsconfig has no JSX, so it is described here). */
interface Fixture {
  renderPage(path: string, locale: "ru" | "uz" | "en"): Promise<string | null>;
  money(minor: number, currency: string, locale: "ru" | "uz" | "en"): string;
  fetchCalls: string[];
  FOUNDERS: typeof FoundersTable;
  PLANS: Record<string, PlanDef>;
  PRERENDERED_PATHS: readonly string[];
  PRICES_ARE_PLACEHOLDERS: boolean;
  LEGAL: Record<"ru" | "uz" | "en", LegalSet>;
  WHERE_IT_WORKS: Record<"ru" | "uz" | "en", WhereItWorks>;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** What renderToString does to text. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
/** Text as a reader sees it: the no-break spaces of the typograph and React's text separators do not count. */
const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/ /g, " ");

test("Founders, pricing, download and «Где что работает» prerender in ru, uz and en with the R0.3 blocks word for word; prices unchanged", async () => {
  const { build } = await import("vite");
  const react = (await import("@vitejs/plugin-react")).default;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-pages-ssr-"));
  try {
    await build({
      configFile: false,
      root: ROOT,
      logLevel: "silent",
      plugins: [react()],
      ssr: { noExternal: true },
      build: {
        ssr: path.join(ROOT, "test", "fixtures", "pages-ssr.tsx"),
        outDir: out,
        emptyOutDir: true,
        minify: false,
        copyPublicDir: false,
        rollupOptions: { output: { entryFileNames: "pages-ssr.mjs" } },
      },
    });
    const mod = (await import(pathToFileURL(path.join(out, "pages-ssr.mjs")).href)) as Fixture;

    // the prices are the owner's 04 §3.6 placeholders, untouched (13 №324)
    assert.equal(mod.PRICES_ARE_PLACEHOLDERS, true);
    assert.deepEqual(mod.FOUNDERS, {
      lifetime: { firstTierUsd: 249_00, priceUsd: 299_00, bonusCredits: 1_000, offlineDays: 60 },
      year: { priceUsd: 129_00, bonusCredits: 500, offlineDays: 60 },
    });
    assert.deepEqual(
      Object.fromEntries(Object.entries(mod.PLANS).map(([k, p]) => [k, [p.prices, p.stars]])),
      { trial: [null, null], pro_month: [{ UZS: 149_000_00, USD: 12_00 }, 600], pro_quarter: [{ UZS: 399_000_00, USD: 32_00 }, 1_600], pro_year: [{ UZS: 1_429_000_00, USD: 115_00 }, 5_800] },
    );
    for (const p of ["/founders", "/where"]) assert.ok((mod.PRERENDERED_PATHS as readonly string[]).includes(p), `${p} is prerendered`);

    for (const locale of ["ru", "uz", "en"] as const) {
      const w = mod.WHERE_IT_WORKS[locale];
      const pages: Record<string, string> = {};
      for (const p of ["/founders", "/pricing", "/download", "/where"]) {
        const html = await mod.renderPage(p, locale);
        assert.ok(html && html.length > 500, `${locale} ${p} rendered`);
        pages[p] = plain(html);
        assert.doesNotMatch(pages[p], /\b(?:founders|pricing|where|handoff|fcard|cancel)\.[a-z_]+(?:\.[a-z0-9_]+)*\b(?![^<]*>)/, `${locale} ${p}: no raw dictionary key`);
        assert.doesNotMatch(pages[p], /\{(?:price|first|second|left|next|number|date|amount)\}/, `${locale} ${p}: every placeholder filled`);
      }
      // R0.3 word for word: the Founders block on /founders, the download block on /download and /pricing, the page on /where
      for (const para of [w.founders.title, ...w.founders.paragraphs, w.founders.more ?? ""]) assert.ok(pages["/founders"].includes(esc(para)), `${locale} /founders: «${para.slice(0, 40)}…»`);
      for (const p of ["/download", "/pricing"]) {
        for (const para of [w.download.title, ...w.download.paragraphs, w.download.more ?? ""]) assert.ok(pages[p].includes(esc(para)), `${locale} ${p}: «${para.slice(0, 40)}…»`);
        assert.match(pages[p], /data-r03="download"/);
      }
      assert.match(pages["/founders"], /data-r03="founders"/);
      for (const para of w.page.paragraphs) assert.ok(pages["/where"].includes(esc(para)), `${locale} /where: «${para.slice(0, 40)}…»`);
      const table = mod.LEGAL[locale].offer.sections.find((s) => s.id === "where");
      assert.ok(table && pages["/where"].includes(esc(table.title)), `${locale} /where: the offer's Appendix 2`);
      assert.match(pages["/where"], /href="\/legal\/offer#regions"/);
      for (const p of ["/founders", "/download", "/pricing"]) assert.match(pages[p], /href="\/where"/, `${locale} ${p} links to the page`);

      // the Founders page: both series, the amount, the tax line, the run's two prices, the refund rule
      const f = pages["/founders"];
      const money = (m: number) => esc(mod.money(m, "USD", locale).replace(/ /g, " "));
      for (const m of [249_00, 299_00, 129_00]) assert.ok(f.includes(money(m)), `${locale} /founders shows ${m / 100}`);
      const tax = { ru: "+ налог вашей страны, если он есть", uz: "+ mamlakatingiz soligʻi, agar boʻlsa", en: "+ your country&#x27;s tax, if any" }[locale];
      assert.equal(f.split(tax).length - 1, 2, `${locale}: «+ tax» on both Founders cards`);
      assert.ok(pages["/pricing"].includes(tax), `${locale}: «+ tax» on the Pro card`);
      assert.match(pages["/pricing"], /href="\/founders"/, `${locale}: pricing leads to Founders`);
      assert.match(f, /mk-pricing__placeholder/, `${locale}: the placeholder note while prices are examples`);
      assert.match(f, /href="\/legal\/refunds"/);
    }
    assert.deepEqual(mod.fetchCalls, [], "prerendering calls nothing");
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
