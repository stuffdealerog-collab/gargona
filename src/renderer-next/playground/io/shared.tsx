// Shared bits for the intro / onboarding / coach-tour playground routes: query params, mock data
// adapters and the mock Home shell the intro lands on.
import type { ClaudeStatus, MemberCardData, OnboardingHead } from "../../onboarding";
import { MOCK, mockLicence } from "../mock";

export function hashParams(): URLSearchParams {
  const h = location.hash.replace(/^#/, "");
  const i = h.indexOf("?");
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** heads.get (mock) → the onboarding's head shape. */
export function mockHeads(): OnboardingHead[] {
  return MOCK.heads.map((h) => ({
    id: h.id,
    label: h.label,
    kind: h.kind,
    source: h.source,
    status: h.status,
    working: h.working,
    blurb: h.blurb,
    cost: h.cost,
  }));
}

/** Claude status from ?claude=found|missing|signin and ?desktop=connected|available|missing. */
export function mockClaude(q = hashParams()): ClaudeStatus {
  const code = (q.get("claude") ?? "found") as ClaudeStatus["code"]["state"];
  const desktop = (q.get("desktop") ?? "available") as ClaudeStatus["desktop"]["state"];
  return {
    code: { state: code, version: code === "missing" ? null : "2.1.4", path: code === "missing" ? null : "C:/Users/islam/.local/bin/claude.exe" },
    desktop: { state: desktop },
  };
}

export function mockMember(q = hashParams()): MemberCardData {
  const lic = mockLicence(q.get("card") === "pro" ? "pro" : "trial");
  const trial = lic.plan === "trial";
  return {
    name: q.get("name") ?? MOCK.user.name,
    no: lic.memberNo,
    since: lic.memberSince,
    plan: trial ? { kind: "trial", daysLeft: 7, share: 1 } : { kind: "pro", daysLeft: lic.daysLeft, share: lic.share, until: lic.until ?? undefined },
  };
}
