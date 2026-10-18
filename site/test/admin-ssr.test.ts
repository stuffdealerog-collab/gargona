/**
 * The admin UI rendered without a browser (review of 18.10: the rebuilt admin had never been rendered): Vite bundles
 * test/fixtures/admin-ssr.tsx for Node, and every admin screen goes through renderToString in all three locales.
 * No window opens, nothing reaches the network (the fixture replaces fetch), the bundle lives in a temp folder.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("every admin screen renders on the server in ru, uz and en, with the new Founders/region tab, «Показать почту» and the passkey sheet", async () => {
  const { build } = await import("vite");
  const react = (await import("@vitejs/plugin-react")).default;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-admin-ssr-"));
  try {
    await build({
      configFile: false,
      root: ROOT,
      logLevel: "silent",
      plugins: [react()],
      ssr: { noExternal: true },
      build: {
        ssr: path.join(ROOT, "test", "fixtures", "admin-ssr.tsx"),
        outDir: out,
        emptyOutDir: true,
        minify: false,
        copyPublicDir: false,
        rollupOptions: { output: { entryFileNames: "admin-ssr.mjs" } },
      },
    });
    const mod = (await import(pathToFileURL(path.join(out, "admin-ssr.mjs")).href)) as {
      renderAll: (locale: "ru" | "uz" | "en") => Record<string, string>;
      fetchCalls: string[];
    };
    for (const locale of ["ru", "uz", "en"] as const) {
      const html = mod.renderAll(locale);
      for (const [name, h] of Object.entries(html)) {
        assert.ok(h.length > 20, `${locale}/${name} rendered`);
        // (an example address such as admin.gargona.uz is text, not a key)
        const text = h.replace(/admin\.gargona\.uz/g, "");
        assert.doesNotMatch(text, /\b(?:adminx|owner|op|admin|console|journal|grant|limits)\.[a-z_]+(?:\.[a-z_]+)*\b(?![^<]*>)/, `${locale}/${name}: no raw dictionary key leaks into the page`);
        assert.doesNotMatch(h, /\{(?:date|time|n|mode|left|next|outcome)\}/, `${locale}/${name}: every placeholder filled`);
      }
      // the owner's console has the new tab; the helper's too (reading)
      assert.match(html.console, /id="admin-tab-founders"/);
      assert.match(html.consoleSupport, /id="admin-tab-founders"/);
      assert.doesNotMatch(html.consoleSupport, /id="admin-tab-grants"/, "a helper never sees issuing");
      // Founders: the seats with their own numbers, a reservation with its date; the region requests
      assert.match(html.founders, /freemius/);
      assert.match(html.founders, /№(?:<!-- -->)?4/);
      assert.match(html.founders, /region-country-4/, "the owner answers an open request");
      assert.doesNotMatch(html.founders, /region-country-3/, "a resolved request has no answer form");
      assert.doesNotMatch(html.foundersSupport, /region-country-/, "a helper only reads");
      // the passkey sheet shows the region.resolve record in words
      assert.match(html.sheet, /UZ/);
      assert.match(html.sheet, /ru_by/);
    }
    // the dictionaries put non-breaking spaces after short words; React splits text with <!-- -->
    const ru = Object.fromEntries(Object.entries(mod.renderAll("ru")).map(([k, v]) => [k, v.replace(/\u00a0/g, " ").replace(/<!-- -->/g, "")]));
    assert.match(ru.founders, /Места Founders/);
    assert.match(ru.founders, /Заявки «Я не в России — проверить»/);
    assert.match(ru.founders, /отклонена/, "the stored outcome is said in words");
    assert.match(ru.sheet, /Решить заявку «Я не в России»\?/);
    assert.match(ru.session, /Карантин до \d/, "the quarantine date is formatted, not an ISO string");
    assert.doesNotMatch(ru.session, /2026-10-21T08:00:00/);
    assert.match(ru.elsewhere, /Админка — по своему адресу/);
    assert.match(ru.login, /Войти с passkey/);
    // «Показать почту» next to a masked address only
    assert.equal((ru.users.match(/Показать почту/g) ?? []).length, 1);
    assert.match(ru.users, /cu••••••@example.com/);
    assert.deepEqual(mod.fetchCalls, [], "rendering never calls the API");
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
