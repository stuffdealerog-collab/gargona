// МП0б: the connections advisor v0 (note 26 §5.1, §10). The static map (capability × head → needed /
// not_needed / optional with a reason in ru, uz and en) covers every HeadType of the static map and every
// task kind of the capability map; a blockout (previz) never needs a service, whatever is connected or
// asked; verdicts on 10 positive and 10 negative briefs; the advice journal (hash chain, 90 days, «Почему
// не предложили?», no Claude words) and its engine commands; the MCP bridge lists connectors_advise.
// Build first (npm run build:main), then: node test/connectors-advise.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-advise-"));
process.env.GARGONA_HOME = path.join(tmp, "home");
const { CAPABILITIES, ADVICE_HEADS, VERDICTS, adviceMap, adviseVerdict, normStage } = require(path.join(root, "dist/main/mcp/connectors-tools.js"));
const { AdviceJournal, registerAdviceCommands, brainOfClient, adviceHeadsFor, ADVICE_KEEP_DAYS } = require(path.join(root, "dist/main/main/mcp-manager-advice.js"));

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

// ---------------------------------------------------------------- the static map
{
  // Every HeadType of the static map v0 (mcp-manager.ts), read from the source so a new type fails here.
  const src = fs.readFileSync(path.join(root, "src", "main", "mcp-manager.ts"), "utf8");
  const headTypes = [...(src.match(/export type HeadType = ([^;]+);/)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  ok(headTypes.length >= 6 && headTypes.every((h) => ADVICE_HEADS.includes(h)) && ADVICE_HEADS.every((h) => headTypes.includes(h)), `the map's heads are exactly the HeadTypes (${headTypes.join(", ")})`);
  // The capability map of 26 §5.1 (МП0б, §10: the static map v0 in code).
  const kinds26 = ["3d.blockout", "3d.object.final", "3d.title", "3d.light", "3d.material", "voice.tts", "voice.clone", "music.bed", "video.ai_shot", "image.still", "stock.footage", "brand.assets", "brief.import"];
  ok(kinds26.every((k) => CAPABILITIES.includes(k)) && CAPABILITIES.length === kinds26.length, `every task kind of the capability map is covered (${CAPABILITIES.length})`);
  const map = adviceMap();
  const cells = [];
  for (const c of CAPABILITIES) for (const h of ADVICE_HEADS) cells.push({ c, h, cell: map[c]?.[h] });
  const bad = cells.filter(({ cell }) => !cell || !["needed", "not_needed", "optional"].includes(cell.need) || !["ru", "uz", "en"].every((l) => typeof cell.why?.[l] === "string" && cell.why[l].trim().length > 5));
  ok(cells.length === CAPABILITIES.length * ADVICE_HEADS.length && bad.length === 0, `every cell (${cells.length}) has a need and a reason in ru, uz and en${bad.length ? ` — bad: ${bad.map((b) => `${b.c}×${b.h}`).join(", ")}` : ""}`);
  ok(ADVICE_HEADS.every((h) => map["3d.blockout"][h].need === "not_needed"), "3d.blockout is not_needed for every head (26 §7.9 p.10)");
  ok(CAPABILITIES.every((c) => map[c].own.need === "not_needed"), "an unchecked («own») server is never advised");
  const uzApostrophe = cells.filter(({ cell }) => /[a-z]'[a-z]/i.test(cell.why.uz));
  ok(uzApostrophe.length === 0, "Uzbek reasons use the letter ʻ (U+02BB), not an ASCII apostrophe");
  ok(map["voice.clone"].elevenlabs.need === "needed" && map["3d.object.final"].tripo.need === "optional" && map["image.still"].gptimage.need === "optional" && map["video.ai_shot"].higgsfield.need === "optional", "the map's own heads: ElevenLabs for a voice clone, Tripo for a final model, ChatGPT and Higgsfield for pictures and AI shots");
  ok(normStage("Превиз") === "previz" && normStage("previz approved") === "approved" && normStage("final shot") === "final" && normStage("черновик") === "draft" && normStage("") === "", "stages are read in Russian and English");
}

// ---------------------------------------------------------------- blockouts never
{
  let worst = null;
  for (const stage of ["previz", "storyboard", "blockout", "draft", "approved", "final", ""])
    for (const mode of ["pro", "fast", "auto"])
      for (const brain of ["claude", "cloud", "desktop"])
        for (const asked of [false, true])
          for (const connector of [undefined, "tripo", "blender"]) {
            const r = adviseVerdict({ capability: "3d.blockout", stage, asked, connector }, { connected: ["tripo", "blender", "elevenlabs"], mode, brain, cloud: true });
            if (r.verdict !== "not_needed" || r.connector) worst = `${stage}/${mode}/${brain}/${asked}/${connector}: ${r.verdict}`;
          }
  ok(!worst, `previz/3d.blockout → not_needed in every stage, mode, brain and with every head connected or asked for${worst ? ` — ${worst}` : ""}`);
  const final3d = adviseVerdict({ capability: "3d.object.final", stage: "previz", asked: true, connector: "tripo" }, { connected: ["tripo"], mode: "pro", cloud: true });
  ok(final3d.verdict === "not_needed" && final3d.reason === "previz", "a final 3D model asked for in previz: not needed until the previz is approved");
  let threw = "";
  try {
    adviseVerdict({ capability: "teleport" }, { connected: [] });
  } catch (e) {
    threw = e.message;
  }
  ok(/Unknown capability/.test(threw) && /3d\.blockout/.test(threw), "an unknown capability is an error that lists the map");
}

// ---------------------------------------------------------------- 10 negative and 10 positive briefs (26 §10: 0 advice on negatives)
{
  const base = { connected: [], mode: "pro", brain: "claude", cloud: true, lang: "ru" };
  const negatives = [
    ["previz of a product shot", { capability: "3d.blockout", stage: "previz" }],
    ["camera timing for a 3D intro", { capability: "3d.blockout", stage: "storyboard" }],
    ["a 3D title from the logo", { capability: "3d.title", stage: "final" }],
    ["the brand's colours", { capability: "brand.assets" }],
    ["paste the script", { capability: "brief.import" }],
    ["a voice-over (the creator records)", { capability: "voice.tts", stage: "final" }],
    ["b-roll", { capability: "stock.footage", stage: "final" }],
    ["a product model in the draft", { capability: "3d.object.final", stage: "draft" }],
    ["music for the reel", { capability: "music.bed" }],
    ["a product model, no stage", { capability: "3d.object.final" }],
  ];
  const advised = negatives.map(([what, i]) => [what, adviseVerdict(i, base)]).filter(([, r]) => r.verdict !== "not_needed");
  ok(advised.length === 0, `10 negative briefs: no advice${advised.length ? ` — ${advised.map(([w, r]) => `${w}: ${r.verdict}`).join("; ")}` : ""}`);
  const positives = [
    ["clone the creator's voice", { capability: "voice.clone" }, {}, "gap", "elevenlabs"],
    ["final product turn after the previz", { capability: "3d.object.final", stage: "approved" }, { cloud: false }, "suggest", "tripo"],
    ["storyboard pictures with ChatGPT connected", { capability: "image.still" }, { connected: ["gptimage"] }, "use_connected", "gptimage"],
    ["an AI shot", { capability: "video.ai_shot", stage: "final" }, {}, "use_cloud", null],
    ["an AI shot without the cloud", { capability: "video.ai_shot", stage: "final" }, { cloud: false }, "suggest", "higgsfield"],
    ["HDRI light in the final", { capability: "3d.light", stage: "final" }, {}, "ask_line", null],
    ["the creator asks for ElevenLabs", { capability: "voice.tts", asked: true, connector: "elevenlabs" }, {}, "suggest", "elevenlabs"],
    ["a voice clone in Авто", { capability: "voice.clone" }, { mode: "auto" }, "gap", "elevenlabs"],
    ["pictures from the cloud brain without the cloud", { capability: "image.still" }, { brain: "cloud", cloud: false, connected: ["gptimage"] }, "blocked", "gptimage"],
    ["stock asked in Быстрый", { capability: "stock.footage", asked: true }, { mode: "fast" }, "ask_line", null],
  ];
  const wrong = positives.map(([what, i, ctx, v, h]) => [what, adviseVerdict(i, { ...base, ...ctx }), v, h]).filter(([, r, v, h]) => r.verdict !== v || r.connector !== h);
  ok(wrong.length === 0, `10 positive briefs get their verdicts${wrong.length ? ` — ${wrong.map(([w, r, v]) => `${w}: ${r.verdict}/${r.connector} (want ${v})`).join("; ")}` : ""}`);
  const gap = adviseVerdict({ capability: "voice.clone" }, { ...base, lang: "uz" });
  ok(/ElevenLabs/.test(gap.text) && /siz/.test(gap.text) && gap.need === "needed", `the verdict line is in the creator's language (${gap.text})`);
  const fastAI = adviseVerdict({ capability: "video.ai_shot", stage: "final" }, { ...base, mode: "fast" });
  ok(fastAI.verdict === "not_needed" && fastAI.reason === "fast_mode", "Быстрый: no new account or paid path is advised");
  ok(adviseVerdict({ capability: "voice.clone" }, { ...base, muted: ["voice.clone"] }).verdict === "muted", "advice the creator hid stays quiet");
  ok(VERDICTS.length === 8 && ["not_needed", "use_connected", "use_cloud", "ask_line", "gap", "suggest", "blocked", "muted"].every((v) => VERDICTS.includes(v)), "the verdicts of 26 §5.1");
}

// ---------------------------------------------------------------- the journal and its engine commands
{
  const file = path.join(tmp, "journal", "connectors-advice.jsonl");
  let now = Date.parse("2026-11-01T10:00:00Z");
  const journal = new AdviceJournal(file, () => now);
  const cmds = {};
  const engine = { project: { id: "p_12", mode: "pro" }, registerCommand: (name, def) => (cmds[name] = def) };
  let connected = ["gptimage"];
  registerAdviceCommands(engine, { journal, connected: () => connected, cloud: () => true, lang: () => "ru" });
  ok(["heads.advise", "connectors.adviceLog", "connectors.whyNot"].every((m) => cmds[m] && cmds[m].mutates === false), "engine commands heads.advise, connectors.adviceLog and connectors.whyNot (no undo steps)");
  const claude = { source: "claude", client: "Claude Code" };
  const r1 = cmds["heads.advise"].handler({ capability: "image.still", stage: "storyboard", why: "SECRET why the model gave", asked: true }, claude);
  ok(r1.verdict === "use_connected" && r1.connector === "gptimage", "heads.advise adds the connected heads from the editor");
  const r2 = cmds["heads.advise"].handler({ capability: "image.still" }, { source: "claude", client: "Gargona Cloud" });
  ok(r2.verdict === "use_cloud", "the cloud brain loads no connected service: its verdict is the cloud's path");
  now += 60_000;
  const r3 = cmds["heads.advise"].handler({ capability: "3d.blockout", stage: "previz", connector: "tripo" }, { source: "claude", client: "Gargona Brain" });
  ok(r3.verdict === "not_needed", "a blockout through the Brain: not needed");
  let refused = "";
  try {
    cmds["connectors.whyNot"].handler({ note: "forged" }, claude);
  } catch (e) {
    refused = e.message;
  }
  ok(/the creator's/.test(refused), "«Почему не предложили?» is the creator's only: Claude's call is refused");
  try {
    cmds["connectors.adviceLog"].handler({}, claude);
    refused = "";
  } catch (e) {
    refused = e.message;
  }
  ok(/the creator's/.test(refused), "Claude cannot read the journal through the engine either");
  ok(cmds["connectors.whyNot"].handler({ note: "  Ждал совет про озвучку\u0007 https://x.y  " }, { source: "ui" }).ok, "the creator records «Почему не предложили?»");
  const log = cmds["connectors.adviceLog"].handler({ limit: 10 }, { source: "ui" }).entries;
  ok(log.length === 4 && log[0].verdict === "use_connected" && log[3].kind === "why_not" && log[3].verdict === "why_not" && log[3].note === "Ждал совет про озвучку https://x.y" && log.every((e) => !("h" in e) && !("prev" in e)), "the journal lists every verdict and the «why not» line, newest last, without its chain fields");
  ok(log[0].brain === "code" && log[1].brain === "cloud" && log[2].brain === "claude" && log[0].project === "p_12" && log[0].mode === "pro" && log[0].capability === "image.still" && log[0].stage === "storyboard" && log[0].reason === "connected" && log[0].shown === false, "each line: project, mode, brain, capability, stage, connector, verdict, reason, shown (v0 shows no card)");
  const raw = fs.readFileSync(file, "utf8");
  ok(!/SECRET/.test(raw) && !/why the model gave/.test(raw), "Claude's line of why never reaches the journal");
  ok(journal.verify().ok && journal.verify().rows === 4, "the lines are chained by hashes");
  const lines = raw.trim().split("\n");
  fs.writeFileSync(file, `${[lines[0], lines[1].replace('"use_cloud"', '"not_needed"'), ...lines.slice(2)].join("\n")}\n`);
  const v = journal.verify();
  ok(!v.ok && v.broken === 1, "an edited line shows as a break in the chain (26 §7.9)");
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  now += (ADVICE_KEEP_DAYS + 1) * 86_400_000;
  ok(journal.read().length === 0, "lines older than 90 days are not read");
  connected = [];
  cmds["heads.advise"].handler({ capability: "voice.clone" }, claude);
  const after = fs.readFileSync(file, "utf8").trim().split("\n");
  ok(after.length === 1 && JSON.parse(after[0]).verdict === "gap" && journal.verify().ok, "the next line drops the old ones and starts the chain again");
  ok(brainOfClient({ source: "ui" }) === "ui" && brainOfClient({ source: "claude", client: "Claude Desktop" }) === "desktop", "the brain of a line comes from the bridge client's name");
}

// ---------------------------------------------------------------- which heads count as connected, per brain
{
  const heads = [
    { source: "claude-desktop", status: "configured", pin: { status: "confirmed", identity: "blender" } },
    { source: "claude-desktop", status: "configured", pin: { status: "new", identity: "tripo" } },
    { source: "claude-code", status: "connected", pin: { status: "changed", identity: "elevenlabs" } },
    { source: "claude.ai", status: "connected", pin: { status: "unavailable", identity: "higgsfield" } },
    { source: "claude-code", status: "failed", pin: { status: "confirmed", identity: "gptimage" } },
    { source: "claude-code", status: "connected", pin: { status: "confirmed", identity: "own" } },
  ];
  const sorted = (b) => adviceHeadsFor(b, heads).sort().join();
  ok(sorted("claude") === "blender" && sorted("ui") === "blender", "the app's Brain: only confirmed heads count (a new Tripo or a changed ElevenLabs is not loaded there)");
  ok(sorted("desktop") === "blender,higgsfield,tripo", "Claude Desktop: the heads of its own config and claude.ai connectors, confirmed or not");
  ok(sorted("code") === "elevenlabs,higgsfield", "Claude Code: its own config and claude.ai connectors; a failed head and «own» never");
  ok(sorted("cloud") === "", "the cloud brain: none");
  const cmds = {};
  const engine = { project: { id: "p_h", mode: "pro" }, registerCommand: (name, def) => (cmds[name] = def) };
  const asked = [];
  registerAdviceCommands(engine, { journal: new AdviceJournal(path.join(tmp, "per-brain.jsonl")), connected: (b) => (asked.push(b), adviceHeadsFor(b, heads)), cloud: () => false, lang: () => "ru" });
  const viaBrain = cmds["heads.advise"].handler({ capability: "3d.object.final", connector: "tripo" }, { source: "claude", client: "Gargona Brain" });
  const viaDesktop = cmds["heads.advise"].handler({ capability: "3d.object.final", connector: "tripo" }, { source: "claude", client: "Claude Desktop" });
  ok(asked.join() === "claude,desktop" && viaBrain.verdict !== "use_connected" && viaDesktop.verdict === "use_connected" && viaDesktop.connector === "tripo", `heads.advise asks for the heads of the asking brain: the Brain is not told to use an unconfirmed Tripo (${viaBrain.verdict}), Claude Desktop is (${viaDesktop.verdict})`);
}

// ---------------------------------------------------------------- the journal's cap is pruned with slack
{
  const file = path.join(tmp, "cap", "connectors-advice.jsonl");
  const j = new AdviceJournal(file, () => Date.parse("2026-11-01T10:00:00Z"), 50);
  const row = { kind: "advice", brain: "code", capability: "voice.clone", stage: null, connector: null, verdict: "gap", reason: "none", shown: false, clicked: null };
  const counts = [];
  for (let i = 0; i < 70; i++) {
    j.append(row);
    counts.push(fs.readFileSync(file, "utf8").trim().split("\n").length);
  }
  const rewrites = counts.filter((n, i) => i > 0 && n < counts[i - 1]).length;
  ok(Math.max(...counts) === 50 && counts[50] === 46 && rewrites === 4, `at the cap (50) a prune keeps 90%: 4 rewrites in the 20 appends past it, not 20 (${counts.slice(48, 60).join(",")}…)`);
  ok(j.verify().ok, "the pruned journal's chain still verifies");
}

// ---------------------------------------------------------------- the MCP bridge lists the tool
{
  const home = path.join(tmp, "bridge-home");
  fs.mkdirSync(home, { recursive: true });
  const t = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: { ...process.env, GARGONA_HOME: home, GARGONA_CLIENT_NAME: "advise test", GARGONA_OFFSCREEN: "1" }, stderr: "pipe" });
  const c = new Client({ name: "gargona-advise-test", version: "0.0.1" });
  await c.connect(t);
  const tools = (await c.listTools()).tools;
  const adv = tools.find((x) => x.name === "connectors_advise");
  ok(!!adv, "tools/list includes connectors_advise (the editor is not started for a list)");
  const capEnum = adv?.inputSchema?.properties?.capability?.enum || [];
  ok(CAPABILITIES.every((k) => capEnum.includes(k)) && !/рекоменд|recommend|best|buy/i.test(adv?.description || "") && /not_needed/.test(adv?.description || ""), "its schema names every capability; the description advertises nothing (mode A)");
  await c.close();
}

console.log(fails ? `\n${fails} FAILED` : "\nall connectors-advise checks passed");
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  /* Windows may still hold a file */
}
process.exit(fails ? 1 : 0);
