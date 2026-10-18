// The blind-judge contract (blind-contract/1, src/craft/core/blind-contract.ts) as fixture files: one of each
// body the parties exchange in a generation check's blind step, built with the code that makes them, so a
// change of the request (the prompt, the schema, the frames) shows up as a fixture diff.
//
//   strip.json        the host's BlindCheck (frames, findings, question): never sent to the judge
//   request.json      step 1's request.json: the Messages API body (6 tiny JPEG frames, C is black)
//   listing.json      GET /v1/checks/blind  → { jobs: [{ jobId, since }] }
//   view.json         GET /v1/jobs/:id/check → { status: "blind_pending", request, frames, question }
//   answer.json       POST /v1/jobs/:id/check/blind { answer }: the Messages API response as it came back
//   flagged.json      POST … { flagged: ["C"] }: a proxy that answered with the parsed defect_frames
//   unavailable.json  POST … { unavailable: true }: the call failed (sent once; keep-out, no refund)
//
//   node test/fixtures/craft/blind/make.mjs     rewrites them beside this script (deterministic)
//
// test/craft-blind.mjs validates every file with blindContractProblems and checks they equal what
// buildBlindFixtures() makes from the current code. Synthetic: no model was called for answer.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// 16×9 baseline JPEGs (FFmpeg, -q:v 31, bitexact): a black frame and a grey one
const BLACK = "/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAg+Pkk+SVVVVVVVVWRdZGhoaGRkZGRoaGhwcHCDg4NwcHBoaHBwfHyDg4+Tj4eHg4eTk5ubm7q6srLZ2eD/////xABLAAEBAAAAAAAAAAAAAAAAAAAACAEBAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAAkAEAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AJ/AB//Z";
const GRAY = "/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAg+Pkk+SVVVVVVVVWRdZGhoaGRkZGRoaGhwcHCDg4NwcHBoaHBwfHyDg4+Tj4eHg4eTk5ubm7q6srLZ2eD/////xABKAAEAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgACQAQAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AAA//2Q==";

const json = (x) => JSON.stringify(x, null, 1) + "\n";

/** name → file text, from the built craft core `c` (test/fixtures/craft/build.mjs loadCraft). */
export function buildBlindFixtures(c) {
  const strip = {
    frames: [
      { label: "A", t: 2.4 },
      { label: "B", t: 0.2 },
      { label: "C", t: 1.5 },
      { label: "D", t: 2.9 },
      { label: "E", t: 1.0 },
      { label: "F", t: 1.9 },
    ],
    findings: [{ id: "f-fixture-1", labels: ["C"] }],
    question: c.BLIND_QUESTION,
  };
  const images = strip.frames.map((f) => ({ label: f.label, width: 16, height: 9, data: f.label === "C" ? BLACK : GRAY }));
  const request = c.buildBlindRequest(strip, images);
  const since = Date.parse("2026-11-24T10:00:00Z");
  const answer = {
    id: "msg_fixture_blind_1",
    type: "message",
    role: "assistant",
    model: request.model,
    content: [{ type: "text", text: JSON.stringify({ defect_frames: ["C"], note: "Кадр C чёрный, без изображения." }) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 412, output_tokens: 24, cache_creation_input_tokens: 0, cache_read_input_tokens: 1180 },
  };
  return {
    "strip.json": json(strip),
    "request.json": json(request),
    "listing.json": json({ jobs: [{ jobId: "job-fixture-1", since }, { jobId: "job-fixture-2", since: since + 60_000 }] }),
    "view.json": json({ status: "blind_pending", request, frames: strip.frames, question: strip.question }),
    "answer.json": json({ answer }),
    "flagged.json": json({ flagged: ["C"] }),
    "unavailable.json": json({ unavailable: true }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { loadCraft } = await import("../build.mjs");
  for (const [name, text] of Object.entries(buildBlindFixtures(loadCraft("core/index.js")))) fs.writeFileSync(path.join(here, name), text);
  console.log(`written to ${here}`);
}
