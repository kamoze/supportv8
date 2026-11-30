/**
 * supportV8 VoC Driver Analytics & AI Shift Handoff Digest Service
 * Derives sentiment distribution and the shift briefing from a workspace's own tickets.
 * No driver clusters or article rankings exist until real analysis produces them.
 */

import { db } from "../db/mock-data";
import { slaEngine } from "./sla-engine-service";
import { customerHealth } from "./customer-health-service";
import { staleWorkSweeper } from "./stale-work-sweeper";
import type {
  CsatDistribution,
  ShiftHandoffDigest,
  TopDelightKbArticle,
  VocDriverCluster,
} from "../types/cx-types";

const starsFor = (sentimentScore: number | undefined): 1 | 2 | 3 | 4 | 5 => {
  const s = sentimentScore ?? 0;
  return s >= 0.6 ? 5 : s >= 0.2 ? 4 : s >= -0.2 ? 3 : s >= -0.6 ? 2 : 1;
};

export class VocDigestService {
  public getVocOverview(tenantSlug: string): {
    overallCsat: number;
    customerEffortScore: number;
    netPromoterScore: number;
    topDiscontentDriver: string;
    topDelightDriver: string;
    csatDistribution: CsatDistribution[];
    topDelightArticles: TopDelightKbArticle[];
    clusters: VocDriverCluster[];
  } {
    const issues = db.getTenantData(tenantSlug).issues;
    if (issues.length === 0) {
      return {
        overallCsat: 0,
        customerEffortScore: 0,
        netPromoterScore: 0,
        topDiscontentDriver: "",
        topDelightDriver: "",
        csatDistribution: [],
        topDelightArticles: [],
        clusters: [],
      };
    }

    // Map each ticket's sentiment score to a 1-5 star rating
    const starCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const iss of issues) starCounts[starsFor(iss.sentimentScore)]++;

    const totalRated = issues.length;
    const csatDistribution: CsatDistribution[] = ([5, 4, 3, 2, 1] as const).map((score) => ({
      score,
      count: starCounts[score],
      percentage: Math.round((starCounts[score] / totalRated) * 100),
    }));

    const avgStars = issues.reduce((sum, iss) => sum + starsFor(iss.sentimentScore), 0) / totalRated;
    const promoterPct = (starCounts[5] / totalRated) * 100;
    const detractorPct = ((starCounts[1] + starCounts[2]) / totalRated) * 100;

    return {
      overallCsat: Number((((starCounts[5] + starCounts[4]) / totalRated) * 100).toFixed(1)),
      customerEffortScore: Number(avgStars.toFixed(1)),
      netPromoterScore: Math.round(promoterPct - detractorPct),
      topDiscontentDriver: "",
      topDelightDriver: "",
      csatDistribution,
      topDelightArticles: [],
      clusters: [],
    };
  }

  public generateShiftDigest(tenantSlug: string): ShiftHandoffDigest {
    const sla = slaEngine.getSlaOverview(tenantSlug);
    const health = customerHealth.getHealthRadar(tenantSlug);
    const metrics = db.getOverviewMetrics(tenantSlug);
    const tenantData = db.getTenantData(tenantSlug);
    const totalIssues = tenantData.issues.length;
    const resolvedIssues = tenantData.issues.filter((i) => i.status === "resolved" || i.sourceStatus === "closed");
    const autonomousResolved = resolvedIssues.filter((i) => i.tags && i.tags.includes("autonomous_resolved"));
    const activeProblems = tenantData.problems.filter((p) => p.status !== "resolved");

    let summaryText: string;
    if (totalIssues === 0) {
      summaryText = `No customer conversations have been recorded for **${tenantData.tenant.name}** yet. This briefing will populate after the first interaction.`;
    } else {
      summaryText = `supportV8 tracked **${totalIssues} customer tickets** for **${tenantData.tenant.name}**: ${resolvedIssues.length} resolved, ${autonomousResolved.length} of them autonomously (${metrics.varrRate}% VARR). **${activeProblems.length} active problems** are open. **${sla.atRiskCount} tickets** are at risk of breaching their SLA.`;
    }

    // Open tickets grouped by category, most frequent first.
    const byCategory = new Map<string, number>();
    for (const iss of tenantData.issues) {
      if (iss.status === "resolved" || iss.sourceStatus === "closed") continue;
      byCategory.set(iss.category, (byCategory.get(iss.category) || 0) + 1);
    }
    const topOvernightPainPoints = [...byCategory.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([topic, count], idx) => ({ rank: idx + 1, topic, count, sentiment: "" }));

    return {
      id: `digest_${Date.now().toString().slice(-4)}`,
      shiftName: "Morning Standup & CX Operations Briefing",
      generatedAt: new Date().toISOString(),
      executiveSummary: summaryText,
      keyMetrics: {
        varrRate: metrics.varrRate,
        totalTicketsResolved: resolvedIssues.length,
        // No time tracking exists, so saved hours are not estimated.
        hoursSaved: 0,
        openCriticalProblems: activeProblems.length,
        atRiskSlaTickets: sla.atRiskCount,
        vipWaitingCount: health.activeVipChurnAlerts.length,
      },
      ongoingProblems: activeProblems.map((p) => ({
        id: p.id,
        title: p.title,
        eta: "",
        impact: p.impact,
      })),
      vipAtRiskAccounts: health.accounts
        .filter((a) => a.riskLevel !== "healthy")
        .map((a) => ({
          accountName: a.accountName,
          arr: a.arrExposure,
          reason: a.primaryFrustrationDriver || "",
        })),
      topOvernightPainPoints,
      staleTicketsSwept: staleWorkSweeper.getCandidates(tenantSlug).filter((c) => c.status === "executed").length,
      recommendedFocusAreas: [],
    };
  }
}

export const vocDigest = new VocDigestService();
