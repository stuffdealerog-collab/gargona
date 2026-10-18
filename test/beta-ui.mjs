// The interface of sprint 3 (stream 8) in the real editor, on a private offscreen instance (drive.mjs):
//   node test/beta-ui.mjs            (build first: npm run build:main && npx vite build)
//  Q. rule Х3 (note 27 §6.3, §5.6 «Покой»): after 2 s of quiet no requestAnimationFrame call and no running
//     animation — an empty project, a seeded one, after Claude's edit (the snake back in its nest), with a
//     generating clip's hatch on the timeline and after a slit indicator's 5 s (then «идёт N с»); during a
//     real export and a real transcription of the seeded project (0 rAF while the work runs); the viewer's
//     frame loop sleeps and wakes for a seek; Home at rest (a second launch)
//  R. the register at run time: every @keyframes the page loaded is in src/renderer-next/motion-registry.ts
//     and none is in «Отклонено и почему»; no infinite animation; the palette opens by opacity ≤ 80 ms
//  D. ВЗ.2: one «drop here» zone — the viewer's; the media panel and the timeline say one quiet line;
//     «Открыть пример» fills the empty project from templates (no media, no Claude)
//  K. keys on the EN, RU, UZ Cyrillic and UZ Latin layouts by e.code: Ctrl+K, M, S, Ctrl+Z, Ctrl+Y, T, N, F,
//     Ctrl+2 / Ctrl+1, Ctrl+J, Ctrl+, and F8; Esc while Claude works drops the selection, the plan goes on
//  F. «Быстрый» (E10.1 UI, ВЗ.5): the Fast view without a timeline; the message to Claude carries
//     projectMode "fast" and the run's files; drafts appear (one change of opacity), «Смотреть» puts one on
//     screen, «Выбрать» chooses it; editing keys and undo do nothing; a spend approval shows and is answered
//     in the Fast view, Claude's question shows as one line; «Открыть в Про» brings back the islands
//  B. «Брак» (E1.4 UI) on an older engine without craft.* (the fallback; the engine path is in panels-ui):
//     the tab; unchecked → «Проверить кадры» asks Claude; a panel (gargona.craft-panel/1)
//     lists findings by impact, F8 / Shift+F8 walk them by time, «Исправить» shows its price, Enter fixes
//     (handed to Claude without the engine's craft.fix), a batch is one message with the summed price,
//     «Это намеренно» closes the note («Заметка закрыта»); the tab's count is there before it is opened
//  P. passport (E2.2 UI): «Моя съёмка» from the media panel → origin "live" through media.markOwn (the
//     creator's statement); taking it back from a generation restores "generated"; a composition is never
//     offered the mark (canMarkOwn); a non-commercial licence → the tile's badge and the export warning
//  T. telemetry (E19.8): the consent screen is unticked by default; a tick → recording; a preset change →
//     motion.preset recorded (events.track ui:true); Settings › Основные has the switch and the open list
//  C. «Облако» (E6.2 UI): without the cloud client the card says so; with the client (mocked in the page)
//     the price shows before launch («оптом $ · у нас кр.»), «Запустить за N кр.», the job ends «в медиа»;
//     a model without a price has no start button; too few credits → the top-up words; the server's «not enough
//     credits» is shown; «Отменить» waits for the server and shows the refund it reports (and its errors)
// Screenshots go to a temporary folder; --write puts them into docs/screens/beta-ui, GARGONA_SHOTS=<dir>
// anywhere else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launch, root } from "./lib/drive.mjs";

const out = process.env.GARGONA_SHOTS || (process.argv.includes("--write") ? path.join(root, "docs", "screens", "beta-ui") : fs.mkdtempSync(path.join(os.tmpdir(), "gargona-beta-shots-")));
const fake = path.join(root, "test", "chat-fake-claude.mjs");
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the register, as it ships (Node strips its types; it has no imports)
const regSrc = fs.readFileSync(path.join(root, "src", "renderer-next", "motion-registry.ts"), "utf8");
const regTmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-reg-")), "motion-registry.mts");
fs.writeFileSync(regTmp, regSrc);
const { CSS_MOTION, REJECTED_MOTION } = await import(pathToFileURL(regTmp).href);

/** Counts requestAnimationFrame calls from `afterMs` on, for `forMs`; returns them and the time-based animations left. */
const quiet = (g, afterMs = 2000, forMs = 2000) =>
  g.eval(`(async () => {
    if (!window.__q) {
      window.__q = { n: 0, where: [] };
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => { window.__q.n++; if (window.__q.where.length < 5) window.__q.where.push((new Error().stack || '').split(String.fromCharCode(10))[2]?.trim().slice(0, 90)); return raf(cb); };
    }
    await new Promise((r) => setTimeout(r, ${afterMs}));
    window.__q.n = 0; window.__q.where = [];
    await new Promise((r) => setTimeout(r, ${forMs}));
    const anims = document.getAnimations().filter((a) => a.timeline === document.timeline && a.playState === 'running').map((a) => (a.animationName || a.transitionProperty || 'js') + '@' + (a.effect && a.effect.target ? String(a.effect.target.className && a.effect.target.className.baseVal !== undefined ? a.effect.target.className.baseVal : a.effect.target.className).slice(0, 40) : '?'));
    return { raf: window.__q.n, where: window.__q.where, anims, sleeping: !!window.__viewer?.isSleeping?.() };
  })()`);

const sent = [];
const g = await launch({ width: 1440, height: 900, lang: "ru", env: { GARGONA_CLAUDE: fake } });
const store = (expr) => g.eval(`(() => { const s = window.__gargonaStore.get(); return ${expr}; })()`);
const key = (k, code, mods = {}) => g.eval(`(() => { document.activeElement && document.activeElement !== document.body && document.activeElement.blur && document.activeElement.blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code)}, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt}, bubbles: true, cancelable: true })); return 1; })()`);
try {
  fs.mkdirSync(out, { recursive: true });
  // «Студийный», Pro's default, whatever this machine's Windows says about reduced motion
  await g.setUi({ motion: "studio" });
  // Claude's messages are caught in the page: nothing reaches a CLI in this test
  await g.eval(`window.__sent = []; window.__gargonaBrain.intercept(async (text) => { window.__sent.push(text); return { ok: true, turnId: 't' + window.__sent.length }; }); 1`);

  // ── D. one drop zone ──
  await g.rpc("project.new", { name: "Пусто", width: 1920, height: 1080, fps: 30 });
  await g.waitFor(`document.querySelector('.v-empty-zone') && !document.getElementById('g-boot')`, 8000);
  await sleep(300);
  const zones = await g.eval(`({
    viewer: document.querySelectorAll('.v-empty-zone[data-drop-zone]').length,
    dashed: [...document.querySelectorAll('.sd-drop, .tl-empty, .sd-empty, .v-empty-zone')].filter((e) => getComputedStyle(e).borderStyle === 'dashed' || getComputedStyle(e).borderTopStyle === 'dashed').map((e) => e.className),
    media: document.querySelector('[data-empty-quiet="media"]')?.textContent.trim() || '',
    timeline: document.querySelector('[data-empty-quiet="timeline"]')?.textContent.trim() || '',
    chips: [...document.querySelectorAll('.v-empty-chips button')].map((b) => b.textContent.trim()),
  })`);
  ok(zones.viewer === 1 && zones.dashed.length === 1 && /v-empty-zone/.test(zones.dashed[0]), `D. one «drop here» zone, in the viewer (dashed: ${zones.dashed.join(", ")})`);
  ok(/появятся здесь/.test(zones.media) && /Клипы встанут сюда/.test(zones.timeline), `D. the media panel and the timeline say one quiet line («${zones.media}» · «${zones.timeline}»)`);
  ok(zones.chips.join("|") === "Открыть пример|Спросить Claude", `D. chips «Открыть пример» and «Спросить Claude» (${zones.chips.join(", ")})`);
  await g.shot("01-empty-one-zone", out);

  // ── Q. Х3 at rest: the empty project ──
  const q0 = await quiet(g);
  ok(q0.raf === 0 && q0.anims.length === 0 && q0.sleeping, `Q. empty project: after 2 s of quiet 0 rAF, no animation, the viewer's loop asleep (${JSON.stringify(q0)})`);

  // «Открыть пример»
  await g.eval(`document.querySelector('[data-empty-example]').click(); 1`);
  const example = await g.waitFor(`window.__gargonaStore.get().project.tracks.reduce((n, t) => n + t.clips.length, 0) >= 3`, 15000);
  const exampleMedia = await store(`({ media: s.project.media.map((m) => m.kind), sent: window.__sent.length })`);
  ok(example && exampleMedia.media.every((k) => k === "motion") && exampleMedia.sent === 0, `D. «Открыть пример» builds a title, a lower third and a caption from templates, without Claude (${JSON.stringify(exampleMedia)})`);

  // ── R. the register at run time ──
  const sheets = await g.eval(`(() => {
    const names = new Set(); let infinite = 0;
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } const walk = (rs) => { for (const r of rs) { if (r.type === 7) names.add(r.name); if (r.style && /infinite/.test(r.style.animation || r.style.animationIterationCount || '')) infinite++; if (r.cssRules) walk(r.cssRules); } }; walk(rules); }
    return { names: [...names], infinite };
  })()`);
  const unknownKf = sheets.names.filter((n) => !CSS_MOTION[n]);
  const rejectedKf = sheets.names.filter((n) => REJECTED_MOTION[n]);
  ok(sheets.names.length > 30 && unknownKf.length === 0, `R. every @keyframes the page loaded is registered (${sheets.names.length})${unknownKf.length ? `: unknown ${unknownKf.join(", ")}` : ""}`);
  ok(rejectedKf.length === 0 && sheets.infinite === 0, `R. none from «Отклонено и почему», no infinite animation in the loaded CSS (${rejectedKf.join(", ") || "none"}; infinite ${sheets.infinite})`);
  await key("k", "KeyK", { ctrl: true });
  await g.waitFor(`document.querySelector('.cmdk')`, 2000);
  const pal = await g.eval(`(() => { const a = document.querySelector('.cmdk')?.getAnimations() || []; return a.map((x) => ({ d: x.effect.getTiming().duration, props: x.effect.getKeyframes().flatMap((k) => Object.keys(k)).filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)) })); })()`);
  ok(pal.every((a) => a.d <= 80 && a.props.every((p) => p === "opacity")), `R. the palette opens by opacity only, ≤ 80 ms (${JSON.stringify(pal)})`);
  await key("Escape", "Escape");
  await sleep(200);

  // ── Q. seeded, then after Claude's edit ──
  await g.seed("Бета");
  // the seed is an outside client: the snake shows its work first (its presence while Claude works is the one
  // exception of Х3), then rests — the 2 s of quiet start after that
  const rested = await g.waitFor("!window.__gargonaPresence || !window.__gargonaPresence.stats().running", 30000);
  const q1 = await quiet(g, 2000);
  ok(rested && q1.raf === 0 && q1.anims.length === 0 && q1.sleeping, `Q. a seeded project at rest (the snake back in its nest): 0 rAF, no animation (${JSON.stringify(q1)})`);
  // the loop wakes for a seek and sleeps again
  await g.rpc("playback.seek", { time: 2 });
  const woke = await g.waitFor(`!window.__viewer.isSleeping()`, 1500);
  const slept = await g.waitFor(`window.__viewer.isSleeping()`, 4000);
  ok(woke && slept, `Q. the viewer's frame loop wakes for a seek and sleeps again (${woke}, ${slept})`);
  const bridge = JSON.parse(fs.readFileSync(path.join(g.home, "bridge.json"), "utf8"));
  const ext = async (method, params) => {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Claude Desktop", clientId: "beta-desktop" }) });
    return (await r.json()).result;
  };
  await ext("timeline.addText", { content: "Claude", start: 1, duration: 2 });
  await sleep(500);
  await g.waitFor("!window.__gargonaPresence || !window.__gargonaPresence.stats().running", 30000);
  const q2 = await quiet(g, 2500);
  ok(q2.raf === 0 && q2.anims.length === 0, `Q. after Claude's edit the snake returns to its nest and nothing moves (${JSON.stringify(q2)})`);
  // a generating clip's hatch and a slit indicator
  const hatch = await g.eval(`(() => { const lane = document.querySelector('.tl-lane') || document.body; const ph = document.createElement('div'); ph.className = 'tl-clip tl-gen'; ph.style.cssText = 'position:absolute;left:10px;width:120px;top:0;bottom:0'; ph.innerHTML = '<div class="tl-gen-hatch"></div>'; ph.id = 'q-hatch'; lane.appendChild(ph); const n = ph.getAnimations({ subtree: true }).length; return n; })()`);
  await g.eval(`(() => { const s = document.createElement('div'); s.className = 'g-slit-bar'; s.id = 'q-slit'; s.style.cssText = 'position:fixed;left:20px;top:20px;width:200px'; document.body.appendChild(s); return 1; })()`);
  await sleep(300);
  const slitAt = await g.eval(`document.getElementById('q-slit').getAnimations({ subtree: true }).map((a) => a.effect.getTiming()).map((t) => t.duration * t.iterations)[0] || 0`);
  const q3 = await quiet(g, 5200, 2000);
  await g.eval(`document.getElementById('q-hatch')?.remove(); document.getElementById('q-slit')?.remove(); 1`);
  ok(hatch === 0, `Q. a generating clip's hatch stands still (М3): ${hatch} animations`);
  ok(slitAt > 0 && slitAt <= 5000 && q3.raf === 0 && q3.anims.length === 0, `Q. a slit without a percent runs ${slitAt} ms (≤ 5 s), then nothing moves (${JSON.stringify(q3)})`);

  // ── K. keys on four layouts ──
  const layouts = {
    EN: { KeyK: "k", KeyM: "m", KeyS: "s", KeyZ: "z", KeyY: "y", KeyT: "t", KeyN: "n", KeyF: "f", KeyJ: "j", Comma: ",", Digit1: "1", Digit2: "2" },
    RU: { KeyK: "л", KeyM: "ь", KeyS: "ы", KeyZ: "я", KeyY: "н", KeyT: "е", KeyN: "т", KeyF: "а", KeyJ: "о", Comma: "б", Digit1: "1", Digit2: "2" },
    UZ: { KeyK: "л", KeyM: "ь", KeyS: "қ", KeyZ: "я", KeyY: "н", KeyT: "е", KeyN: "т", KeyF: "а", KeyJ: "о", Comma: "б", Digit1: "1", Digit2: "2" },
    // Uzbek Latin (27 §5.6 names it): Latin letters; oʻ and gʻ sit on other keys and never collide
    "UZ Latin": { KeyK: "k", KeyM: "m", KeyS: "s", KeyZ: "z", KeyY: "y", KeyT: "t", KeyN: "n", KeyF: "f", KeyJ: "j", Comma: ",", Digit1: "1", Digit2: "2" },
  };
  await g.rpc("playback.seek", { time: 2.5 });
  await g.rpc("selection.set", { clipIds: [] });
  await sleep(400);
  for (const [name, L] of Object.entries(layouts)) {
    const res = {};
    const clips = () => store(`s.project.tracks.reduce((n, t) => n + t.clips.length, 0)`);
    const k = (code, mods) => key(L[code], code, mods);
    await k("KeyK", { ctrl: true });
    res.palette = await g.waitFor(`document.querySelector('.cmdk')`, 1500);
    await key("Escape", "Escape");
    await sleep(150);
    const m0 = await store(`s.project.markers.length`);
    await k("KeyM");
    await sleep(250);
    res.marker = (await store(`s.project.markers.length`)) === m0 + 1;
    await k("KeyZ", { ctrl: true });
    await sleep(250);
    res.undo = (await store(`s.project.markers.length`)) === m0;
    await k("KeyY", { ctrl: true });
    await sleep(250);
    res.redo = (await store(`s.project.markers.length`)) === m0 + 1;
    await k("KeyZ", { ctrl: true });
    await sleep(250);
    const c0 = await clips();
    await k("KeyS");
    await sleep(350);
    res.split = (await clips()) > c0;
    await k("KeyZ", { ctrl: true });
    await sleep(300);
    await k("KeyT");
    await sleep(300);
    res.text = (await clips()) === c0 + 1;
    await k("KeyZ", { ctrl: true });
    await sleep(300);
    await k("KeyN");
    await sleep(150);
    res.note = await store(`s.noteMode`);
    await key("Escape", "Escape");
    await sleep(150);
    res.noteOff = !(await store(`s.noteMode`));
    await k("KeyF");
    await sleep(200);
    res.stage = await store(`s.stageMode`);
    await k("KeyF");
    await sleep(200);
    res.stageOff = !(await store(`s.stageMode`));
    await k("Digit2", { ctrl: true });
    await sleep(200);
    res.layout = (await store(`s.prefs.layout`)) === "create";
    await k("Digit1", { ctrl: true });
    await sleep(200);
    res.layoutBack = (await store(`s.prefs.layout`)) === "edit";
    const col = await store(`s.prefs.voicesCollapsed`);
    await k("KeyJ", { ctrl: true });
    await sleep(200);
    res.claude = (await store(`s.prefs.voicesCollapsed`)) !== col;
    await k("KeyJ", { ctrl: true });
    await sleep(200);
    await k("Comma", { ctrl: true });
    res.settings = await g.waitFor(`window.__gargonaStore.get().showSettings`, 1500);
    await key("Escape", "Escape");
    await sleep(300);
    await key("F8", "F8");
    await sleep(200);
    res.f8 = (await store(`s.prefs.voicesTab`)) === "defects";
    const bad = Object.entries(res).filter(([, v]) => !v).map(([k2]) => k2);
    ok(bad.length === 0, `K. ${name}: Ctrl+K, M, Ctrl+Z, Ctrl+Y, S, T, N, F, Ctrl+2 / Ctrl+1, Ctrl+J, Ctrl+, and F8 work by key position${bad.length ? ` — failed: ${bad.join(", ")}` : ""}`);
  }
  // Esc while Claude works: the selection goes, the plan stays
  const firstClip = await store(`s.project.tracks.flatMap((t) => t.clips)[0].id`);
  await g.rpc("selection.set", { clipIds: [firstClip] });
  await g.eval(`window.__gargonaBrain.put({ running: true, phase: 'thinking' }); 1`);
  await sleep(200);
  await key("Escape", "Escape");
  await key("Escape", "Escape");
  await sleep(300);
  const esc = await g.eval(`({ sel: window.__gargonaStore.get().selection.length, running: window.__gargonaBrain.get().running, phase: window.__gargonaBrain.get().phase })`);
  ok(esc.sel === 0 && esc.running && esc.phase !== "stopping", `K. «Esc Esc» while Claude works drops the selection and does not stop the plan (${JSON.stringify(esc)})`);
  await g.eval(`window.__gargonaBrain.put({ running: false, phase: 'idle' }); 1`);

  // ── B. «Брак» (an older engine without craft.*: the fallback that hands the work to Claude) ──
  await g.eval(`window.__gargonaDefects.mock(null); window.__gargonaDefects.legacy(true); 1`);
  await sleep(200);
  ok(await g.waitFor(`document.querySelector('[data-defects]')`, 3000), "B. F8 with no findings opens the «Брак» tab");
  const unchecked = await g.eval(`({ head: document.querySelector('.df-headline')?.textContent, btn: [...document.querySelectorAll('[data-defects] button')].some((b) => /Проверить кадры/.test(b.textContent)) })`);
  ok(/не проверен/.test(unchecked.head || "") && unchecked.btn, `B. without a review: «${unchecked.head}» and «Проверить кадры»`);
  const n0 = await g.eval(`window.__sent.length`);
  await g.eval(`[...document.querySelectorAll('[data-defects] button')].find((b) => /Проверить кадры/.test(b.textContent)).click(); 1`);
  await sleep(300);
  ok((await g.eval(`window.__sent.length`)) === n0 + 1 && /craft_review/.test(await g.eval(`window.__sent[window.__sent.length - 1]`)), "B. «Проверить кадры» asks Claude for craft_review");
  const note = await g.rpc("notes.add", { time: 1, text: "Брак · М8 Текст за краем кадра", region: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } }).catch(() => null);
  const panel = {
    status: "not-ready",
    headline: "",
    counts: { critical: 1, major: 1, minor: 0, question: 0, unsure: 0, intentional: 0, fixed: 0, open: 2 },
    items: [
      { id: "f1", code: "D1.black-frames", codeRu: "Д1", title: "Чёрные кадры", severity: "critical", word: "брак", time: [4, 4.2], measured: "6 чёрных кадров", why: "Мигание.", state: "open", stone: true, intentional: null, noteId: null, actions: [{ id: "fix", label: "Исправить", detail: "Вырезать чёрные кадры", by: "engine", auto: true, cost: "входит в задачу" }, { id: "intentional", label: "Это намеренно", remember: ["project"] }, { id: "useless", label: "Бесполезно" }] },
      { id: "f2", code: "M8.text-outside-frame", codeRu: "М8", title: "Текст за краем кадра", severity: "major", word: "брак", time: [1, 3], measured: "титр выходит за край", why: "Не прочитать.", state: "open", stone: true, intentional: null, noteId: note?.id ?? null, actions: [{ id: "fix", label: "Исправить", detail: "Вписать текст", by: "claude", cost: "8 кр." }, { id: "intentional", label: "Это намеренно", remember: ["project", "style"] }, { id: "useless", label: "Бесполезно" }] },
    ],
    order: ["f2", "f1"],
    unchecked: [],
  };
  // the tab's count shows while another tab is open (the panel is read without being mounted)
  await g.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((x) => /Claude/.test(x.textContent)); t && t.click(); return 1; })()`);
  await g.eval(`window.__gargonaDefects.mock(${JSON.stringify(panel)}); 1`);
  await sleep(300);
  const badge5 = await g.eval(`(() => { const t = document.querySelector('[role="tab"][data-value="defects"]'); return t ? { count: t.querySelector('.g-count')?.textContent || '', label: t.querySelector('.g-count')?.getAttribute('aria-label') || '', selected: t.getAttribute('aria-selected') } : null; })()`);
  ok(badge5 && badge5.selected === "false" && badge5.count === "2", `B. the «Брак» tab shows its count before it is opened (${JSON.stringify(badge5)})`);
  const tabsFit = await g.eval(`(() => { const box = document.querySelector('.ws-tabs'); const r = box.getBoundingClientRect(); const tabs = [...box.querySelectorAll('[role="tab"]')].map((t) => { const b = t.getBoundingClientRect(); return { v: t.dataset.value, in: b.left >= r.left - 1 && b.right <= r.right + 1 }; }); return { tabs, mode: box.dataset.icons !== undefined ? 'icons' : box.dataset.dense !== undefined ? 'dense' : 'text', overflow: box.dataset.overflow !== undefined }; })()`);
  ok(tabsFit.tabs.length === 5 && tabsFit.tabs.every((x) => x.in) && !tabsFit.overflow, `B. all five tabs of the Claude island fit at 1440 px, «Брак» included (${tabsFit.mode}: ${tabsFit.tabs.map((x) => x.v + (x.in ? "" : " cut")).join(", ")})`);
  await g.eval(`document.querySelector('[role="tab"][data-value="defects"]').click(); 1`);
  await g.waitFor(`document.querySelectorAll('.df-row').length === 2`, 3000);
  const rows = await g.eval(`({ order: [...document.querySelectorAll('.df-row')].map((r) => r.dataset.finding), head: document.querySelector('.df-headline').textContent, tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent || '' })`);
  ok(rows.order.join(",") === "f1,f2" && /Не готово: брак — 1/.test(rows.head), `B. findings by impact (${rows.order.join(", ")}), status «${rows.head}»`);
  await key("F8", "F8");
  await sleep(250);
  const f8a = await g.eval(`({ cur: window.__gargonaDefects.current(), t: window.__gargonaStore.get().playhead })`);
  await key("F8", "F8");
  await sleep(250);
  const f8b = await g.eval(`({ cur: window.__gargonaDefects.current(), t: window.__gargonaStore.get().playhead })`);
  await key("F8", "F8", { shift: true });
  await sleep(250);
  const f8c = await g.eval(`window.__gargonaDefects.current()`);
  ok(f8a.cur === "f2" && Math.abs(f8a.t - 1) < 0.05 && f8b.cur === "f1" && Math.abs(f8b.t - 4) < 0.05 && f8c === "f2", `B. F8 / Shift+F8 walk the findings by time and seek to them (${JSON.stringify([f8a, f8b, f8c])})`);
  const prices = await g.eval(`Object.fromEntries([...document.querySelectorAll('.df-row')].map((r) => [r.dataset.finding, r.querySelector('[data-fix-price]')?.textContent || '']))`);
  ok(/Исправить.*входит в задачу/.test(prices.f1) && /Исправить.*8 кр\./.test(prices.f2), `B. «Исправить» shows its price on the button (${JSON.stringify(prices)})`);
  const n1 = await g.eval(`window.__sent.length`);
  await g.eval(`(() => { const r = document.querySelector('.df-row[data-finding="f2"]'); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); return 1; })()`);
  await sleep(300);
  const fixMsg = await g.eval(`window.__sent[window.__sent.length - 1] || ''`);
  const fixToast = await g.eval(`[...document.querySelectorAll('.g-toast-text')].map((x) => x.textContent).join(' | ')`);
  ok((await g.eval(`window.__sent.length`)) === n1 + 1 && /М8/.test(fixMsg), `B. Enter on a finding fixes it (handed to Claude without the engine's craft.fix): «${fixMsg.slice(0, 80)}»`);
  ok(/М8.*8 кр\./.test(fixToast), `B. the Enter path says the same price as the button («${fixToast.slice(0, 120)}»)`);
  await g.shot("02-defects", out);
  // «Исправить выбранные»: one message for both findings, the price summed on the button
  await g.eval(`document.querySelectorAll('.df-row .df-check').forEach((c) => c.click()); 1`);
  await g.waitFor(`document.querySelector('.df-batch [data-fix-price]')`, 2000);
  const batchPrice = await g.eval(`document.querySelector('.df-batch [data-fix-price]')?.dataset.fixPrice || ''`);
  const n2 = await g.eval(`window.__sent.length`);
  await g.eval(`document.querySelector('.df-batch button').click(); 1`);
  await sleep(400);
  const batchMsg = await g.eval(`window.__sent[window.__sent.length - 1] || ''`);
  ok(batchPrice === "8 кр." && (await g.eval(`window.__sent.length`)) === n2 + 1 && /М8/.test(batchMsg) && /Д1/.test(batchMsg), `B. «Исправить выбранные» is one message for both findings, priced «${batchPrice}» (${batchMsg.slice(0, 90).replace(/\s+/g, " ")})`);
  await g.eval(`document.querySelector('.df-row[data-finding="f2"] [data-intentional]').click(); 1`);
  await g.waitFor(`document.querySelector('.g-menu [role="menuitem"]')`, 2000);
  await g.eval(`[...document.querySelectorAll('.g-menu [role="menuitem"]')].find((x) => /Для этого проекта/.test(x.textContent))?.click(); 1`);
  await sleep(500);
  const styleOffered = await g.eval(`!![...document.querySelectorAll('.g-menu [role="menuitem"]')].find((x) => /Для моего стиля/.test(x.textContent))`);
  if (note?.id) ok((await store(`s.project.notes.find((n) => n.id === ${JSON.stringify(note.id)})?.status`)) === "resolved", "B. «Это намеренно» closes the finding's note with the creator's word");
  const intentToast = await g.eval(`[...document.querySelectorAll('.g-toast-text')].map((x) => x.textContent).join(' | ')`);
  ok(/Заметка закрыта/.test(intentToast) && !/больше не будет/.test(intentToast) && !styleOffered, `B. without the engine's marks the toast says only that the note closed, and «Для моего стиля» is not offered («${intentToast.slice(-80)}»)`);
  await g.eval(`window.__gargonaDefects.mock(null); window.__gargonaDefects.legacy(false); 1`);

  // ── P. passport ──
  const talk = await store(`s.project.media.find((m) => m.kind !== 'motion' && m.hasVideo)?.id`);
  await g.eval(`window.dispatchEvent(new CustomEvent('gargona:passport-open', { detail: { mediaId: ${JSON.stringify(talk)} } })); 1`);
  ok(await g.waitFor(`document.querySelector('[data-passport]')`, 3000), "P. the passport dialog opens for a medium");
  await g.eval(`document.querySelector('[data-passport-own]')?.click(); 1`);
  await sleep(150);
  await g.eval(`document.querySelector('[data-passport-save]')?.click(); 1`);
  await sleep(600);
  const pp = await g.rpc("media.passport", { mediaId: talk });
  ok(pp.origin === "live", `P. «Моя съёмка» from the interface: origin ${pp.origin} (only the creator can set it)`);
  // a generation marked by mistake and taken back is a generation again (media.markOwn keeps ownFrom)
  const photo = await store(`(s.project.media.find((m) => m.kind === 'image') || {}).id`);
  await ext("media.setPassport", { mediaId: photo, gen: { origin: "generated", provider: "test", model: "flux-test" } });
  const passportOwn = async (id) => {
    await g.eval(`window.dispatchEvent(new CustomEvent('gargona:passport-open', { detail: { mediaId: ${JSON.stringify(id)} } })); 1`);
    await g.waitFor(`document.querySelector('[data-passport="${id}"] [data-passport-own]')`, 3000);
    await g.eval(`document.querySelector('[data-passport-own]').click(); 1`);
    await sleep(150);
    await g.eval(`document.querySelector('[data-passport-save]').click(); 1`);
    await g.waitFor(`!document.querySelector('[data-passport]')`, 3000);
    return (await g.rpc("media.passport", { mediaId: id })).origin;
  };
  const marked = await passportOwn(photo);
  const unmarked = await passportOwn(photo);
  ok(marked === "live" && unmarked === "generated", `P. a generation marked «Моя съёмка» and taken back is "generated" again, for the judge's checks (${marked} → ${unmarked})`);
  // a composition is never «my shooting»: the dialog does not offer the mark, the engine refuses it
  const motionId = await store(`(s.project.media.find((m) => m.kind === 'motion') || {}).id`);
  await g.eval(`window.dispatchEvent(new CustomEvent('gargona:passport-open', { detail: { mediaId: ${JSON.stringify(motionId)} } })); 1`);
  await g.waitFor(`document.querySelector('[data-passport="${motionId}"]')`, 3000);
  await sleep(300);
  const motionDlg = await g.eval(`({ own: !!document.querySelector('[data-passport-own]'), off: !!document.querySelector('[data-passport-own-off]') })`);
  await g.eval(`[...document.querySelectorAll('.pp button')].find((b) => /Отмена/.test(b.textContent))?.click(); 1`);
  await g.waitFor(`!document.querySelector('[data-passport]')`, 3000);
  const refused = await g.eval(`window.gargona.rpc('media.markOwn', { mediaId: ${JSON.stringify(motionId)}, own: true }).then((r) => r.result)`);
  const motionPp = await g.rpc("media.passport", { mediaId: motionId });
  ok(!motionDlg.own && motionDlg.off && refused?.skipped?.includes(motionId) && motionPp.origin !== "live", `P. a composition is not offered «Моя съёмка» and the engine refuses it (${JSON.stringify({ ...motionDlg, skipped: refused?.skipped, origin: motionPp.origin })})`);
  await g.rpc("media.setPassport", { mediaId: talk, gen: { license: { commercial: false, name: "CC BY-NC 4.0" } } });
  await sleep(400);
  const badge = await g.eval(`document.querySelector('[data-media-id=${JSON.stringify(talk)}] [data-passport-badge]')?.dataset.passportBadge || null`);
  await g.eval(`window.__gargonaStore && document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', ctrlKey: true, bubbles: true })); 1`);
  const nc = await g.waitFor(`document.querySelector('[data-check="non_commercial"]')`, 4000);
  const ncText = await g.eval(`document.querySelector('[data-check="non_commercial"]')?.textContent || ''`);
  ok(badge === "nc" || badge === null, `P. the tile shows the licence mark (${badge ?? "list view"})`);
  ok(nc && /CC BY-NC/.test(ncText) && /некоммерческие|Некоммерческие/i.test(ncText), `P. the export dialog says it before rendering: «${ncText.slice(0, 90)}»`);
  await g.shot("03-export-warning", out);
  await key("Escape", "Escape");
  await sleep(300);

  // ── Q. while real work runs (27 §6.3 «0 rAF при идущей генерации»): an export and a transcription of the
  //    seeded project, started by the creator from the page; past the slits' 5 s nothing draws by itself
  //    (progress moves by events: a CSS transition per event is allowed, a keyframe animation or rAF is not).
  //    After P: the cancelled export would otherwise stand in the export dialog where P reads its warnings.
  const busyQuiet = (running, afterMs = 5200) =>
    g.eval(`(async () => {
      await new Promise((r) => setTimeout(r, ${afterMs}));
      window.__q.n = 0; window.__q.where = [];
      const was = await (async () => ${running})();
      await new Promise((r) => setTimeout(r, 2000));
      const still = await (async () => ${running})();
      const all = document.getAnimations().filter((a) => a.playState === 'running');
      const anims = all.filter((a) => !(a instanceof CSSTransition)).map((a) => (a.animationName || 'js') + '@' + String(a.effect && a.effect.target ? (a.effect.target.className && a.effect.target.className.baseVal !== undefined ? a.effect.target.className.baseVal : a.effect.target.className) : '?').slice(0, 40));
      return { raf: window.__q.n, where: window.__q.where, anims, transitions: all.length - anims.length, was, still };
    })()`);
  const xpOut = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-beta-xp-")), "q.mp4");
  await g.eval(`window.__xp = null; window.gargona.rpc('export.start', { outputPath: ${JSON.stringify(xpOut)}, preset: 'hevc' }).then((r) => (window.__xp = r.result || { error: r.error })); 1`);
  await g.waitFor(`window.__xp`, 8000);
  const xpJob = await g.eval(`window.__xp`);
  const xpRunning = `(await window.gargona.rpc('export.status', { jobId: ${JSON.stringify(xpJob?.id || "-")} })).result?.status === 'running'`;
  const qx = await busyQuiet(xpRunning);
  if (!qx.was) console.log(`  (the export ended before the measured window: ${JSON.stringify(xpJob).slice(0, 120)})`);
  ok(!!xpJob?.id && qx.raf === 0 && qx.anims.length === 0, `Q. during a real export (${qx.was && qx.still ? "running through the whole window" : qx.was ? "running at its start" : "ended early"}): 0 rAF, no animation (${JSON.stringify(qx)})`);
  if (xpJob?.id) await g.eval(`window.gargona.rpc('export.cancel', { jobId: ${JSON.stringify(xpJob.id)} }).then(() => 1, () => 1)`);
  await g.waitFor(`(async () => !((await window.gargona.rpc('export.status', {})).result || []).some((j) => j.status === 'running'))()`, 30000);
  const talkId = await store(`(s.project.media.find((m) => m.hasAudio && m.hasVideo) || {}).id`);
  await g.eval(`window.__tr = 'running'; window.gargona.rpc('media.transcribe', { mediaId: ${JSON.stringify(talkId)}, language: 'ru' }).then((r) => (window.__tr = r.error ? 'failed: ' + r.error : 'done'), (e) => (window.__tr = 'failed: ' + e)); 1`);
  // a transcription started from the page has no slit of its own: measured from 1.2 s after its start
  const qt = await busyQuiet(`window.__tr === 'running'`, 1200);
  const trState = await g.eval(`window.__tr`);
  if (!qt.was) console.log(`  (the transcription did not run through the window: ${String(trState).slice(0, 140)})`);
  ok(qt.raf === 0 && qt.anims.length === 0, `Q. during a real transcription (${qt.was && qt.still ? "running through the whole window" : qt.was ? "running at its start" : String(trState).slice(0, 60)}): 0 rAF, no animation (${JSON.stringify(qt)})`);
  await g.waitFor(`window.__tr !== 'running'`, 180000);
  // the toasts of this work («Экспорт отменён») are closed: the next screenshots show the consent alone
  await g.eval(`document.querySelectorAll('.g-toast .g-toast-actions > .g-iconbtn').forEach((b) => b.click()); 1`);
  await sleep(300);

  // ── T. telemetry ──
  await g.eval(`window.__gargonaTelemetry.ask(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-telemetry-consent]')`, 3000), "T. the consent screen opens at the beta entry (askConsent)");
  const unticked = await g.eval(`!document.querySelector('[data-telemetry-consent] input[type=checkbox]').checked`);
  ok(unticked, "T. the box is unticked by default (the ru_by profile and everyone else)");
  await sleep(450);
  await g.shot("04-consent", out);
  await g.eval(`document.querySelector('[data-telemetry-consent] input[type=checkbox]').click(); 1`);
  await sleep(100);
  await g.eval(`document.querySelector('[data-telemetry-go]').click(); 1`);
  await sleep(600);
  const st = await g.rpc("events.status");
  ok(st.recording === true, `T. a tick turns recording on (${JSON.stringify({ recording: st.recording, recorded: st.recorded })})`);
  await g.eval(`window.__gargonaUi.setUiPrefs({ motion: 'full' }, { persist: false }); 1`);
  await sleep(600);
  // export is the creator's act: from the page (the UI), never from an outside client
  const ev = await g.eval("window.gargona.rpc('events.export', {}).then((r) => r.result)");
  const preset = ev.events.find((e) => e.name === "motion.preset");
  ok(preset && preset.props?.preset === "full", `T. a preset change is recorded as motion.preset (events.track, ui:true): ${JSON.stringify(preset?.props)}`);
  await g.eval(`window.__gargonaUi.setUiPrefs({ motion: 'studio' }, { persist: false }); 1`);

  // ── C. «Облако» ──
  await g.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((x) => /Головы/.test(x.textContent)); t && t.click(); return 1; })()`);
  const noCloud = await g.waitFor(`document.querySelector('[data-cloud-head][data-available="false"]')`, 4000);
  ok(noCloud, "C. without the cloud client the «Облако» card says it is not connected (nothing to buy or run)");
  await g.eval(`(() => {
    const jobs = {};
    window.__gargonaCloud.mock(async (m, p) => {
      if (m === 'cloud.models') return { result: { models: [{ id: 'flux-schnell', kind: 'image', label: 'Flux Schnell', price: { wholesaleUsd: 0.003, credits: 2 } }] } };
      if (m === 'cloud.balance') return { result: { total: 200 } };
      if (m === 'cloud.generate') { jobs.j1 = 0; return { result: { jobId: 'j1', status: 'queued' } }; }
      if (m === 'cloud.job') { jobs.j1++; return { result: jobs.j1 > 1 ? { jobId: 'j1', status: 'done', media: { id: 'm1', name: 'flux.png' } } : { jobId: 'j1', status: 'running', progress: 0.5 } }; }
      return { error: 'unknown command ' + m };
    });
    return 1;
  })()`);
  // re-mount the card: switch tabs away and back
  await g.eval(`(() => { const tabs = [...document.querySelectorAll('[role="tab"]')]; tabs.find((x) => /Claude/.test(x.textContent))?.click(); return 1; })()`);
  await sleep(200);
  await g.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((x) => /Головы/.test(x.textContent)); t && t.click(); return 1; })()`);
  await g.waitFor(`document.querySelector('[data-cloud-price]')`, 4000);
  const price = await g.eval(`({ price: document.querySelector('[data-cloud-price]')?.textContent, run: document.querySelector('[data-cloud-run]')?.textContent.trim(), bal: document.querySelector('[data-cloud-balance]')?.textContent })`);
  ok(/Оптом \$0\.003 · у нас 2 кр\./.test(price.price || "") && /Запустить за 2 кр\./.test(price.run || "") && /200/.test(price.bal || ""), `C. the price before launch: «${price.price}», «${price.run}», ${price.bal}`);
  await g.eval(`(() => { const ta = document.querySelector('.ch-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'кот в шляпе'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(100);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  const done = await g.waitFor(`document.querySelector('[data-cloud-job="done"]')`, 6000);
  ok(done, `C. the job runs and ends «готово — в медиа» (${await g.eval(`document.querySelector('.ch-job')?.textContent || ''`)})`);
  await sleep(300);
  await g.shot("05-cloud", out);
  const remountCloud = async () => {
    await g.eval(`(() => { const tabs = [...document.querySelectorAll('[role="tab"]')]; tabs.find((x) => /Claude/.test(x.textContent))?.click(); return 1; })()`);
    await sleep(200);
    await g.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((x) => /Головы/.test(x.textContent)); t && t.click(); return 1; })()`);
    await g.waitFor(`document.querySelector('[data-cloud-head][data-available="true"]')`, 4000);
  };
  const setPrompt = () => g.eval(`(() => { const ta = document.querySelector('.ch-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'кот в шляпе'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  // a model without a price cannot run
  await g.eval(`window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { result: { models: [{ id: 'mystery', kind: 'image', label: 'Mystery' }] } } : m === 'cloud.balance' ? { result: { total: 200 } } : m === 'cloud.generate' ? { result: { jobId: 'never', status: 'queued' } } : { error: 'unknown command ' + m }); 1`);
  await remountCloud();
  await setPrompt();
  await sleep(150);
  const noPrice = await g.eval(`({ run: !!document.querySelector('[data-cloud-run]'), price: document.querySelector('[data-cloud-price]')?.textContent })`);
  ok(!noPrice.run && /без цены запуск недоступен/.test(noPrice.price || ""), `C. a model without a price has no start button (${JSON.stringify(noPrice)})`);
  // too few credits: the run is off and the card says where to top up (words only, the site cabinet)
  await g.eval(`window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { result: { models: [{ id: 'kling', kind: 'image', label: 'Kling', price: { wholesaleUsd: 0.05, credits: 30 } }] } } : m === 'cloud.balance' ? { result: { total: 12 } } : { error: 'unknown command ' + m }); 1`);
  await remountCloud();
  await setPrompt();
  await sleep(150);
  const shortC = await g.eval(`({ warn: document.querySelector('[data-cloud-short]')?.textContent || '', disabled: document.querySelector('[data-cloud-run]')?.disabled, links: document.querySelectorAll('.ch a').length })`);
  ok(shortC.disabled && /Не хватает кредитов: нужно 30 кр\./.test(shortC.warn) && /кабинете на сайте/.test(shortC.warn) && shortC.links === 0, `C. too few credits: no run, the top-up words, no purchase link (${JSON.stringify(shortC)})`);
  // the server refuses for credits: the error is shown with the top-up words (never swallowed)
  await g.eval(`window.__gargonaCloud.mock(async (m) => m === 'cloud.models' ? { result: { models: [{ id: 'flux', kind: 'image', label: 'Flux', price: { credits: 2 } }] } } : m === 'cloud.balance' ? { result: { total: 200 } } : m === 'cloud.generate' ? { error: 'insufficient credits: 2 needed' } : { error: 'unknown command ' + m }); 1`);
  await remountCloud();
  await setPrompt();
  await sleep(150);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-short]')`, 3000);
  const refusedC = await g.eval(`document.querySelector('[data-cloud-short]')?.textContent || ''`);
  ok(/insufficient credits/.test(refusedC) && /кабинете на сайте/.test(refusedC), `C. the server's «not enough credits» is shown with the top-up words («${refusedC}»)`);
  // «Отменить»: the card waits for the server's final status and shows only the refund it reports
  await g.eval(`(() => {
    const st = { cancelled: false, polls: 0 };
    window.__cloudCancel = st;
    window.__gargonaCloud.mock(async (m, p) => {
      if (m === 'cloud.models') return { result: { models: [{ id: 'flux', kind: 'image', label: 'Flux', price: { wholesaleUsd: 0.003, credits: 2 } }] } };
      if (m === 'cloud.balance') return { result: { total: 200 } };
      if (m === 'cloud.generate') return { result: { jobId: p.prompt === 'ошибка' ? 'j-err' : 'j2', status: 'queued' } };
      if (m === 'cloud.cancel') { if (p.jobId === 'j-err') return { error: 'job already finished' }; st.cancelled = true; return { result: { jobId: p.jobId, status: 'running' } }; }
      if (m === 'cloud.job') { st.polls++; if (p.jobId === 'j-err') return { result: { jobId: 'j-err', status: 'running', progress: 0.2 } }; return { result: st.cancelled && st.polls > 2 ? { jobId: 'j2', status: 'canceled', refund: { credits: 2 } } : { jobId: 'j2', status: 'running', progress: 0.3 } }; }
      return { error: 'unknown command ' + m };
    });
    return 1;
  })()`);
  await remountCloud();
  await setPrompt();
  await sleep(150);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-cloud-cancel]')`, 3000);
  await g.eval(`document.querySelector('[data-cloud-cancel]').click(); 1`);
  await sleep(300);
  const waitingC = await g.eval(`document.querySelector('.ch-job')?.textContent || ''`);
  const endedC = await g.waitFor(`document.querySelector('[data-cloud-job="cancelled"]')`, 8000);
  const endedText = await g.eval(`document.querySelector('[data-cloud-job="cancelled"]')?.textContent || ''`);
  ok(/отменяю/.test(waitingC) && endedC && /отменено · 2 кр\. вернулись/.test(endedText), `C. «Отменить» waits for the server («${waitingC}») and shows the refund it reports («${endedText}»)`);
  await g.eval(`(() => { const ta = document.querySelector('.ch-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'ошибка'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(100);
  await g.eval(`document.querySelector('[data-cloud-run]').click(); 1`);
  await g.waitFor(`document.querySelectorAll('[data-cloud-cancel]').length === 1`, 3000);
  await g.eval(`document.querySelector('[data-cloud-cancel]').click(); 1`);
  await sleep(500);
  const cancelErr = await g.eval(`[...document.querySelectorAll('.ch-job')].map((x) => x.textContent).join(' | ')`);
  ok(/Не отменилось: job already finished/.test(cancelErr) && !/делается — кредиты вернулись|отменено — кредиты/.test(cancelErr), `C. a refused cancel is shown and the job is not called cancelled («${cancelErr.slice(0, 140)}»)`);
  await g.eval(`window.__gargonaCloud.mock(null); 1`);

  // ── F. «Быстрый» ──
  await g.rpc("project.new", { name: "Быстрый", width: 1080, height: 1920, fps: 30 });
  await g.rpc("media.import", { paths: [path.join(root, "test", "media", "talk.mp4")] });
  await g.rpc("project.get");
  const before = await g.eval(`window.__sent.length`);
  // the creator starts a run from the Fast view's form (the project is switched to Fast first, as Home does)
  const ids = (await g.rpc("project.get")).media.map((m) => m.id);
  const startR = await g.eval(`window.gargona.rpc('fast.start', { prompt: 'Рилс из интервью', mediaIds: ${JSON.stringify(ids)}, format: 'reels' }).then((r) => r.error || 'ok')`);
  ok(startR === "ok", `F. the creator starts a Fast run from the interface (${startR})`);
  ok(await g.waitFor(`document.querySelector('[data-fast-view]')`, 4000), "F. a Fast project opens in the Fast view");
  const fv = await g.eval(`({ timeline: !!document.querySelector('[data-island="timeline"]'), viewer: !!document.querySelector('[data-fast-view] [data-island="viewer"]'), pro: !!document.querySelector('[data-open-pro]'), steps: document.querySelectorAll('.fv-step').length })`);
  ok(!fv.timeline && fv.viewer && fv.pro && fv.steps >= 4, `F. viewer, steps, «Открыть в Про» — and no timeline (${JSON.stringify(fv)})`);
  // a change typed in the Fast view goes to Claude with the Fast context
  await g.eval(`(() => { const i = document.querySelector('#fv-change-input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'короче'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(100);
  await g.eval(`document.querySelector('.fv-change button[type=submit]').click(); 1`);
  await sleep(400);
  const fastMsg = await g.eval(`window.__sent[window.__sent.length - 1] || ''`);
  const ctx = JSON.parse((fastMsg.match(/<editor_context>([\s\S]*)<\/editor_context>/) || [])[1] || "{}");
  ok((await g.eval(`window.__sent.length`)) > before && ctx.projectMode === "fast" && Array.isArray(ctx.fast?.inputs) && ctx.fast.inputs.length === 1, `F. the message carries projectMode "fast" and the run's files (${JSON.stringify(ctx.fast)})`);
  // Claude builds two drafts with the Fast tools (here: the engine commands directly)
  const media = (await g.rpc("project.get")).media[0].id;
  await ext("fast.draft.new", { label: "A", decisions: { hook: "вопрос зрителю", order: "проблема → решение", music: "спокойная", pace: "длинные планы" } });
  await ext("timeline.addClip", { mediaId: media, duration: 3 });
  await ext("fast.draft.ready", { label: "A", why: "спокойно и понятно" });
  await ext("fast.draft.new", { label: "B", decisions: { hook: "цифра в первом кадре", order: "результат → путь", music: "ритмичная", pace: "быстрые склейки" } });
  await ext("timeline.addClip", { mediaId: media, duration: 2 });
  await ext("timeline.addText", { content: "3 факта", start: 0, duration: 2 });
  await ext("fast.draft.ready", { label: "B" });
  await g.waitFor(`document.querySelectorAll('[data-fast-draft]').length === 2`, 4000);
  const drafts = await g.eval(`[...document.querySelectorAll('[data-fast-draft]')].map((d) => ({ l: d.dataset.fastDraft, s: d.dataset.state, on: !!d.dataset.onScreen, anim: d.getAnimations().map((a) => ({ d: a.effect.getTiming().duration, p: a.effect.getKeyframes().flatMap((k) => Object.keys(k)).filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)) })) }))`);
  ok(drafts.length === 2 && drafts.every((d) => d.s === "ready") && drafts.every((d) => d.anim.every((a) => a.d <= 160 && a.p.every((p) => p === "opacity"))), `F. two drafts appear, each by one change of opacity ≤ 0.16 s (${JSON.stringify(drafts.map((d) => [d.l, d.s, d.on]))})`);
  await sleep(500);
  await g.shot("06-fast-drafts", out);
  await g.eval(`[...document.querySelectorAll('[data-fast-draft="A"] button')].find((b) => /Смотреть/.test(b.textContent)).click(); 1`);
  await sleep(500);
  ok((await g.eval(`!!document.querySelector('[data-fast-draft="A"][data-on-screen]')`)), "F. «Смотреть» puts draft A on screen");
  await g.eval(`[...document.querySelectorAll('[data-fast-draft="B"] button')].find((b) => /Выбрать/.test(b.textContent)).click(); 1`);
  await sleep(500);
  const chosen = await g.eval(`({ chosen: !!document.querySelector('[data-fast-draft="B"][data-chosen]'), status: document.querySelector('[data-fast-status]')?.dataset.fastStatus })`);
  ok(chosen.chosen && chosen.status === "chosen", `F. «Выбрать» chooses draft B (${JSON.stringify(chosen)})`);
  const cBefore = await store(`s.project.tracks.reduce((n, t) => n + t.clips.length, 0)`);
  const sigBefore = await store(`JSON.stringify([s.project.tracks.map((t) => t.clips.map((c) => c.id)), s.project.fast && s.project.fast.chosen])`);
  await key("s", "KeyS");
  await key("Delete", "Delete");
  await key("z", "KeyZ", { ctrl: true });
  await key("y", "KeyY", { ctrl: true });
  await sleep(400);
  ok((await store(`s.project.tracks.reduce((n, t) => n + t.clips.length, 0)`)) === cBefore && (await store(`JSON.stringify([s.project.tracks.map((t) => t.clips.map((c) => c.id)), s.project.fast && s.project.fast.chosen])`)) === sigBefore, "F. editing keys (S, Delete) and undo / redo (Ctrl+Z, Ctrl+Y) do nothing in «Быстрый»");
  // the palette in «Быстрый» offers no editing command, and «Открыть в Про»
  await key("k", "KeyK", { ctrl: true });
  await g.waitFor(`document.querySelector('.cmdk')`, 2000);
  const palFast = await g.eval(`[...document.querySelectorAll('.cmdk [role="option"]')].map((o) => o.textContent.trim())`);
  await key("Escape", "Escape");
  await sleep(200);
  ok(palFast.some((x) => /Открыть в Про/.test(x)) && !palFast.some((x) => /Разрезать|Отменить|Удалить выделенное|Повторить/.test(x)), `F. the palette in «Быстрый» has «Открыть в Про» and no editing command (${palFast.slice(0, 6).join(" · ")}…)`);
  // a call that needs the creator's yes shows in the Fast view and can be answered there
  await g.eval(`window.__gargonaBrain.put({ approvals: [{ id: 'ap-fast', turnId: 'tf', projectId: window.__gargonaStore.get().project.id, tool: 'mcp__gargona__cloud_generate_image', input: { prompt: 'кот' }, kind: 'spend', title: 'Облако: картинка «кот»', price: '2 кр.', remember: 'turn', rememberCalls: 3, at: Date.now() }] }); 1`);
  const apShown = await g.waitFor(`document.querySelector('[data-fast-view] [data-approval-id="ap-fast"]')`, 3000);
  const apText = await g.eval(`document.querySelector('[data-fast-view] [data-approval-id="ap-fast"]')?.textContent || ''`);
  await g.shot("08-fast-approval", out);
  await g.eval(`document.querySelector('[data-fast-view] [data-approval-id="ap-fast"] [data-answer="deny"]').click(); 1`);
  const apGone = await g.waitFor(`!document.querySelector('[data-approval-id="ap-fast"]') && !window.__gargonaBrain.get().approvals.some((a) => a.id === 'ap-fast')`, 3000);
  ok(apShown && /2 кр\./.test(apText) && apGone, `F. a spend approval shows in the Fast view with its price and is answered there («${apText.slice(0, 80)}»)`);
  // Claude's question (there is no chat in «Быстрый»): one line above the drafts
  const msgsBefore = await g.eval(`JSON.stringify(window.__gargonaBrain.get().messages)`);
  await g.eval(`window.__gargonaBrain.put({ messages: [...window.__gargonaBrain.get().messages, { id: 'q-fast', role: 'assistant', at: Date.now(), done: true, items: [{ type: 'text', text: 'Черновики почти готовы.\\nКакой формат нужен — 9:16 или 16:9?' }] }] }); 1`);
  const askLine = await g.waitFor(`document.querySelector('[data-fast-view] [data-fast-claude="question"]')`, 2000);
  const askText = await g.eval(`document.querySelector('[data-fast-claude]')?.textContent || ''`);
  ok(askLine && /9:16 или 16:9\?/.test(askText) && !/почти готовы/.test(askText), `F. Claude's last question shows as one line in the Fast view («${askText}»)`);
  await g.eval(`window.__gargonaBrain.put({ messages: ${msgsBefore} }); 1`);
  await g.eval(`document.querySelector('[data-open-pro]').click(); 1`);
  const pro = await g.waitFor(`document.querySelector('[data-island="timeline"]') && !document.querySelector('[data-fast-view]')`, 4000);
  ok(pro && (await store(`s.project.mode`)) === "pro", "F. «Открыть в Про» brings back the islands with the chosen draft on the timeline");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g.close();
}

// ── Q. Home at rest (a second launch) ──
const fastDir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-fast-"));
const g2 = await launch({ start: "home", width: 1440, height: 900, lang: "en", env: { GARGONA_CLAUDE: fake, FAKE_FAST_DIR: fastDir } });
try {
  await g2.waitFor(`document.querySelector('.gh')`, 10000);
  const qh = await quiet(g2, 2500);
  ok(qh.raf === 0 && qh.anims.length === 0, `Q. Home at rest: 0 rAF, no animation (${JSON.stringify(qh)})`);
  const seg = await g2.eval(`[...document.querySelectorAll('.gh-workseg [role="radio"]')].map((b) => b.textContent.trim()).join('|')`);
  ok(seg === "Fast|Pro", `F. Home's prompt has «Fast | Pro» (${seg})`);
  const projects = await g2.rpc("projects.list");
  ok(projects.root.startsWith(g2.home), `the private instance keeps its projects in its own home, never the creator's Documents (${projects.root})`);
  await g2.shot("07-home", out);
  // Home › «Fast» + a prompt: the project opens in the Fast view, the run starts in the engine and the brain
  // (the fake CLI here) receives the Fast task built from the creator's words (stream 1's fastTask)
  await g2.eval(`[...document.querySelectorAll('.gh-workseg [role="radio"]')].find((b) => b.textContent.trim() === 'Fast').click(); 1`);
  await g2.eval(`(() => { const ta = document.querySelector('.gh-prompt-input'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Reel about our coffee shop'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(150);
  const planChip = await g2.eval(`!!document.querySelector('[data-plan-first]')`);
  ok(!planChip, "F. in «Fast» the prompt has no «Plan first» chip (that is Pro's)");
  await g2.eval(`document.querySelector('.gh-prompt .g-send').click(); 1`);
  const fastOpen = await g2.waitFor(`document.querySelector('[data-fast-view]')`, 12000);
  const run = fastOpen ? await g2.rpc("fast.get") : null;
  ok(fastOpen && run?.run?.prompt === "Reel about our coffee shop" && run.mode === "fast", `F. Home › Fast opens the Fast view with the run started (${JSON.stringify({ mode: run?.mode, prompt: run?.run?.prompt, scenario: run?.run?.scenario })})`);
  let task = "";
  for (let i = 0; i < 60 && !task; i++) {
    await sleep(250);
    try {
      task = fs.readFileSync(path.join(fastDir, "received.jsonl"), "utf8");
    } catch {}
  }
  ok(/\[Gargona Fast mode\]/.test(task) && /coffee shop/.test(task), `F. the brain receives the Fast task with the creator's words (${task ? task.slice(0, 90).replace(/\s+/g, " ") : "nothing received"})`);
  // a link in a Fast request is not lost: Home takes links out of the words, «Быстрый» hands them on
  await g2.eval(`[...document.querySelectorAll('.fv-bar button')].find((b) => b.getAttribute('aria-label') === 'Home')?.click(); 1`);
  await g2.waitFor(`document.querySelector('.gh-prompt-input') && !document.querySelector('[data-fast-view]')`, 10000);
  await g2.eval(`[...document.querySelectorAll('.gh-workseg [role="radio"]')].find((b) => b.textContent.trim() === 'Fast').click(); 1`);
  await g2.eval(`(() => { const ta = document.querySelector('.gh-prompt-input'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'A reel in this style https://www.youtube.com/watch?v=dQw4w9WgXcQ'); ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(200);
  await g2.eval(`(document.querySelector('.gh-prompt .g-send') || document.querySelector('.gh-study-btn')).click(); 1`);
  let task2 = "";
  for (let i = 0; i < 80 && !/dQw4w9WgXcQ/.test(task2); i++) {
    await sleep(250);
    try {
      task2 = fs.readFileSync(path.join(fastDir, "received.jsonl"), "utf8");
    } catch {}
  }
  ok(/youtube\.com\/watch\?v=dQw4w9WgXcQ/.test(task2) && /in this style/.test(task2), `F. Home › Fast keeps a video link in the request the brain receives (${/dQw4w9WgXcQ/.test(task2) ? "the link is there" : "no link"})`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g2.close();
}
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ sprint 3 interface checks passed"} · screenshots in ${out}`);
process.exit(fails ? 1 : 0);
