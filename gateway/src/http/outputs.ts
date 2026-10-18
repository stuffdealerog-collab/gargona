/**
 * Delivered files served from the gateway's own origin (the owner-local gateway, stream 5's contract):
 * GET /v1/jobs/:id/output/:n streams the n-th file of a succeeded job, and job views carry that URL
 * instead of the provider's. The production gateway does not set an output server: its clients get the
 * provider's (signed, short-lived) URL as before.
 */
import type { Job } from "../jobs/service.ts";

export interface OutputFile {
  body: ReadableStream<Uint8Array> | Uint8Array;
  mime: string;
  bytes?: number;
}

export interface OutputServer {
  /** The n-th file of a succeeded job (n = 0 is the job's `output`); null → 404. */
  open(job: Job, n: number): Promise<OutputFile | null>;
}

/** The file exists but cannot be read now (ComfyUI down, the provider's URL gone): 502 output_unavailable. */
export class OutputUnavailable extends Error {}

/** Where a job's n-th output is served on this gateway. */
export function ownOutputPath(jobId: string, n = 0): string {
  return `/v1/jobs/${encodeURIComponent(jobId)}/output/${n}`;
}
