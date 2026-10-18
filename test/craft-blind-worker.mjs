// The blind judge's caller (src/craft/worker/blind-worker.ts, scripts/craft/blind-worker.mjs; plan 18 E1.3,
// step 2 of the worker protocol) against a fake gateway and a fake Messages API on loopback — no real model,
// no network: the request body reaches the API byte for byte as the gateway keeps it; the reply is posted as
// it came back ({ answer }), a proxy's parsed output as { flagged }; an API error, a 429, a timeout post
// { unavailable: true } exactly once (no second call, no second post even when the gateway keeps listing
// the job); a 429 backs the API off and only checks near the 24 h deadline get { unavailable } without a
// call; a refused key posts nothing; a post the gateway did not take is sent again without a second call;
// --dry-run calls nothing and posts nothing; the key and the token never reach the logs or the other side.
//   node test/craft-blind-worker.mjs
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadCraft, root } from "./fixtures/craft/build.mjs";

const W = loadCraft("worker/blind-worker.js");
const core = loadCraft("core/index.js");
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re.test(String(e?.message || e));
  }
};

const TOKEN = "judge-test-token-7f3a9c41";
const KEY = "sk-ant-api03-test-0123456789abcdefXYZ";

// ---------------------------------------------------------------- a request.json as step 1 writes it
const labels = "ABCDEFGHIJKL".split("");
const strip = { frames: labels.map((label, i) => ({ label, t: i * 0.4 })), findings: [{ id: "f1", labels: ["C", "D"] }], question: core.BLIND_QUESTION };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]).toString("base64");
const request = core.buildBlindRequest(strip, labels.map((label) => ({ label, width: 512, height: 288, data: jpeg })));
// the gateway may keep the body however it likes: indented, compact, with escapes JSON.stringify would not write
const RAW = {
  pretty: JSON.stringify(request, null, 2),
  compact: JSON.stringify(request),
  escaped: JSON.stringify(request).replace(/Кадр A"/, '\\u041a\\u0430\\u0434\\u0440 A"').replace(/"model": ?"/, '"model" :  "'),
};
const reply = (frames, extra = {}) => ({ id: "msg_test", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: JSON.stringify({ defect_frames: frames, note: "чёрный кадр" }) }], stop_reason: "end_turn", usage: { input_tokens: 2600, output_tokens: 20 }, ...extra });

// ---------------------------------------------------------------- fakes
const listen = (handler) =>
  new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
const readBody = (req) =>
  new Promise((resolve) => {
    const parts = [];
    req.on("data", (b) => parts.push(b));
    req.on("end", () => resolve(Buffer.concat(parts)));
  });
const url = (s) => `http://127.0.0.1:${s.address().port}`;

/**
 * jobs: [{ id, raw?, since?, status?, viewSince? }]; keepListing: a stuck gateway that lists a job after it was
 * answered; postStatus: codes for the posts in order; postFor(id, body): the code of each post; viewFail: ids
 * whose GET /check answers 500.
 */
async function fakeGateway({ jobs, keepListing = false, postStatus = [], postFor = null, viewFail = new Set(), listing = true }) {
  const state = new Map(jobs.map((j) => [j.id, { status: "blind_pending", raw: RAW.pretty, ...j }]));
  const seen = { lists: 0, limits: [], gets: [], posts: [], all: [] };
  const server = await listen(async (req, res) => {
    const body = await readBody(req);
    seen.all.push(JSON.stringify(req.headers) + body.toString("utf8"));
    const send = (code, obj) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(typeof obj === "string" ? obj : JSON.stringify(obj));
    };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "unauthorized" });
    const u = new URL(req.url, "http://x");
    if (req.method === "GET" && u.pathname === "/v1/checks/blind" && listing) {
      seen.lists++;
      const n = Number(u.searchParams.get("limit"));
      seen.limits.push(n);
      const list = [...state.values()].filter((j) => keepListing || j.status === "blind_pending").slice(0, n);
      return send(200, { jobs: list.map((j) => ({ jobId: j.id, since: j.since ?? new Date(Date.now() - 600_000).toISOString() })) });
    }
    const m = /^\/v1\/jobs\/([^/]+)\/check(\/blind)?$/.exec(u.pathname);
    const job = m && state.get(decodeURIComponent(m[1]));
    if (!job) return send(404, { error: "not_found" });
    if (req.method === "GET" && !m[2]) {
      seen.gets.push(job.id);
      if (viewFail.has(job.id)) return send(500, { error: "internal" });
      if (job.status !== "blind_pending") return send(200, { status: job.status });
      return send(200, `{"status":"blind_pending","request":${job.raw},"frames":${JSON.stringify(strip.frames)},"question":${JSON.stringify(strip.question)}${job.viewSince != null ? `,"since":${job.viewSince}` : ""}}`);
    }
    if (req.method === "POST" && m[2]) {
      const parsed = JSON.parse(body.toString("utf8"));
      const code = postFor ? postFor(job.id, parsed) : postStatus.length ? postStatus.shift() : 200;
      seen.posts.push({ id: job.id, body: parsed, code });
      if (code !== 200) return send(code, { error: code === 409 ? "invalid_state" : "check_unavailable" });
      job.status = "keep_out";
      return send(200, { id: job.id, check: { status: "keep_out" } });
    }
    send(404, { error: "not_found" });
  });
  return { server, url: url(server), seen, state };
}

/** behaviours, one per call: "ok:<labels>" | "proxy:<labels>" | a status code | "hang" | "leak" (an error that echoes the key and the token) | "big" (a 10 kB reply). */
async function fakeApi(behaviours) {
  const calls = [];
  const hanging = [];
  const server = await listen(async (req, res) => {
    const body = await readBody(req);
    calls.push({ path: req.url, headers: req.headers, body });
    const b = behaviours.length ? behaviours.shift() : "ok:";
    const json = (code, obj, headers = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(obj));
    };
    if (b === "hang") return hanging.push(res);
    if (b === "big") return json(200, reply(["B"], { padding: "x".repeat(10_000) }));
    if (b === "leak") return json(400, { type: "error", error: { type: "invalid_request_error", message: `bad request with x-api-key ${req.headers["x-api-key"]} and Bearer ${TOKEN}` } });
    if (typeof b === "number") return json(b, { type: "error", error: { type: b === 429 ? "rate_limit_error" : b === 401 ? "authentication_error" : "api_error", message: "fake" } }, b === 429 ? { "retry-after": "120" } : {});
    const [kind, list] = b.split(":");
    const frames = list ? list.split(",") : [];
    if (kind === "proxy") return json(200, { defect_frames: frames });
    json(200, reply(frames));
  });
  return { server, url: url(server), calls, close: () => (hanging.forEach((r) => r.destroy()), server.close()) };
}

const make = (gw, api, o = {}) => {
  const logs = [];
  const w = new W.BlindWorker({ gatewayUrl: gw.url, judgeToken: TOKEN, apiKey: KEY, apiBase: api.url, callTimeoutMs: 400, log: (l) => logs.push(l), ...o });
  return { w, logs };
};
const noSecrets = (texts) => texts.every((t) => !t.includes(KEY) && !t.includes(TOKEN) && !t.includes(KEY.slice(0, 20)));

// ---------------------------------------------------------------- pure parts
{
  const text = `{"status":"blind_pending", "x":"a \\"}{\\" b", "request" : ${RAW.pretty} ,"frames":[{"a":"]"}]}`;
  ok(W.rawJsonMember(text, "request") === RAW.pretty, "rawJsonMember: the member's text exactly as it stands (braces and quotes inside strings do not end it)");
  ok(W.rawJsonMember('{"request":1,"request":{"b":2}}', "request") === '{"b":2}', "rawJsonMember: the last of repeated names (as JSON.parse reads it)");
  ok(W.rawJsonMember("[1,2]", "request") === null && W.rawJsonMember('{"a":1}', "request") === null && W.rawJsonMember('{"request":{', "request") === null, "rawJsonMember: null for no object, no member, a broken text");
  const r = reply(["B"]);
  ok(JSON.stringify(W.blindPayload(r)) === JSON.stringify({ answer: r }), "blindPayload: a Messages API response goes as it came back ({ answer })");
  ok(JSON.stringify(W.blindPayload({ defect_frames: ["B", "C"] })) === JSON.stringify({ flagged: ["B", "C"] }), "blindPayload: a proxy's parsed output goes as { flagged }");
  ok(W.blindPayload({ defect_frames: ["TOO-LONG-LABEL"] }) === null && W.blindPayload("text") === null && W.blindPayload({ error: {} }) === null, "blindPayload: anything else is no answer");
  const red = W.redact(`key ${KEY} token ${TOKEN} other sk-ant-xyz1234567 Bearer abcdefgh123`, [KEY, TOKEN]);
  ok(noSecrets([red]) && !red.includes("sk-ant-xyz1234567") && !red.includes("abcdefgh123"), "redact: the secrets and anything shaped like a key or a bearer");
  const cfg = { gatewayUrl: "http://127.0.0.1:1", judgeToken: TOKEN, apiKey: KEY };
  ok(throws(() => new W.BlindWorker({ ...cfg, gatewayUrl: "http://gateway.example.com" }), /https only/), "a gateway over plain http off this machine is refused (the token would travel in clear)");
  ok(throws(() => new W.BlindWorker({ ...cfg, apiBase: "http://10.0.0.5:8080" }), /https only/), "an API base over plain http off this machine is refused (the key would travel in clear)");
  ok(throws(() => new W.BlindWorker({ ...cfg, apiKey: "" }), /ANTHROPIC_API_KEY/) && !throws(() => new W.BlindWorker({ ...cfg, apiKey: "", dryRun: true }), /./), "a key is required, except for a dry run");
  ok(throws(() => new W.BlindWorker({ ...cfg, judgeToken: "" }), /GARGONA_JUDGE_TOKEN/), "a judge token is required");
  ok(throws(() => new W.BlindWorker({ ...cfg, jobs: ["../admin"] }), /not a job id/), "a job id that is not one is refused");
}

// ---------------------------------------------------------------- the answer goes back as it came
{
  const gw = await fakeGateway({ jobs: [{ id: "j-pretty", raw: RAW.pretty, since: "2026-10-18T09:00:00Z" }, { id: "j-compact", raw: RAW.compact, since: "2026-10-18T10:00:00Z" }, { id: "j-escaped", raw: RAW.escaped, since: "2026-10-18T11:00:00Z" }] });
  const api = await fakeApi(["ok:C", "ok:", "ok:D"]);
  const { w, logs } = make(gw, api);
  const r = await w.pass();
  ok(api.calls.length === 3 && api.calls.every((c) => c.path === "/v1/messages"), `three checks, three calls to /v1/messages (${api.calls.length})`);
  ok(api.calls[0].body.equals(Buffer.from(RAW.pretty)) && api.calls[1].body.equals(Buffer.from(RAW.compact)) && api.calls[2].body.equals(Buffer.from(RAW.escaped)), "the request body is forwarded byte-identical (indented, compact, with escapes), oldest check first");
  const h = api.calls[0].headers;
  ok(h["x-api-key"] === KEY && h["anthropic-version"] === "2023-06-01" && /application\/json/.test(h["content-type"]) && !h.authorization, "the API gets the key in x-api-key with anthropic-version, and no gateway token");
  ok(api.calls.every((c) => !JSON.stringify(c.headers).includes(TOKEN) && !c.body.toString().includes(TOKEN)), "the judge token never reaches the API");
  ok(gw.seen.all.every((t) => !t.includes(KEY)), "the API key never reaches the gateway");
  ok(gw.seen.posts.length === 3 && JSON.stringify(gw.seen.posts[0].body) === JSON.stringify({ answer: reply(["C"]) }), "the reply is posted as { answer } exactly as it came back");
  ok(r.results.map((x) => x.outcome).join() === "answered,answered,answered" && r.listed === 3, `every check answered (${r.results.map((x) => x.outcome)})`);
  const again = await w.pass();
  ok(again.listed === 0 && api.calls.length === 3 && gw.seen.posts.length === 3, "the next pass finds nothing waiting: no second call, no second post");
  ok(noSecrets(logs) && logs.some((l) => /"ev":"judged"/.test(l)), "logs say what happened, without the key or the token");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- an API error: { unavailable } exactly once
{
  const gw = await fakeGateway({ jobs: [{ id: "j-err" }], keepListing: true });
  const api = await fakeApi([500, "ok:"]);
  const { w, logs } = make(gw, api, { backoffMs: 0 });
  const r1 = await w.pass();
  const r2 = await w.pass();
  const r3 = await w.pass();
  ok(api.calls.length === 1, `an API error is not retried (${api.calls.length} call)`);
  ok(gw.seen.posts.length === 1 && JSON.stringify(gw.seen.posts[0].body) === '{"unavailable":true}', "an API error posts { unavailable: true } exactly once, even while the gateway keeps listing the job");
  ok(r1.results[0].outcome === "unavailable" && /500/.test(r1.results[0].reason) && !r2.results.length && r2.known === 1 && !r3.results.length && r3.known === 1, "the result says why; later passes do not read the answered job again (counted as known)");
  ok(noSecrets(logs), "no secret in the logs");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- a 429: back off; only checks near the deadline answered without a call
{
  let now = Date.parse("2026-10-18T12:00:00Z");
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const gw = await fakeGateway({ jobs: [{ id: "j-old", since: iso(3 * 3600_000) }, { id: "j-near", since: iso(2.5 * 3600_000) }, { id: "j-new", since: iso(600_000) }] });
  const api = await fakeApi([429, "ok:"]);
  const { w } = make(gw, api, { now: () => now, urgentAfterMs: 2 * 3600_000 });
  const r = await w.pass();
  const by = Object.fromEntries(r.results.map((x) => [x.jobId, x]));
  ok(api.calls.length === 1 && by["j-old"].outcome === "unavailable" && /429/.test(by["j-old"].reason), "a 429 posts { unavailable } for its check, once");
  ok(by["j-near"].outcome === "unavailable" && /backed off/.test(by["j-near"].reason) && by["j-new"].outcome === "skipped", "while backed off: a check near the deadline gets { unavailable } without a call, a fresh one waits");
  ok(gw.seen.posts.map((p) => p.id).join() === "j-old,j-near", "two posts, no storm");
  now += 60_000;
  await w.pass();
  ok(api.calls.length === 1, "retry-after (120 s) is respected: no call a minute later");
  now += 61_000;
  const r2 = await w.pass();
  ok(api.calls.length === 2 && r2.results.find((x) => x.jobId === "j-new")?.outcome === "answered", "after retry-after the waiting check is judged");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- a timeout, a refused key, a post the gateway did not take, a proxy, a dry run
{
  const gw = await fakeGateway({ jobs: [{ id: "j-hang" }] });
  const api = await fakeApi(["hang"]);
  const { w } = make(gw, api, { callTimeoutMs: 300 });
  const t0 = Date.now();
  const r = await w.pass();
  ok(r.results[0].outcome === "unavailable" && /no reply/.test(r.results[0].reason) && Date.now() - t0 < 5000 && gw.seen.posts.length === 1, `a timeout posts { unavailable } once (${Date.now() - t0} ms)`);
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "j-auth" }] });
  const api = await fakeApi([401]);
  const { w, logs } = make(gw, api);
  const r1 = await w.pass();
  const r2 = await w.pass();
  ok(r1.results[0].outcome === "auth" && gw.seen.posts.length === 0, "a refused key posts nothing (our fault, not the clip's)");
  ok(r2.results[0].outcome === "skipped" && api.calls.length === 1, "and the API is left alone afterwards");
  ok(noSecrets(logs), "no secret in the logs");
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "j-503" }, { id: "j-409" }], postStatus: [503, 409, 200] });
  const api = await fakeApi(["ok:B", "ok:"]);
  const { w } = make(gw, api);
  const r1 = await w.pass();
  const r2 = await w.pass();
  const r3 = await w.pass();
  ok(r1.results.map((x) => x.outcome).join() === "queued,dropped" && /no longer waits/.test(r1.results[1].reason), `a 503 keeps the payload, a 409 (the check no longer waits) ends the job (${r1.results.map((x) => x.outcome)})`);
  ok(r2.results[0].outcome === "answered" && api.calls.length === 2 && JSON.stringify(gw.seen.posts[2].body) === JSON.stringify(gw.seen.posts[0].body), "the kept payload is posted again without a second call");
  ok(gw.seen.posts.length === 3 && api.calls.length === 2 && !r3.results.length && r3.known === 1, "a check the gateway says no longer waits (409) is not posted again, even while it is still listed");
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "j-proxy" }, { id: "j-done", status: "accepted" }], keepListing: true });
  const api = await fakeApi(["proxy:B,C"]);
  const { w } = make(gw, api);
  const r = await w.pass();
  ok(JSON.stringify(gw.seen.posts[0]?.body) === '{"flagged":["B","C"]}' && r.results[0].outcome === "flagged", "a proxy's parsed output is posted as { flagged }");
  ok(r.results[1].outcome === "skipped" && /accepted/.test(r.results[1].reason) && api.calls.length === 1, "a check that no longer waits is skipped without a call");
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "j-dry1" }, { id: "j-dry2", raw: RAW.compact }] });
  const api = await fakeApi([]);
  const { w, logs } = make(gw, api, { dryRun: true, apiKey: null });
  const r = await w.pass();
  ok(r.dryRun && r.results.every((x) => x.outcome === "dry-run" && /claude-haiku-5-5 with 12 frame/.test(x.reason)), "--dry-run reads each check and says what would be sent");
  ok(api.calls.length === 0 && gw.seen.posts.length === 0, "--dry-run makes no model call and no POST");
  ok(noSecrets(logs), "no secret in the logs");
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "j-manual" }], listing: false });
  const api = await fakeApi(["ok:"]);
  const r0 = await make(gw, api).w.pass();
  ok(r0.error && /checks\/blind/.test(r0.error) && !r0.results.length, "no listing on the gateway yet (stream 6): the pass says so");
  const r = await make(gw, api, { jobs: ["j-manual"] }).w.pass();
  ok(r.results[0]?.outcome === "answered" && gw.seen.lists === 0, "--job runs a named check without the listing");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- a refused post never starves the queue (review must-fix)
{
  // one bad gateway deploy, limit 2: the answer for j1 is refused (400), the one for j2 not taken five times (503)
  const t = Date.now();
  const jobs = ["j1", "j2", "j3", "j4"].map((id, i) => ({ id, since: new Date(t - (40 - i) * 60_000).toISOString() }));
  const answers = { j1: [400], j2: [503, 503, 503, 503, 503] };
  const gw = await fakeGateway({ jobs, postFor: (id, body) => ("unavailable" in body ? 200 : answers[id]?.shift() ?? 200) });
  const api = await fakeApi(["ok:B", "ok:C", "ok:", "ok:"]);
  const { w, logs } = make(gw, api, { limit: 2 });
  const passes = [];
  for (let i = 0; i < 7; i++) passes.push(await w.pass());
  const bodies = (id) => gw.seen.posts.filter((p) => p.id === id).map((p) => JSON.stringify(p.body));
  const res = (k, id) => passes[k].results.find((x) => x.jobId === id);
  ok(api.calls.length === 4, `four checks, four calls: a refused or kept post is never a second call (${api.calls.length})`);
  ok(bodies("j1").length === 2 && /"answer"/.test(bodies("j1")[0]) && bodies("j1")[1] === '{"unavailable":true}' && res(0, "j1")?.outcome === "unavailable" && /refused/.test(res(0, "j1")?.reason), `a refused answer (400) is replaced by { unavailable: true } at once (${res(0, "j1")?.outcome})`);
  ok(res(1, "j3")?.outcome === "answered" && res(1, "j4")?.outcome === "answered" && res(1, "j2")?.outcome === "queued", "while j2's post is kept, the next pass still judges j3 and j4: a stuck head does not starve newer checks");
  ok(gw.seen.limits[0] === 2 && gw.seen.limits[1] === 3, `the listing reads past the checks the worker holds (limit ${gw.seen.limits.slice(0, 2)})`);
  ok(bodies("j2").length === 6 && bodies("j2").slice(0, 5).every((b) => /"answer"/.test(b)) && bodies("j2")[5] === '{"unavailable":true}' && res(4, "j2")?.outcome === "unavailable" && /5 tries/.test(res(4, "j2")?.reason), "an answer not taken after 5 tries (503) is replaced by { unavailable: true }");
  ok(!passes[5].results.length && !passes[6].results.length && gw.seen.posts.length === 2 + 6 + 2, "then nothing more: every check got its answer");
  ok(noSecrets(logs), "no secret in the logs");
  gw.server.close();
  api.close();
}
{
  // the gateway refuses even { unavailable: true }: kept and sent again after 10 min, never dropped
  let now = Date.now();
  let refuse = true;
  const gw = await fakeGateway({ jobs: [{ id: "k1", since: new Date(now - 3600_000).toISOString() }, { id: "k2", since: new Date(now - 600_000).toISOString() }], postFor: (id) => (id === "k1" && refuse ? 422 : 200) });
  const api = await fakeApi(["ok:B", "ok:"]);
  const { w } = make(gw, api, { limit: 1, now: () => now });
  const r1 = await w.pass();
  ok(r1.results[0].jobId === "k1" && r1.results[0].outcome === "queued" && /10 min/.test(r1.results[0].reason) && gw.seen.posts.map((p) => JSON.stringify(p.body)).join("|").endsWith('|{"unavailable":true}'), `a refused { unavailable } is kept with a 10 min backoff (${r1.results[0].outcome})`);
  now += 60_000;
  const r2 = await w.pass();
  ok(r2.results.length === 1 && r2.results[0].jobId === "k2" && r2.results[0].outcome === "answered" && r2.known === 1 && gw.seen.posts.length === 3, "within the backoff it is not sent; the next check is judged");
  now += 10 * 60_000;
  refuse = false;
  const r3 = await w.pass();
  ok(r3.results.length === 1 && r3.results[0].jobId === "k1" && r3.results[0].outcome === "unavailable" && api.calls.length === 2, "after the backoff it is sent again and taken (no second call)");
  gw.server.close();
  api.close();
}
{
  // a view that cannot be read: { unavailable } after three passes, at once near the deadline
  const gw = await fakeGateway({ jobs: [{ id: "v-old", since: new Date(Date.now() - 21 * 3600_000).toISOString() }, { id: "v1" }], viewFail: new Set(["v1", "v-old"]) });
  const api = await fakeApi([]);
  const { w } = make(gw, api);
  const rs = [await w.pass(), await w.pass(), await w.pass()];
  const of = (r, id) => r.results.find((x) => x.jobId === id)?.outcome;
  ok(of(rs[0], "v-old") === "unavailable" && rs[1].known === 0 && !rs[1].results.some((x) => x.jobId === "v-old"), "a check near the 24 h deadline whose view fails gets { unavailable } at once");
  ok(of(rs[0], "v1") === "error" && of(rs[1], "v1") === "error" && of(rs[2], "v1") === "unavailable" && /could not be read \(3 passes\)/.test(rs[2].results.find((x) => x.jobId === "v1").reason), "a view that fails three passes in a row gets { unavailable }");
  ok(api.calls.length === 0 && gw.seen.posts.every((p) => JSON.stringify(p.body) === '{"unavailable":true}') && gw.seen.posts.length === 2, "no call for either, one post each");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- the blind contract before paying (review should-fix)
{
  const bad = (f) => {
    const x = JSON.parse(JSON.stringify(request));
    f(x);
    return JSON.stringify(x, null, 2);
  };
  const gw = await fakeGateway({
    jobs: [
      { id: "c-findings", raw: bad((x) => (x.findings = [{ id: "f1", code: "D1.black-frames" }])) },
      { id: "c-opus", raw: bad((x) => (x.model = "claude-opus-5-5")) },
      { id: "c-tokens", raw: bad((x) => (x.max_tokens = 4096)) },
      { id: "c-code", raw: bad((x) => (x.messages[0].content.at(-1).text = `Н8.fallback-glyph\n${x.messages[0].content.at(-1).text}`)) },
      { id: "c-ok" },
    ],
  });
  const api = await fakeApi(["ok:"]);
  const { w } = make(gw, api);
  const r = await w.pass();
  const by = Object.fromEntries(r.results.map((x) => [x.jobId, x]));
  ok(api.calls.length === 1 && by["c-ok"].outcome === "answered", `only the request that keeps the contract is sent (${api.calls.length} call)`);
  ok(["c-findings", "c-opus", "c-tokens", "c-code"].every((id) => by[id]?.outcome === "unavailable" && /blind contract, no call/.test(by[id].reason)) && gw.seen.posts.filter((p) => p.id !== "c-ok").every((p) => JSON.stringify(p.body) === '{"unavailable":true}'), "a request with findings, an Opus model, a large max_tokens or a code id gets { unavailable: true } without a call");
  ok(/findings/.test(by["c-findings"].reason) && /not a Haiku model/.test(by["c-opus"].reason) && /cap of 2048/.test(by["c-tokens"].reason) && /names a defect code/.test(by["c-code"].reason), "each says why");
  ok(W.blindWorkerRequestProblems(request).length === 0 && W.blindWorkerRequestProblems({ ...request, model: "claude-sonnet-5" }).length === 1, "blindWorkerRequestProblems: the step-1 request passes, another model does not");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- redirects, a reply too large, a revoked judge token, --job of unknown age
{
  const hits = [];
  const elsewhere = await listen(async (req, res) => {
    hits.push({ headers: req.headers, body: await readBody(req) });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url.startsWith("/v1/checks") ? { jobs: [{ jobId: "x", since: 1 }] } : reply(["B"])));
  });
  const redirector = await listen((req, res) => {
    res.writeHead(307, { location: `${url(elsewhere)}${req.url}` });
    res.end();
  });
  const gw = await fakeGateway({ jobs: [{ id: "r1" }] });
  const { w, logs } = make(gw, { url: url(redirector) });
  const r = await w.pass();
  ok(hits.length === 0 && r.results[0]?.outcome === "unavailable", `a 307 from the API is not followed: the key and the frames never reach another host (${hits.length} hit, ${r.results[0]?.outcome})`);
  const r2 = await make({ url: url(redirector) }, { url: url(elsewhere) }).w.pass();
  ok(hits.length === 0 && /listing/.test(r2.error || ""), "a redirect from the gateway is not followed either: the judge token stays");
  ok(noSecrets(logs), "no secret in the logs");
  for (const s of [elsewhere, redirector, gw.server]) s.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "big" }] });
  const api = await fakeApi(["big"]);
  const r = await make(gw, api, { maxReplyBytes: 4096 }).w.pass();
  ok(r.results[0].outcome === "unavailable" && /over 4096 bytes/.test(r.results[0].reason), `a reply over maxReplyBytes is not read further: { unavailable } (${r.results[0].reason})`);
  gw.server.close();
  api.close();
}
{
  let revoked = true;
  const gw = await fakeGateway({ jobs: [{ id: "t1" }], postFor: () => (revoked ? 401 : 200) });
  const api = await fakeApi(["ok:B"]);
  const { w, logs } = make(gw, api);
  const rs = [];
  for (let i = 0; i < 7; i++) rs.push(await w.pass());
  revoked = false;
  const last = await w.pass();
  ok(rs.every((r) => r.results.length === 1 && r.results[0].outcome === "auth") && logs.some((l) => /judge:blind-worker/.test(l)), "a revoked judge token (401 on the post): kept, logged, not counted as a try");
  ok(last.results[0]?.outcome === "answered" && api.calls.length === 1 && gw.seen.posts.length === 8 && gw.seen.posts.every((p) => /"answer"/.test(JSON.stringify(p.body))), "once the token works the answer goes through as it was (never replaced, no second call)");
  gw.server.close();
  api.close();
}
{
  const gw = await fakeGateway({ jobs: [{ id: "n1" }, { id: "n2" }, { id: "n3", viewSince: Date.now() - 600_000 }] });
  const api = await fakeApi([429]);
  const r = await make(gw, api, { jobs: ["n1", "n2", "n3"] }).w.pass();
  const by = Object.fromEntries(r.results.map((x) => [x.jobId, x]));
  ok(api.calls.length === 1 && by.n1.outcome === "unavailable" && by.n2.outcome === "unavailable" && /unknown time/.test(by.n2.reason) && by.n3.outcome === "skipped", "--job while the API is backed off: a check of unknown age gets { unavailable } (it may be near 24 h); one whose view says it is fresh waits");
  gw.server.close();
  api.close();
}

// ---------------------------------------------------------------- the process
const script = path.join(root, "scripts", "craft", "blind-worker.mjs");
const cleanEnv = () => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^ANTHROPIC_|^GARGONA_(JUDGE_TOKEN|GATEWAY_URL)$/.test(k)) delete e[k];
  return e;
};
const runCli = (args, env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: root, env: { ...cleanEnv(), ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (b) => (out += b));
    child.stderr.on("data", (b) => (err += b));
    const t = setTimeout(() => child.kill(), 30_000);
    child.on("close", (code) => (clearTimeout(t), resolve({ code, out, err })));
  });
{
  const gw = await fakeGateway({ jobs: [{ id: "j-cli" }] });
  const api = await fakeApi(["leak"]);
  const env = { GARGONA_JUDGE_TOKEN: TOKEN, ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: api.url };
  const r = await runCli(["--once", "--gateway", gw.url], env);
  let line = null;
  try {
    line = JSON.parse(r.out.trim().split("\n").pop());
  } catch {}
  ok(r.code === 0 && line?.results?.[0]?.outcome === "unavailable" && gw.seen.posts.length === 1 && JSON.stringify(gw.seen.posts[0].body) === '{"unavailable":true}', `the process: an API error posts { unavailable } once (exit ${r.code})`);
  ok(noSecrets([r.out, r.err]) && /redacted/.test(r.out + r.err), "the process: an error that echoes the key and the token is logged redacted (no key in the captured output)");
  const dry = await fakeGateway({ jobs: [{ id: "j-cli-dry" }] });
  const d = await runCli(["--once", "--dry-run", "--gateway", dry.url], { GARGONA_JUDGE_TOKEN: TOKEN, ANTHROPIC_BASE_URL: api.url });
  ok(d.code === 0 && dry.seen.posts.length === 0 && api.calls.length === 1 && /"dry-run"/.test(d.out), "the process: --dry-run makes no POST and no call, and needs no key");
  const k = await runCli(["--once", "--api-key", "sk-ant-should-not-echo-123456", "--gateway", gw.url], env);
  ok(k.code === 2 && !(k.out + k.err).includes("sk-ant-should-not-echo-123456"), "the process: a secret on the command line is refused (exit 2) and not echoed");
  const n = await runCli(["--once", "--gateway", gw.url], { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: api.url });
  ok(n.code === 2 && /GARGONA_JUDGE_TOKEN/.test(n.err) && noSecrets([n.out, n.err]), "the process: no judge token → exit 2");
  const nolist = await fakeGateway({ jobs: [], listing: false });
  const l = await runCli(["--once", "--gateway", nolist.url], env);
  ok(l.code === 3, `the process: --once with no listing → exit 3 (${l.code})`);
  for (const s of [gw.server, dry.server, nolist.server]) s.close();
  api.close();
}

console.log(failures ? `\n${failures} failure(s)` : "\nall blind worker checks passed");
process.exit(failures ? 1 : 0);
