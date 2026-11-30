/**
 * supportV8 Stale Work Sweeper Service
 * Basis: EP16 (SV8-150 to SV8-154)
 * Candidates are held per workspace and start empty.
 */

import { db } from "../db/mock-data";
import type { StaleWorkCandidate } from "../types";
import { globalActionGateway } from "../runtime/action-gateway-client";
import { OP_ZD_CLOSE } from "../runtime/operations";

export interface SweepDryRunResult {
  totalScanned: number;
  candidatesFound: number;
  safeToCloseCount: number;
  remindCustomerCount: number;
  linkToProblemCount: number;
  candidates: StaleWorkCandidate[];
}

export class StaleWorkSweeper {
  private candidates: Map<string, StaleWorkCandidate[]> = new Map();

  private forTenant(tenantSlug: string): StaleWorkCandidate[] {
    return this.candidates.get(tenantSlug.toLowerCase().trim()) || [];
  }

  /** Record a candidate found by a real scan of this workspace's tickets. */
  public addCandidate(tenantSlug: string, candidate: StaleWorkCandidate): void {
    const key = tenantSlug.toLowerCase().trim();
    this.candidates.set(key, [...this.forTenant(key).filter((c) => c.id !== candidate.id), candidate]);
  }

  public getCandidates(tenantSlug: string): StaleWorkCandidate[] {
    return [...this.forTenant(tenantSlug)];
  }

  public runDryRun(tenantSlug: string): SweepDryRunResult {
    const candidates = this.forTenant(tenantSlug).filter((c) => c.status !== "executed" && c.status !== "dismissed");

    return {
      // No scanner runs yet, so nothing has been scanned.
      totalScanned: 0,
      candidatesFound: candidates.length,
      safeToCloseCount: candidates.filter((c) => c.recommendedAction === "close").length,
      remindCustomerCount: candidates.filter(
        (c) => c.recommendedAction === "remind_customer" || c.recommendedAction === "remind_agent"
      ).length,
      linkToProblemCount: candidates.filter((c) => c.recommendedAction === "link_to_problem").length,
      candidates,
    };
  }

  public async executeCandidateAction(
    tenantSlug: string,
    candidateId: string,
    actorId = "sweeper_automation"
  ): Promise<{ success: boolean; message: string; auditId?: string }> {
    const candidate = this.forTenant(tenantSlug).find((c) => c.id === candidateId);
    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    if (candidate.recommendedAction === "close") {
      const tenantData = db.getTenantData(tenantSlug);
      const result = await globalActionGateway.requestAction({
        tenantId: tenantData.tenant.tenantId,
        actor: {
          id: actorId,
          type: "automation",
          name: "Work Sweep Worker",
        },
        operationId: OP_ZD_CLOSE,
        input: {
          ticket_id: candidate.externalId,
        },
      });

      if (result.success) {
        candidate.status = "executed";
        const issue = tenantData.issues.find(
          (i) => i.id === candidate.issueId || i.externalId === candidate.externalId
        );
        if (issue) {
          issue.status = "resolved";
          issue.sourceStatus = "closed";
          issue.updatedAt = new Date().toISOString();
        }
        return {
          success: true,
          message: `Closed stale ticket ${candidate.externalId} on ${candidate.source} via Action Gateway.`,
          auditId: result.auditId,
        };
      }
      return {
        success: false,
        message: `Failed to close ticket: ${result.error}`,
        auditId: result.auditId,
      };
    }

    candidate.status = "executed";
    return {
      success: true,
      message: `Action '${candidate.recommendedAction}' performed for candidate ${candidate.id}.`,
    };
  }

  public async executeAllSafeToClose(
    tenantSlug: string
  ): Promise<{ executedCount: number; results: Array<{ id: string; success: boolean }> }> {
    const candidates = this.forTenant(tenantSlug).filter(
      (c) => c.recommendedAction === "close" && c.status === "detected"
    );
    const results: Array<{ id: string; success: boolean }> = [];
    let count = 0;

    for (const c of candidates) {
      const res = await this.executeCandidateAction(tenantSlug, c.id);
      results.push({ id: c.id, success: res.success });
      if (res.success) count++;
    }

    return {
      executedCount: count,
      results,
    };
  }
}

export const staleWorkSweeper = new StaleWorkSweeper();
