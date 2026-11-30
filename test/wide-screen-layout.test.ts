import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");
const view = (name: string) => source(`src/components/views/${name}`);

describe("pages use a wide screen (1440 to 2560 px)", () => {
  it("card pages add columns past 1536px instead of stretching three cards", () => {
    for (const file of ["MarketplaceWorkforceView.tsx", "MarketplaceConnectorsView.tsx", "StudioMarketplaceHubView.tsx", "dashboard/WorkforceDirectoryView.tsx", "dashboard/VoiceOperationsView.tsx", "KnowledgeSuiteView.tsx"]) {
      expect(view(file), file).toMatch(/2xl:grid-cols-\[repeat\(auto-fill,minmax\(3[02]0px,1fr\)\)\]/);
    }
  });

  it("no page sits in a centred, width-capped column", () => {
    expect(view("MarketplacePlansView.tsx")).not.toMatch(/max-w-6xl\s+mx-auto/);
    expect(view("PortalComposerView.tsx")).not.toContain("max-w-[1480px]");
  });

  it("the audit table and the knowledge graph grow with the screen height", () => {
    const audit = view("GovernanceAuditLogsView.tsx");
    expect(audit).toContain("max-h-[max(560px,calc(100dvh-420px))]");
    expect(audit).toContain("useState(50)");
    expect(view("KnowledgeGraphCanvas.tsx")).toContain("h-[max(540px,calc(100dvh-340px))]");
  });

  it("problems use two columns on wide screens", () => {
    expect(view("dashboard/ProblemsView.tsx")).toContain("2xl:grid 2xl:grid-cols-2");
  });

  it("an open ticket sits beside the list from 1600px, and stays a drawer below that", () => {
    const issues = view("dashboard/IssuesExplorerView.tsx");
    expect(issues).toContain('className="space-y-6 support-issues" data-detail-open={selectedIssue ? "" : undefined}');
    expect(issues).toContain("support-issue-backdrop fixed inset-0 z-40");
    expect(issues).toContain("support-issue-detail fixed inset-y-0 right-0 z-50 w-full max-w-[390px]");
    // Choosing another ticket from the list leaves edit mode, as closing the drawer does.
    expect(issues.match(/setSelectedIssue\(issue\); setIsExplorerEditMode\(false\);/g)).toHaveLength(2);
    const css = source("src/app/support-family-bridge.css");
    const split = css.slice(css.indexOf("@media (min-width: 1600px)"));
    expect(split).toMatch(/\.support-issues\[data-detail-open\] \{\s*display: grid; grid-template-columns: minmax\(0, 1fr\) clamp\(480px, 34vw, 760px\);/);
    expect(split).toMatch(/> \.support-issue-backdrop \{ display: none; \}/);
    expect(split).toMatch(/> \.support-issue-detail \{[\s\S]*?position: sticky;/);
  });
});
