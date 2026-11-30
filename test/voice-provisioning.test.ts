import { describe, it, expect } from "vitest";
import { voiceService } from "../src/lib/voice/voice-service";

const TENANT = "tenant_voice_provisioning";

describe("Voice agent configuration", () => {
  it("starts with no phone configs or sessions for any workspace", () => {
    expect(voiceService.getPhoneConfigs(TENANT)).toEqual([]);
    expect(voiceService.getSessions(TENANT)).toEqual([]);
    expect(voiceService.getPhoneConfigs("tenant_acme")).toEqual([]);
    expect(voiceService.getSessions("tenant_acme")).toEqual([]);
  });

  it("saves a Vapi config as pending and invents no remote agent id", async () => {
    const result = await voiceService.provisionVoiceAgent({
      tenantId: TENANT,
      employeeId: "emp_voice_specialist",
      provider: "vapi",
      phoneNumber: "+1 (800) 882-9900",
      phoneMode: "vapi_managed",
      voiceId: "sophia-neural-v2",
      systemPrompt: "You are a frontline conversational support specialist.",
      firstMessage: "Hi there! How can I help you today?",
      minVerificationLevel: "phone_match",
      permissionScopes: [
        "support.problem.status",
        "support.ticket.lookup",
        "support.ticket.create",
        "support.account.unlock_request",
        "knowledge.rag.search",
        "orderv8.refund",
      ],
    });

    expect(result.success).toBe(true);
    expect(result.remoteAgentId).toBeUndefined();
    expect(result.remotePhoneNumberId).toBeUndefined();
    expect(result.config?.remoteAgentId).toBe("");
    expect(result.config?.syncStatus).toBe("pending");
    expect(result.config?.lastCallAt).toBeUndefined();
    expect(result.config?.phoneNumber).toBe("+1 (800) 882-9900");
    expect(result.config?.provider).toBe("vapi");
    expect(result.config?.employeeId).toBe("emp_voice_specialist");
    expect(result.config?.permissionScopes).toHaveLength(6);
  });

  it("saves a Twilio config for the same workspace", async () => {
    const result = await voiceService.provisionVoiceAgent({
      tenantId: TENANT,
      employeeId: "emp_incident_analyst",
      provider: "twilio",
      phoneNumber: "+1 (888) 991-0022",
      phoneMode: "twilio_sip",
      voiceId: "maya-telephony-v2",
      minVerificationLevel: "otp_verified",
      permissionScopes: ["support.problem.status", "support.ticket.create", "comms.broadcast"],
    });

    expect(result.success).toBe(true);
    expect(result.config?.provider).toBe("twilio");
    expect(result.config?.systemPrompt).not.toMatch(/acme/i);
    expect(result.config?.firstMessage).not.toMatch(/acme/i);
    expect(voiceService.getPhoneConfigs(TENANT)).toHaveLength(2);
    expect(voiceService.getPhoneConfigs("tenant_other_workspace")).toEqual([]);
  });

  it("does not claim a provider sync when no provider is connected", async () => {
    const target = voiceService.getPhoneConfigs(TENANT)[0];

    const syncRes = await voiceService.syncVoiceAgent(target.id);
    expect(syncRes.success).toBe(false);
    expect(syncRes.message).toMatch(/Cannot sync/);
    expect(syncRes.config?.syncStatus).toBe("pending");
    expect(syncRes.config?.lastSyncedAt).toBeUndefined();
  });

  it("should update granted permission scopes on a voice config", () => {
    const target = voiceService.getPhoneConfigs(TENANT)[0];

    const updateRes = voiceService.updatePermissions(target.id, ["support.problem.status", "knowledge.rag.search"]);

    expect(updateRes.success).toBe(true);
    expect(updateRes.config?.permissionScopes).toEqual(["support.problem.status", "knowledge.rag.search"]);
  });

  it("runs read tools against the session's workspace and reports unconnected tools as unavailable", async () => {
    const startRes = await voiceService.startSession({
      tenantId: TENANT,
      provider: "vapi",
      callerNumber: "+1 (415) 890-1234",
      callerName: "Test Caller",
      verificationLevel: "authenticated",
    });

    expect(startRes.session.id).toBeDefined();
    expect(startRes.session.transcript[0].text).not.toMatch(/acme/i);
    expect(startRes.contextToken).toBeDefined();
    expect(startRes.allowedTools.length).toBeGreaterThan(0);

    const status = await voiceService.executeVoiceTool({
      sessionId: startRes.session.id,
      toolName: "support.problem.status",
      input: {},
    });
    expect(status.success).toBe(true);
    expect(status.data).toEqual({ activeIncidentCount: 0, incidents: [] });

    const lookup = await voiceService.executeVoiceTool({
      sessionId: startRes.session.id,
      toolName: "support.ticket.lookup",
      input: {},
    });
    expect(lookup.data).toEqual({ foundCount: 0, tickets: [] });

    for (const toolName of ["orderv8.refund", "support.ticket.create", "support.account.unlock_request"]) {
      const res = await voiceService.executeVoiceTool({
        sessionId: startRes.session.id,
        toolName,
        input: { amountUsd: 250.0 },
      });
      expect(res.success).toBe(false);
      expect(res.data.available).toBe(false);
      expect(res.data).not.toHaveProperty("refundIssued");
      expect(res.data).not.toHaveProperty("ticketId");
      expect(res.data).not.toHaveProperty("unlocked");
    }
  });

  it("refuses a tool call for a session that does not exist", async () => {
    await expect(
      voiceService.executeVoiceTool({ sessionId: "vcall_101", toolName: "support.problem.status", input: {} })
    ).rejects.toThrow(/not found/);
  });

  it("should update full voice agent configuration parameters", () => {
    const target = voiceService.getPhoneConfigs(TENANT)[0];

    const updateRes = voiceService.updateVoiceAgent(target.id, {
      agentName: "Senior Voice Director",
      phoneNumber: "+1 (800) 999-1122",
      serviceMode: "official",
      systemPrompt: "Updated conversational guardrails for enterprise VIP queue.",
      isActive: false,
    });

    expect(updateRes.success).toBe(true);
    expect(updateRes.config?.agentName).toBe("Senior Voice Director");
    expect(updateRes.config?.phoneNumber).toBe("+1 (800) 999-1122");
    expect(updateRes.config?.serviceMode).toBe("official");
    expect(updateRes.config?.systemPrompt).toContain("enterprise VIP queue");
    expect(updateRes.config?.isActive).toBe(false);
    expect(updateRes.config?.syncStatus).toBe("pending");
  });

  it("should delete a voice config", () => {
    const configsBefore = voiceService.getPhoneConfigs(TENANT);

    const deleteRes = voiceService.deleteVoiceAgent(configsBefore[0].id);
    expect(deleteRes.success).toBe(true);

    expect(voiceService.getPhoneConfigs(TENANT).length).toBe(configsBefore.length - 1);
  });
});
