import type { ChatStreamType, PriorityLevel } from "@/lib/types";

export type AutonomyTier = "auto_allowed" | "requires_supervisor_approval" | "prohibited";

/** A Support hire as Registry holds it. Nothing here is invented: no supervisor, quota, ceiling or voice profile. */
export interface WorkforceEmployeeIdentity {
  /** Registry installation id of the hire. */
  id: string;
  name: string;
  role: string;
  installationId: string;
  hireId?: string;
  portraitUrl: string;
}

export interface WorkforceActionRequest {
  actionId: string;
  tenantId: string;
  /** The active Registry hire acting (resolve it with WorkforceGovernance.resolveEmployee). */
  employee: WorkforceEmployeeIdentity;
  stream: ChatStreamType;
  operation: string;
  payload: Record<string, unknown>;
  estimatedCostUsd?: number;
  promptTokens?: number;
  completionTokens?: number;
  sessionId?: string;
  callerPhone?: string;
}

export interface WorkforceActionResult {
  actionId: string;
  success: boolean;
  status: "executed_autonomously" | "held_for_human_approval" | "blocked_by_governance";
  autonomyTier: AutonomyTier;
  output: Record<string, unknown>;
  workflowId?: string;
  knowledgeV8SummaryLogged: boolean;
  executionTimeMs: number;
  timestamp: string;
}

export interface WarmVoiceTransferPacket {
  callSid: string;
  callerNumber: string;
  customerName: string;
  sentimentScore: number;
  summaryWhisper: string;
  suggestedAction: string;
  sipHeaders: Record<string, string>;
}
