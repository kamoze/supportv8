import { describe, it, expect } from "vitest";
import { staleWorkSweeper } from "@/lib/services/stale-work-sweeper";
import type { StaleWorkCandidate } from "@/lib/types";

const tenant = "sweeper-workspace";
const candidate = (id: string, recommendedAction: StaleWorkCandidate["recommendedAction"]) =>
  ({
    id,
    issueId: `ISS-${id}`,
    externalId: `ZD-${id}`,
    source: "zendesk",
    recommendedAction,
    status: "detected",
  }) as StaleWorkCandidate;

describe("supportV8 Stale Work Sweeper", () => {
  it("reports an empty dry run for a workspace with no candidates", () => {
    expect(staleWorkSweeper.getCandidates(tenant)).toEqual([]);
    expect(staleWorkSweeper.runDryRun(tenant)).toEqual({
      totalScanned: 0,
      candidatesFound: 0,
      safeToCloseCount: 0,
      remindCustomerCount: 0,
      linkToProblemCount: 0,
      candidates: [],
    });
  });

  it("categorises the candidates a workspace recorded and keeps them out of other workspaces", () => {
    staleWorkSweeper.addCandidate(tenant, candidate("SW-A", "close"));
    staleWorkSweeper.addCandidate(tenant, candidate("SW-B", "remind_customer"));

    const dryRun = staleWorkSweeper.runDryRun(tenant);
    expect(dryRun.candidatesFound).toBe(2);
    expect(dryRun.safeToCloseCount).toBe(1);
    expect(dryRun.remindCustomerCount).toBe(1);

    expect(staleWorkSweeper.getCandidates("sweeper-other")).toEqual([]);
  });

  it("executes single candidate closure via Action Gateway", async () => {
    const res = await staleWorkSweeper.executeCandidateAction(tenant, "SW-A");
    expect(res.success).toBe(true);
    expect(res.auditId).toBeDefined();
  });

  it("refuses to act on another workspace's candidate", async () => {
    await expect(staleWorkSweeper.executeCandidateAction("sweeper-other", "SW-B")).rejects.toThrow(/not found/);
  });
});
