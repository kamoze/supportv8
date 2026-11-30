import { describe, it, expect } from "vitest";
import { db } from "@/lib/db/mock-data";
import { slaEngine } from "@/lib/services/sla-engine-service";
import { customerHealth } from "@/lib/services/customer-health-service";
import { qaSynthesizer } from "@/lib/services/qa-scorecard-service";
import { vocDigest } from "@/lib/services/voc-digest-service";
import { queueLoadBalancer } from "@/lib/services/queue-load-balancer-service";
import type { AccountHealthProfile, QaScorecard } from "@/lib/types/cx-types";
import { makeIssue } from "./fixtures/issue-factory";

const minutesAgo = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60000).toISOString();

describe("CX Manager Cockpit: every pillar reports only a workspace's own records", () => {
  describe("1. SLA Engine", () => {
    const tenant = "cx-sla-workspace";
    const now = new Date("2026-11-30T12:00:00.000Z");

    it("is empty for a workspace with no tickets", () => {
      expect(slaEngine.getSlaOverview("cx-sla-empty")).toEqual({
        attainmentRate: 0,
        totalTracked: 0,
        healthyCount: 0,
        atRiskCount: 0,
        breachedCount: 0,
        tickets: [],
      });
    });

    it("measures elapsed time from each ticket's real creation time", () => {
      db.addIssue(makeIssue({ id: "SLA-1", customerTier: "enterprise", createdAt: minutesAgo(now, 2) }), tenant);
      db.addIssue(makeIssue({ id: "SLA-2", customerTier: "enterprise", createdAt: minutesAgo(now, 13) }), tenant);
      db.addIssue(makeIssue({ id: "SLA-3", customerTier: "enterprise", createdAt: minutesAgo(now, 40) }), tenant);

      const overview = slaEngine.getSlaOverview(tenant, now);
      const byId = Object.fromEntries(overview.tickets.map((t) => [t.ticketId, t]));

      expect(overview.totalTracked).toBe(3);
      expect(byId["SLA-1"]).toMatchObject({ elapsedMinutes: 2, remainingMinutes: 13, riskLevel: "healthy" });
      expect(byId["SLA-2"]).toMatchObject({ elapsedMinutes: 13, remainingMinutes: 2, riskLevel: "at_risk" });
      expect(byId["SLA-3"]).toMatchObject({ elapsedMinutes: 40, remainingMinutes: -25, riskLevel: "breached" });
      expect(overview.attainmentRate).toBe(66.7);
    });

    it("escalates a ticket to the named assignee without changing its SLA clock", () => {
      const before = slaEngine.getSlaOverview(tenant, now).tickets.find((t) => t.ticketId === "SLA-2")!;
      const result = slaEngine.escalateAtRiskTicket(tenant, { ticketId: "SLA-2", assignee: "Dana Okafor" });

      expect(result.success).toBe(true);
      expect(result.ticket.assignedAgent).toBe("Dana Okafor");
      const after = slaEngine.getSlaOverview(tenant, now).tickets.find((t) => t.ticketId === "SLA-2")!;
      expect(after.remainingMinutes).toBe(before.remainingMinutes);
      expect(after.riskLevel).toBe("at_risk");
    });

    it("cannot escalate a ticket that belongs to another workspace", () => {
      expect(() => slaEngine.escalateAtRiskTicket("cx-sla-empty", { ticketId: "SLA-2", assignee: "Dana Okafor" })).toThrow(
        /not found/
      );
    });
  });

  describe("2. Customer Health", () => {
    const tenant = "cx-health-workspace";
    const profile: AccountHealthProfile = {
      accountId: "acc_test_1",
      accountName: "Test Account One",
      tier: "enterprise",
      healthScore: 40,
      riskLevel: "critical_at_risk",
      arrExposure: 1000,
      lifetimeTicketVolume: 5,
      openIssuesCount: 2,
      recentFrustratedCount48h: 2,
      sentimentTrajectory: "declining",
      avgSentimentScore: 0.2,
      csatAverage: 60,
      churnProbability: 0.7,
      assignedCsm: "Test CSM",
    };

    it("is empty for a workspace with no recorded accounts", () => {
      expect(customerHealth.getHealthRadar(tenant)).toEqual({
        avgHealthScore: 0,
        totalArrAtRisk: 0,
        criticalCount: 0,
        concerningCount: 0,
        healthyCount: 0,
        activeVipChurnAlerts: [],
        accounts: [],
      });
    });

    it("aggregates the accounts a workspace recorded and keeps them out of other workspaces", () => {
      customerHealth.recordProfile(tenant, profile);

      const radar = customerHealth.getHealthRadar(tenant);
      expect(radar.accounts).toHaveLength(1);
      expect(radar.totalArrAtRisk).toBe(1000);
      expect(radar.criticalCount).toBe(1);
      expect(radar.activeVipChurnAlerts[0]).toMatchObject({ accountId: "acc_test_1", frustratedInteractions48h: 2 });

      expect(customerHealth.getHealthRadar("cx-health-other").accounts).toEqual([]);
    });

    it("signs a VIP outreach handoff for the workspace's own account only", () => {
      const outreach = customerHealth.triggerVipOutreach(tenant, "acc_test_1");
      expect(outreach.success).toBe(true);
      expect(outreach.handoffPayload.accountName).toBe("Test Account One");
      expect(outreach.handoffToken).toContain(".");

      expect(() => customerHealth.triggerVipOutreach("cx-health-other", "acc_test_1")).toThrow(/not found/);
    });
  });

  describe("3. QA Scorecards", () => {
    const tenant = "cx-qa-workspace";
    const card = (id: string, type: "ai_employee" | "human_agent", overall: number, hallucination: boolean): QaScorecard => ({
      id,
      conversationId: `conv_${id}`,
      evaluatedEntity: { type, id: `entity_${id}`, name: `Entity ${id}` },
      overallScore: overall,
      technicalAccuracyScore: overall,
      toneEmpathyScore: overall,
      policyComplianceScore: overall,
      resolutionCompletenessScore: overall,
      hallucinationDetected: hallucination,
      complianceFlags: [],
      evaluatorNotes: "",
      timestamp: new Date().toISOString(),
    });

    it("is empty for a workspace with no evaluations", () => {
      expect(qaSynthesizer.getQaMetrics(tenant)).toEqual({
        overallQaAverage: 0,
        aiEmployeeAverage: 0,
        humanAgentAverage: 0,
        hallucinationRate: 0,
        fcrAverage: 0,
        scorecards: [],
      });
    });

    it("averages only the scorecards the workspace recorded", () => {
      qaSynthesizer.recordScorecard(tenant, card("a", "ai_employee", 80, true));
      qaSynthesizer.recordScorecard(tenant, card("b", "human_agent", 90, false));

      const qa = qaSynthesizer.getQaMetrics(tenant);
      expect(qa.scorecards).toHaveLength(2);
      expect(qa.overallQaAverage).toBe(85);
      expect(qa.aiEmployeeAverage).toBe(80);
      expect(qa.humanAgentAverage).toBe(90);
      expect(qa.hallucinationRate).toBe(50);

      expect(qaSynthesizer.getQaMetrics("cx-qa-other").scorecards).toEqual([]);
    });
  });

  describe("4. VoC", () => {
    const tenant = "cx-voc-workspace";

    it("is empty for a workspace with no tickets", () => {
      expect(vocDigest.getVocOverview(tenant)).toEqual({
        overallCsat: 0,
        customerEffortScore: 0,
        netPromoterScore: 0,
        topDiscontentDriver: "",
        topDelightDriver: "",
        csatDistribution: [],
        topDelightArticles: [],
        clusters: [],
      });
    });

    it("derives the distribution from the workspace's ticket sentiment and invents no clusters or articles", () => {
      db.addIssue(makeIssue({ id: "VOC-1", sentimentScore: 0.8 }), tenant);
      db.addIssue(makeIssue({ id: "VOC-2", sentimentScore: -0.8 }), tenant);

      const voc = vocDigest.getVocOverview(tenant);
      expect(voc.overallCsat).toBe(50);
      expect(voc.customerEffortScore).toBe(3);
      expect(voc.netPromoterScore).toBe(0);
      expect(voc.csatDistribution).toHaveLength(5);
      expect(voc.clusters).toEqual([]);
      expect(voc.topDelightArticles).toEqual([]);
    });
  });

  describe("5. Queue", () => {
    const tenant = "cx-queue-workspace";

    it("counts the workspace's open tickets and reports no channels or rules", () => {
      expect(queueLoadBalancer.getQueueMetrics(tenant)).toEqual({
        overallCapacityPercentage: 0,
        totalActiveConversations: 0,
        channels: [],
        rules: [],
      });

      db.addIssue(makeIssue({ id: "Q-1" }), tenant);
      db.addIssue(makeIssue({ id: "Q-2", status: "resolved" }), tenant);
      expect(queueLoadBalancer.getQueueMetrics(tenant).totalActiveConversations).toBe(1);
    });

    it("does not claim a rebalance when no channel capacity is configured", () => {
      const rebalance = queueLoadBalancer.rebalanceQueues(tenant);
      expect(rebalance.success).toBe(false);
      expect(rebalance.message).toMatch(/not available/);
    });
  });

  describe("6. Shift Digest", () => {
    it("says nothing has been recorded for an empty workspace", () => {
      const digest = vocDigest.generateShiftDigest("cx-digest-empty");
      expect(digest.executiveSummary).toContain("No customer conversations have been recorded");
      expect(digest.topOvernightPainPoints).toEqual([]);
      expect(digest.recommendedFocusAreas).toEqual([]);
      expect(digest.vipAtRiskAccounts).toEqual([]);
      expect(digest.staleTicketsSwept).toBe(0);
      expect(digest.keyMetrics).toEqual({
        varrRate: 0,
        totalTicketsResolved: 0,
        hoursSaved: 0,
        openCriticalProblems: 0,
        atRiskSlaTickets: 0,
        vipWaitingCount: 0,
      });
    });

    it("lists pain points counted from the workspace's own open tickets", () => {
      const tenant = "cx-digest-workspace";
      db.addIssue(makeIssue({ id: "D-1", category: "billing_invoice" }), tenant);
      db.addIssue(makeIssue({ id: "D-2", category: "billing_invoice" }), tenant);
      db.addIssue(makeIssue({ id: "D-3", category: "auth_sso" }), tenant);

      const digest = vocDigest.generateShiftDigest(tenant);
      expect(digest.executiveSummary).toContain("3 customer tickets");
      expect(digest.topOvernightPainPoints).toEqual([
        { rank: 1, topic: "billing_invoice", count: 2, sentiment: "" },
        { rank: 2, topic: "auth_sso", count: 1, sentiment: "" },
      ]);
    });
  });
});
