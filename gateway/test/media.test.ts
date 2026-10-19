/**
 * Measurement of delivered media (E6.1 «замер длительности»): ffprobe's facts decide wrong_duration,
 * wrong_format and broken_file; a result the probe cannot reach settles unmeasured; the probe never
 * reaches non-public addresses or non-https URLs. A real ffprobe run on a generated clip when ffmpeg
 * is installed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createFfprobe, factsFromFfprobe, ipv6Bytes, isPublicAddress, ProbeError, type MediaFacts, type MediaProbe } from "../src/media/probe.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import { createClock, DAY, openTestDb, seqIds, testRegistry } from "./helpers.ts";

const probeErr = (code: string) => (e: unknown) => e instanceof ProbeError && e.code === code;

test("ffprobe JSON → facts: streams, duration, size; an audio cover image is not video; nothing usable is unreadable", () => {
  const video = factsFromFfprobe(
    {
      streams: [
        { codec_type: "video", width: 1280, height: 720, duration: "5.041667" },
        { codec_type: "audio", duration: "5.000000" },
      ],
      format: { duration: "5.041667", size: "1048576", format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
    },
    "video",
  );
  assert.deepEqual(video, { hasVideo: true, hasAudio: true, durationSec: 5.042, bytes: 1048576, formatName: "mov,mp4,m4a,3gp,3g2,mj2", width: 1280, height: 720 });
  const song = factsFromFfprobe({ streams: [{ codec_type: "audio", duration: "30.0" }, { codec_type: "video", disposition: { attached_pic: 1 }, width: 600, height: 600 }], format: { duration: "30.0" } }, "music");
  assert.equal(song.hasVideo, false, "the cover picture of an mp3 is not a video stream");
  assert.equal(song.durationSec, 30);
  assert.throws(() => factsFromFfprobe({ streams: [], format: {} }, "video"), probeErr("unreadable"));
  assert.throws(() => factsFromFfprobe({ streams: [{ codec_type: "video" }], format: { duration: "N/A" } }, "video"), probeErr("unreadable"), "a video without a length");
  assert.equal(factsFromFfprobe({ streams: [{ codec_type: "video", width: 1024, height: 1024 }], format: {} }, "image").width, 1024, "images have no length");
});

test("the probe reaches only public https addresses", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "104.18.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(ip), true, ip);
  const dns: Record<string, string[]> = { "cdn.example": ["104.18.0.1"], "metadata.example": ["169.254.169.254"], "mixed.example": ["104.18.0.1", "10.0.0.5"] };
  const probe = createFfprobe({ bin: "ffprobe-that-does-not-exist", resolve: async (h) => dns[h] ?? [] });
  await assert.rejects(probe.probe("http://cdn.example/a.mp4", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("file:///etc/passwd", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("https://127.0.0.1/a.mp4", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("https://[::1]/a.mp4", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("https://metadata.example/a.mp4", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("https://mixed.example/a.mp4", "video"), probeErr("refused"), "every address must be public");
  await assert.rejects(probe.probe("https://nowhere.example/a.mp4", "video"), probeErr("unavailable"));
  await assert.rejects(probe.probe("not a url", "video"), probeErr("refused"));
  await assert.rejects(probe.probe("https://cdn.example/a.mp4", "video"), probeErr("unavailable"), "no ffprobe installed → unmeasured, not a defect");
});

test("IPv4 inside IPv6 and special IPv6 blocks never pass: every spelling, through probe() and its URL parser", async () => {
  const blocked = [
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:10.0.0.1", "::FFFF:C0A8:0101", // IPv4-mapped
    "::127.0.0.1", "::a00:1", // IPv4-compatible
    "::ffff:0:7f00:1", // SIIT
    "64:ff9b::a00:1", "64:ff9b::127.0.0.1", "64:ff9b:1::8.8.8.8", // NAT64 (well-known with a private IPv4; local-use prefix)
    "2002:a00:1::", "2002:7f00:1::1", "2002:a9fe:a9fe::", // 6to4 of 10.0.0.1, 127.0.0.1, 169.254.169.254
    "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
    "fec0::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1", "100::1", "::", "::1", "0::0:1",
    "2001:db8::1", "2001:2::1", "2001:10::1", "2001:20::1", "3fff::1", "5f00::1", "4000::1", "fe80::1%eth0",
    "192.0.2.1", "198.51.100.7", "203.0.113.9", "192.0.0.8", "192.88.99.1", "255.255.255.255", "240.0.0.1",
  ];
  for (const ip of blocked) assert.equal(isPublicAddress(ip), false, ip);
  const open = ["2606:4700::1111", "2a00:1450:4001:80b::200e", "2001:4860:4860::8888", "::ffff:8.8.8.8", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::1", "192.0.1.1", "192.0.32.10", "1.1.1.1"];
  for (const ip of open) assert.equal(isPublicAddress(ip), true, ip);
  assert.deepEqual(ipv6Bytes("::ffff:127.0.0.1"), ipv6Bytes("::ffff:7f00:1"));
  assert.equal(ipv6Bytes("1.2.3.4"), null);

  // Through probe(): the URL parser rewrites the host to the hex form; refused before ffprobe would run
  // (a missing ffprobe would answer "unavailable" if the check let it through).
  const probe = createFfprobe({ bin: "ffprobe-that-does-not-exist", resolve: async () => ["10.0.0.1"] });
  for (const url of [
    "https://[::ffff:127.0.0.1]/a.mp4",
    "https://[::ffff:a9fe:a9fe]/latest",
    "https://[::ffff:169.254.169.254]/latest",
    "https://[64:ff9b::a00:1]/a.mp4",
    "https://[2002:a00:1::]/a.mp4",
    "https://[::127.0.0.1]/a.mp4",
    "https://[fec0::1]/a.mp4",
    "https://[2001:db8::1]/a.mp4",
    "https://[100::1]/a.mp4",
    "https://2130706433/a.mp4",
    "https://0x7f.1/a.mp4",
  ]) {
    await assert.rejects(probe.probe(url, "video"), probeErr("refused"), url);
  }
  await assert.rejects(probe.probe("https://[2606:4700::1111]/a.mp4", "video"), probeErr("unavailable"), "a public IPv6 literal reaches ffprobe (not installed here)");
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0 && spawnSync("ffprobe", ["-version"], { windowsHide: true }).status === 0;

test("real ffprobe on a generated 2 s clip: length and streams; a broken file is unreadable", { skip: hasFfmpeg ? false : "ffmpeg/ffprobe not on PATH" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-probe-"));
  try {
    const clip = path.join(dir, "clip.mp4");
    const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=16:duration=2", "-pix_fmt", "yuv420p", "-y", clip], { windowsHide: true });
    assert.equal(r.status, 0, String(r.stderr));
    const probe = createFfprobe({ bin: "ffprobe", allowFiles: true });
    const facts = await probe.probe(clip, "video");
    assert.ok(Math.abs((facts.durationSec ?? 0) - 2) < 0.1, `measured ${facts.durationSec}`);
    assert.deepEqual([facts.hasVideo, facts.hasAudio, facts.width, facts.height], [true, false, 320, 180]);
    const junk = path.join(dir, "junk.mp4");
    fs.writeFileSync(junk, "this is not a video");
    await assert.rejects(probe.probe(junk, "video"), probeErr("unreadable"));
    await assert.rejects(createFfprobe({ bin: "ffprobe" }).probe(clip, "video"), probeErr("refused"), "the gateway's probe never reads local files");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function fakeProbe(answer: (url: string) => MediaFacts | ProbeError): MediaProbe & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async probe(url) {
      calls.push(url);
      const a = answer(url);
      if (a instanceof ProbeError) throw a;
      return a;
    },
  };
}

async function harness(probe: MediaProbe) {
  const clock = createClock();
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id, { durationSec: null });
  const gw = await createGateway({ registry: testRegistry(), config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map(Object.entries(mocks)), now: clock.fn, ids: seqIds("m"), probe });
  await gw.ledger.grant({ userId: "u1", bucket: "bonus", amount: 500, expiresAt: clock.now + 90 * DAY, source: "beta" });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now };
  const run = async (k: string, model = "video.wan22.720p") => {
    const j = await gw.jobs.create({ userId: "u1", model, params: model.startsWith("image.") ? { prompt: "a fox" } : { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: k });
    return gw.jobs.refresh(j.id);
  };
  return { gw, mocks, run };
}

test("the job settles on what was measured: right length → charged with the measured facts; wrong length, no video stream, unreadable → refunded", async () => {
  let answer: MediaFacts | ProbeError = { durationSec: 5.04, hasVideo: true, hasAudio: false, width: 1280, height: 720, bytes: 900_000 };
  const probe = fakeProbe(() => answer);
  const { gw, run } = await harness(probe);
  const ok = await run("ok");
  assert.equal(ok.status, "succeeded");
  assert.equal(ok.output?.measured, "ffprobe");
  assert.equal(ok.output?.durationSec, 5.04);
  assert.equal(probe.calls.length, 1);

  answer = { durationSec: 2.5, hasVideo: true, hasAudio: false };
  const short = await run("short");
  assert.deepEqual([short.status, short.refundReason], ["failed", "wrong_duration"]);
  answer = { durationSec: 5, hasVideo: false, hasAudio: true };
  const audioOnly = await run("audio");
  assert.deepEqual([audioOnly.status, audioOnly.refundReason], ["failed", "wrong_format"]);
  answer = new ProbeError("unreadable", "moov atom not found");
  const broken = await run("broken");
  assert.deepEqual([broken.status, broken.refundReason], ["failed", "broken_file"]);
  answer = new ProbeError("unavailable", "timed out");
  const unmeasured = await run("unmeasured");
  assert.equal(unmeasured.status, "succeeded", "a probe that cannot reach the file does not fail the job");
  assert.equal(unmeasured.output?.measured, undefined);
  answer = new ProbeError("refused", "non-public address");
  assert.equal((await run("refused")).status, "succeeded");

  // Images have no length: not probed.
  const calls = probe.calls.length;
  assert.equal((await run("img", "image.seedream50.lite")).status, "succeeded");
  assert.equal(probe.calls.length, calls);
  assert.equal((await gw.ledger.balance("u1")).available, 500 - 8 - 8 - 8 - 7);
  assert.deepEqual((await gw.ledger.audit()).problems, []);
});

test("an output that already carries a measurement (mock, or a future re-host) is not probed again", async () => {
  const probe = fakeProbe(() => ({ durationSec: 1, hasVideo: true, hasAudio: false }));
  const { mocks, run } = await harness(probe);
  mocks.runpod.queue.push({ durationSec: 5 });
  assert.equal((await run("k")).status, "succeeded");
  assert.equal(probe.calls.length, 0);
});
