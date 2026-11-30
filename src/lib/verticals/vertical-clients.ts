/**
 * supportV8 Vertical & Service Apps API Clients
 * Describes the ServiceV8 apps supportV8 can address:
 * OrderV8, CareV8, PropV8, GrowthV8, Dominion and WorkerV8.
 * No client for these apps is connected yet, so status is reported as unknown
 * and a dispatch reports that it did not run.
 */

export type VerticalTarget = "orderv8" | "carev8" | "propv8" | "growthv8" | "dominion" | "workerv8";

export interface VerticalHealthStatus {
  vertical: VerticalTarget;
  name: string;
  endpointUrl: string;
  /** "unknown" until a real health probe exists. */
  status: "healthy" | "degraded" | "offline" | "unknown";
  /** Null when no probe has measured it. */
  latencyMs: number | null;
  supportedOperations: string[];
  /** Null when the app has never been pinged. */
  lastPingAt: string | null;
}

export interface VerticalDispatchResult<T = unknown> {
  vertical: VerticalTarget;
  operation: string;
  success: boolean;
  data: T | null;
  /** Set when the operation did not run. */
  error?: string;
  /** Null when no request was sent. */
  latencyMs: number | null;
  timestamp: string;
  creditsRemaining?: number;
}

const VERTICALS: Array<{ vertical: VerticalTarget; name: string; envUrl: string; supportedOperations: string[] }> = [
  {
    vertical: "orderv8",
    name: "OrderV8 — Order & Commerce System",
    envUrl: "ORDERV8_URL",
    supportedOperations: ["order.lookup", "order.cancel", "order.refund", "invoice.lookup", "subscription.status"],
  },
  {
    vertical: "carev8",
    name: "CareV8 — Healthcare & Patient Operations",
    envUrl: "CAREV8_URL",
    supportedOperations: ["patient.lookup", "appointment.list", "appointment.reschedule", "care.dispatch"],
  },
  {
    vertical: "propv8",
    name: "PropV8 — Real Estate & Property Management",
    envUrl: "PROPV8_URL",
    supportedOperations: ["lease.lookup", "maintenance.create", "maintenance.status", "unit.inspection"],
  },
  {
    vertical: "growthv8",
    name: "GrowthV8 — CRM & Revenue Automation",
    envUrl: "GROWTHV8_URL",
    supportedOperations: ["lead.lookup", "lead.sync", "retention.campaign.trigger", "lifecycle.stage.update"],
  },
  {
    vertical: "dominion",
    name: "Dominion — Autonomous AIOps & SRE Telemetry",
    envUrl: "DOMINION_URL",
    supportedOperations: ["incident.lookup", "circuit_breaker.status", "service.health", "pool.drain"],
  },
  {
    vertical: "workerv8",
    name: "WorkerV8 — Field Workforce & Dispatch",
    envUrl: "WORKERV8_URL",
    supportedOperations: ["dispatch.lookup", "technician.eta", "workorder.create", "workorder.complete"],
  },
];

export class VerticalClientsService {
  /**
   * The capability matrix for all verticals. Health is not probed, so status,
   * latency and last ping are reported as unknown.
   */
  public async getVerticalsStatus(): Promise<VerticalHealthStatus[]> {
    return VERTICALS.map((v) => ({
      vertical: v.vertical,
      name: v.name,
      endpointUrl: process.env[v.envUrl] || `http://${v.vertical}.servicev8.internal:3000`,
      status: "unknown",
      latencyMs: null,
      supportedOperations: v.supportedOperations,
      lastPingAt: null,
    }));
  }

  /**
   * Dispatch an API operation to a target vertical.
   * No vertical client is connected, so nothing is sent, no result is made up
   * and no credits are deducted.
   */
  public async dispatch<T = Record<string, unknown>>(params: {
    vertical: VerticalTarget;
    operation: string;
    payload: Record<string, unknown>;
    tenantSlug?: string;
    accountId?: string;
    creditsCost?: number;
  }): Promise<VerticalDispatchResult<T>> {
    const { vertical, operation } = params;
    return {
      vertical,
      operation,
      success: false,
      data: null,
      error: `${vertical} is not connected: operation '${operation}' was not sent.`,
      latencyMs: null,
      timestamp: new Date().toISOString(),
    };
  }
}

export const verticalClients = new VerticalClientsService();
