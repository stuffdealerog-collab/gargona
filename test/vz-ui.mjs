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
//  Z. «Убрать паузы» (ВЗ.36): the palette opens the window; the threshold's preview is timeline.autoCutSilence
//     {dryRun} (hatched in the window and on the timeline, nothing changes); Enter applies exactly the
//     preview (the applied cuts = the previewed ones); one undo restores; no remote request, no Claude turn
//  M. the member card (ВЗ.12, 13 №345): the first show on a profile is stone while the snake writes the
//     number, then it comes alive (≤ 1.2 s, a click cuts it); the second show stands still; no tilt and no
//     glare under the pointer; the share pictures are 1080×1920 and 1080×1080 with the card and the
//     snake's lilac number (pixels, > 2000); «Сторис 9:16» under a card goes the real save path up to the
//     browser's download (a blob PNG of 1080×1920 named gargona-member-0427-9x16.png; the download itself
//     is intercepted, so no save dialog opens)
//  A. the studio's in-app sounds: ВЗ.20, not offered in this build (no switch in Settings › Appearance,
//     nothing plays even with the preference on); the gate as ВЗ.20 will ship it (the test hook's preview):
//     off by default, on → the strike plays (speakers muted by the test hook), the same sound within 400 ms,
//     «Motion: Off» and playback stay quiet (an explicit flag and the editor's own store through the
//     presence host's probe); the three files load from the bundle and are ≤ 300 ms. The ВЗ.33 video set's
//     loudness: test/motion-sounds.mjs
//  Y. the Spira window (sprint 5a, note 27 М14 / Х1–Х4): it appears without motion and is still 2 s later;
//     an added Узел is there at once; a Прядь is a still SVG path without beads; during a run the Прядь into
//     a starting stage tightens (the first run: the Т3 peak), every motion has a register id, one Т2–Т3 at a
//     time, and 2 s after the run nothing moves and no animation frame is asked for
//  V. frame-stepped captures (ВЗ.4b): the dev flag puts the editor's snake on a virtual clock that stands
//     still until stepped; stepping keeps one frame loop (animation-frame requests per step stay flat)
// Screenshots go to a temporary folder; --write puts them into docs/screens/vz-ui, GARGONA_SHOTS=<dir>
// anywhere else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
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
// ── Z. «Убрать паузы» (ВЗ.36): threshold, preview through dryRun, one undo, no Claude, no network ──
const g3 = await launch({ width: 1440, height: 900, lang: "en", env: { GARGONA_CLAUDE: fake, GARGONA_NET_LOG: "1" } });
try {
  await g3.rpc("project.new", { name: "Pauses", width: 1920, height: 1080, fps: 30 });
  const [talk] = await g3.rpc("media.import", { paths: [path.join(root, "test", "media", "talk.mp4")] });
  await g3.rpc("timeline.addClip", { mediaId: talk.id });
  await g3.rpc("timeline.addText", { content: "Title", start: 1, duration: 3 });
  await sleep(900);
  const layout = async () =>
    (await g3.rpc("project.get")).tracks.map((t) => t.clips.map((c) => `${c.mediaId || c.kind}@${c.start.toFixed(3)}+${c.duration.toFixed(3)}/${(c.inPoint || 0).toFixed(3)}`).join(",")).join("|");
  const before = await layout();
  const brain0 = await g3.eval(`window.gargona.brain.status().then((s) => ({ turns: s.turns, running: s.running }))`);
  await g3.rpc("editor.netlog", { clear: true });
  // the palette: «Remove pauses…» opens the window (it does not cut by itself any more)
  await g3.eval(`document.activeElement?.blur?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true })); 1`);
  await g3.waitFor(`document.querySelector('.cmdk input')`, 3000);
  await g3.eval(`(() => { const i = document.querySelector('.cmdk input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'pauses'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  ok(await g3.waitFor(`[...document.querySelectorAll('.cmdk [role="option"]')].some((o) => o.textContent.includes('Remove pauses'))`, 3000), "Z. the palette has «Remove pauses…»");
  await g3.eval(`[...document.querySelectorAll('.cmdk [role="option"]')].find((o) => o.textContent.includes('Remove pauses')).click(); 1`);
  ok(await g3.waitFor(`document.querySelector('[data-silence-dialog]')`, 3000), "Z. it opens the «Remove pauses» window");
  ok(await g3.waitFor(`document.querySelector('[data-silence-state="ready"]')`, 20000), "Z. the preview arrives (timeline.autoCutSilence {dryRun})");
  const read = () =>
    g3.eval(`(() => { const b = document.querySelector('[data-silence-dialog]'); return { cuts: Number(b?.dataset.silenceCuts), bars: document.querySelectorAll('[data-silence-cut]').length, hatch: document.querySelectorAll('.tl-removal').length, summary: document.querySelector('[data-silence-summary]')?.textContent.trim() || '', apply: !document.querySelector('[data-silence-apply]')?.disabled, lede: document.querySelector('.sil')?.textContent || '' }; })()`);
  const p1 = await read();
  ok(p1.cuts >= 1 && p1.bars === p1.cuts, `Z. default threshold 0.6 s: ${p1.cuts} cuts drawn as ${p1.bars} hatched ranges («${p1.summary}»)`);
  ok(p1.hatch === p1.cuts, `Z. the timeline under the window hatches the same ${p1.hatch} ranges`);
  ok(/no Claude, no credits/.test(p1.lede), "Z. the window says it runs here, without Claude and credits");
  ok((await layout()) === before, "Z. the preview changes nothing in the project");
  // a lower threshold: more pauses, and the same answer the engine gives for these parameters
  await g3.eval(`(() => { const i = document.querySelector('[data-silence-min] input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '0.3'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(150);
  ok(await g3.waitFor(`document.querySelector('[data-silence-state="ready"]')`, 20000), "Z. the preview follows the threshold");
  const p2 = await read();
  const dry = await g3.rpc("timeline.autoCutSilence", { minDuration: 0.3, padding: 0.15, dryRun: true });
  ok(p2.cuts >= p1.cuts && p2.cuts === dry.cuts && p2.bars === dry.ranges.length, `Z. threshold 0.3 s: ${p2.cuts} cuts (the engine plans ${dry.cuts} for 0.3 s / 0.15 s)`);
  await g3.shot("04-silence-window", out);
  // «Применить»: Enter in the window applies exactly the preview
  await g3.eval(`document.querySelector('[data-silence-min] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); 1`);
  ok(await g3.waitFor(`!document.querySelector('[data-silence-dialog]')`, 20000), "Z. Enter applies and the window closes");
  const toastText = await g3.eval(`[...document.querySelectorAll('.g-toast-text')].map((e) => e.textContent).join(' ')`);
  const applied = Number((toastText.match(/Removed (\d+) pause/) || [])[1]);
  ok(applied === p2.cuts, `Z. the applied cuts equal the preview (${applied} = ${p2.cuts}; «${toastText.trim().slice(0, 80)}»)`);
  const after = await layout();
  ok(after !== before, "Z. the timeline changed");
  ok((await g3.eval(`document.querySelectorAll('.tl-removal').length`)) === 0, "Z. the hatch leaves the timeline with the window");
  // one undo brings everything back
  await g3.eval(`window.gargona.rpc('history.undo', {}).then(() => 1)`);
  await sleep(400);
  ok((await layout()) === before, "Z. one undo restores the project exactly");
  const net = await g3.rpc("editor.netlog");
  const remote = net.entries.filter((e) => !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(e.host));
  ok(net.enabled && remote.length === 0, `Z. no network: ${remote.length} remote requests (${remote.map((e) => e.host).join(", ") || "none"})`);
  const brain1 = await g3.eval(`window.gargona.brain.status().then((s) => ({ turns: s.turns, running: s.running }))`);
  ok(brain1.turns === brain0.turns && !brain1.running, `Z. no Claude turn (turns ${brain0.turns} → ${brain1.turns})`);
} catch (e) {
  console.error(e);
  fails++;
}

// ── M. the member card (ВЗ.12, №345): stone + the snake writes the number, once per profile; no tilt, no glare;
//       the share pictures 9:16 and 1:1 (pixels) ──
try {
  await g3.setUi({ motion: "full" });
  const MC = "window.__gargonaMemberCard";
  const props = { name: "Alex", memberNo: 427, memberSince: "2026-10-01T00:00:00Z", planLabel: "Pro", planDetail: "until 3 November", share: 0.76, flipIn: true };
  ok(await g3.eval(`!!${MC}`), "M. the card's test hook is there (unpacked build)");
  await g3.eval(`localStorage.removeItem(${MC}.flippedKey); 1`);
  const first = await g3.eval(`(() => { ${MC}.mount(${JSON.stringify(props)}); const c = document.querySelector('[data-test-member-card] .g-mcard'); const face = c.querySelector('[data-face="front"]'); const anims = c.getAnimations({ subtree: true }); const kf = anims.flatMap((a) => a.effect.getKeyframes()); return { anims: anims.length, peak: c.hasAttribute('data-peak'), stone: kf.some((k) => /grayscale/.test(k.filter || '')), write: kf.some((k) => k.strokeDashoffset !== undefined), faceFilter: getComputedStyle(face).filter, number: c.querySelector('.g-mcard-snake')?.getAttribute('data-number'), head: !!c.querySelector('.g-mcard-snake-head'), longest: Math.max(...anims.map((a) => a.effect.getComputedTiming().endTime)) }; })()`);
  ok(first.anims >= 4 && first.peak, `M. the first show plays the moment (${first.anims} animations, [data-peak])`);
  ok(first.stone && /grayscale/.test(first.faceFilter), `M. the card is stone while the snake writes (face filter «${first.faceFilter}»)`);
  ok(first.write && first.number === "0427" && first.head, "M. the number «0427» is the snake's line, written by a dash reveal, with the head at its end");
  ok(first.longest <= 1200, `M. the moment ends within 1.2 s (${Math.round(first.longest)} ms)`);
  await sleep(1400);
  const rest = await g3.eval(`(() => { const c = document.querySelector('[data-test-member-card] .g-mcard'); const face = c.querySelector('[data-face="front"]'); return { anims: c.getAnimations({ subtree: true }).length, peak: c.hasAttribute('data-peak'), filter: getComputedStyle(face).filter, flag: localStorage.getItem(${MC}.flippedKey) }; })()`);
  ok(rest.anims === 0 && !rest.peak && rest.filter === "none", `M. then the card is alive and still: 0 animations, colour (filter ${rest.filter})`);
  await g3.shot("05-member-card", out);
  // no tilt and no glare: the pointer moves over the card and nothing turns or shines
  const tilt = await g3.eval(`(() => { const c = document.querySelector('[data-test-member-card] .g-mcard'); const r = c.getBoundingClientRect(); for (const [x, y] of [[0.1, 0.1], [0.9, 0.8]]) c.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width * x, clientY: r.top + r.height * y })); const inner = c.querySelector('.g-mcard-inner'); const face = c.querySelector('[data-face="front"]'); return { transform: getComputedStyle(inner).transform, sheen: !!c.querySelector('.g-mcard-sheen'), after: getComputedStyle(face, '::after').content, hover: c.hasAttribute('data-hover') }; })()`);
  ok(tilt.transform === "none" && !tilt.hover, `M. no tilt under the pointer (transform ${tilt.transform})`);
  ok(!tilt.sheen && tilt.after === "none", `M. no glare: no sheen layer, no light band (::after ${tilt.after})`);
  // once per profile: the next show stands in place
  const second = await g3.eval(`(() => { ${MC}.mount(${JSON.stringify(props)}); const c = document.querySelector('[data-test-member-card] .g-mcard'); return { anims: c.getAnimations({ subtree: true }).length, peak: c.hasAttribute('data-peak') }; })()`);
  ok(second.anims === 0 && !second.peak, `M. it flips once per profile: the second show has no moment (${second.anims} animations)`);
  // Х4: any input ends the moment at once
  await g3.eval(`localStorage.removeItem(${MC}.flippedKey); ${MC}.mount(${JSON.stringify(props)}); 1`);
  await sleep(150);
  const cut = await g3.eval(`(async () => { window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const c = document.querySelector('[data-test-member-card] .g-mcard'); return { anims: c.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length, filter: getComputedStyle(c.querySelector('[data-face="front"]')).filter }; })()`);
  ok(cut.anims === 0 && cut.filter === "none", `M. a click ends the moment within a frame (${cut.anims} running, filter ${cut.filter})`);
  await g3.eval(`${MC}.unmount(); 1`);
  // the share pictures: two aspects, the card drawn, the snake's lilac line in the number's corner
  const card = { name: "Alex", number: "0427", since: "since October 2026", planLabel: "Pro", planDetail: "until 3 November", share: 0.76, issuer: "ARTIFICIUM" };
  for (const aspect of ["9:16", "1:1"]) {
    const p = await g3.eval(`${MC}.poster(${JSON.stringify(card)}, ${JSON.stringify(aspect)})`);
    const dark = p.corner.every((v) => v < 24);
    const differs = p.cardCentre.some((v, i) => Math.abs(v - p.corner[i]) > 4);
    ok(p.width === p.expected.w && p.height === p.expected.h, `M. ${aspect}: ${p.width}×${p.height}`);
    // the snake's number measures ≈ 3200 lilac pixels at both sizes: a missing or broken line falls far below 2000
    ok(dark && differs && p.lilac > 2000, `M. ${aspect}: dark stage around the card, the card drawn, ${p.lilac} lilac pixels of the snake's number (> 2000)`);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `06-member-card-${aspect.replace(":", "x")}.png`), Buffer.from(p.png.split(",")[1], "base64"));
  }
  // «Сторис 9:16» under a card: the real save path (MemberCardExport → saveMemberPoster → a blob PNG handed to
  // the browser's download by <a download>). The anchor's click is intercepted here, so no save dialog opens;
  // what Electron does with the download (its own save dialog) is outside this check
  const exportCard = { name: "Alex", memberNo: 427, memberSince: "2026-10-01T00:00:00Z", planLabel: "Pro", planDetail: "until 3 November", share: 0.76 };
  const saved = await g3.eval(`(async () => {
    const got = [];
    const blobs = new Map();
    const orig = HTMLAnchorElement.prototype.click;
    const origUrl = URL.createObjectURL;
    // the page's CSP does not let a script fetch a blob: URL back, so the Blob is caught where it is made
    URL.createObjectURL = function (b) { const u = origUrl.call(URL, b); blobs.set(u, b); return u; };
    HTMLAnchorElement.prototype.click = function () { got.push({ href: this.href, name: this.download, attached: this.isConnected }); };
    let btn = null;
    try {
      ${MC}.mountExport(${JSON.stringify(exportCard)});
      btn = document.querySelector('[data-test-member-card] [data-aspect="9:16"]');
      btn.click();
      for (let i = 0; i < 100 && !got.length; i++) await new Promise((r) => setTimeout(r, 50));
    } finally {
      HTMLAnchorElement.prototype.click = orig;
      URL.createObjectURL = origUrl;
    }
    const r = { got: got.length, button: !!btn && btn.classList.contains('g-btn'), variant: btn?.dataset.variant || null, text: btn?.textContent.trim() || '' };
    const blob = got[0] && blobs.get(got[0].href);
    if (blob) {
      const bmp = await createImageBitmap(blob);
      Object.assign(r, { name: got[0].name, blobUrl: got[0].href.startsWith('blob:'), attached: got[0].attached, type: blob.type, w: bmp.width, h: bmp.height });
    }
    ${MC}.unmount();
    return r;
  })()`);
  ok(saved.got === 1 && saved.blobUrl && saved.attached && saved.name === "gargona-member-0427-9x16.png" && saved.type === "image/png" && saved.w === 1080 && saved.h === 1920, `M. «${saved.text}» saves through the browser's download: one blob PNG, 1080×1920, its file name (${JSON.stringify({ ...saved, text: undefined })})`);
  ok(saved.button && saved.variant === "ghost", `M. the export buttons are the design system's Button (s, ghost), not a hand-made one (${saved.variant})`);
} catch (e) {
  console.error(e);
  fails++;
}

// ── A. the studio's in-app sounds: ВЗ.20 (not offered here); the gate as ВЗ.20 will ship it ──
try {
  const S = "window.__gargonaSounds";
  ok(await g3.eval(`!!${S}`), "A. the sounds' test hook is there (unpacked build)");
  await g3.eval(`${S}.mute(true); 1`);
  const appearance = async () => {
    for (let i = 0; i < 4 && !(await g3.eval(`!!document.querySelector('.set-row')`)); i++) {
      await g3.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true })); 1`);
      await g3.waitFor(`document.querySelector('.set-row')`, 2000);
    }
    await g3.eval(`[...document.querySelectorAll('button, [role="tab"], a')].find((b) => /^Appearance$/.test(b.textContent.trim()))?.click(); 1`);
    return g3.waitFor(`document.querySelector('[data-inspector-field="lightsDown"]')`, 4000);
  };
  const soundsRow = () => g3.eval(`(() => { const r = document.querySelector('[data-inspector-field="sounds"]'); const i = r?.querySelector('input[type=checkbox], [role="switch"]'); return { found: !!r && /Studio sounds/.test(r.textContent), checked: i ? (typeof i.checked === 'boolean' ? i.checked : i.getAttribute('aria-checked') === 'true') : null }; })()`);
  // this build: in-app sounds wait for ВЗ.20 — even a saved «on» plays nothing, and Settings has no switch
  await g3.eval(`window.__gargonaUi.setUiPrefs({ sounds: true, motion: "full" }); 1`);
  await sleep(300);
  const later = await g3.eval(`({ offered: ${S}.offered(), played: ${S}.play('strike'), last: ${S}.last() })`);
  ok(later.offered === false && later.played === false && later.last?.reason === "later", `A. in-app sounds are ВЗ.20: not offered, nothing plays even with the preference on (${JSON.stringify(later)})`);
  const shown = await appearance();
  const none = await soundsRow();
  ok(shown && !none.found, `A. Settings › Appearance offers no «Studio sounds» before ВЗ.20 (${JSON.stringify({ shown, ...none })})`);
  // the gate as ВЗ.20 will ship it: off by default, the switch in Settings › Appearance, off
  await g3.eval(`${S}.preview(true); window.__gargonaUi.setUiPrefs({ sounds: false }); 1`);
  await sleep(300);
  const def = await g3.eval(`({ on: ${S}.on(), played: ${S}.play('strike'), last: ${S}.last() })`);
  ok(def.on === false && def.played === false && def.last?.reason === "off", `A. (ВЗ.20 gate) off by default: nothing plays (${JSON.stringify(def.last)})`);
  await appearance();
  await g3.waitFor(`document.querySelector('[data-inspector-field="sounds"]')`, 4000);
  const row = await soundsRow();
  ok(row.found && row.checked === false, `A. (ВЗ.20 gate) Settings › Appearance › «Studio sounds» is there and off (${JSON.stringify(row)})`);
  await g3.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); 1`);
  // on: a strike plays (muted speakers); reduced motion and playback keep it quiet
  await g3.eval(`window.__gargonaUi.setUiPrefs({ sounds: true, motion: "full" }); 1`);
  await sleep(450);
  ok(await g3.eval(`${S}.play('strike')`), "A. switched on, the strike plays");
  ok((await g3.eval(`(${S}.play('strike'), ${S}.last().reason)`)) === "repeat", "A. the same sound again within 400 ms stays quiet");
  await g3.eval(`window.__gargonaUi.setUiPrefs({ motion: "reduce" }); 1`);
  await sleep(450);
  ok((await g3.eval(`(${S}.play('look'), ${S}.last().reason)`)) === "reduced-motion", "A. «Motion: Off»: quiet");
  await g3.eval(`window.__gargonaUi.setUiPrefs({ motion: "full" }); 1`);
  ok((await g3.eval(`(${S}.play('coil', { playing: true }), ${S}.last().reason)`)) === "playback", "A. during playback: quiet");
  // the editor's own playback through the presence host's probe (setPlaybackProbe): the store says playing,
  // play('strike') with no flag stays quiet. The store's object is changed in place and put back in the same
  // task, so the viewer never starts (no sound from the film)
  const probe = await g3.eval(`(() => { const s = window.__gargonaStore.get(); const was = s.playing; let reason, still; try { s.playing = true; ${S}.play('strike'); reason = ${S}.last().reason; } finally { s.playing = was; } ${S}.play('strike'); still = ${S}.last(); return { reason, after: still.played || still.reason }; })()`);
  ok(probe.reason === "playback" && probe.after === true, `A. the editor's playback (the store, through the presence host's probe) keeps a sound quiet; stopped, it plays (${JSON.stringify(probe)})`);
  // the three files ship with the renderer and are short
  const durs = await g3.eval(`Promise.all(Object.entries(${S}.urls).map(([k, u]) => new Promise((r) => { const a = new Audio(); a.preload = 'metadata'; a.onloadedmetadata = () => r([k, a.duration]); a.onerror = () => r([k, -1]); a.src = u; })))`);
  ok(durs.length === 3 && durs.every(([, d]) => d > 0.05 && d <= 0.3), `A. strike, look and coil load from the bundle, ≤ 300 ms (${durs.map(([k, d]) => `${k} ${d.toFixed(2)} s`).join(", ")})`);
  await g3.eval(`window.__gargonaUi.setUiPrefs({ sounds: false }); ${S}.preview(false); 1`);
} catch (e) {
  console.error(e);
  fails++;
}

// ── Y. the Spira window (sprint 5a; М14, Х1–Х4): a fake engine call (the dev hook), nothing reaches spira.* ──
try {
  const card = (type, label, family, inputs, outputs) => ({ type, version: "1", label, family, paid: false, inputs, outputs, params: {} });
  const nodes = [card("input.files", "Files", "input", [], [{ name: "files", type: "media", list: true }]), card("output.export", "Export", "output", [{ name: "after", type: "any", multi: true, optional: true }], [{ name: "file", type: "video" }])];
  const graph = { schema: "gargona.graph/1", id: "vz2", name: "Two knots", version: 1, nodes: [{ id: "n1", type: "input.files", version: "1", params: {} }, { id: "n2", type: "output.export", version: "1", params: {}, inputs: { after: [{ node: "n1", port: "files" }] } }] };
  await g3.eval(`(() => {
    window.__gargonaSpira.reset();
    window.__gargonaSpira.mock(async (m, p) => {
      if (m === 'spira.list') return { result: { spiras: [] } };
      if (m === 'spira.catalog') return { result: { nodes: ${JSON.stringify(nodes)} } };
      if (m === 'spira.create') return { result: { id: 'vz1', version: 1, graph: { schema: 'gargona.graph/1', id: 'vz1', name: p.name, version: 1, nodes: [] } } };
      if (m === 'spira.open') return { result: { id: 'vz2', version: 1, graph: ${JSON.stringify(graph)} } };
      // a free run of vz2 (part 2): the window prices the file, starts it; the test brings its events
      if (m === 'spira.estimate') return { result: { estimateId: 'e' + Date.now(), validUntil: Date.now() + 600000, credits: [0, 0], claudeMaxTokens: 0, claudeContextKB: 0, cached: 0, perNode: [{ node: 'n1', credits: [0, 0], instances: 1, paid: false, cached: 0 }, { node: 'n2', credits: [0, 0], instances: 1, paid: false, cached: 0 }] } };
      if (m === 'spira.run') return { result: { runId: 'vzr1', status: 'running', spira: 'vz2', by: { source: 'ui' }, estimate: { low: 0, high: 0 }, cap: null, text: '' } };
      if (m === 'spira.runs') return { result: { runs: [] } };
      if (m === 'spira.runState') return { result: { runId: 'vzr1', spira: 'vz2', name: 'Two knots', status: window.__vzRunDone ? 'done' : 'running', by: { source: 'ui' }, spent: 0, reserved: 0, cap: null, estimate: { low: 0, high: 0 }, nodes: [{ id: 'n1', status: 'done', instances: [{ inst: 'n1#0', item: 0, status: 'done' }] }, { id: 'n2', status: window.__vzRunDone ? 'done' : 'running', instances: [{ inst: 'n2#0', item: 0, status: window.__vzRunDone ? 'done' : 'running' }] }], unknownPaid: [], text: '' } };
      return { error: 'Unknown command: ' + m };
    });
    return 1;
  })()`);
  const anims = (within = "") => g3.eval(`document.getAnimations().filter((a) => ${within ? `a.effect?.target?.closest?.(${JSON.stringify(within)})` : "true"}).map((a) => a.animationName || a.transitionProperty || a.constructor.name)`);
  await g3.eval(`window.__gargonaSpira.open(); 1`);
  ok(await g3.waitFor(`document.querySelector('[data-spira-window] [data-spira-empty]')`, 4000), "Y. the Spira window opens over the workspace");
  // opening is the person's hand (Т0): the window has no entrance animation (the workspace under it may
  // finish its own registered state change, e.g. Claude's field losing focus); 2 s later nothing moves (Х3)
  const open0 = await anims("[data-spira-window]");
  await sleep(2000);
  const open2 = await anims();
  ok(open0.length === 0 && open2.length === 0, `Y. Т0/Х3: the window appears without motion and the screen is still 2 s later (${JSON.stringify([open0, open2])})`);
  await g3.eval(`document.querySelector('[data-spira-new]').click(); 1`);
  await g3.waitFor(`document.querySelectorAll('[data-spira-card]').length === 2`, 4000);
  // the frame after the clicks: the Узлы are drawn and nothing moves
  const add = await g3.eval(`(async () => { document.querySelectorAll('[data-spira-card]').forEach((c) => c.click()); await new Promise((r) => requestAnimationFrame(() => r())); return { nodes: document.querySelectorAll('[data-spira-node]').length, anims: document.getAnimations().length }; })()`);
  ok(add.nodes === 2 && add.anims === 0, `Y. Х4: an added Узел is there at once, nothing animates (${JSON.stringify(add)})`);
  // М14: Пряди hang still in SVG, no beads (no moving dots, no SMIL)
  await g3.eval(`window.__gargonaSpira.open('vz2'); 1`);
  await g3.waitFor(`document.querySelectorAll('.sp-strand').length === 1`, 4000);
  const strand = await g3.eval(`(() => { const svg = document.querySelector('.sp-strands'); const p = document.querySelector('.sp-strand'); return { tag: p?.tagName, smil: svg.querySelectorAll('animate, animateMotion, animateTransform, set').length, dots: svg.querySelectorAll('circle, ellipse').length, anim: getComputedStyle(p).animationName, sag: p?.getAttribute('d') }; })()`);
  await sleep(2000);
  const still = await anims();
  ok(strand.tag === "path" && strand.smil === 0 && strand.dots === 0 && strand.anim === "none" && still.length === 0, `Y. М14: a Прядь is a still SVG path, no beads, nothing moves at rest (${JSON.stringify({ ...strand, still })})`);
  // a run (part 2): the Прядь into the stage that starts tightens (the first run on a profile: the Т3 peak);
  // Х1 every motion has a register id, Х2 one Т2–Т3 motion at a time, Х3 still and no frames 2 s after the run
  const reg = await (async () => {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-vz-reg-")), "motion-registry.mts");
    fs.writeFileSync(tmp, fs.readFileSync(path.join(root, "src", "renderer-next", "motion-registry.ts"), "utf8"));
    return import(pathToFileURL(tmp).href);
  })();
  await g3.eval(`(() => {
    localStorage.removeItem('gargona.spira.firstRunPeak'); window.__vzRunDone = false;
    const R = window.__vzRec = { on: true, max: 0, ids: {} };
    const tick = () => {
      if (!R.on) return;
      const run = document.getAnimations().filter((a) => a.playState === 'running');
      R.max = Math.max(R.max, run.filter((a) => a.id === 'spira-tighten' || a.id === 'spira-first-run' || a.effect?.target?.closest?.('[data-peak]')).length);
      for (const a of run) { const k = a.id || a.animationName || a.transitionProperty || 'anonymous'; R.ids[k] = (R.ids[k] || 0) + 1; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return 1;
  })()`);
  await g3.waitFor(`document.querySelector('[data-spira-run-btn]') && !document.querySelector('[data-spira-run-btn]').disabled`, 4000);
  const btn = await g3.eval(`document.querySelector('[data-spira-run-btn]').textContent.trim()`);
  await g3.eval(`document.querySelector('[data-spira-run-btn]').click(); 1`);
  await g3.waitFor(`window.__gargonaSpira.state().run?.runId === 'vzr1'`, 3000);
  const ev = (e) => g3.eval(`window.__gargonaSpira.event(${JSON.stringify(e)}); 1`);
  await ev({ type: "run", runId: "vzr1", status: "running", spent: 0, reserved: 0 });
  await ev({ type: "progress", runId: "vzr1", node: "n1", inst: "n1#0", status: "running" });
  await sleep(150);
  await ev({ type: "progress", runId: "vzr1", node: "n1", inst: "n1#0", status: "done", credits: 0 });
  await ev({ type: "progress", runId: "vzr1", node: "n2", inst: "n2#0", status: "running" });
  const mid = await g3.eval(`(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const a = document.getAnimations().find((x) => x.id === 'spira-first-run'); return { id: a?.id || null, peak: !!document.querySelector('.sp-strand[data-peak]'), tight: !!document.querySelector('.sp-strand[data-tight]') }; })()`);
  await sleep(1500);
  await g3.eval(`window.__vzRunDone = true; 1`);
  await ev({ type: "progress", runId: "vzr1", node: "n2", inst: "n2#0", status: "done", credits: 0 });
  await ev({ type: "run", runId: "vzr1", status: "done", spent: 0, reserved: 0 });
  await g3.waitFor(`document.querySelector('[data-spira-phase="done"]')`, 3000);
  const rec = await g3.eval(`(() => { const R = window.__vzRec; R.on = false; return { max: R.max, ids: R.ids }; })()`);
  const unregistered = Object.keys(rec.ids).filter((k) => !reg.JS_MOTION[k] && !reg.CSS_MOTION[k]);
  ok(btn === "Run · free" && mid.id === "spira-first-run" && mid.peak && mid.tight, `Y. М14: the stage that starts tightens its Прядь at once in the DOM, the first run plays the Т3 peak (${JSON.stringify({ btn, ...mid })})`);
  ok(unregistered.length === 0 && rec.ids["spira-first-run"] > 0, `Y. Х1: every motion of the run has a register id with what it shows (${JSON.stringify(rec.ids)}${unregistered.length ? `; unregistered ${unregistered.join(", ")}` : ""})`);
  ok(rec.max <= 1, `Y. Х2: at most one Т2–Т3 motion at a time during the run (${rec.max})`);
  await sleep(2000);
  const quiet = await g3.eval(`(async () => { const anims = document.getAnimations().length; const raf = window.requestAnimationFrame; let n = 0; window.requestAnimationFrame = function (f) { n++; return raf.call(window, f); }; await new Promise((r) => setTimeout(r, 1000)); window.requestAnimationFrame = raf; return { anims, frames: n }; })()`);
  ok(quiet.anims === 0 && quiet.frames === 0, `Y. Х3: 2 s after the run nothing moves and no frame is asked for (${JSON.stringify(quiet)})`);
  await g3.eval(`document.querySelector('[data-spira-window]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })); 1`);
  ok(await g3.waitFor(`!document.querySelector('[data-spira-window]')`, 2000), "Y. Esc closes the window");
  await g3.eval(`window.__gargonaSpira.mock(null); window.__gargonaSpira.reset(); 1`);
} catch (e) {
  console.error(e);
  fails++;
}

// ── V. frame-stepped captures (ВЗ.4b): the editor's snake on the dev virtual clock; stepping it never
// piles up frame loops (each tick used to leave the pending animation frame alive: one more loop per frame) ──
try {
  await g3.eval(`localStorage.setItem("gargona.dev.presenceClock", "virtual"); 1`);
  await g3.rpc("editor.reload");
  await sleep(600);
  const P = "window.__gargonaPresence";
  ok(await g3.waitFor(`${P} && ${P}.virtual && ${P}.stepTo`, 15000), "V. the dev flag puts the editor's snake on a virtual clock (stepTo)");
  const still = await g3.eval(`(async () => { const t0 = ${P}.now(); await new Promise((r) => setTimeout(r, 300)); return ${P}.now() - t0; })()`);
  const stepped = await g3.eval(`(async () => {
    const raf = window.requestAnimationFrame; let n = 0;
    window.requestAnimationFrame = function (f) { n++; return raf.call(window, f); };
    const per = [];
    const start = ${P}.now();
    let busy = 0;
    // a moment that keeps the snake's frame loop running while it is stepped: Claude looks at a frame
    ${P}.presence.dispatch({ verb: 'look', time: 1 });
    try {
      let t = start;
      for (let i = 0; i < 90; i++) { const n0 = n; t += 1000 / 60; await ${P}.stepTo(t); per.push(n - n0); if (${P}.state().busy) busy++; }
    } finally { window.requestAnimationFrame = raf; }
    return { first: per.slice(0, 10).reduce((a, b) => a + b, 0) / 10, last: per.slice(-10).reduce((a, b) => a + b, 0) / 10, moved: ${P}.now() - start, busy };
  })()`);
  ok(still === 0 && Math.abs(stepped.moved - 1500) < 1, `V. the virtual clock stands still until stepped (${still} ms in 300 ms of real time), then 90 steps move it ${stepped.moved.toFixed(1)} ms`);
  ok(stepped.busy >= 30 && stepped.last <= Math.max(8, stepped.first * 2), `V. stepping a running moment keeps one frame loop: animation-frame requests per step stay flat (${stepped.first} → ${stepped.last}; busy in ${stepped.busy} of 90 steps)`);
  await g3.eval(`localStorage.removeItem("gargona.dev.presenceClock"); 1`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g3.close();
}

console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ «Взгляд 2.0» checks passed"} · screenshots in ${out}`);
process.exit(fails ? 1 : 0);
