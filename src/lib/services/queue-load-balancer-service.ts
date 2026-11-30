/**
 * supportV8 Omnichannel Live Queue Load Balancer & Skill Routing Service
 * Reports queue load for a workspace from its own open tickets.
 * No channel capacity or skill routing rules exist until a workspace configures them.
 */

import { db } from "../db/mock-data";
import type { ChannelLoadMeter, SkillRoutingRule } from "../types/cx-types";

export interface QueueMetrics {
  overallCapacityPercentage: number;
  totalActiveConversations: number;
  channels: ChannelLoadMeter[];
  rules: SkillRoutingRule[];
}

export class QueueLoadBalancerService {
  public getQueueMetrics(tenantSlug: string): QueueMetrics {
    const open = db.getTenantData(tenantSlug).issues.filter((i) => i.status !== "resolved");
    return {
      overallCapacityPercentage: 0,
      totalActiveConversations: open.length,
      channels: [],
      rules: [],
    };
  }

  /** Rebalancing needs configured channel capacity, which no workspace has yet. */
  public rebalanceQueues(tenantSlug: string): { success: boolean; message: string; metrics: QueueMetrics } {
    return {
      success: false,
      message: "Queue rebalancing is not available: no channel capacity is configured for this workspace.",
      metrics: this.getQueueMetrics(tenantSlug),
    };
  }
}

export const queueLoadBalancer = new QueueLoadBalancerService();
