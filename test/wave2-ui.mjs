// The interface of sprint 4's engine features and R1.1 (stream 8, part 2) in the real editor, on private
// offscreen instances (drive.mjs; nothing reaches a real Claude, a gateway or the network):
//   node test/wave2-ui.mjs            (build first: npm run build:main && npx vite build)
//  Q. the price-confirm dialog for an outside client (cloud.confirm, E6.2): the client's name, the price line
//     «оптом / у нас» and the credits, a countdown; focus starts on the question and Enter never says yes;
//     «Да» → cloud.confirmAnswer {id, yes: true}, «Нет» → {yes: false}; the time running out closes it and
//     sends NOTHING; a question without a price has no «Да»; the done event closes it without an answer;
//     «Да» arms only after a moment on screen, and with two questions waiting a double click or a Space
//     after «Да» answers only the first (one cloud.confirmAnswer), the second stays open
//  L. the cloud card: «Локальная генерация: fal по вашему ключу» (a key-like value is never shown); text (д)
//     for a model the region cannot get, «Запустить <замена> за N кр.» sends allowSubstitute; a model without
//     a price has no start button at all
//  S. the Fast view says «Остановлено вами» / «Остановлено Claude» from FastRun.stoppedBy
//  A. an auto:true turn shows as Gargona's message, not the creator's (and ↑ does not recall it)
//  J. the connectors advice journal: rows with verdicts, «Почему не предложили?» sends connectors.whyNot; an
//     engine without the journal shows nothing
//  R. R1.1 on a first launch: the country question waits for the answer (no skip); Russia → the acknowledgement
//     with its version date, «Продолжить» only after the tick, the version written (agreements.jsonl); the
//     wizard keeps Claude Code and Claude Desktop, the cloud brain last with text (б) and no choose button
//     (note 23: unavailable there until R2.5); a failed brain.setMode leaves no cloud flag; Settings ›
//     Основные: the telemetry switch is off in ru_by; a second launch does not ask again
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, root } from "./lib/drive.mjs";

const fake = path.join(root, "test", "chat-fake-claude.mjs");
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// WAVE2_ONLY=R runs only the first-launch part (R)
const onlyR = process.env.WAVE2_ONLY === "R";
let g = onlyR ? null : await launch({ width: 1440, height: 900, lang: "ru", env: { GARGONA_CLAUDE: fake } });
if (g) try {
  await g.setUi({ motion: "studio" });
  await g.eval(`window.__sent = []; window.__gargonaBrain.intercept(async (text) => { window.__sent.push(text); return { ok: true, turnId: 't' + window.__sent.length }; }); 1`);
  await g.rpc("project.new", { name: "Волна 2", width: 1920, height: 1080, fps: 30 });
  await g.waitFor(`!document.getElementById('g-boot')`, 8000);

  // ── Q. the price-confirm dialog ──
  await g.eval(`window.__cc = []; window.__gargonaCloudConfirm.mock(async (m, p) => { window.__cc.push([m, p]); return { result: { ok: true } }; }); 1`);
  const ask = (id, { ttl = 60000, ...extra } = {}) => {
    const req = { id, client: "Claude Desktop", kind: "image", model: "flux-schnell", credits: 2, priceLine: "оптом $0.003 · у нас 2 кр.", ...extra };
    return g.eval(`window.__gargonaCloudConfirm.push(Object.assign(${JSON.stringify(req)}, { expiresAt: Date.now() + ${ttl} })); 1`);
  };
  await ask("cc-1");
  ok(await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-1"]')`, 3000), "Q. an outside client's generation opens the confirm dialog");
  await sleep(350);
  const q1 = await g.eval(`(() => { const b = document.querySelector('[data-cloud-confirm="cc-1"]'); const d = b.closest('[role="dialog"], .g-dialog') || document; return { text: b.textContent, price: b.querySelector('[data-cloud-confirm-price]')?.textContent, credits: b.querySelector('[data-cloud-confirm-credits]')?.dataset.cloudConfirmCredits, left: Number(b.querySelector('[data-cloud-confirm-left]')?.dataset.cloudConfirmLeft), yes: document.querySelector('[data-cloud-confirm-yes]')?.textContent.trim(), no: document.querySelector('[data-cloud-confirm-no]')?.textContent.trim(), focus: document.activeElement?.hasAttribute('data-cloud-confirm-body') }; })()`);
  ok(/Claude Desktop просит сгенерировать/.test(q1.text) && q1.price === "оптом $0.003 · у нас 2 кр." && q1.credits === "2" && /Картинка · flux-schnell/.test(q1.text), `Q. who, what, the price line and the credits (${JSON.stringify({ price: q1.price, credits: q1.credits })})`);
  ok(q1.left >= 58 && q1.left <= 60 && /Без ответа через \d+ с/.test(q1.text) && q1.yes === "Да, за 2 кр." && q1.no === "Нет", `Q. a countdown (${q1.left} s), «${q1.yes}» and «${q1.no}»`);
  ok(q1.focus, "Q. focus starts on the question, not on «Да»");
  ok(await g.waitFor(`document.querySelector('[data-cloud-confirm-yes][data-armed]')`, 3000), "Q. «Да» is armed after its moment on screen");
  // Enter on the question, and Enter on «Да» itself: nothing is sent (the keydown on «Да» is cancelled, so the
  // browser's own activation never happens)
  const enter = await g.eval(`(() => {
    const body = document.querySelector('[data-cloud-confirm-body]');
    body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    const yes = document.querySelector('[data-cloud-confirm-yes]'); yes.focus();
    const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
    yes.dispatchEvent(ev);
    return { prevented: ev.defaultPrevented, open: !!document.querySelector('[data-cloud-confirm="cc-1"]') };
  })()`);
  await sleep(300);
  ok(enter.prevented && enter.open && (await g.eval(`window.__cc.length`)) === 0, `Q. Enter does not mean yes (${JSON.stringify(enter)})`);
  await g.eval(`document.querySelector('[data-cloud-confirm-yes]').click(); 1`);
  await sleep(400);
  const yes = await g.eval(`({ cc: window.__cc.slice(), open: !!document.querySelector('[data-cloud-confirm="cc-1"]') })`);
  ok(yes.cc.length === 1 && yes.cc[0][0] === "cloud.confirmAnswer" && yes.cc[0][1].id === "cc-1" && yes.cc[0][1].yes === true && !yes.open, `Q. «Да» sends cloud.confirmAnswer {id, yes: true} and closes (${JSON.stringify(yes.cc)})`);
  await ask("cc-2");
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-2"] ') && document.querySelector('[data-cloud-confirm-no]')`, 3000);
  await sleep(300);
  await g.eval(`document.querySelector('[data-cloud-confirm-no]').click(); 1`);
  await sleep(400);
  const no = await g.eval(`window.__cc.slice(1)`);
  ok(no.length === 1 && no[0][0] === "cloud.confirmAnswer" && no[0][1].id === "cc-2" && no[0][1].yes === false, `Q. «Нет» sends {id, yes: false} (${JSON.stringify(no)})`);
  // the time runs out: the dialog closes and sends nothing
  await ask("cc-3", { ttl: 2200 });
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-3"]')`, 3000);
  const t0 = await g.eval(`Number(document.querySelector('[data-cloud-confirm-left]')?.dataset.cloudConfirmLeft)`);
  await sleep(3200);
  const expired = await g.eval(`({ open: !!document.querySelector('[data-cloud-confirm="cc-3"]'), sent: window.__cc.length, waiting: window.__gargonaCloudConfirm.waiting() })`);
  ok(t0 <= 3 && !expired.open && expired.sent === 2 && expired.waiting.length === 0, `Q. expiry closes the dialog and sends nothing (${JSON.stringify({ t0, ...expired })})`);
  // no price: no «Да» at all
  await ask("cc-4", { priceLine: "" });
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-4"]')`, 3000);
  await sleep(300);
  const noPriceQ = await g.eval(`({ yes: !!document.querySelector('[data-cloud-confirm-yes]'), warn: document.querySelector('[data-cloud-confirm="cc-4"] .cc-warn')?.textContent || '' })`);
  ok(!noPriceQ.yes && /без цены запуск невозможен/.test(noPriceQ.warn), `Q. a question without a price has no «Да» (${JSON.stringify(noPriceQ)})`);
  // the main process says it is over (answered elsewhere, timed out there): closed, nothing sent
  await g.eval(`window.__gargonaCloudConfirm.event({ type: 'confirmDone', id: 'cc-4', outcome: 'timeout' }); 1`);
  await sleep(400);
  ok(!(await g.eval(`!!document.querySelector('[data-cloud-confirm="cc-4"]')`)) && (await g.eval(`window.__cc.length`)) === 2, "Q. cloud.confirmDone closes the dialog without an answer");
  // the event's shape as the main process sends it ({type: "confirm", request}), handed to the dialog's handler
  // directly: the preload's «cloud» channel and index.ts's forwarding are stream 1's (see the info line below)
  await g.eval(`window.__gargonaCloudConfirm.event({ type: 'confirm', request: { id: 'cc-5', client: 'Claude Code', kind: 'video', model: 'kling', credits: 30, priceLine: 'оптом $0.05 · у нас 30 кр.', expiresAt: Date.now() + 60000 } }); 1`);
  ok(await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-5"]') && /Claude Code/.test(document.querySelector('[data-cloud-confirm="cc-5"]').textContent)`, 3000), "Q. a {type: 'confirm', request} event (through the test hook) opens the dialog");
  await g.eval(`document.querySelector('[data-cloud-confirm-no]').click(); 1`);
  await sleep(300);
  const chan = await g.eval(`(() => { try { const off = window.gargona.on('cloud', () => {}); if (typeof off === 'function') off(); return true; } catch { return false; } })()`);
  console.log(`  (info) the preload's «cloud» channel: ${chan ? "there" : "not there yet: stream 1's handoff (preload channel + index.ts forwarding cloud.confirm / cloud.confirmDone)"}`);

  // one yes is one question: two questions wait; «Да» on the first never approves the second
  const yesAt = `(() => { const r = document.querySelector('[data-cloud-confirm-yes]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
  // a double click: both clicks of the pair (the second in the same task, and the second ~90 ms later
  // landing where «Да» was — on the next question's dialog)
  await g.eval(`window.__cc = []; 1`);
  await ask("cc-6");
  await ask("cc-7", { client: "Claude Code", credits: 30, priceLine: "оптом $0.05 · у нас 30 кр." });
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-6"]') && document.querySelector('[data-cloud-confirm-yes][data-armed]')`, 3000);
  const dbl = await g.eval(`(async () => {
    const [x, y] = ${yesAt};
    const yes = document.querySelector('[data-cloud-confirm-yes]');
    yes.focus(); yes.click(); yes.click();
    await new Promise((r) => setTimeout(r, 90));
    const second = document.elementFromPoint(x, y)?.closest('button');
    second?.click();
    await new Promise((r) => setTimeout(r, 60));
    return { cc: window.__cc.slice(), shown: document.querySelector('[data-cloud-confirm]')?.dataset.cloudConfirm || null, waiting: window.__gargonaCloudConfirm.waiting(), secondYes: !!second?.hasAttribute('data-cloud-confirm-yes'), secondDisabled: !!second?.disabled, armed: !!document.querySelector('[data-cloud-confirm-yes][data-armed]') };
  })()`);
  ok(dbl.cc.length === 1 && dbl.cc[0][1].id === "cc-6" && dbl.cc[0][1].yes === true && dbl.shown === "cc-7" && dbl.waiting.join() === "cc-7" && !dbl.armed, `Q. a double click on «Да» answers only its own question; the next one stays open, «Да» not armed yet (${JSON.stringify(dbl)})`);
  await sleep(300);
  await g.eval(`document.querySelector('[data-cloud-confirm-no]').click(); 1`);
  await sleep(400);
  // Space right after the click (the editor's play key): it must not reach a «Да» of the next question
  await g.eval(`window.__cc = []; 1`);
  await ask("cc-8");
  await ask("cc-9", { client: "Claude Code", credits: 30, priceLine: "оптом $0.05 · у нас 30 кр." });
  await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-8"]') && document.querySelector('[data-cloud-confirm-yes][data-armed]')`, 3000);
  const space = await g.eval(`(async () => {
    const yes = document.querySelector('[data-cloud-confirm-yes]');
    yes.focus(); yes.click();
    await new Promise((r) => setTimeout(r, 40));
    // what a real Space does: keydown on the focused element, then a click when it is an enabled button
    const press = () => {
      const a = document.activeElement;
      const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      a?.dispatchEvent(ev);
      if (a instanceof HTMLButtonElement && !a.disabled && a.isConnected && !ev.defaultPrevented) a.click();
      return a?.hasAttribute('data-cloud-confirm-body') ? 'body:' + a.dataset.cloudConfirm : a?.tagName + (a?.hasAttribute('data-cloud-confirm-yes') ? ':yes' : '');
    };
    const first = press();
    await new Promise((r) => setTimeout(r, 120));
    const again = press();
    return { cc: window.__cc.slice(), shown: document.querySelector('[data-cloud-confirm]')?.dataset.cloudConfirm || null, waiting: window.__gargonaCloudConfirm.waiting(), first, again };
  })()`);
  ok(space.cc.length === 1 && space.cc[0][1].id === "cc-8" && space.shown === "cc-9" && space.waiting.join() === "cc-9" && space.first === "body:cc-9", `Q. Space right after «Да» does not approve the next question: focus is on its text (${JSON.stringify(space)})`);
  ok(await g.waitFor(`document.querySelector('[data-cloud-confirm="cc-9"]') && document.querySelector('[data-cloud-confirm-yes][data-armed]')`, 3000), "Q. the next question's own «Да» arms after its moment on screen");
  await g.eval(`document.querySelector('[data-cloud-confirm-no]').click(); window.__gargonaCloudConfirm.mock(null); 1`);
  await sleep(300);
  ok((await g.eval(`window.__gargonaCloudConfirm.waiting().length`)) === 0, "Q. nothing left waiting");

  // ── L. the cloud card: local generator, text (д), no button without a price ──
  await g.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((x) => /Головы/.test(x.textContent)); t && t.click(); return 1; })()`);
  await g.waitFor(`document.querySelector('[data-cloud-head]')`, 4000);
  await g.eval(`(() => {
    window.__gen = [];
    window.__gargonaCloud.mock(async (m, p) => {
      if (m === 'cloud.models') return { result: { local: { providers: ['fal', 'ab12cd34-ef56-7890-abcd-ef1234567890:0123456789abcdef0123456789abcdef'] }, models: [{ id: 'flux', kind: 'image', label: 'Flux', price: { wholesaleUsd: 0.003, credits: 3 } }, { id: 'veo', kind: 'image', label: 'Veo', available: false, substitute: { model: 'flux', credits: 3 }, price: { credits: 9 } }, { id: 'mystery', kind: 'image', label: 'Mystery' }] } };
      if (m === 'cloud.balance') return { result: { total: 100 } };
      if (m === 'cloud.generate') { window.__gen.push(p); return { error: 'no_route: test stops here' }; }
      return { error: 'unknown command ' + m };
    });
    return 1;
  })()`);
  const remount = async () => {
    await g.eval(`(() => { [...document.querySelectorAll('[role="tab"]')].find((x) => /Claude/.test(x.textContent))?.click(); return 1; })()`);
    await sleep(200);
    await g.eval(`(() => { [...document.querySelectorAll('[role="tab"]')].find((x) => /Головы/.test(x.textContent))?.click(); return 1; })()`);
    await g.waitFor(`document.querySelector('[data-cloud-head][data-available="true"]')`, 4000);
  };
  await remount();
  await g.waitFor(`document.querySelector('[data-cloud-local]')`, 3000);
  const local = await g.eval(`({ text: document.querySelector('[data-cloud-local]')?.textContent || '', card: document.querySelector('[data-cloud-head]')?.textContent || '' })`);
  ok(local.text === "Локальная генерация: fal по вашему ключу" && !/ab12cd34|0123456789abcdef/.test(local.card), `L. «${local.text}», and the key-like value is nowhere on the card`);
  const pick = async (label) => {
    await g.eval(`document.querySelector('.ch .g-select[aria-label="Модель"]').click(); 1`);
    await g.waitFor(`document.querySelector('.g-menu [role^="menuitem"]')`, 2000);
    await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].find((x) => x.textContent.includes(${JSON.stringify(label)}))?.click(); 1`);
    await sleep(250);
  };
  await pick("Veo");
  const sub = await g.eval(`({ text: document.querySelector('[data-cloud-sub]')?.textContent || '', run: document.querySelector('[data-cloud-run]')?.textContent.trim() || '', runSub: document.querySelector('[data-cloud-run]')?.dataset.cloudRunSub || '' })`);
  ok(/Модель Veo через Gargona в вашем регионе недоступна: её поставщик не обслуживает пользователей, которые там находятся\. Похожий результат даст Flux на наших серверах — 3 кр\. В паспорте клипа будет отметка о замене\./.test(sub.text), `L. text (д) for a model the region cannot get («${sub.text.slice(0, 90)}…»)`);
  ok(sub.run === "Запустить Flux за 3 кр." && sub.runSub === "flux", `L. the start button names the substitute and its price («${sub.run}»)`);
  await g.eval(`(() => { const ta = document.querySelector('.ch-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'кот'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(100);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await sleep(400);
  const gen = await g.eval(`window.__gen.slice()`);
  ok(gen.length === 1 && gen[0].model === "veo" && gen[0].allowSubstitute === "flux", `L. the run asks for the model with allowSubstitute = the named substitute (${JSON.stringify(gen)})`);
  ok(gen[0]?.maxCredits === 3, `L. the price on the button is the ceiling: maxCredits ${gen[0]?.maxCredits} (stream 5's cloud.generate stops a changed price)`);
  await pick("Mystery");
  const noBtn = await g.eval(`({ run: !!document.querySelector('[data-cloud-run]'), price: document.querySelector('[data-cloud-price]')?.textContent || '' })`);
  ok(!noBtn.run && /без цены запуск недоступен/.test(noBtn.price), `L. a model without a price has no start button at all (${JSON.stringify(noBtn)})`);
  await g.eval(`window.__gargonaCloud.mock(null); 1`);

  // ── J. the connectors advice journal ──
  await g.eval(`(() => {
    window.__why = [];
    window.__gargonaAdvice.mock(async (m, p) => {
      if (m === 'connectors.adviceLog') return { result: { entries: [
        { at: Date.now() - 180000, capability: 'x.future_cap', connector: 'mystery_head', verdict: 'some_new_verdict' },
        { at: Date.now() - 120000, capability: 'voice.clone', connector: 'elevenlabs', verdict: 'gap', reason: 'no_builtin', shown: true },
        { at: Date.now() - 60000, capability: '3d.object.final', connector: 'tripo', verdict: 'suggest', shown: true, clicked: 'later' },
      ] } };
      if (m === 'connectors.whyNot') { window.__why.push(p); return { result: { ok: true } }; }
      return { error: 'unknown command ' + m };
    });
    return 1;
  })()`);
  await g.waitFor(`document.querySelectorAll('[data-advice-journal] .adv-row').length === 3`, 3000);
  const rows = await g.eval(`[...document.querySelectorAll('[data-advice-journal] .adv-row')].map((r) => r.textContent)`);
  ok(rows.length === 3 && /3D-объект → Tripo/.test(rows[0]) && /предложил/.test(rows[0]) && /вы нажали кнопку карточки/.test(rows[0]) && /клон голоса → ElevenLabs/.test(rows[1]) && /без сервиса не выйдет/.test(rows[1]), `J. the journal lists the advice newest first, in words, with verdicts (${rows.map((r) => r.slice(0, 50)).join(" | ")})`);
  const shown = rows.join(" ");
  ok(!/3d\.object|voice\.clone|elevenlabs|tripo\b|later|x\.future_cap|mystery_head|some_new_verdict/.test(shown),`J. no journal ids on screen (27 §6.3): unknown ones are left out (${rows[2].slice(0, 40)})`);
  await g.eval(`document.querySelector('[data-advice-why-open]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-advice-why] input')`, 2000);
  await g.eval(`(() => { const i = document.querySelector('[data-advice-why] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'озвучку голосом'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(100);
  await g.eval(`document.querySelector('[data-advice-why-send]').click(); 1`);
  await sleep(500);
  const why = await g.eval(`window.__why.slice()`);
  ok(why.length === 1 && why[0].note === "озвучку голосом" && typeof why[0].projectId === "string", `J. «Почему не предложили?» sends connectors.whyNot with the creator's note (${JSON.stringify(why)})`);
  // the real engine has the journal now (stream 1: connectors.adviceLog in src/main/mcp-manager-advice.ts)
  await g.eval(`window.__gargonaAdvice.mock(null); 1`);
  await sleep(400);
  ok(await g.eval(`!!document.querySelector('[data-advice-journal]')`), "J. the real engine's journal (connectors.adviceLog) shows the section");
  // an older engine without the command: no section at all
  await g.eval(`window.__gargonaAdvice.mock(async (m) => ({ error: 'Unknown command: ' + m })); 1`);
  await sleep(400);
  ok(!(await g.eval(`!!document.querySelector('[data-advice-journal]')`)), "J. an engine without the journal shows no journal section");
  await g.eval(`window.__gargonaAdvice.mock(null); 1`);

  // ── A. an auto:true turn is Gargona's message ──
  await g.eval(`(() => { [...document.querySelectorAll('[role="tab"]')].find((x) => /Claude/.test(x.textContent))?.click(); return 1; })()`);
  await sleep(200);
  const pid = await g.eval(`window.__gargonaStore.get().project.id`);
  const users0 = await g.eval(`document.querySelectorAll('.gb-user').length`);
  await g.eval(`window.__gargonaBrain.handle({ kind: 'start', turnId: 't-auto', sessionId: 's1', prompt: 'Черновики A и B не отличаются решениями: переделай B.', projectId: ${JSON.stringify(pid)}, at: Date.now(), warm: true, auto: true }); 1`);
  await g.eval(`window.__gargonaBrain.handle({ kind: 'done', turnId: 't-auto', ok: true, text: 'Переделал B.', endedAt: Date.now() }); 1`);
  await g.waitFor(`document.querySelector('[data-auto-msg]')`, 3000);
  const auto = await g.eval(`({ text: document.querySelector('[data-auto-msg]')?.textContent || '', users: document.querySelectorAll('.gb-user').length, msg: window.__gargonaBrain.get().messages.filter((m) => m.auto).map((m) => m.role + ':' + m.turnId) })`);
  ok(/Gargona/.test(auto.text) && /переделай B/.test(auto.text) && auto.users === users0 && auto.msg.join() === "user:t-auto", `A. an auto:true turn shows as Gargona's message, not a bubble of the creator (${JSON.stringify(auto)})`);
  await g.eval(`(() => { const ta = document.querySelector('.composer textarea'); ta && ta.focus(); ta && ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); return 1; })()`);
  await sleep(200);
  ok(!/переделай B/.test(await g.eval(`document.querySelector('.composer textarea')?.value || ''`)), "A. ↑ in the empty composer does not bring back Gargona's message");

  // ── S. «Остановлено вами / Claude» ──
  await g.rpc("project.new", { name: "Стоп", width: 1080, height: 1920, fps: 30 });
  await g.rpc("media.import", { paths: [path.join(root, "test", "media", "talk.mp4")] });
  const ids = (await g.rpc("project.get")).media.map((m) => m.id);
  await g.eval(`window.gargona.rpc('fast.start', { prompt: 'Рилс', mediaIds: ${JSON.stringify(ids)}, format: 'reels' }).then((r) => r.error || 'ok')`);
  await g.waitFor(`document.querySelector('[data-fast-view]')`, 4000);
  // Claude stops it (a bridge call), then the creator resumes and stops it from the window
  await g.rpc("fast.stop", {}).catch((e) => console.log("  fast.stop from the bridge:", e.message));
  await g.waitFor(`document.querySelector('[data-fast-status="stopped"]')`, 3000);
  const byClaude = await g.eval(`({ text: document.querySelector('[data-fast-status]')?.textContent || '', by: document.querySelector('[data-fast-status]')?.dataset.stoppedBy, run: window.__gargonaStore.get().project.fast?.stoppedBy })`);
  ok(byClaude.text === "Остановлено Claude" && byClaude.by === "claude", `S. a run Claude stopped says «${byClaude.text}» (${JSON.stringify(byClaude)})`);
  const resumed = await g.eval(`window.gargona.rpc('fast.resume', {}).then((r) => r.error || 'ok')`);
  await sleep(300);
  await g.eval(`window.gargona.rpc('fast.stop', {}).then((r) => r.error || 'ok')`);
  await g.waitFor(`document.querySelector('[data-fast-status="stopped"][data-stopped-by="user"]')`, 3000);
  const byUser = await g.eval(`({ text: document.querySelector('[data-fast-status]')?.textContent || '', by: document.querySelector('[data-fast-status]')?.dataset.stoppedBy })`);
  ok(byUser.text === "Остановлено вами" && byUser.by === "user", `S. the creator's «Стоп» says «${byUser.text}» (resume: ${resumed})`);

  // ── R (std). the brain choice follows the main process: a refused brain.setMode keeps no flag, and a
  // stale flag never outvotes the mode brain.status() reports ──
  const brainPick = await g.eval(`(async () => {
    localStorage.removeItem('gargona.brainMode');
    let threw = false;
    try { await window.__gargonaRegion.chooseCloudBrain(); } catch { threw = true; }
    const st = await window.gargona.brain.status().catch(() => null);
    return { threw, flag: localStorage.getItem('gargona.brainMode'), mode: st && st.mode, cloud: !!(st && st.cloud && st.cloud.offered) };
  })()`);
  if (brainPick.mode === "cloud") ok(!brainPick.threw && brainPick.flag === "cloud", `R. the cloud brain accepted: the flag follows (${JSON.stringify(brainPick)})`);
  else ok(brainPick.threw && brainPick.flag === null, `R. brain.setMode refused (no cloud brain in this build): no cloud flag, the step takes the choice back (${JSON.stringify(brainPick)})`);
  const stale = await g.eval(`(() => { localStorage.setItem('gargona.brainMode', 'cloud'); const r = { mode: window.__gargonaBrain.get().mode, choice: window.__gargonaRegion.brainChoice() }; localStorage.removeItem('gargona.brainMode'); return r; })()`);
  ok(stale.mode && stale.mode !== "cloud" && stale.choice === null, `R. a stale cloud flag does not outvote brain.status().mode (${JSON.stringify(stale)})`);
} finally {
  g?.close();
}

// ── R. R1.1 on a first launch (a fresh private home; the boot runs as for a creator) ──
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-r11-"));
g = await launch({ home, start: null, width: 1280, height: 860, lang: "ru", env: { GARGONA_CLAUDE: fake } });
try {
  ok(await g.waitFor(`document.querySelector('[data-region-gate="country"]')`, 15000), "R. the first launch opens on «Где вы сейчас находитесь?»");
  const c0 = await g.eval(`({ title: document.querySelector('.rg-title')?.textContent, disabled: document.querySelector('[data-region-continue]')?.disabled, placeholder: document.querySelector('.rg .g-select')?.hasAttribute('data-placeholder'), skip: [...document.querySelectorAll('.rg button')].some((b) => /Пропустить|Позже/.test(b.textContent)) })`);
  await sleep(1500);
  const still = await g.eval(`!!document.querySelector('[data-region-gate="country"]') && !document.querySelector('.ob')`);
  ok(c0.disabled && c0.placeholder && !c0.skip && still, `R. the first launch waits for the answer: nothing preselected, «Продолжить» off, no skip (${JSON.stringify(c0)})`);
  await g.eval(`document.querySelector('.rg .g-select').click(); 1`);
  await g.waitFor(`document.querySelector('.g-menu [role^="menuitem"]')`, 2000);
  const nCountries = await g.eval(`document.querySelectorAll('.g-menu [role^="menuitem"]').length`);
  await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].find((x) => x.textContent.trim() === 'Россия')?.click(); 1`);
  await sleep(250);
  ok(nCountries > 240 && (await g.eval(`document.querySelector('[data-region-country]')?.dataset.regionCountry`)) === "RU", `R. every country in the list (${nCountries}), Россия chosen`);
  // an app that cannot say whether the acknowledgement is needed: Russia waits, with a reason in words
  await g.eval(`window.__gargonaRegion.mockAck(async () => null); document.querySelector('[data-region-continue]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-region-gate="country"] [role="alert"], [data-region-gate="country"] .rg-error')`, 3000);
  const noAck = await g.eval(`({ gate: document.querySelector('[data-region-gate]')?.dataset.regionGate, text: document.querySelector('[data-region-gate]')?.textContent || '' })`);
  ok(noAck.gate === "country" && /приложение не ответило/.test(noAck.text) && !/license\.|ackStatus/.test(noAck.text), `R. no answer about the acknowledgement: Russia waits, the reason in words, no method name (${noAck.text.match(/Не получилось[^.]*/)?.[0] || noAck.text.slice(-80)})`);
  await g.eval(`window.__gargonaRegion.mockAck(null); 1`);
  await g.eval(`document.querySelector('[data-region-continue]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-region-gate="ack"] [data-ack-text]')`, 5000), "R. Russia → the acknowledgement screen");
  const a0 = await g.eval(`({ title: document.querySelector('.rg-title')?.textContent, version: document.querySelector('[data-region-gate="ack"]')?.dataset.ackVersion, date: document.querySelector('.rg-version')?.textContent, text: document.querySelector('[data-ack-text]')?.textContent || '', disabled: document.querySelector('[data-ack-continue]')?.disabled, button: document.querySelector('[data-ack-continue]')?.textContent.trim() })`);
  ok(/Сторонние сервисы и ваш регион/.test(a0.title || "") && /^regions-ack\/ru\/\d{4}-\d{2}-\d{2}$/.test(a0.version || "") && /Редакция от \d+ \S+ \d{4}/.test(a0.date || "") && /Anthropic/.test(a0.text) && a0.disabled && a0.button === "Продолжить", `R. the text, its version and date; «${a0.button}» waits for the tick (${JSON.stringify({ title: a0.title, version: a0.version, date: a0.date })})`);
  await g.eval(`document.querySelector('[data-ack-check]').click(); 1`);
  await sleep(150);
  ok(!(await g.eval(`document.querySelector('[data-ack-continue]').disabled`)), "R. the tick enables «Продолжить»");
  await g.eval(`document.querySelector('[data-ack-continue]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('.ob[data-step]')`, 6000), "R. after the acknowledgement the first launch continues to onboarding");
  const journal = (() => {
    try {
      return fs.readFileSync(path.join(home, "agreements.jsonl"), "utf8").trim().split(/\r?\n/).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  })();
  ok(journal.length === 1 && journal[0].version === a0.version && journal[0].country === "RU" && journal[0].source === "app", `R. the confirmed version is written (agreements.jsonl: ${JSON.stringify(journal.map((e) => ({ v: e.version, c: e.country })))})`);
  ok((await g.eval(`window.__gargonaRegion.get()`)) === "ru_by", "R. the profile is ru_by");
  // the brain step of the wizard
  for (let i = 0; i < 8 && !(await g.eval(`!!document.querySelector('.ob[data-step="claude"]')`)); i++) {
    await g.eval(`(() => { const bs = [...document.querySelectorAll('.ob button')].filter((b) => !b.disabled && /^(Настроить|Дальше|Позже|Начать|Продолжить|Запомнить|Вперёд)/.test(b.textContent.trim())); const b = bs.find((x) => x.dataset.variant === 'primary') || bs[0]; if (b) b.click(); else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); return b ? b.textContent.trim() : 'enter'; })()`);
    await sleep(700);
  }
  ok(await g.waitFor(`document.querySelector('[data-brain-order]')`, 6000), "R. the wizard reaches the brain step");
  await sleep(1200);
  const brain = await g.eval(`({ order: document.querySelector('[data-brain-order]')?.dataset.brainOrder, region: document.querySelector('[data-brain-order]')?.dataset.region, rows: [...document.querySelectorAll('.ob .ob-conn-t')].map((x) => x.textContent), cloud: document.querySelector('[data-brain-option="cloud"]')?.textContent || '', recommend: /рекоменду/i.test(document.querySelector('.ob')?.textContent || '') })`);
  ok(brain.region === "ru_by" && brain.order === "code,desktop,cloud" && brain.rows.includes("Claude Code") && brain.rows.some((r) => /Claude Desktop/.test(r)) && !brain.recommend, `R. ru_by keeps Claude Code and Claude Desktop, without «рекомендуем»; the cloud brain last (${JSON.stringify({ order: brain.order, rows: brain.rows })})`);
  ok(/Anthropic не обслуживает ваш регион/.test(brain.cloud), "R. the cloud brain row says text (б) in ru_by");
  const row = await g.eval(`({ choose: !!document.querySelector('[data-brain-choose="cloud"]'), unavailable: document.querySelector('[data-brain-option="cloud"]')?.hasAttribute('data-unavailable'), flag: localStorage.getItem('gargona.brainMode') })`);
  ok(!row.choose && row.unavailable && row.flag === null, `R. in ru_by the cloud brain row stays visible but has no choose button (note 23: unavailable until R2.5) (${JSON.stringify(row)})`);
  // finish onboarding, then Settings › Основные: the telemetry switch is off in ru_by
  for (let i = 0; i < 8 && !(await g.eval(`!document.querySelector('.ob')`)); i++) {
    await g.eval(`(() => { const bs = [...document.querySelectorAll('.ob button')].filter((b) => !b.disabled && /^(Настроить|Дальше|Позже|Начать|Продолжить|В студию|Готово|Пропустить)/.test(b.textContent.trim())); const b = bs.find((x) => x.dataset.variant === 'primary') || bs[0]; if (b) b.click(); else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); return b ? b.textContent.trim() : 'enter'; })()`);
    await sleep(800);
  }
  await g.eval(`window.__gargonaSetup.openSettings('general'); 1`);
  const tele = await g.waitFor(`document.querySelector('[data-telemetry-settings]')`, 5000);
  const tv = tele ? await g.eval(`({ region: document.querySelector('[data-telemetry-settings]')?.dataset.region, on: document.querySelector('[data-telemetry-settings] input[type="checkbox"]')?.checked })`) : null;
  const ev = await g.rpc("events.status").catch(() => null);
  ok(tv && tv.region === "ru_by" && tv.on === false && ev && ev.recording === false, `R. the telemetry switch defaults to off in ru_by (${JSON.stringify({ tv, recording: ev?.recording })})`);
} finally {
  g.close();
}
// the first instance must have let go of the home's single-instance lock (Chromium's lock file) first
await sleep(3000);
// a second launch: the answer and the confirmed text are remembered — no question, no acknowledgement again
g = await launch({ home, start: null, width: 1280, height: 860, lang: "ru", env: { GARGONA_CLAUDE: fake } });
try {
  await g.waitFor(`document.querySelector('.ob, [data-region-gate], .home, .shell-workspace')`, 15000);
  await sleep(800);
  const second = await g.eval(`({ gate: document.querySelector('[data-region-gate]')?.dataset.regionGate || null, region: window.__gargonaRegion.get() })`);
  ok(second.gate === null && second.region === "ru_by", `R. a second launch asks nothing again and keeps ru_by (${JSON.stringify(second)})`);
} finally {
  g.close();
}

console.log(fails ? `\n${fails} check(s) FAILED` : "\nall wave-2 UI checks passed");
process.exit(fails ? 1 : 0);
