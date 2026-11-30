/**
 * supportV8 SLA Engine & Real-Time Breach Predictor
 * Computes time-to-breach for a workspace's open tickets from their real
 * creation time and the tier SLA targets.
 */

import { db } from "../db/mock-data";
import type { SlaPolicyRule, TicketSlaStatus } from "../types/cx-types";

export const SLA_TIER_RULES: Record<"enterprise" | "pro" | "standard", SlaPolicyRule> = {
  enterprise: {
    tier: "enterprise",
    firstResponseTimeMinutes: 15,
    nextResponseTimeMinutes: 30,
    resolutionTimeMinutes: 120,
  },
  pro: {
    tier: "pro",
    firstResponseTimeMinutes: 60,
    nextResponseTimeMinutes: 120,
    resolutionTimeMinutes: 480,
  },
  standard: {
    tier: "standard",
    firstResponseTimeMinutes: 240,
    nextResponseTimeMinutes: 480,
    resolutionTimeMinutes: 1440,
  },
};

interface Escalation {
  assignedAgent: string;
  assigneeType: "human" | "ai";
  escalationReason: string;
  priorityOverride: string;
}

export interface SlaOverview {
  attainmentRate: number;
  totalTracked: number;
  healthyCount: number;
  atRiskCount: number;
  breachedCount: number;
  tickets: TicketSlaStatus[];
}

export class SlaEngineService {
  // Escalations per workspace, keyed by ticket id.
  private escalations: Map<string, Map<string, Escalation>> = new Map();

  private escalationsFor(tenantSlug: string): Map<string, Escalation> {
    const key = tenantSlug.toLowerCase().trim();
    let map = this.escalations.get(key);
    if (!map) {
      map = new Map();
      this.escalations.set(key, map);
    }
    return map;
  }

  public getSlaOverview(tenantSlug: string, now: Date = new Date()): SlaOverview {
    const activeIssues = db.getTenantData(tenantSlug).issues.filter((i) => i.status !== "resolved");
    const escalations = this.escalationsFor(tenantSlug);

    const tickets: TicketSlaStatus[] = activeIssues.map((issue) => {
      const tier = (issue.customerTier || "standard") as "enterprise" | "pro" | "standard";
      const target = (SLA_TIER_RULES[tier] || SLA_TIER_RULES.standard).firstResponseTimeMinutes;

      // Elapsed time is measured from when the ticket was created.
      const created = new Date(issue.createdAt).getTime();
      const elapsed = Number.isFinite(created) ? Math.max(0, Math.floor((now.getTime() - created) / 60000)) : 0;
      const remaining = target - elapsed;

      let riskLevel: "healthy" | "at_risk" | "breached" = "healthy";
      if (remaining <= 0) {
        riskLevel = "breached";
      } else if (remaining <= Math.ceil(target * 0.25)) {
        riskLevel = "at_risk";
      }

      const escalation = escalations.get(issue.id);

      return {
        ticketId: issue.id,
        externalId: issue.externalId,
        customerName: issue.customerName,
        tier,
        channel: issue.source,
        status: (issue.status as TicketSlaStatus["status"]) || (issue.sourceStatus === "solved" ? "resolved" : "open"),
        assignedAgent: escalation?.assignedAgent || issue.assignedTo || "",
        targetResponseMinutes: target,
        elapsedMinutes: elapsed,
        remainingMinutes: remaining,
        riskLevel,
        predictedBreachMinutes: Math.max(0, remaining),
        suggestedAction: escalation
          ? `Priority escalated: ${escalation.escalationReason}`
          : issue.recommendedAction || "",
      };
    });

    const breachedCount = tickets.filter((t) => t.riskLevel === "breached").length;

    return {
      attainmentRate:
        tickets.length > 0 ? Number((((tickets.length - breachedCount) / tickets.length) * 100).toFixed(1)) : 0,
      totalTracked: tickets.length,
      healthyCount: tickets.filter((t) => t.riskLevel === "healthy").length,
      atRiskCount: tickets.filter((t) => t.riskLevel === "at_risk").length,
      breachedCount,
      tickets,
    };
  }

  /**
   * Escalate one of this workspace's open tickets to a named human or AI assignee.
   * The SLA clock is not changed: it keeps running from the ticket's creation time.
   */
  public escalateAtRiskTicket(
    tenantSlug: string,
    params: {
      ticketId: string;
      assignee: string;
      assigneeType?: "human" | "ai";
      escalationReason?: string;
      priority?: string;
    }
  ): { success: boolean; message: string; ticket: TicketSlaStatus } {
    const { ticketId, assignee, assigneeType = "human", escalationReason = "SLA at risk", priority = "urgent" } = params;

    const issue = db
      .getTenantData(tenantSlug)
      .issues.find((i) => i.id === ticketId || i.externalId === ticketId);
    if (!issue) throw new Error(`Ticket '${ticketId}' not found`);

    this.escalationsFor(tenantSlug).set(issue.id, {
      assignedAgent: assignee,
      assigneeType,
      escalationReason,
      priorityOverride: priority,
    });
    issue.priority = priority as typeof issue.priority;
    issue.assignedTo = assignee;

    const ticket = this.getSlaOverview(tenantSlug).tickets.find((t) => t.ticketId === issue.id);
    if (!ticket) throw new Error(`Ticket '${ticketId}' is no longer open`);

    return {
      success: true,
      message: `Escalated ${ticket.externalId} to ${assignee} (${assigneeType.toUpperCase()}) with ${priority.toUpperCase()} priority.`,
      ticket,
    };
  }
}

export const slaEngine = new SlaEngineService();
