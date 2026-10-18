/**
 * Check of a delivered generation (plan 18 E1.3; note 17 §8.1): the file against what was ordered
 * (D4), an empty frame from a provider filter (D5), black and frozen frames and flashes (D1–D3) with
 * the origin "generated", as gargona.gen-check/1. No network: FFmpeg on a local file.
 *
 * Only the gateway's server-side worker turns a verdict into money: it re-hosts the output (E6.2),
 * runs this check on its own copy and sends decideGeneration(...).refund to POST /v1/jobs/:id/defect
 * (roles judge / admin). In the app the check is a hint for the creator and Claude, never a refund.
 *
 *   const check = await checkGeneration(file, { kind: "video", durationSec: 5, width: 1280, height: 720 }, { jobId, attempt: 1 });
 *   const next = decideGeneration(check, { warned: lint.warned, blind, refund: policy, freeRegenerationsLeft });
 *
 * A broken delivery (D4.broken-file, the gateway's broken_file) is only what the file itself is to
 * blame for: FFprobe ran on an existing, non-empty, readable regular file and found no usable stream,
 * or FFprobe read it and the decoder failed on its data. A missing file, a folder, an empty or locked
 * file, a tool that is missing, killed or too slow are the environment's: checkGeneration throws the
 * MediaError (kind missing | not-file | empty | access | tool | timeout | too-large) and there is no
 * verdict — the gateway then settles the job unmeasured, as its own probe does.
 */
import { ReportBuilder } from "../core/review.js";
import { genCheckFromReport, specProblems, type GenCheck, type GenSpec } from "../core/generation.js";
import { reviewMedia } from "./review.js";
import { isFileFault, type Tools } from "./media.js";

export interface GenerationCheckOptions extends Tools {
  jobId?: string | null;
  /** 1 for the first generation, 2 for the automatic regeneration (decideGeneration's nextAttempt). */
  attempt?: number;
  id?: string;
  createdAt?: string;
}

export async function checkGeneration(file: string, spec: GenSpec, o: GenerationCheckOptions = {}): Promise<GenCheck> {
  const bad = specProblems(spec);
  if (bad.length) throw new TypeError(`checkGeneration: ${bad.join("; ")}`);
  let report;
  try {
    report = await reviewMedia(file, { ...o, origin: "generated", spec, strict: true });
  } catch (e) {
    if (o.signal?.aborted || !isFileFault(e)) throw e;
    // FFprobe ran on the file and found nothing usable in it: a broken delivery (technical, refunded by the gateway)
    const b = new ReportBuilder({ kind: "generation", path: file, duration: spec.durationSec ?? null }, "generated", { id: o.id, createdAt: o.createdAt });
    const why = String((e as Error)?.message || e).split("\n")[0].slice(0, 200);
    b.add("D4.broken-file", [{ time: null, measured: `файл не читается: ${why}`, confidence: 0.99 }]);
    report = b.finish();
  }
  return genCheckFromReport(report, spec, { jobId: o.jobId ?? null, attempt: o.attempt ?? 1, file });
}
