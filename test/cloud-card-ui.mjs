// QA finding (a), 19.10 (sprint 5a): the «Облако» card while the owner's local generator starts — in the real
// editor, on a private offscreen instance (drive.mjs), with GARGONA_LOCAL_GEN=1 and a fake owner gateway
// (GARGONA_GATEWAY_DIR → a stand-in src/owner-local.ts the test tells when to fail or get ready):
//   - while it starts the card says «Запускаю локальный генератор…» (uz, en) at once, static, never a raw code;
//   - a failed start says why in words with «Ещё раз»; «Ещё раз» starts it again (cloud.status {retry: true});
//   - once it is ready the card lists the models by itself, within one 3 s ask;
//   - the card's DOM in ru, uz and en never holds `cloud_` or an English gateway sentence; refusal codes of a
//     models call or a run (no_quote, price_changed, insufficient_credits, cloud_starting, an unknown one) are
//     shown in words; an «unknown» launch says the job may have started, asks for the balance again and keeps the
//     button off for that same launch until the prompt changes (13 №400);
//   - Gargona's gateway out of reach (cloud.status failed, local: false): «the cloud is not available» with «Try
//     again», never the local generator's words; remote by now: the models asked again at once, no starting screen;
//   - Gargona's paid gateway (a loopback stub) is never asked (№405); the dummy FAL_KEY never reaches the log.
//   - part 2: the spend question of a per-unit model (CloudConfirm.tsx) shows the unit line under the price
//     («Расчёт», uz «Hisob», en «Breakdown») and the 3D kind; «Да» is armed after 600 ms; a double click is one yes.
//   - part 3: «Любая модель fal» only when cloud.status says ownerLocal; «Найти» → the first endpoint's fields →
//     the estimate's price («оптом $X · ваш ключ fal») before any run button → the run with that price as
//     maxCredits; a changed input drops the price; bad JSON and a refusal in words (ru, uz, en labels); an
//     invalid_params refusal names the field; «unknown» drops the price (no live run button) and asks for the
//     balance; an endpoint that delivers no file says so and offers no price.
// Build first (npm run build:main; the renderer: dist/renderer or GARGONA_RENDERER_DIR), then:
//   GARGONA_OFFSCREEN=1 node test/cloud-card-ui.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launch } from "./lib/drive.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-card-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// ---- the fake owner gateway: waits for the test's word (ctl/fail → exit 1, ctl/go → ready) ----
const gwDir = path.join(tmp, "gw");
const ctl = path.join(tmp, "ctl");
fs.mkdirSync(path.join(gwDir, "src"), { recursive: true });
fs.mkdirSync(ctl, { recursive: true });
fs.writeFileSync(path.join(gwDir, "package.json"), JSON.stringify({ type: "module", private: true }));
const MODELS = [
  { model: "seedance-t2v", title: "Seedance 2.5", kind: "image", tier: "api", credits: 6, ourUsd: 0.06, wholesaleUsd: 0.04, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "seedance25", variant: "t2v", pricing: { unit: "job", creditsPerUnit: 6, minCredits: 0, maxUnits: 1, usdPerUnit: 0.04 }, inputs: { prompt: { max: 2000, required: true } }, unverified: false, retireAt: null, ownerLocalOnly: false },
];
fs.writeFileSync(
  path.join(gwDir, "src", "owner-local.ts"),
  `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const ctl = process.env.FAKE_GW_CTL || "";
const token = process.env.GATEWAY_OWNER_TOKEN || "";
fs.writeFileSync(path.join(ctl, "pid-" + process.pid), String(Date.now()));
const MODELS = ${JSON.stringify(MODELS)};
let server = null;
const stop = () => {
  try { if (server) server.close(); } catch {}
  process.exit(0);
};
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.on("error", stop);
process.stdin.resume();
const listen = () => {
  server = http.createServer((req, res) => {
    const send = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
    if (req.url === "/health") return send(200, { ok: true });
    if (req.headers.authorization !== "Bearer " + token) return send(401, { error: "unauthorized" });
    const u = new URL(req.url || "/", "http://x");
    if (u.pathname === "/v1/models") return send(200, { closed: false, creditUsd: 0.01, models: MODELS });
    const m = /^\\/v1\\/models\\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const x = MODELS.find((y) => y.model === decodeURIComponent(m[1]));
      return x ? send(200, x) : send(404, { error: "unknown_model" });
    }
    if (u.pathname === "/v1/balance") return send(200, { available: 500, held: 0, local: { providers: ["fal"] } });
    fs.writeFileSync(path.join(ctl, "unexpected-" + Date.now()), req.method + " " + req.url);
    send(404, { error: "not_found" });
  });
  server.listen(0, "127.0.0.1", () => process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"));
};
const tick = setInterval(() => {
  if (fs.existsSync(path.join(ctl, "fail"))) {
    clearInterval(tick);
    process.stderr.write("fake gateway: told to fail\\n");
    process.exit(1);
  }
  if (fs.existsSync(path.join(ctl, "go"))) {
    clearInterval(tick);
    listen();
  }
}, 100);
`,
);

// ---- Gargona's paid gateway: a stub that must stay silent ----
const paid = [];
const paidServer = http.createServer((req, res) => {
  paid.push(`${req.method} ${req.url}`);
  res.writeHead(500, { "content-type": "application/json" });
  res.end('{"error":"paid_gateway_must_not_be_called"}');
});
await new Promise((r) => paidServer.listen(0, "127.0.0.1", r));

const FAL_DUMMY = "dummy-id-5c1e:dummy-secret-for-tests-7a2b9";
// a code (any snake_case word: cloud_starting, no_quote, …) or a sentence of the main process / the gateway
const RAW = /\b[a-z]+(?:_[a-z]+)+\b|GARGONA_|reason=|paid gateway|try again in a moment|the local gateway|did not start \(|exit code|\bgateway\b/i;
const seen = []; // every card text the test looked at: [lang, text]
let g = null;
try {
  g = await launch({
    home: path.join(tmp, "home"),
    start: "workspace",
    lang: "ru",
    rendererDir: process.env.GARGONA_RENDERER_DIR || undefined,
    env: { GARGONA_LOCAL_GEN: "1", GARGONA_GATEWAY_DIR: gwDir, GARGONA_NODE: process.execPath, FAKE_GW_CTL: ctl, FAL_KEY: FAL_DUMMY, GARGONA_GATEWAY_URL: `http://127.0.0.1:${paidServer.address().port}` },
  });
  let lang = "ru";
  const openHeads = () => g.eval(`(() => { const t = document.querySelector('[role="tab"][data-value="heads"]'); if (t && t.getAttribute('aria-selected') !== 'true') t.click(); return !!t; })()`);
  const card = async () => {
    const c = await g.eval(`(() => { const c = document.querySelector('[data-cloud-head]'); return c ? { available: c.dataset.available, text: c.textContent, retry: c.querySelector('[data-cloud-local-retry]')?.textContent || null, reason: c.querySelector('[data-cloud-local-reason]')?.dataset.cloudLocalReason || null, busy: c.getAttribute('aria-busy'), anim: [...c.querySelectorAll('*')].filter((e) => getComputedStyle(e).animationName !== 'none').length } : null; })()`).catch(() => null);
    if (c) seen.push([lang, c.text]);
    return c;
  };
  const waitCard = async (want, ms) => {
    const end = Date.now() + ms;
    let c = null;
    while (Date.now() < end) {
      await openHeads().catch(() => {});
      c = await card();
      if (c && c.available === want) return c;
      await sleep(150);
    }
    return c;
  };
  const setLang = async (l) => {
    await g.setUi({ lang: l });
    lang = l;
  };

  // ---- A. starting: the words at once, in three languages ----
  await openHeads();
  const a = await waitCard("starting", 8000);
  ok(a?.available === "starting" && /Запускаю локальный генератор…/.test(a.text) && a.busy === "true" && a.anim === 0, `A. ru: «Запускаю локальный генератор…», static (${JSON.stringify(a && { available: a.available, text: a.text.slice(0, 120), anim: a.anim })})`);
  await setLang("uz");
  const au = await waitCard("starting", 8000);
  ok(au?.available === "starting" && /Mahalliy generator ishga tushirilmoqda…/.test(au.text) && /oʻzi/.test(au.text), `A. uz: «Mahalliy generator ishga tushirilmoqda…» (${au?.text.slice(0, 120)})`);
  await setLang("en");
  const ae = await waitCard("starting", 8000);
  ok(ae?.available === "starting" && /Starting the local generator…/.test(ae.text), `A. en: «Starting the local generator…» (${ae?.text.slice(0, 120)})`);
  await sleep(6500); // past the 5 s of note 27 X3 and two asks: still the same static words
  const still = await card();
  ok(still?.available === "starting" && still.anim === 0 && /Starting the local generator…/.test(still.text), "A. after 6.5 s and two asks: the same static words, nothing animated");

  // ---- B. the start fails: words and «Ещё раз» ----
  fs.writeFileSync(path.join(ctl, "fail"), "1");
  const b = await waitCard("down", 8000);
  ok(b?.available === "down" && b.reason === "crashed" && /The local generator is not running: it stopped while starting/.test(b.text) && b.retry === "Try again", `B. en: the failure in words with «Try again» (${b?.text.slice(0, 140)})`);
  await setLang("ru");
  const br = await waitCard("down", 8000);
  ok(br?.available === "down" && /Локальный генератор не работает: он остановился при запуске/.test(br.text) && br.retry === "Ещё раз", `B. ru: «Локальный генератор не работает: …» and «Ещё раз» (${br?.text.slice(0, 140)})`);
  await setLang("uz");
  const bu = await waitCard("down", 8000);
  ok(bu?.available === "down" && /Mahalliy generator ishlamayapti: u ishga tushayotganda toʻxtadi/.test(bu.text) && bu.retry === "Yana urinish", `B. uz: the failure and «Yana urinish» (${bu?.text.slice(0, 140)})`);

  // ---- C. «Ещё раз», then ready: the models come by themselves within one ask ----
  fs.rmSync(path.join(ctl, "fail"));
  await setLang("ru");
  await waitCard("down", 8000);
  await g.eval(`document.querySelector('[data-cloud-local-retry]').click(); 1`);
  const c = await waitCard("starting", 3000);
  ok(c?.available === "starting" && /Запускаю локальный генератор…/.test(c.text), `C. «Ещё раз» starts it again: «Запускаю…» (${c?.text.slice(0, 80)})`);
  await sleep(1500);
  const t0 = Date.now();
  fs.writeFileSync(path.join(ctl, "go"), "1");
  const ready = await waitCard("true", 9000);
  const took = Date.now() - t0;
  ok(ready?.available === "true" && took <= 5500, `C. ready: the card lists the models by itself within one 3 s ask (${took} ms)`);
  const listed = await g.eval(`(() => { const c = document.querySelector('[data-cloud-head]'); return { price: c.querySelector('[data-cloud-price]')?.textContent || '', local: c.querySelector('[data-cloud-local]')?.textContent || '', run: !!c.querySelector('[data-cloud-run]') }; })()`);
  ok(/у нас 6 кр\./.test(listed.price) && /Локальная генерация: fal по вашему ключу/.test(listed.local) && listed.run, `C. the model with its price and the local line (${JSON.stringify(listed)})`);
  const status = await g.rpc("cloud.status", {});
  ok(status.state === "ready" && status.local === true, `C. cloud.status: ready (${JSON.stringify(status).slice(0, 80)})`);

  // ---- D. refusal codes in words (the editor's methods swapped in the page: window.__gargonaCloud) ----
  const typeIn = (sel, v) =>
    g.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 0; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  const remount = async () => {
    await g.eval(`document.querySelector('[role="tab"][data-value="brain"]')?.click(); 1`);
    await sleep(200);
    await openHeads();
    await sleep(300);
  };
  const MODEL = `{ id: 'seedance-t2v', kind: 'image', label: 'Seedance', price: { wholesaleUsd: 0.04, credits: 6 } }`;
  const runWith = async (error) => {
    await g.eval(`window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { result: { models: [${MODEL}] } } : m === 'cloud.balance' ? { result: { total: 200 } } : m === 'cloud.generate' ? { error: ${JSON.stringify(error)} } : { error: 'unknown command ' + m }); 1`);
    await remount();
    await g.eval(`(() => { const ta = document.querySelector('.ch-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'кот'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await sleep(150);
    await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
    await g.waitFor(`document.querySelector('[data-cloud-error="run"], [data-cloud-short]')`, 3000);
    await card();
    return g.eval(`(document.querySelector('[data-cloud-error="run"]') || document.querySelector('[data-cloud-short]'))?.textContent || ''`);
  };
  await g.eval(`window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { error: 'no_quote: the price of veo3 could not be fetched (the gateway answered 500), so nothing was started. Try again.' } : { error: 'unknown command ' + m }); 1`);
  await remount();
  await g.waitFor(`document.querySelector('[data-cloud-error="models"]')`, 3000);
  await card();
  const dq = await g.eval(`document.querySelector('[data-cloud-error="models"]')?.textContent || ''`);
  ok(/Облако не ответило: цена не пришла — без цены запуск невозможен/.test(dq) && !/no_quote|gateway/.test(dq), `D. a models refusal in words («${dq}»)`);
  const dp = await runWith("price_changed: The price of veo3 rose to 500 cr., above what was agreed (480 cr.): the generation was not started.");
  ok(/Не запустилось: цена изменилась — проверьте новую и запустите снова/.test(dp), `D. price_changed in words («${dp}»)`);
  const dw = await runWith("weird_new_code: The gateway refused it for a reason this build does not know.");
  ok(/Не запустилось: облако не смогло это сделать/.test(dw) && !/weird|gateway/.test(dw), `D. an unknown code gets the generic line («${dw}»)`);
  const di = await runWith("insufficient_credits: Не хватает кредитов: нужно 6 кр. Пополнить можно в кабинете на сайте.");
  ok(/Не хватает кредитов: нужно 6 кр\. · Пополнить можно в кабинете на сайте/.test(di) && !/insufficient_credits/.test(di), `D. insufficient_credits: the need and where to top up («${di}»)`);
  // an «unknown» launch (the answer lost, the job may exist): said so, the balance asked again, and the button off
  // for that same launch until the prompt changes (13 №400: no second job by one more click)
  await g.eval(`window.__bal = 0; window.__gens = 0; window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { result: { models: [${MODEL}] } } : m === 'cloud.balance' ? (window.__bal++, { result: { total: 200 } }) : m === 'cloud.generate' ? (window.__gens++, { result: { jobId: null, status: 'unknown', credits: 6, idempotencyKey: 'gargona-0000', error: 'The gateway did not confirm the job (timeout). It may still run: check the balance before trying again.' } }) : { error: 'unknown command ' + m }); 1`);
  await remount();
  await g.waitFor(`document.querySelector('[data-cloud-run]')`, 3000);
  await typeIn(".ch-prompt", "кот");
  await sleep(150);
  const bal0 = await g.eval(`window.__bal`);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-unknown]')`, 3000);
  await sleep(200);
  const unk = await g.eval(`({ text: document.querySelector('[data-cloud-unknown]')?.textContent || '', off: !!document.querySelector('[data-cloud-run]')?.disabled, err: !!document.querySelector('[data-cloud-error="run"]'), bal: window.__bal })`);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await sleep(200);
  const gens1 = await g.eval(`window.__gens`);
  await typeIn(".ch-prompt", "кот на крыше");
  await sleep(150);
  const onAgain = await g.eval(`!document.querySelector('[data-cloud-run]')?.disabled`);
  seen.push(["ru", unk.text]);
  ok(unk.text === "Запуск не подтверждён — задача могла начаться. Проверьте баланс, прежде чем запускать снова" && unk.off && !unk.err && unk.bal > bal0 && gens1 === 1 && onAgain, `D. «unknown»: «${unk.text}», the balance asked again, the same launch not offered again (${gens1} launch), a changed prompt is (${onAgain})`);
  await setLang("en");
  const de = await runWith("cloud_starting: the local gateway is still starting (GARGONA_LOCAL_GEN=1: Gargona's paid gateway is not used instead).");
  ok(/Did not start: the local generator is still starting/.test(de) && !/GARGONA|gateway/.test(de), `D. en: cloud_starting at the run in words («${de}»)`);

  // ---- D2. Gargona's gateway out of reach (cloud.status failed with local: false): its own words and «Try again»,
  //      never the local generator's; remote / ready by now: the models are asked again at once, no starting screen ----
  await g.eval(`window.__gs = { models: 0, fail: true }; window.__gargonaCloud.mock(async (m) => {
    if (m === 'cloud.models') { window.__gs.models++; return window.__gs.fail ? { error: 'cloud_unavailable: the licence token could not be fetched (network)' } : { result: { models: [${MODEL}] } }; }
    if (m === 'cloud.status') return { result: window.__gs.fail ? { state: 'failed', detail: 'the licence token could not be fetched', local: false } : { state: 'remote' } };
    if (m === 'cloud.balance') return { result: { total: 200 } };
    return { error: 'unknown command ' + m };
  }); 1`);
  await remount();
  const un = await waitCard("unavailable", 4000);
  const retryLabel = await g.eval(`document.querySelector('[data-cloud-retry]')?.textContent || null`);
  ok(un?.available === "unavailable" && /The cloud is not available now/.test(un.text) && !/local generator/i.test(un.text) && retryLabel === "Try again", `D2. Gargona's gateway out of reach: its own words with «${retryLabel}», not the local generator's (${un?.text.slice(0, 100)})`);
  const asks0 = await g.eval(`window.__gs.models`);
  await g.eval(`window.__gs.fail = false; document.querySelector('[data-cloud-retry]').click(); 1`);
  const back = await waitCard("true", 3000);
  const asks1 = await g.eval(`window.__gs.models`);
  ok(back?.available === "true" && asks1 === asks0 + 1, `D2. «Try again» asks the models again and lists them (${asks1 - asks0} ask)`);
  await g.eval(`window.__gs = { models: 0, first: true }; window.__sawStarting = false; new MutationObserver(() => { if (document.querySelector('[data-cloud-head][data-available="starting"]')) window.__sawStarting = true; }).observe(document.body, { subtree: true, childList: true, attributes: true }); window.__gargonaCloud.mock(async (m) => {
    if (m === 'cloud.models') { window.__gs.models++; if (window.__gs.first) { window.__gs.first = false; return { error: 'cloud_unavailable: not yet' }; } return { result: { models: [${MODEL}] } }; }
    if (m === 'cloud.status') return { result: { state: 'remote' } };
    if (m === 'cloud.balance') return { result: { total: 200 } };
    return { error: 'unknown command ' + m };
  }); 1`);
  await remount();
  const t2 = Date.now();
  const listedAgain = await waitCard("true", 3000);
  const d2 = await g.eval(`({ asks: window.__gs.models, starting: window.__sawStarting })`);
  ok(listedAgain?.available === "true" && Date.now() - t2 < 2500 && d2.asks === 2 && d2.starting === false, `D2. remote by now: the models asked again at once (${d2.asks} asks), never «Starting the local generator…»`);
  await g.eval(`window.__gargonaCloud.mock(null); 1`);

  // ---- E. the spend question of a per-unit model (CloudConfirm.tsx, part 2): the unit line under the price,
  //      «Да» armed only after 600 ms (13 №435), a double click is one answer; the label in ru, uz and en ----
  await setLang("ru");
  await g.eval(`window.__cc = []; window.__gargonaCloudConfirm.mock(async (m, p) => { window.__cc.push([m, p]); return { result: { ok: true } }; }); 1`);
  const ask = (id, extra = {}) =>
    g.eval(`window.__gargonaCloudConfirm.push(Object.assign({ id: ${JSON.stringify(id)}, client: 'Claude Code', kind: '3d', model: 'mesh', credits: 60, priceLine: 'оптом $0,36 · у нас 60 кр. (≈ $0,60)', unitLine: '6 с × 10 кр.' }, ${JSON.stringify(extra)}, { expiresAt: Date.now() + 60000 })); 1`);
  const look = (id) =>
    g.eval(`(() => { const b = document.querySelector('[data-cloud-confirm="${id}"]'); const y = document.querySelector('[data-cloud-confirm-yes]'); return b ? { units: b.querySelector('[data-cloud-confirm-units]')?.textContent || '', labels: [...b.querySelectorAll('dt')].map((x) => x.textContent), text: b.textContent, armed: !!y && !y.disabled } : null; })()`);
  await ask("cc-unit-1");
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-unit-1"]')`, 3000);
  const e1 = await look("cc-unit-1");
  ok(e1 && e1.units === "6 с × 10 кр." && e1.labels.includes("Расчёт") && /3D-модель · mesh/.test(e1.text) && !e1.armed, `E. ru: the unit line «${e1?.units}» under «Расчёт», the kind «3D-модель», «Да» not armed yet`);
  await g.eval(`document.querySelector('[data-cloud-confirm-yes]')?.click(); 1`);
  await sleep(750);
  const early = await g.eval(`window.__cc.filter((x) => x[0] === 'cloud.confirmAnswer').length`);
  const armedNow = (await look("cc-unit-1"))?.armed;
  await g.eval(`(() => { const y = document.querySelector('[data-cloud-confirm-yes]'); y.click(); y.click(); return 1; })()`);
  await sleep(300);
  const sent = await g.eval(`window.__cc.filter((x) => x[0] === 'cloud.confirmAnswer')`);
  ok(early === 0 && armedNow === true && sent.length === 1 && sent[0][1].id === "cc-unit-1" && sent[0][1].yes === true, `E. a click before 600 ms says nothing; then a double click is one yes (${sent.length} answer)`);
  // setUi reloads the page: the mock goes in again after each language change
  const mockCc = () => g.eval(`window.__cc = []; window.__gargonaCloudConfirm.mock(async (m, p) => { window.__cc.push([m, p]); return { result: { ok: true } }; }); 1`);
  const noAnswer = async (id) => {
    await g.eval(`document.querySelector('[data-cloud-confirm-no]')?.click(); 1`);
    await sleep(300);
    return g.eval(`window.__cc.filter((x) => x[0] === 'cloud.confirmAnswer' && x[1].id === ${JSON.stringify(id)}).map((x) => x[1])`);
  };
  await setLang("en");
  await mockCc();
  await ask("cc-unit-2", { kind: "voice", model: "tts", credits: 75, priceLine: "wholesale $0.50 · with us 75 cr. (≈ $0.75)", unitLine: "2500 chars × 30 cr. per 1,000" });
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-unit-2"]')`, 3000);
  const e2 = await look("cc-unit-2");
  const no2 = await noAnswer("cc-unit-2");
  await setLang("uz");
  await mockCc();
  await ask("cc-unit-3");
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-unit-3"]')`, 3000);
  const e3 = await look("cc-unit-3");
  const no3 = await noAnswer("cc-unit-3");
  ok(e2?.labels.includes("Breakdown") && e2.units === "2500 chars × 30 cr. per 1,000" && e3?.labels.includes("Hisob") && /3D model · mesh/.test(e3.text) && no2.length === 1 && no2[0].yes === false && no3.length === 1 && no3[0].yes === false, `E. en «Breakdown», uz «Hisob»; «No» answers at once (${no2.length + no3.length} answers)`);
  await g.eval(`window.__gargonaCloudConfirm.mock(null); 1`);
  await setLang("ru");

  // ---- F. «Любая модель fal» (part 3): only when cloud.status says ownerLocal; find → the first endpoint's
  //      fields → the price from the estimate («оптом $X · ваш ключ fal») → the run with that price as
  //      maxCredits; a changed input needs a new price; a refusal and bad JSON in words, never a code ----
  const falMock = (owner) =>
    g.eval(`window.__falCalls = []; window.__falEstimateError = null; window.__falGenUnknown = false; window.__falNoFile = false; window.__gargonaCloud.mock(async (m, p) => {
      window.__falCalls.push([m, p]);
      if (m === 'cloud.models') return { result: { models: [${MODEL}] } };
      if (m === 'cloud.balance') return { result: { total: 200 } };
      if (m === 'cloud.status') return { result: { state: 'ready', local: true, ownerLocal: ${owner} } };
      if (m === 'cloud.fal.models') return { result: { models: [{ endpointId: 'fal-ai/flux/dev', title: 'FLUX.1 [dev]', kind: 'image' }, { endpointId: 'fal-ai/kling/i2v', title: 'Kling' }] } };
      if (m === 'cloud.fal.schema') return window.__falNoFile ? { result: { endpointId: p.endpointId, outputKind: null, runs: false, input: { type: 'object', properties: { prompt: { type: 'string' } }, required: [] }, fileFields: [], addressFields: [] } } : { result: { endpointId: p.endpointId, kind: 'image', input: { type: 'object', properties: { prompt: { type: 'string' }, num_inference_steps: { type: 'integer' }, image_url: { type: 'string', 'x-gargona-file': 'image' } }, required: ['prompt'] }, fileFields: [{ field: 'image_url', media: 'image', list: false }], addressFields: [] } };
      if (m === 'cloud.fal.estimate') return window.__falEstimateError ? { error: window.__falEstimateError } : { result: { endpointId: p.endpointId, credits: 3, priceLine: 'оптом $0,025 · ваш ключ fal' } };
      if (m === 'cloud.generate') return window.__falGenUnknown ? { result: { jobId: null, status: 'unknown', credits: 3, falEndpoint: p.falEndpoint, idempotencyKey: 'gargona-0001', gateway: { local: true, url: 'http://127.0.0.1:9' }, error: 'The gateway did not confirm the job (timeout).' } } : { result: { jobId: 'job-fal-1', status: 'submitted', credits: 3 } };
      if (m === 'cloud.job') return { result: { jobId: 'job-fal-1', status: 'submitted' } };
      return { error: 'unknown command ' + m };
    }); 1`);
  const falText = (sel) => g.eval(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
  await falMock(false);
  await remount();
  await g.waitFor(`document.querySelector('[data-cloud-run]')`, 3000);
  await sleep(300);
  ok((await g.eval(`!!document.querySelector('[data-cloud-fal-open]')`)) === false, "F. without the owner's local mode the card offers no «Любая модель fal»");
  await falMock(true);
  await remount();
  await g.waitFor(`document.querySelector('[data-cloud-fal-open]')`, 3000);
  const openLabel = await falText("[data-cloud-fal-open]");
  await g.eval(`document.querySelector('[data-cloud-fal-open]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-find]')`, 2000);
  await typeIn("[data-cloud-fal-q]", "flux");
  await sleep(100);
  await g.eval(`document.querySelector('[data-cloud-fal-find]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-fields]')`, 3000);
  const fields = await falText("[data-cloud-fal-fields]");
  const falCalls1 = await g.eval(`window.__falCalls.filter((x) => x[0].startsWith('cloud.fal.')).map((x) => x[0] + ' ' + JSON.stringify(x[1]))`);
  ok(openLabel === "Любая модель fal" && /Поля: prompt\*, num_inference_steps, image_url/.test(fields || "") && falCalls1.join(" | ") === 'cloud.fal.models {"q":"flux"} | cloud.fal.schema {"endpointId":"fal-ai/flux/dev"}', `F. «Любая модель fal»: «Найти» lists the catalogue and opens the first endpoint's fields («${fields}»; ${falCalls1.join(" | ")})`);
  await typeIn("[data-cloud-fal-prompt]", "кот");
  await typeIn("[data-cloud-fal-input]", '{"num_inference_steps": 20}');
  await sleep(100);
  const noRunYet = await g.eval(`!document.querySelector('[data-cloud-fal-run]')`);
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-price]')`, 3000);
  const price = await falText("[data-cloud-fal-price]");
  const runLabel = await falText("[data-cloud-fal-run]");
  ok(noRunYet && price === "оптом $0,025 · ваш ключ fal · 3 кр." && runLabel === "Запустить за 3 кр.", `F. no run button before the price; then «${price}» and «${runLabel}»`);
  await g.eval(`document.querySelector('[data-cloud-fal-run]').click(); 1`);
  await g.waitFor(`window.__falCalls.some((x) => x[0] === 'cloud.generate')`, 3000);
  await sleep(200);
  const gen = await g.eval(`window.__falCalls.find((x) => x[0] === 'cloud.generate')[1]`);
  const jobShown = await g.eval(`!!document.querySelector('[data-cloud-job]')`);
  ok(gen.kind === "image" && gen.model === "fal.any" && gen.falEndpoint === "fal-ai/flux/dev" && gen.falInput.prompt === "кот" && gen.falInput.num_inference_steps === 20 && gen.maxCredits === 3 && jobShown, `F. the run: cloud.generate {model: fal.any, falEndpoint, falInput, maxCredits = the price} and the job in the list (${JSON.stringify(gen)})`);
  await typeIn("[data-cloud-fal-input]", '{"num_inference_steps": 30}');
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-price]')`, 3000);
  await typeIn("[data-cloud-fal-input]", '{"num_inference_steps": 40}');
  await sleep(150);
  ok((await g.eval(`!document.querySelector('[data-cloud-fal-price]') && !document.querySelector('[data-cloud-fal-run]')`)) === true, "F. an input changed after the price: no price and no run button until it is asked again");
  await typeIn("[data-cloud-fal-input]", "{");
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-error]')`, 3000);
  const badJson = await falText("[data-cloud-fal-error]");
  await typeIn("[data-cloud-fal-input]", "{}");
  await g.eval(`window.__falEstimateError = "local_only: «Any fal model» works only in the owner's local mode (GARGONA_LOCAL_GEN=1, through the local gateway): fal's own catalogue never runs through Gargona's gateway. Nothing was sent."; 1`);
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`/доступно только/.test(document.querySelector('[data-cloud-fal-error]')?.textContent || '')`, 3000);
  const refused = await falText("[data-cloud-fal-error]");
  seen.push(["ru", badJson || ""], ["ru", refused || ""]);
  ok(/^Не получилось: поля должны быть объектом JSON/.test(badJson || "") && refused === "Не получилось: доступно только в локальном режиме владельца", `F. bad JSON and a refusal in words («${badJson}» / «${refused}»)`);
  // an invalid_params refusal names the field the owner typed wrong (fal's ASCII field name), never the code
  await g.eval(`window.__falEstimateError = "invalid_params: falInput.strength is not an input of fal-ai/flux/dev (cloud_fal_schema lists its fields)"; 1`);
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`/strength/.test(document.querySelector('[data-cloud-fal-error]')?.textContent || '')`, 3000);
  const fieldErr = await falText("[data-cloud-fal-error]");
  seen.push(["ru", fieldErr || ""]);
  ok(fieldErr === "Не получилось: модель не принимает такие настройки — поле strength", `F. invalid_params names its field («${fieldErr}»)`);
  // «unknown»: the launch not confirmed — said so, the price dropped (no live run button), the balance asked again
  await g.eval(`window.__falEstimateError = null; window.__falGenUnknown = true; 1`);
  await g.eval(`document.querySelector('[data-cloud-fal-estimate]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-run]')`, 3000);
  const balBefore = await g.eval(`window.__falCalls.filter((x) => x[0] === 'cloud.balance').length`);
  await g.eval(`document.querySelector('[data-cloud-fal-run]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-unknown]')`, 3000);
  await sleep(200);
  const fu = await g.eval(`({ text: document.querySelector('[data-cloud-fal-unknown]')?.textContent || '', run: !!document.querySelector('[data-cloud-fal-run]'), price: !!document.querySelector('[data-cloud-fal-price]'), error: !!document.querySelector('[data-cloud-fal-error]'), bal: window.__falCalls.filter((x) => x[0] === 'cloud.balance').length, gens: window.__falCalls.filter((x) => x[0] === 'cloud.generate').length })`);
  seen.push(["ru", fu.text]);
  ok(fu.text === "Запуск не подтверждён — задача могла начаться. Проверьте баланс, прежде чем запускать снова" && !fu.run && !fu.price && !fu.error && fu.bal > balBefore, `F. «unknown»: «${fu.text}», no price and no run button until a new price (${fu.gens} launches), the balance asked again`);
  // an endpoint that delivers no file: said so, no price to ask
  await g.eval(`window.__falGenUnknown = false; window.__falNoFile = true; document.querySelector('[data-cloud-fal-find]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-fal-nofile]')`, 3000);
  const nf = await g.eval(`({ text: document.querySelector('[data-cloud-fal-nofile]')?.textContent || '', estimate: !!document.querySelector('[data-cloud-fal-estimate]') })`);
  seen.push(["ru", nf.text]);
  ok(/^Эта модель fal не делает ни картинки, ни видео, ни звука, ни 3D/.test(nf.text) && !nf.estimate, `F. an endpoint that delivers no file: «${nf.text}», no «Узнать цену»`);
  for (const [l, want] of [
    ["uz", "Istalgan fal modeli"],
    ["en", "Any fal model"],
  ]) {
    await setLang(l);
    await falMock(true);
    await remount();
    await g.waitFor(`document.querySelector('[data-cloud-fal-open]')`, 3000);
    const label = await falText("[data-cloud-fal-open]");
    ok(label === want, `F. ${l}: «${label}»`);
  }
  await g.eval(`window.__gargonaCloud.mock(null); 1`);
  await setLang("ru");

  // ---- never a raw code, never the paid gateway, never the key ----
  const bad = seen.filter(([, text]) => RAW.test(text));
  ok(seen.length > 10 && bad.length === 0, `the card's DOM never held a code or an English gateway sentence (${seen.length} looks; ${bad.slice(0, 2).map(([l, x]) => `${l}: ${x.slice(0, 100)}`).join(" | ") || "none"})`);
  const langs = new Set(seen.map(([l]) => l));
  ok(langs.has("ru") && langs.has("uz") && langs.has("en"), `…looked at in ru, uz and en (${[...langs].join(", ")})`);
  const cloudPaid = paid.filter((x) => /\/v1\//.test(x));
  ok(cloudPaid.length === 0, `Gargona's paid gateway was never asked for the cloud (${cloudPaid.join(", ") || "0 calls"})`);
  const unexpected = fs.readdirSync(ctl).filter((f) => f.startsWith("unexpected-"));
  ok(unexpected.length === 0, `the fake gateway got only what the card needs (${unexpected.length} other calls)`);
  const log = g.log();
  ok(!log.includes(FAL_DUMMY.split(":")[1]) && !log.includes(FAL_DUMMY), "the dummy FAL_KEY never reaches the app's output");
} catch (e) {
  ok(false, `the run finished (${e?.stack || e})${g ? `\n${g.log().slice(-1500)}` : ""}`);
} finally {
  if (g) g.close();
  paidServer.close();
  // the fake gateways stop when the app's end of their stdin closes; any left over (only ours) is killed
  const pids = fs.existsSync(ctl) ? fs.readdirSync(ctl).filter((f) => f.startsWith("pid-")).map((f) => Number(f.slice(4))) : [];
  for (let i = 0; i < 50 && pids.some(alive); i++) await sleep(200);
  for (const pid of pids.filter(alive)) {
    try {
      process.kill(pid);
    } catch {}
  }
  ok(pids.length >= 2 && !pids.some(alive), `the fake gateways (${pids.length} starts) are gone`);
  await sleep(300);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(fails ? `\n${fails} FAILED` : "\ncloud-card-ui: all ok");
process.exit(fails ? 1 : 0);
