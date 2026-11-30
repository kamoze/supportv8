import { describe, it, expect } from "vitest";
import { knowledgeService } from "@/lib/services/knowledge-service";
import { db } from "@/lib/db/mock-data";

describe("supportV8 Knowledge Intelligence", () => {
  it("starts with no articles, gaps or proposals", () => {
    expect(knowledgeService.getArticles()).toEqual([]);
    expect(knowledgeService.getGaps()).toEqual([]);
    expect(knowledgeService.getProposals()).toEqual([]);
  });

  it("publishes a recorded proposal via Action Gateway and adds it as an article", async () => {
    db.proposals.push({
      id: "PROP-T1",
      title: "Resetting a hardware key",
      proposedContent: "Steps to reset a hardware key.",
      rationale: "Repeated questions about hardware key resets.",
      targetSource: "zendesk_guide",
      status: "pending_approval",
      createdAt: new Date().toISOString(),
    } as (typeof db.proposals)[number]);

    const res = await knowledgeService.publishProposal("tenant_knowledge_test", "PROP-T1", "user_test_admin");
    expect(res.success).toBe(true);
    expect(res.auditId).toBeDefined();

    const article = knowledgeService.getArticles().find((a) => a.title === "Resetting a hardware key");
    expect(article).toBeDefined();
    expect(article?.url).toBe("");
    expect(article?.usageCount).toBe(0);
    expect(article?.csatScore).toBe(0);
  });

  it("rejects a proposal that does not exist", async () => {
    await expect(
      knowledgeService.publishProposal("tenant_knowledge_test", "PROP-101", "user_test_admin")
    ).rejects.toThrow(/not found/);
  });
});
