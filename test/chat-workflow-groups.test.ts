import { describe, it, expect } from "vitest";
import {
  ChatWorkflowService,
  DEFAULT_CHAT_WORKFLOWS,
  DEFAULT_MEMBER_GROUPS,
  DEFAULT_AI_GUARDRAILS,
} from "../src/lib/services/chat-workflow-service";

describe("Omnichannel Chat Workflow & Group RBAC Engine", () => {
  it("should provide default workflow configurations for all 3 streams", () => {
    const workflows = ChatWorkflowService.getWorkflows();
    expect(workflows.contractors).toBeDefined();
    expect(workflows.enquiries).toBeDefined();
    expect(workflows.customers).toBeDefined();

    expect(workflows.contractors.title).toContain("Contractors");
    expect(workflows.enquiries.title).toContain("Enquiries");
    expect(workflows.customers.title).toContain("Customers");

    expect(workflows.contractors.intakeFields.length).toBeGreaterThan(3);
    expect(workflows.customers.intakeFields.length).toBeGreaterThan(3);
  });

  it("ships intake placeholders and default groups without invented people or companies", () => {
    const placeholders = Object.values(DEFAULT_CHAT_WORKFLOWS)
      .flatMap((workflow) => workflow.intakeFields)
      .map((field) => field.placeholder ?? "");
    for (const text of placeholders) {
      expect(text).not.toMatch(/Apex|Acme|Marcus|Elena|Rostova|Vance|John Smith|meridian/i);
    }
    for (const group of DEFAULT_MEMBER_GROUPS) expect(group.memberEmails).toEqual([]);
    expect(DEFAULT_AI_GUARDRAILS.enabledStreams).toEqual(["contractors", "enquiries", "customers"]);
  });

  it("holds no chat sessions and simulates no replies", () => {
    for (const name of ["startSession", "sendMessage", "listSessions", "getSession", "replyFromOperator"]) {
      expect(name in ChatWorkflowService).toBe(false);
    }
  });

  it("should manage RBAC groups and permissions", () => {
    const initialGroups = ChatWorkflowService.listGroups();
    expect(initialGroups.length).toBeGreaterThanOrEqual(4);

    const newGroup = ChatWorkflowService.createGroup({
      name: "VIP Enterprise CX",
      streamType: "customers",
      description: "Handles Fortune 500 VIP support requests",
      color: "#9B51E0",
      permissions: ["tickets.view", "tickets.reply", "orderv8.refund"],
      memberEmails: ["vip.lead@servicev8.com"],
      isSystem: false,
    });

    expect(newGroup.id).toBeDefined();
    expect(newGroup.name).toBe("VIP Enterprise CX");

    const updated = ChatWorkflowService.updateGroup(newGroup.id, {
      description: "Updated VIP description",
    });
    expect(updated.description).toBe("Updated VIP description");

    const deleted = ChatWorkflowService.deleteGroup(newGroup.id);
    expect(deleted).toBe(true);
  });

  it("cannot fabricate online staff through the legacy service", () => {
    expect(ChatWorkflowService.listStaffPresence()).toEqual([]);
    expect(() => ChatWorkflowService.toggleStaffOnline("alex.cx@servicev8.com", true)).toThrow("authenticated presence");
    expect(ChatWorkflowService.listStaffPresence()).toEqual([]);
  });
});
