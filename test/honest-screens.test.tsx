import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkforceApprovalsView } from "@/components/views/WorkforceApprovalsView";
import { WorkforceWorkflowsView } from "@/components/views/WorkforceWorkflowsView";
import { reportCsv } from "@/components/views/GovernanceReportsView";

const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");

describe("screens say only what is true", () => {
  it("Workflows shows an empty state, with no sample pipelines and no run that does nothing", () => {
    const html = renderToStaticMarkup(<WorkforceWorkflowsView />);
    expect(html).toContain('data-testid="workflows-empty"');
    expect(html).toContain("No workflows yet");
    expect(html).not.toMatch(/<button/);
    const text = source("src/components/views/WorkforceWorkflowsView.tsx");
    for (const gone of ["STARTER_WORKFLOWS", "setTimeout", "executed without error", "Temporal Orchestrated"]) expect(text).not.toContain(gone);
  });

  it("Approvals shows an empty state, with no sample requests and no decision that is not saved", () => {
    const html = renderToStaticMarkup(<WorkforceApprovalsView />);
    expect(html).toContain('data-testid="approvals-empty"');
    expect(html).toContain("No approvals waiting");
    expect(html).not.toMatch(/<button/);
    const text = source("src/components/views/WorkforceApprovalsView.tsx");
    for (const gone of ["INITIAL_APPROVALS", "Audit Log Synced", "within configured policy thresholds", "handleDecision"]) expect(text).not.toContain(gone);
  });

  it("Audit makes no integrity claim it cannot back and says what an export holds", () => {
    const text = source("src/components/views/GovernanceAuditLogsView.tsx");
    for (const gone of ["Verify Hash Chain", "Zero tampering", "Append-Only Integrity", "Zero RLS", "Chain Verified", "SEC-04", "Full audit log exported"]) expect(text).not.toContain(gone);
    expect(text).toContain("audit entries as ${format} (current filter)");
  });

  it("Logs downloads a real file of the report's own figures and carries no static validation badge", () => {
    const text = source("src/components/views/GovernanceReportsView.tsx");
    expect(text).not.toContain("CHAIN-VALIDATED");
    expect(text).not.toContain("REP-LATEST");
    expect(text).toContain("URL.createObjectURL");
    expect(source("src/app/page.tsx")).not.toContain("Downloaded compliance audit CSV package");
    const csv = reportCsv({ id: "REP-1", period: 'Q1 "pilot"', totalInteractions: 12, nested: { skip: true } } as never);
    expect(csv).toBe('"id","period","totalInteractions"\n"REP-1","Q1 ""pilot""","12"\n');
  });

  it("the ticket detail shows a dash, not an invented reference or risk score", () => {
    const text = source("src/components/views/dashboard/IssuesExplorerView.tsx");
    expect(text).not.toContain("CUST-9921");
    expect(text).not.toContain('"0.18"');
  });

  it("stale work needs a signed-in session, takes the workspace from it, and the Studio list reads the response it gets", () => {
    const route = source("src/app/api/stale-work/route.ts");
    expect(route.match(/resolveRequestTenant\(req, \{ requireAuthentication: true \}\)/g)).toHaveLength(2);
    expect(route).not.toContain('searchParams.get("tenant")');
    expect(route).not.toContain('"x-tenant-slug"');
    expect(route).not.toContain('"acme"');
    expect(source("src/components/views/AutonomousStudioView.tsx")).toContain("setStaleCandidates(res.data.candidates)");
  });

  it("a ticket with no recommendation says so instead of claiming an assessment", () => {
    const text = source("src/components/views/dashboard/IssuesExplorerView.tsx");
    expect(text).not.toContain("Autonomous assessment completed");
    expect(text).not.toContain("Ready for dispatch");
    expect(text).toContain("No recommendation yet.");
  });
});
