/**
 * supportV8 Voice Interaction Service
 * Manages voice phone configurations, live telephony sessions,
 * real-time function calling, and remote-to-local agent matching.
 * References GrowthV8 Vapi & Twilio provisioning architecture.
 */

import { signVoiceContextToken } from "./context-token";
import { deriveAllowedVoiceTools, SUPPORT_VOICE_CAPABILITIES, verificationMeets } from "./capability-manifest";
import type {
  VoicePhoneConfig,
  VoiceSession,
  VoiceVerificationLevel,
  VoiceProvisioningRequest,
  VoiceProvisioningResult,
  VoicePermissionScope,
} from "./types";
import { db } from "../db/mock-data";
import { globalActionGateway } from "../runtime/action-gateway-client";
import { kv8RetrievalEngine } from "../rag/retrieval";
import { tenantSlugFromId } from "../auth/request-tenant";

export class VoiceService {
  // Both start empty: configs are saved by a workspace, sessions by real calls.
  private phoneConfigs: VoicePhoneConfig[] = [];
  private sessions: VoiceSession[] = [];

  public getPhoneConfigs(tenantId: string): VoicePhoneConfig[] {
    return this.phoneConfigs.filter((p) => p.tenantId === tenantId);
  }

  public getSessions(tenantId: string): VoiceSession[] {
    return this.sessions
      .filter((session) => session.tenantId === tenantId)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }

  public getPhoneConfigById(configId: string): VoicePhoneConfig | undefined {
    return this.phoneConfigs.find((p) => p.id === configId);
  }

  /**
   * Provision a voice bot connection via Vapi or Twilio API,
   * matching remote agent to the local AI Employee.
   */
  public async provisionVoiceAgent(request: VoiceProvisioningRequest): Promise<VoiceProvisioningResult> {
    const {
      tenantId,
      employeeId,
      provider,
      phoneNumber,
      phoneMode = "vapi_managed",
      voiceId = "jennifer-neural-v2",
      systemPrompt,
      firstMessage,
      minVerificationLevel = "phone_match",
      permissionScopes = [
        "support.problem.status",
        "support.ticket.lookup",
        "support.ticket.create",
        "knowledge.rag.search",
      ],
    } = request;

    // 1. The employee's name as the caller read it from Registry; Support keeps no local roster.
    const localEmployee = request.employeeName ? { name: request.employeeName } : null;
    const employeeName = localEmployee?.name || "AI Employee";

    // Unique even when two configs are saved in the same millisecond.
    const configId = `phone_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
    const effectivePrompt =
      systemPrompt ||
      `You are ${localEmployee?.name || "a support assistant"}. Handle customer inquiries using the workspace knowledge base and the tools you are granted.`;
    const effectiveFirstMessage =
      firstMessage ||
      `Hello! Thank you for calling. I am ${localEmployee?.name?.split("—")[0]?.trim() || "your AI Assistant"}. How can I assist you today?`;

    const newConfig: VoicePhoneConfig = {
      id: configId,
      tenantId,
      phoneNumber,
      provider,
      serviceMode: "customer",
      agentName: `${localEmployee?.name?.split("—")[0]?.trim() || "AI"} Voice Agent`,
      employeeId,
      employeeName,
      // No provider API is called here, so there is no remote agent yet.
      remoteAgentId: "",
      voiceId,
      systemPrompt: effectivePrompt,
      firstMessage: effectiveFirstMessage,
      minVerificationLevel,
      permissionScopes,
      webhookUrl: "https://api.supportv8.io/api/voice/webhook",
      syncStatus: "pending",
      isActive: true,
    };

    // Replace this workspace's existing config for the same phone number
    this.phoneConfigs = this.phoneConfigs.filter((p) => !(p.tenantId === tenantId && p.phoneNumber === phoneNumber));
    this.phoneConfigs.unshift(newConfig);

    return {
      success: true,
      message: `Voice agent configuration saved for ${employeeName}. It is pending: no ${provider.toUpperCase()} connection is configured to provision it.`,
      config: newConfig,
      matchedLocalEmployee: {
        id: employeeId,
        name: employeeName,
        role: "Support AI",
      },
    };
  }

  /**
   * Re-sync remote provider configuration with local AI employee state
   */
  public async syncVoiceAgent(configId: string): Promise<{ success: boolean; message: string; config?: VoicePhoneConfig }> {
    const config = this.getPhoneConfigById(configId);
    if (!config) {
      return { success: false, message: `Voice config '${configId}' not found.` };
    }

    // No provider connection exists to sync against, so the status is left unchanged.
    return {
      success: false,
      message: `Cannot sync: no ${config.provider.toUpperCase()} connection is configured for this workspace.`,
      config,
    };
  }

  /**
   * Update granted permission scopes on provisioned voice bot
   */
  public updatePermissions(configId: string, scopes: VoicePermissionScope[]): { success: boolean; config?: VoicePhoneConfig } {
    const config = this.getPhoneConfigById(configId);
    if (!config) return { success: false };

    config.permissionScopes = scopes;
    return { success: true, config };
  }

  /**
   * Update full voice agent configuration
   */
  public updateVoiceAgent(
    configId: string,
    updates: Partial<VoicePhoneConfig>
  ): { success: boolean; message: string; config?: VoicePhoneConfig } {
    const config = this.getPhoneConfigById(configId);
    if (!config) {
      return { success: false, message: `Voice config '${configId}' not found.` };
    }

    if (updates.employeeId && updates.employeeId !== config.employeeId) {
      config.employeeId = updates.employeeId;
      config.employeeName = updates.employeeName || config.employeeName;
    }

    if (updates.phoneNumber !== undefined) config.phoneNumber = updates.phoneNumber;
    if (updates.provider !== undefined) config.provider = updates.provider;
    if (updates.serviceMode !== undefined) config.serviceMode = updates.serviceMode;
    if (updates.agentName !== undefined) config.agentName = updates.agentName;
    if (updates.voiceId !== undefined) config.voiceId = updates.voiceId;
    if (updates.systemPrompt !== undefined) config.systemPrompt = updates.systemPrompt;
    if (updates.firstMessage !== undefined) config.firstMessage = updates.firstMessage;
    if (updates.minVerificationLevel !== undefined) config.minVerificationLevel = updates.minVerificationLevel;
    if (updates.permissionScopes !== undefined) config.permissionScopes = updates.permissionScopes;
    if (updates.isActive !== undefined) config.isActive = updates.isActive;

    return {
      success: true,
      message: `Voice Agent '${config.agentName}' (${config.phoneNumber}) updated successfully.`,
      config,
    };
  }

  /**
   * Delete / un-provision a voice agent
   */
  public deleteVoiceAgent(configId: string): { success: boolean; message: string } {
    const initialLen = this.phoneConfigs.length;
    this.phoneConfigs = this.phoneConfigs.filter((p) => p.id !== configId);
    if (this.phoneConfigs.length === initialLen) {
      return { success: false, message: `Voice config '${configId}' not found.` };
    }

    return {
      success: true,
      message: `Voice Agent '${configId}' deleted.`,
    };
  }

  public async startSession(params: {
    tenantId: string;
    provider: "vapi" | "retell" | "twilio" | "bland";
    callerNumber: string;
    callerName?: string;
    verificationLevel?: VoiceVerificationLevel;
    customerTier?: "standard" | "pro" | "enterprise";
  }): Promise<{ session: VoiceSession; contextToken: string; allowedTools: string[] }> {
    const {
      tenantId,
      provider,
      callerNumber,
      callerName = "Caller " + callerNumber.slice(-4),
      verificationLevel = "phone_match",
      customerTier = "standard",
    } = params;

    const allowedTools = deriveAllowedVoiceTools(verificationLevel).map((t) => t.name);
    const sessionId = `vcall_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    const session: VoiceSession = {
      id: sessionId,
      tenantId,
      provider,
      providerCallRef: `call_${provider}_${Date.now()}`,
      callerNumber,
      callerName,
      customerTier,
      verificationLevel,
      status: "in_progress",
      startedAt: new Date().toISOString(),
      sentiment: "neutral",
      transcript: [
        {
          role: "assistant",
          text: `Hello ${callerName}, thank you for calling. How can I assist you today?`,
          timestamp: new Date().toISOString(),
        },
      ],
      toolsInvoked: [],
    };

    const token = signVoiceContextToken({
      sessionId,
      tenantId,
      callerNumber,
      verificationLevel,
      allowedCapabilities: allowedTools,
      expiresAt: Date.now() + 3600 * 1000,
    });

    this.sessions.unshift(session);
    return { session, contextToken: token, allowedTools };
  }

  public async executeVoiceTool(params: {
    sessionId: string;
    toolName: string;
    input: Record<string, unknown>;
  }): Promise<{ success: boolean; data: Record<string, unknown>; latencyMs: number }> {
    const start = Date.now();
    const { sessionId, toolName, input } = params;
    const cap = SUPPORT_VOICE_CAPABILITIES[toolName];
    if (!cap) throw new Error(`Unknown voice tool '${toolName}'`);

    // Every tool reads one workspace's data, so a call without a known session has nothing to read.
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session) throw new Error(`Voice session '${sessionId}' not found`);

    let success = true;
    let output: Record<string, unknown> = {};

    if (toolName === "support.problem.status") {
      const activeProblems = db.problems.filter((p) => p.tenantId === session.tenantId && p.status !== "resolved");
      output = {
        activeIncidentCount: activeProblems.length,
        incidents: activeProblems.map((p) => ({
          id: p.id,
          title: p.title,
          impact: p.impact,
          status: p.status,
        })),
      };
    } else if (toolName === "support.ticket.lookup") {
      const issues = db.getTenantData(tenantSlugFromId(session.tenantId)).issues.slice(0, 3);
      output = {
        foundCount: issues.length,
        tickets: issues.map((i) => ({ id: i.externalId, summary: i.summary, sentiment: i.sentiment })),
      };
    } else if (toolName === "knowledge.rag.search") {
      const results = await kv8RetrievalEngine.query(String(input.query || ""), {
        topK: 3,
        tenantId: session.tenantId,
      });
      output = {
        resultsCount: results.length,
        documents: results.map((r) => ({
          title: r.title,
          section: r.matchedSections[0]?.section ?? null,
          score: r.score,
        })),
      };
    } else {
      // Ticket creation, account unlock and refunds have no connected system to act on.
      success = false;
      output = {
        available: false,
        error: `Voice tool '${toolName}' is not connected for this workspace.`,
      };
    }

    const latencyMs = Date.now() - start;

    session.toolsInvoked.push({
      tool: toolName,
      input,
      output,
      latencyMs,
    });
    session.transcript.push({
      role: "system",
      text: `[Tool ${success ? "Executed" : "Unavailable"}: ${toolName} in ${latencyMs}ms]`,
      timestamp: new Date().toISOString(),
    });

    return { success, data: output, latencyMs };
  }
}

export const voiceService = new VoiceService();
