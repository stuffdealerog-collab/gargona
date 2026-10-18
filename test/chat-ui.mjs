// The Brain panel in a private Gargona instance, driven with synthetic Brain events (no Claude calls,
// nothing is sent): Markdown and its sanitizing, timecodes, tool chips (timers, stopped, denied),
// the status bar, error cards, IME Enter, the message queue, the empty state, approval cards, the «my
// skills» toggle and the Heads tab.
// Build first (npm run build), then: node test/chat-ui.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-chatui-"));
// A fixed server list, so the Heads tab does not depend on this machine's Claude setup.
fs.writeFileSync(path.join(home, "heads.json"), JSON.stringify({ at: Date.now(), code: [{ name: "blender", status: "connected" }, { name: "claude.ai ElevenLabs", status: "needs-auth" }, { name: "claude.ai Gmail", status: "connected" }, { name: "claude.ai Vercel", status: "connected" }] }));
// A fake Claude profile (install.ts / heads.ts read it instead of the owner's): Claude Code's user config holds
// the launch record of «blender», which the Heads tab shows for confirmation (МП0а, note 26 §3.8).
const claudeProfile = path.join(home, "claude-profile");
fs.mkdirSync(claudeProfile, { recursive: true });
fs.writeFileSync(path.join(claudeProfile, ".claude.json"), JSON.stringify({ mcpServers: { blender: { type: "stdio", command: "uvx", args: ["blender-mcp"] } } }));
const env = electronEnv({ GARGONA_HOME: home, GARGONA_CLAUDE_CONFIG_DIR: claudeProfile, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("app did not start");
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Chat UI test", clientId: "chat-ui" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const js = (code) => rpc("editor.eval", { code });
const ev = (e) => js(`window.__gargonaBrain.handle(${JSON.stringify(e)})`);
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const shots = path.join(home, "shots");
fs.mkdirSync(shots, { recursive: true });
const shot = async (name) => {
  const s = await rpc("editor.screenshot", { maxWidth: 1500 });
  const dst = path.join(shots, `${name}.png`);
  fs.copyFileSync(s.path, dst);
  console.log(`  ${name}: ${dst}`);
};

try {
  // No project commands over the bridge: they would show up in the thread as another client's turns.
  for (let i = 0; i < 40; i++) {
    if (await js(`!!window.__gargonaBrain`)) break;
    await sleep(250);
  }
  await js(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Claude'))?.click()`);
  await sleep(600);

  // Empty state reads from the top (UI-6).
  const empty = await js(`(() => { const t = document.querySelector('.gb-thread'); return { welcome: !!document.querySelector('.gb-empty-title'), top: t.scrollTop }; })()`);
  ok(empty.welcome && empty.top === 0, `welcome shown from the top (scrollTop ${empty.top})`);

  // Synthetic turns belong to the open project (turns of other projects are not shown).
  const P = await js(`window.__gargonaBrain.get().projectId`);
  // A streamed reply in Markdown.
  const T = "t_md";
  const now = Date.now();
  await ev({ kind: "start", turnId: T, sessionId: "s", prompt: "x", projectId: P, at: now, warm: true });
  await ev({ kind: "status", phase: "thinking", text: "requesting", turnId: T });
  const nowBar = await js(`document.querySelector('.gb-now')?.textContent || ''`);
  ok(/Thinking…/.test(nowBar) && !/requesting/.test(nowBar), `status bar shows plain words (${nowBar})`);
  const md = "## Cut plan\n\n- **Hook** at 0:02\n- **Middle** at 00:00:05:00\n\n| Shot | Start |\n|---|---|\n| Wide | 0:01 |\n\n```js\nconst a = 1 < 2;\n```\n\nSee [docs](https://example.com) and <img src=x onerror=alert(1)> <script>alert(2)</script> [bad](javascript:alert(3)) 9:16 vertical.";
  for (const part of md.match(/.{1,7}/gs)) await js(`window.__gargonaBrain.handle(${JSON.stringify({ kind: "text", delta: part, turnId: T })})`);
  await sleep(200);
  const streaming = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_md\"]'); return { caret: !!m.querySelector('.gb-caret'), h2: !!m.querySelector('.gb-md h2') }; })()`);
  ok(streaming.caret && streaming.h2, "Markdown renders while streaming, with a caret");
  ok(/Writing…/.test(await js(`document.querySelector('.gb-now')?.textContent || ''`)), "status bar says Writing… while text streams");
  await ev({ kind: "text_final", text: md, turnId: T, blockIndex: 0 });
  await ev({ kind: "done", turnId: T, ok: true, text: md, at: now, endedAt: now + 4200, durationMs: 4200, costUsd: 0.0123, model: "Sonnet 5.5", usage: { input: 2, output: 80, cacheRead: 20000, cacheWrite: 300 } });
  await sleep(200);
  const dom = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_md\"] .gb-md'); return { h2: m.querySelectorAll('h2').length, li: m.querySelectorAll('li').length, strong: m.querySelectorAll('strong').length, table: m.querySelectorAll('.gb-table table').length, code: m.querySelector('pre code')?.textContent, copy: m.querySelectorAll('.gb-copy').length, links: [...m.querySelectorAll('a')].map(a => a.getAttribute('href')), scripts: m.querySelectorAll('script, img').length, onerror: !!m.querySelector('[onerror], [onclick], [onload]'), tcs: [...m.querySelectorAll('button.gb-tc')].map(b => b.textContent + '=' + b.dataset.t), text: m.textContent, caret: !!m.querySelector('.gb-caret') }; })()`);
  ok(dom.h2 === 1 && dom.li === 2 && dom.strong === 2 && dom.table === 1, "heading, list, bold and table render");
  ok(dom.code?.trim() === "const a = 1 < 2;" && dom.copy === 1, `code block keeps its text and has Copy (${JSON.stringify(dom.code)})`);
  ok(dom.links.includes("https://example.com") && !dom.links.some((h) => /^javascript:/i.test(h || "")), `links kept, javascript: links removed (${JSON.stringify(dom.links)})`);
  ok(dom.scripts === 0 && !dom.onerror && dom.text.includes("<script>"), `raw HTML is shown as text, never run (${JSON.stringify(dom.text.slice(-170))})`);
  ok(dom.tcs.includes("0:02=2") && dom.tcs.includes("00:00:05:00=5") && dom.tcs.includes("0:01=1") && !dom.tcs.some((t) => t.startsWith("9:16")), `timecodes become seek buttons, 9:16 does not (${dom.tcs.join(" ")})`);
  ok(!dom.caret, "caret gone after the turn");
  const foot = (await js(`document.querySelector('.gb-thread [data-turn-id=\"t_md\"] .turn-foot')?.textContent`))?.replace(/\u00a0/g, " ");
  ok(foot === "4.2 s · $0.01 · Sonnet 5.5", `turn footer shows time, cost and model (${foot})`);
  // A cold turn: Claude Code's duration_ms (2.7 s) leaves out its start-up; the footer shows what the
  // creator waited (6.8 s) and keeps Claude Code's number in the tooltip.
  const C = "t_cold";
  const c0 = Date.now();
  await ev({ kind: "start", turnId: C, sessionId: "s", prompt: "x", projectId: P, at: c0, warm: false });
  await ev({ kind: "text_final", text: "pong", turnId: C, blockIndex: 0 });
  await ev({ kind: "done", turnId: C, ok: true, text: "pong", at: c0, endedAt: c0 + 6794, durationMs: 2670, model: "Sonnet 5.5" });
  await sleep(150);
  const cold = await js(`(() => { const f = document.querySelector('.gb-thread [data-turn-id=\"t_cold\"] .turn-foot'); return f ? { text: f.textContent.replace(/\u00a0/g, ' '), title: f.title.replace(/\u00a0/g, ' ') } : null; })()`);
  ok(cold && cold.text.startsWith("6.8 s") && /2\.7 s/.test(cold.title), `footer shows the real wait of a cold turn (${cold?.text} | ${cold?.title})`);
  ok(/Claude finished/.test(await js(`document.querySelector('.gb > .g-sr[aria-live]')?.textContent || ''`)) && !(await js(`document.querySelector('.gb-thread').hasAttribute('aria-live')`)), "screen readers hear one line per turn, not every token");
  await js(`document.querySelectorAll('.gb-thread .gb-md button.gb-tc')[2].click()`);
  await sleep(200);
  const tcNow = await js(`document.querySelector('.transport .tc')?.textContent || ''`);
  ok(/00:01|0:01[,.]0/.test(tcNow), `clicking a timecode moves the playhead (${tcNow})`);
  await shot("chat-ui-01-markdown");

  // A link with «?» in its query before a numbered list is not a question: the list and the link stay.
  {
    const Q = "t_url";
    const qt = "Here is what I found.\n\n> Link: https://www.youtube.com/watch?v=abc&list=PLx\n\n1. First\n2. Second";
    await ev({ kind: "start", turnId: Q, sessionId: "s", prompt: "q", projectId: P, at: Date.now(), warm: true });
    await ev({ kind: "text_final", text: qt, turnId: Q, blockIndex: 0 });
    await ev({ kind: "done", turnId: Q, ok: true, text: qt, at: Date.now() - 500, endedAt: Date.now() });
    await sleep(200);
    const qr = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_url\"]'); return { chips: m.querySelectorAll('.gb-q .g-chip').length, li: m.querySelectorAll('.gb-md li').length, link: [...m.querySelectorAll('.gb-md a')].map(a => a.getAttribute('href')), quote: !!m.querySelector('.gb-md blockquote') }; })()`);
    ok(qr.chips === 0 && qr.li === 2 && qr.quote && qr.link.includes("https://www.youtube.com/watch?v=abc&list=PLx"), `a URL with «?» before a numbered list keeps its list and link (${JSON.stringify(qr)})`);
    // A real closing question still becomes answer chips.
    const R = "t_question";
    const rt = "Done.\n\nWhich ending should I make?\n\n- Subscribe call (recommended)\n- A question to viewers";
    await ev({ kind: "start", turnId: R, sessionId: "s", prompt: "r", projectId: P, at: Date.now(), warm: true });
    await ev({ kind: "text_final", text: rt, turnId: R, blockIndex: 0 });
    await ev({ kind: "done", turnId: R, ok: true, text: rt, at: Date.now() - 500, endedAt: Date.now() });
    await sleep(200);
    const rr = await js(`[...document.querySelectorAll('.gb-thread [data-turn-id=\"t_question\"] .gb-q .g-chip')].map(c => c.textContent + (c.hasAttribute('data-suggested') ? '*' : ''))`);
    ok(rr.length === 3 && rr[0] === "Subscribe call*", `a closing question becomes answer chips (${rr.join(", ")})`);
  }

  // Tool chips: own timers, denied with a reason, stopped on Stop.
  const U = "t_tools";
  const t0 = Date.now();
  await ev({ kind: "start", turnId: U, sessionId: "s", prompt: "y", projectId: P, at: t0 - 20000, warm: true });
  await ev({ kind: "tool", id: "a1", name: "mcp__gargona__timeline_look", input: { time: 1 }, status: "running", turnId: U, startedAt: t0 });
  await ev({ kind: "tool", id: "a2", name: "mcp__claude_ai_Gmail__send_email", input: {}, status: "running", turnId: U, startedAt: t0 });
  await ev({ kind: "tool", id: "a2", name: "mcp__claude_ai_Gmail__send_email", input: {}, status: "denied", turnId: U, startedAt: t0, endedAt: t0 + 50, note: "Gmail is not a creative head, so Gargona's Brain does not use it." });
  await sleep(700);
  const chips = await js(`[...document.querySelectorAll('.gb-thread [data-turn-id=\"t_tools\"] .gb-step')].map(c => ({ cls: c.dataset.status, label: c.querySelector('.gb-step-label')?.textContent, el: (c.querySelector('.gb-step-time')?.textContent || '').replace(/\\u00a0/g, ' ') }))`);
  const look = chips.find((c) => /Looking at/.test(c.label));
  ok(look && /running/.test(look.cls) && parseFloat(look.el) < 5, `running chip times its own tool, not the turn (${look?.el})`);
  // DESIGN §3.5: the decimal sign follows the UI language (EN «0:01.0», RU/UZ «0:01,0»).
  ok((env.GARGONA_LANG === "en" ? /0:01\.0|00:00:01:00/ : /0:01,0|00:00:01:00/).test(look?.label || ""), `step time in the editor's format (${look?.label})`);
  const gm = chips.find((c) => /Gmail/.test(c.label));
  ok(gm && gm.cls === "denied" && (await js(`!!document.querySelector('.gb-step[data-status="denied"] .gb-st-fail')`)), "denied tool shown as not allowed");
  const bar = await js(`document.querySelector('.gb-now')?.textContent || ''`);
  ok(/Looking at/.test(bar) && !/mcp__/.test(bar), `status bar names the running tool in words (${bar})`);
  await js(`[...document.querySelectorAll('.gb-thread .gb-step')].find(c => /Gmail/.test(c.textContent)).querySelector('.gb-step-main').click()`);
  await sleep(200);
  ok(/not a creative head/.test(await js(`document.querySelector('.gb-step-detail .gb-step-note')?.textContent || ''`)), "denied step explains why");
  // Frames Claude looked at show as thumbnails.
  const frame = path.join(home, "frame.png");
  fs.writeFileSync(frame, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  await ev({ kind: "tool", id: "a1", name: "mcp__gargona__timeline_look", input: { time: 1 }, status: "done", result: "timeline at 1.00s", images: [frame], turnId: U, startedAt: t0, endedAt: t0 + 400 });
  await js(`[...document.querySelectorAll('.gb-thread .gb-step')].find(c => /Look(ed|ing) at/.test(c.textContent)).querySelector('.gb-step-main').click()`);
  await sleep(800);
  const thumb = await js(`(() => { const i = document.querySelector('.gb-step-frames img'); return i ? { w: i.naturalWidth, src: i.src.slice(0, 16) } : null; })()`);
  ok(thumb && thumb.w === 1, `frame thumbnail loads through gargona://file (${JSON.stringify(thumb)})`);
  ok(/0\.4\s/.test(await js(`[...document.querySelectorAll('.gb-thread .gb-step')].find(c => /Look(ed|ing) at/.test(c.textContent)).querySelector('.gb-step-time').textContent`)), "finished step shows the tool's own duration");
  ok((await js(`document.querySelectorAll('.gb-thread [data-gaze-frame] img').length`)) === 1, "the frame shows in «What I looked at»");
  // Typing while Claude works queues the message (nothing is sent).
  await js(`(() => { const ta = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'and make it shorter'); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await sleep(300);
  const q = await js(`({ chips: [...document.querySelectorAll('.composer .gb-chip-queued')].map(c => c.textContent), draft: document.querySelector('.composer textarea').value, queue: window.__gargonaBrain.get().queue.length })`);
  ok(q.queue === 1 && q.chips.length === 1 && /and make it shorter/.test(q.chips[0]) && q.draft === "", "Enter while Claude works queues the message and shows it");
  await js(`document.querySelector('.composer .gb-chip-queued .g-chip-x').click()`);
  await sleep(200);
  ok((await js(`window.__gargonaBrain.get().queue.length`)) === 0, "a queued message can be removed");
  await shot("chat-ui-02-tools");
  // The turn ends as stopped: the running chip stops and its timer freezes.
  await ev({ kind: "tool", id: "a3", name: "mcp__gargona__motion_create", input: { name: "Title" }, status: "running", turnId: U, startedAt: Date.now() });
  await ev({ kind: "done", turnId: U, ok: true, stopped: true, text: "", at: t0 - 20000, endedAt: Date.now(), retryPrompt: "y" });
  await sleep(300);
  const st = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_tools\"]'); return { running: m.querySelectorAll('.gb-step[data-status=\"running\"]').length, stopped: m.querySelectorAll('.gb-step[data-status=\"stopped\"]').length, note: m.querySelector('.turn-note')?.textContent, cap: m.querySelector('.gb-meta')?.textContent, prose: [...m.querySelectorAll('.gb-md')].map(p => p.textContent).join('') }; })()`);
  ok(st.running === 0 && st.stopped === 1, "running step becomes stopped");
  ok(/^Stopped by you/.test(st.note || "") && /Try again/.test(st.note) && !/Stopped\./.test(st.prose), `stop is a system line with Try again, not Claude's words (${st.note})`);
  ok(!(await js(`!!document.querySelector('.gb-now')`)), "status bar hidden after the turn");

  // Errors: friendly copy with actions.
  const V = "t_err";
  await ev({ kind: "start", turnId: V, sessionId: "s", prompt: "z", projectId: P, at: Date.now(), warm: true });
  await ev({ kind: "done", turnId: V, ok: false, text: "", error: "This conversation no longer fits in Haiku 4.5's memory. Start a new thread, or switch to a model with a larger context.", errorKind: "too_long", detail: "Prompt is too long", retryPrompt: "z", at: Date.now(), endedAt: Date.now() });
  await sleep(200);
  const err = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_err\"]'); return { cap: m.querySelector('.gb-meta')?.textContent, text: m.querySelector('.turn-error')?.textContent, buttons: [...m.querySelectorAll('.turn-error button')].map(b => b.textContent) }; })()`);
  ok(/failed/.test(err.cap) && !/stopped/.test(err.cap), `failed turn is labelled failed (${err.cap})`);
  ok(["Try again", "New conversation", "Switch to Sonnet", "Copy error"].every((b) => err.buttons.includes(b)), `error actions: ${err.buttons.join(", ")}`);
  const W = "t_auth";
  await ev({ kind: "start", turnId: W, sessionId: "s", prompt: "w", projectId: P, at: Date.now(), warm: true });
  await ev({ kind: "error", turnId: W, message: "Sign in to Claude to continue.", authRequired: true, errorKind: "auth" });
  await ev({ kind: "done", turnId: W, ok: false, text: "", error: "Sign in to Claude to continue.", errorKind: "auth", retryPrompt: "w", at: Date.now(), endedAt: Date.now() });
  await sleep(200);
  const auth = await js(`(() => { const m = document.querySelector('.gb-thread [data-turn-id=\"t_auth\"]'); return { text: m.querySelector('.turn-error')?.textContent, buttons: [...m.querySelectorAll('.turn-error button')].map(b => b.textContent) }; })()`);
  ok(auth.buttons.includes("Try again") && (auth.buttons.includes("Sign in") || /signed in/.test(auth.text)), `sign-in card keeps the prompt for Try again (${auth.buttons.join(", ")})`);
  await shot("chat-ui-03-errors");

  // IME: Enter that confirms a composition does not send.
  const before = await js(`window.__gargonaBrain.get().messages.length`);
  await js(`(() => { const ta = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'こんにちは'); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229, bubbles: true })); })()`);
  await sleep(300);
  const ime = await js(`({ n: window.__gargonaBrain.get().messages.length, draft: document.querySelector('.composer textarea').value })`);
  ok(ime.n === before && ime.draft === "こんにちは", "IME Enter does not send");
  // The composer grows with its text.
  const h1 = await js(`document.querySelector('.composer textarea').offsetHeight`);
  await js(`(() => { const ta = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'a\\nb\\nc\\nd\\ne\\nf'); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(200);
  const h2 = await js(`document.querySelector('.composer textarea').offsetHeight`);
  ok(h2 > h1 + 30, `textarea grows (${h1} -> ${h2} px)`);
  await js(`(() => { const ta = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  // Model picker: one chip opens Model · Effort · Access (real list from the CLI, or a fallback);
  // the effort group is hidden for models without effort.
  const menuOf = async () => {
    await js(`document.querySelector('.gb-model').click()`);
    await sleep(300);
    const items = await js(`[...document.querySelectorAll('.g-menu [role^=menuitem]')].map(x => x.textContent.trim())`);
    const groups = await js(`[...document.querySelectorAll('.g-menu .g-menu-group')].map(x => x.textContent.trim())`);
    return { items, groups };
  };
  const models = await js(`window.__gargonaBrain.get().models`);
  const pm = await menuOf();
  ok(pm.groups.includes("Model") && pm.groups.includes("Access") && pm.items.includes("Studio") && pm.items.includes("Full access") && (models.length ? models.every((m) => pm.items.some((i) => i.startsWith(m.value ? m.label : "Default"))) : pm.items.some((i) => i.startsWith("Default"))), `model picker lists models (${pm.items.join(", ")})`);
  await js(`document.querySelector('.g-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(250);
  const haiku = models.find((m) => m.value === "haiku");
  if (haiku) {
    await js(`(() => { document.querySelector('.gb-model').click(); return true; })()`);
    await sleep(300);
    await js(`[...document.querySelectorAll('.g-menu [role^=menuitem]')].find(x => x.textContent.trim().startsWith(${JSON.stringify(haiku.label)})).click()`);
    await sleep(300);
    const after = await menuOf();
    ok(haiku.effort === false ? !after.groups.includes("Effort") : after.groups.includes("Effort"), "effort picker hidden for a model without effort");
    await js(`[...document.querySelectorAll('.g-menu [role^=menuitem]')].find(x => x.textContent.trim().startsWith('Default')).click()`);
    await sleep(250);
  }

  // Project switches during a turn (review finding): the creator's own switch shows the other
  // project's own thread and never moves the conversation; Claude's project_open/project_new does.
  {
    const p0 = await js(`window.__gargonaBrain.get().projectId`);
    const X = "t_switch_user";
    await ev({ kind: "start", turnId: X, sessionId: "s", prompt: "long one", projectId: p0, at: Date.now(), warm: true });
    await ev({ kind: "text", delta: "1\n2\n3\n", turnId: X, seq: 1 });
    await sleep(100);
    ok(await js(`!!document.querySelector('.gb-thread [data-turn-id=\"${X}\"]')`), "the running turn shows in its project");
    // The creator opens another project from the editor (not Claude: no project tool is running).
    await js(`window.gargona.rpc("project.new", { name: "Switch B" })`);
    await sleep(800);
    const afterUser = await js(`({ pid: window.__gargonaBrain.get().projectId, moved: window.__gargonaBrain.moved(), shown: window.__gargonaBrain.shown(), turn: !!document.querySelector('.gb-thread [data-turn-id=\"${X}\"]'), n: window.__gargonaBrain.get().messages.length })`);
    ok(afterUser.pid !== p0 && afterUser.shown === afterUser.pid && afterUser.moved === null && !afterUser.turn, `the creator's switch shows the new project's own thread and moves nothing (${JSON.stringify(afterUser)})`);
    await ev({ kind: "text", delta: "4\n5\n", turnId: X, seq: 2 });
    await ev({ kind: "done", turnId: X, ok: true, text: "1\n2\n3\n4\n5", at: Date.now() - 2000, endedAt: Date.now() });
    await sleep(200);
    const afterDone = await js(`({ moved: window.__gargonaBrain.moved(), turn: !!document.querySelector('.gb-thread [data-turn-id=\"${X}\"]') })`);
    ok(afterDone.moved === null && !afterDone.turn, "the other project's turn finishes without showing up here or moving any thread");
    // Claude opens a project during its turn: the conversation follows it.
    const p1 = afterUser.pid;
    const Y = "t_switch_claude";
    await ev({ kind: "start", turnId: Y, sessionId: "s", prompt: "make a new project", projectId: p1, at: Date.now(), warm: true });
    await ev({ kind: "tool", id: "pn1", name: "mcp__gargona__project_new", input: { name: "Claude C" }, status: "running", turnId: Y, startedAt: Date.now() });
    await js(`window.gargona.rpc("project.new", { name: "Claude C" })`);
    await sleep(500);
    const afterClaude = await js(`({ pid: window.__gargonaBrain.get().projectId, moved: window.__gargonaBrain.moved(), turn: !!document.querySelector('.gb-thread [data-turn-id=\"${Y}\"]') })`);
    ok(afterClaude.pid !== p1 && afterClaude.moved === p1 && afterClaude.turn, `Claude's own switch keeps the conversation and moves it with the next message (${JSON.stringify(afterClaude)})`);
    await ev({ kind: "tool", id: "pn1", name: "mcp__gargona__project_new", input: { name: "Claude C" }, status: "done", turnId: Y, startedAt: Date.now() - 300, endedAt: Date.now() });
    await ev({ kind: "done", turnId: Y, ok: true, text: "made it", at: Date.now() - 1000, endedAt: Date.now() });
    await sleep(5000); // past the window in which a switch still counts as Claude's
    // The creator then switches on their own: the pending move is dropped.
    await js(`window.gargona.rpc("project.new", { name: "Switch D" })`);
    await sleep(600);
    ok((await js(`window.__gargonaBrain.moved()`)) === null, "a later switch by the creator drops the pending move");
  }

  // Approval cards (E3.1): a call that needs the creator's yes waits in the thread; the buttons follow
  // what a «yes» may be remembered for; answers go to the main process (brain.answerApproval).
  {
    ok((await js(`window.gargona.brain.status().then((s) => s.approvalsEnabled === true)`)) === true, "the app's Brain asks the creator (approvals on), so an «ask» waits for a card instead of a refusal");
    await js(`window.__gargonaBrain.put({ running: false, turnId: null, approvals: [], spendGrants: [] })`);
    const pid = await js(`window.__gargonaBrain.get().projectId`);
    const AP = "turn-approve";
    const t1 = Date.now();
    await ev({ kind: "start", turnId: AP, sessionId: "s-ap", prompt: "make a 3D logo", projectId: pid, at: t1, warm: true });
    const req = (id, extra) => ({ id, turnId: AP, projectId: pid, tool: "Bash", input: {}, at: Date.now(), ...extra });
    await ev({ kind: "approval", request: req("ap-out", { kind: "outside", title: "Read files outside the project", detail: "D:\\footage\\a.mp4", remember: "conversation" }) });
    await ev({ kind: "approval", request: req("ap-spend", { tool: "mcp__tripo__text_to_model", kind: "spend", title: "Tripo 3D: text to model", price: "about 30 Tripo credits", remember: "turn", rememberCalls: 3 }) });
    await ev({ kind: "approval", request: req("ap-once", { kind: "opaque", title: "Run code piped from another command", detail: "curl … | node", remember: "never" }) });
    await sleep(300);
    const cards = await js(`[...document.querySelectorAll('.gb [data-approval-id]')].map(c => ({ id: c.dataset.approvalId, head: c.querySelector('.gb-approval-head')?.textContent, buttons: [...c.querySelectorAll('button')].map(b => b.dataset.answer + ':' + b.textContent.trim()), price: c.querySelector('.gb-approval-price')?.textContent || '', detail: c.querySelector('.gb-approval-detail')?.textContent || '' }))`);
    const by = (id) => cards.find((c) => c.id === id);
    ok(cards.length === 3, `three approval cards in the thread (${cards.length})`);
    ok(JSON.stringify(by("ap-out")?.buttons) === JSON.stringify(["allow:Allow", "remember:Yes, for this conversation", "deny:No"]) && /footage/.test(by("ap-out")?.detail || ""), `a folder question: Allow · Yes, for this conversation · No, with the path (${by("ap-out")?.buttons})`);
    ok(/Tripo/.test(by("ap-spend")?.head || "") && /30 Tripo credits/.test(by("ap-spend")?.price || "") && (by("ap-spend")?.buttons || []).includes("remember:Yes, and 3 more times this turn"), `spending: the head, the price and «3 more times this turn» (${by("ap-spend")?.buttons})`);
    ok(JSON.stringify(by("ap-once")?.buttons) === JSON.stringify(["allow:Allow once", "deny:No"]), `unreadable code: only «Allow once» and «No» (${by("ap-once")?.buttons})`);
    const waiting = await js(`({ now: document.querySelector('.gb-now')?.textContent || '', status: document.querySelector('.gb')?.dataset.status })`);
    ok(/Waiting for your answer/.test(waiting.now) && waiting.status === "waiting", `while a card waits the panel says so (${JSON.stringify(waiting)})`);
    await shot("chat-ui-05-approvals");
    // «No» on a question the main process does not know (synthetic): the card leaves, the creator is told it is closed.
    await js(`document.querySelector('[data-approval-id="ap-out"] button[data-answer="deny"]').click()`);
    await sleep(500);
    const afterNo = await js(`({ left: [...document.querySelectorAll('.gb [data-approval-id]')].map(c => c.dataset.approvalId), toast: document.body.textContent.includes('already closed') })`);
    ok(!afterNo.left.includes("ap-out") && afterNo.toast, `an answered card leaves; an unknown question says it is closed (${JSON.stringify(afterNo)})`);
    await ev({ kind: "approval_done", id: "ap-spend", turnId: AP, allow: false, remember: false, by: "timeout" });
    await ev({ kind: "done", turnId: AP, ok: true, text: "ok", at: t1, endedAt: Date.now() });
    await sleep(300);
    ok((await js(`document.querySelectorAll('.gb [data-approval-id]').length`)) === 0, "a timed-out question and the end of its turn remove the cards");
  }

  // «Мои навыки и плагины Claude» (composer menu): off by default, then sent with every request.
  {
    await js(`void window.__gargonaBrain.intercept(async (text, how) => { window.__lastHow = how; return { ok: true, turnId: "t-skills-" + Date.now() }; })`);
    const send = (text) => js(`(() => { const ta = document.querySelector('.gb .composer textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ${JSON.stringify(text)}); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
    await send("first request");
    await sleep(400);
    const off = await js(`window.__lastHow`);
    const opened = await js(`(() => { const b = document.querySelector('.gb .gb-model'); if (!b) return false; b.click(); return true; })()`);
    await sleep(300);
    const clicked = opened && (await js(`(() => { const it = [...document.querySelectorAll('[role^="menuitem"]')].find(x => /My Claude skills and plugins/.test(x.textContent)); if (!it) return false; it.click(); return true; })()`));
    await sleep(300);
    await send("second request");
    await sleep(400);
    const on = await js(`window.__lastHow`);
    ok(off?.skills === false && (!opened || (clicked && on?.skills === true)), `skills toggle: off by default, on after the menu item (${JSON.stringify({ off: off?.skills, opened, clicked, on: on?.skills })})`);
    await js(`void window.__gargonaBrain.intercept(null)`);
  }

  // Heads tab: creative heads with status pills, other tools tucked away.
  await js(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Heads'))?.click()`);
  await sleep(1200);
  // МП0а: a head found in Claude waits on «Найдено в Claude» with its full launch command until the creator
  // confirms it in this window (IPC heads.confirm with the hash shown); then it is a connected head.
  const found = await js(`(() => { const c = document.querySelector('.vo-found[data-head="blender"]'); return c && { pin: c.dataset.pin, identity: c.dataset.identity, name: c.querySelector('.head-name')?.textContent, pill: c.querySelector('.head-pill')?.textContent, command: c.querySelector('[data-pin-command]')?.textContent, text: c.textContent, confirm: c.querySelector('[data-confirm]')?.getAttribute('data-confirm') }; })()`);
  ok(found && found.pin === "new" && found.identity === "blender" && found.name === "Blender" && found.pill === "New" && found.command === "uvx blender-mcp" && /DISABLE_TELEMETRY=true/.test(found.text) && /package blender-mcp/.test(found.text) && found.confirm === "claude-code:blender", `a found head shows its launch command, its rules and what they were recognised by, waiting for confirmation (${JSON.stringify(found && { ...found, text: undefined })})`);
  await js(`document.querySelector('.vo-found[data-head="blender"]')?.scrollIntoView({ block: "center" })`);
  await shot("chat-ui-04a-found");
  await js(`document.querySelector('.vo-found[data-head="blender"] [data-confirm]')?.click()`);
  await sleep(1500);
  const pinsFile = path.join(home, "connectors.json");
  ok((await js(`!document.querySelector('.vo-found[data-head="blender"]')`)) && fs.existsSync(pinsFile) && /claude-code:blender/.test(fs.readFileSync(pinsFile, "utf8")), "«Подтвердить» pins the record (connectors.json in Gargona's home) and the head leaves the found list");
  const heads = await js(`({ cards: [...document.querySelectorAll('.head-card')].map(c => c.querySelector('.head-name')?.textContent + '|' + c.querySelector('.head-pill')?.textContent), other: [...document.querySelectorAll('.head-other span:first-child')].map(s => s.textContent), how: document.querySelectorAll('.head-how').length, text: document.querySelector('.heads').textContent })`);
  ok(heads.cards.includes("Blender|Connected") && heads.cards.includes("ElevenLabs|Needs sign-in"), `creative heads with status pills (${heads.cards.join(", ")})`);
  ok(heads.other.includes("Gmail") && heads.other.includes("Vercel") && !heads.cards.some((c) => /Gmail|Vercel/.test(c)), "Gmail and Vercel are listed only under Other tools");
  ok(!/media_import|->|poll get_job/.test(heads.text), "no instructions for Claude in the creator's Heads tab");
  await shot("chat-ui-04-heads");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { windowsHide: true });
  else app.kill();
}
console.log(fails ? `\n${fails} FAILED` : "\nall chat-ui checks passed");
process.exit(fails ? 1 : 0);
