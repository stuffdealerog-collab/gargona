// «Взгляд 2.0» in the real editor (note 27), on a private offscreen instance (drive.mjs):
//   node test/vz-ui.mjs            (build first: npm run build:main && npx vite build)
//  P. motion presets (ВЗ.3a, §1.3, §5.1): nothing chosen → «Студийный», or «Выкл» when the system asks
//     for reduced motion (both checked with emulated media, whatever this machine says); tokens per
//     preset; a chosen preset wins over the system — for the snake too (it travels under «Студийный»
//     even when Windows asks for reduced motion) and «Студийный» has no caption at the snake's head;
//     the governor (renderer-next/motion.ts): under «Студийный» no finite animation — pseudo-elements
//     included — runs longer than 400 ms, a preset chosen while one runs cuts it at once; under «Выкл»
//     only opacity changes, ≤ 120 ms (its delay — a held state — stays), anything else jumps to its end;
//     «Обычный» keeps its timing; infinite loops and the boot intro are not shortened;
//     Settings › Внешний вид shows «Студийный · Обычный · Выкл»
//  K. keys (§2.4): Esc while Claude works drops the selection and does not stop the plan; Esc in
//     Claude's field stops it; Ctrl+Shift+Enter is free; Ctrl+K works on the Russian layout (e.code);
//     a lone Shift finishes peaks ([data-peak]) and changes nothing else; Ctrl+wheel (a zoom) is a chord
//  S. «Скрыть змею» in the Claude line and the palette; «Показать» brings back exactly what was there
//     («Курсор» stays «Курсор»); «Движение: …» in the palette
//  W. words (ВЗ.1, §2.2): «Добавить ▾» with «+», «Сборка», «Сначала план»; no service names; no ✦ glyph
//     anywhere (ВЗ.30). «39 / 105 МБ» and the keys by position are checked without the app
//     (test/logic-ui.mjs)
//  C. the Setup comet (ВЗ.28): no animation, no blur or drop-shadow, its head follows --gs-head only;
//     the Setup screen has no endless loop and no radial glow; onboarding and activation glows are gone
// Screenshots go to a temporary folder; --write puts them into docs/screens/vz-ui, GARGONA_SHOTS=<dir>
// anywhere else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, root } from "./lib/drive.mjs";

const out = process.env.GARGONA_SHOTS || (process.argv.includes("--write") ? path.join(root, "docs", "screens", "vz-ui") : fs.mkdtempSync(path.join(os.tmpdir(), "gargona-vz-shots-")));
const fake = path.join(root, "test", "chat-fake-claude.mjs");
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SPARKLE = 'path[d^="M10 3c.55 3.6"]';
/** "1.2s" / "1200ms" / ".12s" → milliseconds. */
const ms = (v) => (/ms$/.test(v) ? parseFloat(v) : /s$/.test(v) ? parseFloat(v) * 1000 : NaN);
const tokens = (g) => g.eval(`(() => { const cs = getComputedStyle(document.documentElement); const v = (n) => cs.getPropertyValue(n).trim(); return { motion: document.documentElement.dataset.motion, peak: v('--dur-peak'), scene: v('--dur-scene'), base: v('--dur-base'), fade: v('--dur-fade'), osReduce: matchMedia('(prefers-reduced-motion: reduce)').matches, pref: JSON.parse(localStorage.getItem('gargona.ui') || '{}').motion || 'system' }; })()`);

/** Injects an element with a CSS animation of `ms` and returns the duration the page ended up with. */
const probe = (ms, iterations = "1", extra = "") => `(async () => {
  if (!document.getElementById('vz-kf')) { const st = document.createElement('style'); st.id = 'vz-kf'; st.textContent = '@keyframes vzslide { from { transform: translateX(0); } to { transform: translateX(40px); } }'; document.head.appendChild(st); }
  const el = document.createElement('div'); ${extra}
  el.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;animation:vzslide ${ms}ms linear ${iterations}';
  (document.getElementById('vz-host') || document.body).appendChild(el);
  await new Promise((r) => { el.addEventListener('animationstart', () => setTimeout(r, 30), { once: true }); setTimeout(r, 600); });
  const a = el.getAnimations()[0]; const t = a ? a.effect.getTiming() : null;
  el.remove();
  return t ? { duration: t.duration, iterations: t.iterations } : null;
})()`;

const g = await launch({ width: 1440, height: 900, lang: "en", env: { GARGONA_CLAUDE: fake } });
try {
  await g.rpc("project.new", { name: "VZ", width: 1920, height: 1080, fps: 30 });
  await g.seed("VZ").catch(() => {});
  await sleep(600);

  // ── P. presets ──
  // Not chosen: the OS «reduce motion» gives «Выкл», otherwise Pro's default «Студийный» (§1.3).
  const m0 = await tokens(g);
  ok(m0.pref === "system" && m0.motion === (m0.osReduce ? "reduce" : "studio"), `P. not chosen → ${m0.osReduce ? "«Выкл» (this machine's Windows asks for reduced motion)" : "«Студийный», Pro's default"} (data-motion=${m0.motion})`);
  // Both system answers, emulated (Emulation.setEmulatedMedia, offscreen dev builds): the branch this
  // machine's own setting skips is checked too.
  const emulate = (value) => g.rpc("editor.emulateMedia", { features: value ? [{ name: "prefers-reduced-motion", value }] : [] });
  await emulate("no-preference");
  ok(await g.waitFor(`document.documentElement.dataset.motion === 'studio' && !matchMedia('(prefers-reduced-motion: reduce)').matches`, 3000), `P. nothing chosen, the system does not ask for reduced motion → «Студийный», Pro's default (data-motion=${await g.eval(`document.documentElement.dataset.motion`)})`);
  await emulate("reduce");
  ok(await g.waitFor(`document.documentElement.dataset.motion === 'reduce'`, 3000), `P. nothing chosen, the system asks for reduced motion → «Выкл» (data-motion=${await g.eval(`document.documentElement.dataset.motion`)})`);
  // From here on the system keeps asking for reduced motion: a chosen preset must win over it.
  await g.setUi({ motion: "studio" });
  const ms0 = await tokens(g);
  ok(ms0.motion === "studio" && ms0.osReduce && ms(ms0.peak) === 400 && ms(ms0.scene) === 200 && ms(ms0.base) === 140, `P. «Студийный» chosen while the system asks for reduced motion: --dur-peak ${ms0.peak}, --dur-scene ${ms0.scene}, --dur-base ${ms0.base}`);
  // the snake: «Студийный» is not reduced motion (§1.3: the person's choice wins) and has no caption
  const clip0 = (await g.rpc("project.get")).tracks.flatMap((t) => t.clips)[0]?.id;
  const caption = () =>
    g.eval(`(async () => {
      const P = window.__gargonaPresence; if (!P) return null;
      P.presence.point({ clipId: ${JSON.stringify(clip0)} }, 'Caption probe');
      let max = 0;
      for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 60)); const el = document.querySelector('.gp-label'); if (el) max = Math.max(max, parseFloat(el.style.opacity || '0') || 0); }
      const s = P.stats();
      return { os: matchMedia('(prefers-reduced-motion: reduce)').matches, mode: P.mode(), reduced: s.reduced, captionsOff: s.captionsOff, text: P.state().label || '', opacity: Math.round(max * 100) / 100 };
    })()`);
  await g.waitFor(`window.__gargonaPresence`, 4000);
  const snS = await caption();
  ok(snS && snS.os && snS.mode === "snake" && snS.reduced === false, `P. «Студийный» with the system asking for reduced motion: the snake still travels, not the reduced way (${JSON.stringify(snS)})`);
  ok(snS && snS.captionsOff && snS.opacity === 0, `P. «Студийный»: no caption at the snake's head (label «${snS?.text}», opacity ${snS?.opacity})`);
  const s1 = await g.eval(probe(1500));
  ok(s1 && s1.duration <= 400, `P. «Студийный»: a 1500 ms CSS animation runs ${s1?.duration} ms (ceiling 400 ms)`);
  const pseudo = await g.eval(`(async () => {
    const st = document.createElement('style'); st.textContent = '@keyframes vzps { from { transform: translateX(0); } to { transform: translateX(30px); } } .vz-ps::after { content: ""; display: block; width: 6px; height: 6px; animation: vzps 1500ms linear 1; }'; document.head.appendChild(st);
    const el = document.createElement('div'); el.className = 'vz-ps'; el.style.cssText = 'position:fixed;left:0;top:0'; document.body.appendChild(el);
    await new Promise((r) => { el.addEventListener('animationstart', () => setTimeout(r, 30), { once: true }); setTimeout(r, 600); });
    const a = el.getAnimations({ subtree: true }).find((x) => x.effect && x.effect.pseudoElement === '::after');
    const d = a ? a.effect.getTiming().duration : null; el.remove(); st.remove(); return d;
  })()`);
  ok(pseudo !== null && pseudo <= 400, `P. «Студийный»: a 1500 ms animation of a ::after runs ${pseudo} ms (pseudo-elements get the ceiling too)`);
  const s2 = await g.eval(probe(300, "4"));
  ok(s2 && s2.duration * s2.iterations <= 400.5 && s2.iterations === 4, `P. «Студийный»: 4 × 300 ms becomes 4 × ${s2?.duration} ms (the count stays, the whole ≤ 400 ms)`);
  const op = await g.eval(`(async () => { const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px'; document.body.appendChild(el); if (!document.getElementById('vz-kf2')) { const st = document.createElement('style'); st.id = 'vz-kf2'; st.textContent = '@keyframes vzhold { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }'; document.head.appendChild(st); } el.style.animation = 'vzhold 1500ms linear 1 forwards'; await new Promise((r) => { el.addEventListener('animationstart', () => setTimeout(r, 30), { once: true }); setTimeout(r, 600); }); const d = el.getAnimations()[0]?.effect.getTiming().duration; el.remove(); return d; })()`);
  ok(op === 1500, `P. an opacity-only animation (a held state that fades) keeps its timing: not motion, §6.3 (${op} ms)`);
  const s3 = await g.eval(probe(2000, "infinite"));
  ok(s3 && s3.duration === 2000, `P. an endless loop is not shortened into a flicker (${s3?.duration} ms; loops go with ВЗ.3b)`);
  const s4 = await g.eval(probe(1500, "1", "const host = document.createElement('div'); host.id = 'vz-host'; host.setAttribute('data-motion-exempt', ''); document.body.appendChild(host);"));
  await g.eval(`document.getElementById('vz-host')?.remove(); 1`);
  ok(s4 && s4.duration === 1500, `P. [data-motion-exempt] (and the boot intro) keep their timing (${s4?.duration} ms)`);

  await g.setUi({ motion: "full" });
  const f1 = await g.eval(probe(1500));
  const mf = await tokens(g);
  ok(mf.motion === "full" && ms(mf.peak) === 1200 && f1?.duration === 1500, `P. «Обычный»: data-motion=full, --dur-peak ${mf.peak}, a 1500 ms animation keeps ${f1?.duration} ms`);
  await g.waitFor(`window.__gargonaPresence`, 4000);
  const snF = await caption();
  ok(snF && snF.mode === "snake" && snF.reduced === false && !snF.captionsOff && snF.opacity > 0.3, `P. «Обычный»: the caption at the snake's head shows (opacity ${snF?.opacity}, «${snF?.text}»)`);
  // a preset chosen while an animation runs applies to it at once
  const live = await g.eval(`(async () => {
    const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;animation:vzslide 3000ms linear 1'; document.body.appendChild(el);
    await new Promise((r) => { el.addEventListener('animationstart', () => setTimeout(r, 60), { once: true }); setTimeout(r, 600); });
    const a = el.getAnimations()[0]; const before = a ? a.effect.getTiming().duration : null;
    window.__gargonaUi.setUiPrefs({ motion: 'studio' }, { persist: false });
    await new Promise((r) => setTimeout(r, 200));
    const after = a ? a.effect.getTiming().duration : null; const motion = document.documentElement.dataset.motion;
    window.__gargonaUi.setUiPrefs({ motion: 'full' }, { persist: false });
    el.remove(); return { before, after, motion };
  })()`);
  ok(live && live.before === 3000 && live.motion === "studio" && live.after !== null && live.after <= 400, `P. choosing «Студийный» while a 3000 ms animation runs cuts it at once (${JSON.stringify(live)})`);
  await g.setUi({ motion: "reduce" });
  const mr = await tokens(g);
  // «Выкл»: an animation that moves jumps to its end (by the time the element's own listener runs it is gone)
  const r1 = await g.eval(`(async () => {
    if (!document.getElementById('vz-kf')) { const st = document.createElement('style'); st.id = 'vz-kf'; st.textContent = '@keyframes vzslide { from { transform: translateX(0); } to { transform: translateX(40px); } }'; document.head.appendChild(st); }
    const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;animation:vzslide 1500ms linear 1';
    let seen = 'no start';
    el.addEventListener('animationstart', () => { const a = el.getAnimations()[0]; seen = a ? a.playState + ' ' + a.effect.getTiming().duration : 'finished'; }, { once: true });
    document.body.appendChild(el);
    await new Promise((r) => setTimeout(r, 300));
    el.remove(); return seen;
  })()`);
  ok(mr.motion === "reduce" && ms(mr.base) === 0 && ms(mr.fade) === 120 && r1 === "finished", `P. «Выкл»: --dur-base ${mr.base}, --dur-fade ${mr.fade}; a 1500 ms slide jumps to its end at once (${r1})`);
  const r2 = await g.eval(`(async () => {
    if (!document.getElementById('vz-kf3')) { const st = document.createElement('style'); st.id = 'vz-kf3'; st.textContent = '@keyframes vzfade { from { opacity: 1; } to { opacity: 0; } }'; document.head.appendChild(st); }
    const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;animation:vzfade 1500ms linear 400ms 1 both'; document.body.appendChild(el);
    await new Promise((r) => { el.addEventListener('animationstart', () => setTimeout(r, 30), { once: true }); setTimeout(r, 900); });
    const a = el.getAnimations()[0]; const t = a ? a.effect.getTiming() : null; el.remove();
    return t ? { duration: t.duration, delay: t.delay } : null;
  })()`);
  ok(r2 && r2.duration <= 120 && r2.delay === 400, `P. «Выкл»: an opacity fade is cut to ${r2?.duration} ms (≤ 120) and its hold — a 400 ms delay — stays (${r2?.delay} ms)`);
  await g.setUi({ motion: "system" });
  const m1 = await tokens(g);
  ok(m1.motion === (m1.osReduce ? "reduce" : "studio"), `P. «Как в системе» forgets the choice (${m1.motion})`);
  await emulate(null);

  // Settings › Внешний вид: the three presets, «Как в системе» only after a choice
  await g.waitFor(`document.querySelector('.ws-app')`, 6000);
  for (let i = 0; i < 4 && !(await g.eval(`!!document.querySelector('.set-row')`)); i++) {
    await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true })); 1`);
    await g.waitFor(`document.querySelector('.set-row')`, 2000);
  }
  await g.eval(`[...document.querySelectorAll('button, [role="tab"], a')].find((b) => /^Appearance$/.test(b.textContent.trim()))?.click(); 1`);
  const seg = await g.waitFor(`[...document.querySelectorAll('[data-inspector-field="motion"] button, [data-inspector-field="motion"] [role="radio"]')].map((b) => b.textContent.trim()).join('|') === 'Studio|Standard|Off'`, 5000);
  ok(seg, `P. Settings › Appearance › Motion: «Studio · Standard · Off» (${await g.eval(`[...document.querySelectorAll('[data-inspector-field="motion"] button, [data-inspector-field="motion"] [role="radio"]')].map((b) => b.textContent.trim()).join(' · ')`)})`);
  ok(!(await g.eval(`!!document.querySelector('[data-motion-system]')`)), "P. «As in the system» is offered only once a preset was chosen");
  await g.eval(`[...document.querySelectorAll('[data-inspector-field="motion"] button, [data-inspector-field="motion"] [role="radio"]')].find((b) => b.textContent.trim() === 'Standard')?.click(); 1`);
  await sleep(300);
  const chosen = await g.eval(`({ motion: document.documentElement.dataset.motion, reset: !!document.querySelector('[data-motion-system]') })`);
  ok(chosen.motion === "full" && chosen.reset, `P. choosing «Standard» applies at once and offers «As in the system» (${JSON.stringify(chosen)})`);
  fs.mkdirSync(out, { recursive: true });
  await g.shot("01-settings-motion", out);
  await g.eval(`document.querySelector('[data-motion-system]')?.click(); 1`);
  await sleep(200);
  await g.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
  await sleep(300);

  // ── K. keys ──
  const v1 = await g.rpc("project.get").then((p) => p.tracks.flatMap((t) => t.clips)).catch(() => []);
  const clipId = v1[0]?.id;
  await g.rpc("selection.set", { clipIds: [clipId] });
  await g.eval(`window.__gargonaBrain.put({ running: true, phase: 'thinking' }); 1`);
  await sleep(200);
  await g.eval(`document.activeElement && document.activeElement.blur && document.activeElement.blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
  await sleep(300);
  const k1 = await g.eval(`({ brain: window.__gargonaBrain.get().running, phase: window.__gargonaBrain.get().phase })`);
  const selAfter = await g.eval(`document.querySelectorAll('[data-clip-id][data-selected], .tl-clip.is-selected, [data-clip-id].selected').length`);
  ok(k1.brain === true && k1.phase !== "stopping" && selAfter === 0, `K. Esc while Claude works drops the selection and leaves the plan running (selected ${selAfter}, running ${k1.brain}, phase ${k1.phase})`);
  await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
  await sleep(300);
  const k2 = await g.eval(`({ running: window.__gargonaBrain.get().running, phase: window.__gargonaBrain.get().phase, toast: document.body.innerText.includes('Press Esc again') })`);
  ok(k2.phase !== "stopping" && !k2.toast, `K. «Esc Esc» outside Claude's field never stops Claude (phase ${k2.phase}; no «press again» toast)`);
  await g.eval(`(() => { const ta = document.querySelector('.composer textarea'); ta && ta.focus(); (ta || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1; })()`);
  await sleep(400);
  const k3 = await g.eval(`({ running: window.__gargonaBrain.get().running, phase: window.__gargonaBrain.get().phase })`);
  ok(k3.phase === "stopping" || !k3.running, `K. Esc in Claude's field stops it (${JSON.stringify(k3)})`);
  await g.eval(`window.__gargonaBrain.put({ running: false, phase: 'idle' }); 1`);
  await g.eval(`document.activeElement?.blur?.(); 1`);
  await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true })); 1`);
  await sleep(200);
  ok(!(await g.eval(`!!document.activeElement?.closest?.('.composer')`)), "K. Ctrl+Shift+Enter is free (it neither focuses Claude nor runs a plan)");
  await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true })); 1`);
  await sleep(200);
  ok(await g.eval(`!!document.activeElement?.closest?.('.composer')`), "K. Ctrl+Enter still goes to Claude's field");
  await g.eval(`document.activeElement?.blur?.(); 1`);
  await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'л', code: 'KeyK', ctrlKey: true, bubbles: true })); 1`);
  ok(await g.waitFor(`document.querySelector('.cmdk')`, 2000), "K. Ctrl+K on the Russian layout (key «л», code KeyK) opens the palette");

  // ── S. the palette: «Движение: …» and «Скрыть змею» ──
  await g.eval(`(() => { const i = document.querySelector('.cmdk input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'motion'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(300);
  const rows = await g.eval(`[...document.querySelectorAll('.cmdk [role="option"]')].map((o) => o.textContent.trim()).join(' | ')`);
  const cur = await g.eval(`document.documentElement.dataset.motion`);
  const names = { studio: "Motion: Studio", full: "Motion: Standard", reduce: "Motion: Off" };
  ok(Object.entries(names).every(([k, n]) => rows.includes(n) === (k !== cur)), `S. the palette offers the two other presets (now ${cur}: ${rows.slice(0, 140)})`);
  await g.eval(`(() => { const i = document.querySelector('.cmdk input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'snake'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(300);
  ok(/Hide the snake/.test(await g.eval(`document.querySelector('.cmdk')?.textContent || ''`)), "S. «Hide the snake» is in the palette");
  await g.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
  await sleep(300);
  // the Claude line appears while an external Claude acts on the project
  const ext = async (method, params) => {
    const b = JSON.parse(fs.readFileSync(path.join(g.home, "bridge.json"), "utf8"));
    await fetch(`http://127.0.0.1:${b.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${b.token}` }, body: JSON.stringify({ method, params, client: "Claude Desktop", clientId: "vz-desktop" }) });
  };
  await ext("timeline.addText", { content: "Claude", start: 1, duration: 2 });
  const bar = await g.waitFor(`document.querySelector('.tl-agentbar [data-snake-hide]')`, 3000);
  ok(bar, "S. the Claude line has «Hide the snake» while Claude works");
  if (bar) {
    await g.eval(`document.querySelector('.tl-agentbar [data-snake-hide]').click(); 1`);
    await sleep(200);
    const hid = await g.eval(`({ pref: JSON.parse(localStorage.getItem('fc.prefs') || localStorage.getItem('gargona.prefs') || '{}').presence, mode: window.__gargonaPresence?.mode(), line: document.querySelector('.tl-agentbar [data-snake-hidden]')?.textContent || '' })`);
    ok(hid.mode === "highlights" && /Snake hidden/.test(hid.line) && /Show/.test(hid.line), `S. one click: only highlights stay, the line says «Snake hidden · Show» (${JSON.stringify(hid)})`);
    await g.eval(`document.querySelector('.tl-agentbar [data-snake-show]')?.click(); 1`);
    await sleep(200);
    const back = await g.eval(`({ pref: JSON.parse(localStorage.getItem('fc.prefs') || '{}').presence, mode: window.__gargonaPresence?.mode(), reduce: document.documentElement.dataset.motion === 'reduce' })`);
    ok(back.pref === "auto" && back.mode === (back.reduce ? "highlights" : "snake"), `S. «Show» brings the snake back (${JSON.stringify(back)})`);
  }
  // «Показать» brings back exactly what was there: a creator who chose «Курсор» keeps «Курсор»
  {
    const prefs = () => g.eval(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); return { presence: p.presence, before: p.presenceBeforeHide ?? null }; })()`);
    const runPalette = async (label) => {
      await g.eval(`document.activeElement?.blur?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true })); 1`);
      await g.waitFor(`document.querySelector('.cmdk input')`, 3000);
      await g.eval(`(() => { const i = document.querySelector('.cmdk input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'snake'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      const found = await g.waitFor(`[...document.querySelectorAll('.cmdk [role="option"]')].some((o) => o.textContent.includes(${JSON.stringify(label)}))`, 3000);
      if (found) await g.eval(`[...document.querySelectorAll('.cmdk [role="option"]')].find((o) => o.textContent.includes(${JSON.stringify(label)})).click(); 1`);
      await sleep(250);
      return found;
    };
    await g.eval(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); p.presence = 'cursor'; delete p.presenceBeforeHide; localStorage.setItem('fc.prefs', JSON.stringify(p)); return 1; })()`);
    await g.rpc("editor.reload");
    await g.waitFor(`document.querySelector('.ws-app')`, 10000);
    await sleep(900);
    const hid = (await runPalette("Hide the snake")) && (await prefs());
    const shown = (await runPalette("Show the snake")) && (await prefs());
    ok(hid && hid.presence === "highlights" && hid.before === "cursor" && shown && shown.presence === "cursor" && shown.before === null, `S. «Курсор» → «Hide the snake» → «Show the snake» gives «Курсор» back, not «Авто» (${JSON.stringify({ hid, shown })})`);
    await g.eval(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); p.presence = 'auto'; localStorage.setItem('fc.prefs', JSON.stringify(p)); return 1; })()`);
    await g.rpc("editor.reload");
    await g.waitFor(`document.querySelector('.ws-app')`, 10000);
    await sleep(900);
  }

  // lone Shift: finishes [data-peak] animations, changes nothing else
  const peak = await g.eval(`(async () => {
    const el = document.createElement('div'); el.setAttribute('data-peak', ''); el.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px'; document.body.appendChild(el);
    const a = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 5000 });
    const before = JSON.stringify(window.__gargonaBrain.get().messages.length);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const r = { state: a.playState, same: before === JSON.stringify(window.__gargonaBrain.get().messages.length) };
    el.remove();
    return r;
  })()`);
  ok(peak.state === "finished" && peak.same, `K. a lone Shift finishes the running peak at once and nothing else (${JSON.stringify(peak)})`);
  const chord = await g.eval(`(async () => {
    const el = document.createElement('div'); el.setAttribute('data-peak', ''); document.body.appendChild(el);
    const a = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 5000 });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', code: 'KeyA', shiftKey: true, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'A', code: 'KeyA', shiftKey: true, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
    const s = a.playState; a.cancel(); el.remove(); return s;
  })()`);
  ok(chord === "running", `K. Shift as part of a chord (Shift+A) is not a skip (${chord})`);
  const wheel = await g.eval(`(async () => {
    const el = document.createElement('div'); el.setAttribute('data-peak', ''); document.body.appendChild(el);
    const a = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 5000 });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true, bubbles: true }));
    document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', code: 'ControlLeft', bubbles: true }));
    const s = a.playState; a.cancel(); el.remove(); return s;
  })()`);
  ok(wheel === "running", `K. Ctrl+wheel (a zoom) then releasing Ctrl is a chord, not a skip (${wheel})`);

  // ── W. words (EN here, RU below) ──
  const add = await g.eval(`(() => { const b = document.querySelector('.create-btn'); return b ? { text: b.textContent.trim(), sparkle: !!b.querySelector('${SPARKLE}'), icons: b.querySelectorAll('svg').length } : null; })()`);
  ok(add && add.text === "Add" && !add.sparkle && add.icons === 2, `W. the toolbar says «Add ▾» with «+» (${JSON.stringify(add)})`);
  ok(await g.eval(`!!document.querySelector('[data-plan-first]')`), "W. Claude's panel has the chip «Plan first» instead of «Plan | Do»");
  ok((await g.eval(`document.querySelectorAll('${SPARKLE}').length`)) === 0, "W. no ✦ glyph in the workspace");
  await g.setUi({ lang: "ru" });
  await sleep(500);
  const ru = await g.eval(`({ body: document.body.innerText, add: document.querySelector('.create-btn')?.textContent.trim(), chip: document.querySelector('[data-plan-first]')?.textContent.trim() })`);
  ok(ru.add === "Добавить" && ru.chip === "Сначала план", `W. RU: «${ru.add} ▾», «${ru.chip}»`);
  ok(!/UI drive/.test(ru.body) && !/План\s*\|\s*Делать/.test(ru.body), "W. RU: no «UI drive», no «План | Делать»");
  const layouts = await g.eval(`[...document.querySelectorAll('[role="radio"], [role="tab"], button')].map((b) => b.textContent.trim()).filter((t) => /^(Монтаж|Сборка|Создание|Ревью|Моушн)$/.test(t)).join(',')`);
  ok(/Сборка/.test(layouts) && !/Создание/.test(layouts), `W. RU: the layout is «Сборка» (${layouts || "layout switcher not in view"})`);
  await g.shot("02-workspace-ru", out);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g.close();
}

// ── C. the Setup screen, onboarding and activation ──
const g2 = await launch({ start: "setup", width: 1440, height: 900, lang: "ru", env: { GARGONA_CLAUDE: fake } });
try {
  await g2.waitFor(`document.querySelector('.gs')`, 10000);
  await sleep(2500);
  const st = await g2.eval(`({
    loops: document.getAnimations().filter((a) => a.effect && a.effect.getTiming().iterations === Infinity && a.effect.target && a.effect.target.closest && a.effect.target.closest('.gs')).map((a) => a.animationName || a.id || 'anim'),
    glows: [...document.querySelectorAll('.gs-ambient, .gs-bloom, .gs-glint')].filter((e) => getComputedStyle(e).display !== 'none').length,
  })`);
  ok(st.loops.length === 0, `C. «Подготовка студии»: no endless loop on screen (${st.loops.join(", ") || "none"})`);
  ok(st.glows === 0, "C. no radial bloom, glint or ambient glow (the dark hall)");
  const comet = await g2.eval(`(async () => {
    const host = document.querySelector('.gs') || document.body;
    const li = document.createElement('li'); li.className = 'gs-card'; li.setAttribute('data-state', 'installing'); li.style.cssText = 'position:fixed;left:40px;top:40px;width:600px;height:90px';
    li.innerHTML = '<svg class="gs-comet" style="--gs-head: 37"><rect class="gs-comet-rest" pathLength="100"/><rect class="gs-comet-glow" pathLength="100"/><rect class="gs-comet-t" data-t="6" pathLength="100"/><rect class="gs-comet-head" pathLength="100"/></svg>';
    host.appendChild(li);
    await new Promise((r) => setTimeout(r, 400));
    const svg = li.querySelector('svg'); const head = li.querySelector('.gs-comet-head'); const glow = li.querySelector('.gs-comet-glow');
    const off1 = getComputedStyle(head).strokeDashoffset;
    const r = { anims: li.getAnimations({ subtree: true }).length, headFilter: getComputedStyle(head).filter, glowFilter: getComputedStyle(glow).filter, stroke: getComputedStyle(head).stroke, off1 };
    svg.style.setProperty('--gs-head', '60');
    await new Promise((r) => setTimeout(r, 700));
    r.off2 = getComputedStyle(head).strokeDashoffset;
    li.remove();
    return r;
  })()`);
  ok(comet.anims === 0 || comet.anims === undefined, `C. the comet has no animation of its own (${comet.anims})`);
  ok(comet.headFilter === "none" && comet.glowFilter === "none", `C. no blur or drop-shadow on the comet (head ${comet.headFilter}, glow ${comet.glowFilter})`);
  const num = (v) => parseFloat(String(v).replace(/^calc\(/, ""));
  ok(comet.off1 !== comet.off2 && Math.abs(num(comet.off1) - (0.7 - 37)) < 0.01 && Math.abs(num(comet.off2) - (0.7 - 60)) < 0.01, `C. its head stands at --gs-head and moves only when it changes (${comet.off1} → ${comet.off2})`);
  ok(!/rgb\(1(42|82), 1(16|68), 255\)/.test(comet.stroke), `C. white, not lilac: a system process (stroke ${comet.stroke})`);
  await g2.shot("03-setup", out);
  // onboarding and activation: their radial glows are gone
  const glows = await g2.eval(`(() => {
    const mk = (cls) => { const d = document.createElement('div'); d.className = cls; document.body.appendChild(d); const v = getComputedStyle(d).display; d.remove(); return v; };
    return { ob: mk('ob-ambient'), nest: mk('ob-nest-glow'), act: mk('act-glow') };
  })()`);
  ok(glows.ob === "none" && glows.nest === "none" && glows.act === "none", `C. onboarding and activation have no radial lilac glow (${JSON.stringify(glows)})`);
  ok((await g2.eval(`document.querySelectorAll('${SPARKLE}').length`)) === 0, "C. no ✦ glyph on the Setup screen");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g2.close();
}
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ «Взгляд 2.0» checks passed"} · screenshots in ${out}`);
process.exit(fails ? 1 : 0);
