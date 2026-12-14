import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OverviewAnalyticsView } from "@/components/views/dashboard/OverviewAnalyticsView";
import { ProblemsView } from "@/components/views/dashboard/ProblemsView";
import { VoiceOperationsView } from "@/components/views/dashboard/VoiceOperationsView";

const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const emptyOverview = {
  csat: 0,
  csatChange: 0,
  issueVolume: 0,
  issueVolumeChange: 0,
  activeProblems: 0,
  varrRate: 0,
  businessExposure: 0,
  needsAttention: [],
  aiDiscovered: [],
  recentActivity: [],
  aiWorkforce: [],
};

const overview = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    <OverviewAnalyticsView
      {...({
        customerHealthData: null,
        hasOperationalAnalytics: false,
        issues: [],
        notify: vi.fn(),
        overview: emptyOverview,
        problems: [],
        qaData: null,
        setActiveTab: vi.fn(),
        slaData: null,
        sources: [],
        voiceData: { phoneConfigs: [], sessions: [] },
        workforce: [],
        ...props,
      } as unknown as React.ComponentProps<typeof OverviewAnalyticsView>)}
    />
  );

const problem = (over: Record<string, unknown> = {}) => ({
  id: "PRB-1",
  tenantId: "t1",
  title: "Checkout errors",
  summary: "",
  suspectedCause: "Payment provider",
  status: "active",
  confidence: 0,
  impact: "high",
  affectedCustomerCount: 0,
  affectedEnterpriseCount: 0,
  linkedIssueIds: [],
  estimatedRevenueExposure: 0,
  owner: "",
  ...over,
});

const problemsView = (problems: unknown[], problemsStatus: "loading" | "ready" | "failed") =>
  renderToStaticMarkup(
    <ProblemsView
      {...({
        currentTenantSlug: "acme",
        fetchData: vi.fn(),
        issues: [],
        notify: vi.fn(),
        openBroadcastModal: vi.fn(),
        openWorkspaceTicket: vi.fn(),
        problems,
        problemsStatus,
        setActiveTab: vi.fn(),
        setIsEscalateModalOpen: vi.fn(),
        setSelectedTicketForEscalation: vi.fn(),
      } as unknown as React.ComponentProps<typeof ProblemsView>)}
    />
  );

const voiceView = (voiceData: unknown, selectedVoiceSession: unknown = null) =>
  renderToStaticMarkup(
    <VoiceOperationsView
      {...({
        fetchData: vi.fn(),
        handleDeductCredits: vi.fn(),
        handleDeleteVoiceAgent: vi.fn(),
        handleOpenEditVoiceAgent: vi.fn(),
        handleSyncVoiceBot: vi.fn(),
        notify: vi.fn(),
        selectedVoiceSession,
        setEditPermissionScopes: vi.fn(),
        setIsEditPermissionsModalOpen: vi.fn(),
        setIsVoiceProvisionModalOpen: vi.fn(),
        setSelectedConfigForPermissions: vi.fn(),
        setSelectedVoiceSession: vi.fn(),
        setSimVoiceLoading: vi.fn(),
        setSimVoiceName: vi.fn(),
        setSimVoiceNumber: vi.fn(),
        setSimVoiceProvider: vi.fn(),
        setSimVoiceTier: vi.fn(),
        setSimVoiceVerification: vi.fn(),
        simVoiceLoading: false,
        simVoiceName: "",
        simVoiceNumber: "",
        simVoiceProvider: "vapi",
        simVoiceTier: "standard",
        simVoiceVerification: "phone_match",
        voiceData,
        workforce: [],
      } as unknown as React.ComponentProps<typeof VoiceOperationsView>)}
    />
  );

describe("Overview shows only measured figures", () => {
  it("has no QA score for an employee, because nothing measures one", () => {
    const html = overview({
      workforce: [{ id: "emp_1", name: "Sophia", status: "active" }],
      issues: [{ id: "ISS-1", assignedTo: "Sophia", status: "resolved", confidence: 0.9 }],
    });
    expect(text(html)).toContain("1 resolved");
    expect(text(html)).toContain("No QA score yet");
    expect(html).not.toContain("QA Score");
    expect(html).toMatch(/1 resolved<\/div><div data-testid="employee-qa"[^>]*>No QA score yet<\/div>/);
    expect(html).not.toContain("98.4");
  });

  it("says there is no data instead of a rate, a trend or a 100% when nothing has been measured", () => {
    const page = text(overview());
    expect(page).toContain("Customer CSAT No data yet");
    expect(page).toContain("First Contact Resolution (FCR) No data yet");
    expect(page).toContain("SLA Attainment Rate No data yet");
    expect(page).not.toContain("+0.0%");
    expect(page).not.toContain("+0%");
    expect(page).not.toContain("Critical");
    expect(page).toContain("Nothing needs attention");
    expect(page).not.toContain("All Clear");
  });

  it("shows a trend and an SLA rate only when the data carries one", () => {
    const page = text(
      overview({
        overview: { ...emptyOverview, csat: 82, csatChange: -1.5, issueVolume: 40, issueVolumeChange: 12 },
        slaData: { totalTracked: 4, attainmentRate: 75 },
      })
    );
    expect(page).toContain("-1.5%");
    expect(page).toContain("+12%");
    expect(page).toContain("82%");
    expect(page).toContain("SLA Attainment Rate 75%");
  });

  it("counts tickets per tier from the ticket list and carries no fixed times, costs or savings", () => {
    const html = overview({
      issues: [
        { id: "a", status: "resolved", confidence: 0.9 },
        { id: "b", status: "open", confidence: 0.6 },
        { id: "c", status: "open", confidence: 0.2 },
        { id: "d", status: "open", confidence: 0.1 },
      ],
    });
    const counts = [...html.matchAll(/data-testid="tier-count"[^>]*>(\d+)</g)].map((m) => Number(m[1]));
    expect(counts).toEqual([1, 1, 2]);
    const file = source("src/components/views/dashboard/OverviewAnalyticsView.tsx");
    for (const gone of ["1.8 mins", "1.2 mins", "14.3 mins", "3.8 hrs", "$0.42", "$3.20", "$18.50", "18.08", "99.2%", "98.4", "High Efficiency", "0 Hand-offs", "Estimated Cost Savings", "All Active", "m ago", "EVT-00"]) {
      expect(file).not.toContain(gone);
    }
  });

  it("does not call a disconnected channel healthy or count it as connected", () => {
    const html = overview({
      sources: [
        { id: "s1", name: "Zendesk", type: "zendesk", status: "connected", eventCountToday: 3 },
        { id: "s2", name: "Intercom", type: "intercom", status: "disconnected", eventCountToday: 0 },
      ],
    });
    expect(text(html)).toContain("1 Connected Ingress Lines");
    expect(html).toMatch(/class="pill warn[^"]*"><i class="dot"><\/i> Disconnected/);
    expect(html).not.toContain("SLA Health");
  });
});

describe("Problems claims only what was loaded", () => {
  const status = (html: string) => text(html.match(/data-testid="problems-status"[^>]*>(.*?)<\/span>/)![1]).trim();

  it("says there are no open problems only after a successful load with none open", () => {
    const html = problemsView([], "ready");
    expect(status(html)).toBe("No open problems");
    expect(text(html)).toContain("No problems found");
    expect(html).not.toContain('data-testid="problems-unavailable"');
  });

  it("says the load failed, and offers a retry, instead of claiming health", () => {
    const html = problemsView([], "failed");
    expect(status(html)).toBe("Could not load problems");
    expect(text(html)).toContain("Problems could not be loaded");
    expect(text(html)).toContain("Try again");
    expect(text(html)).not.toContain("No open problems");
    expect(text(html)).not.toContain("No problems found");
  });

  it("says it is loading before the first answer", () => {
    const html = problemsView([], "loading");
    expect(status(html)).toBe("Loading problems");
    expect(text(html)).not.toContain("No problems found");
  });

  it("counts open problems and shows no invented confidence, exposure, accounts or owner", () => {
    const html = problemsView([problem(), problem({ id: "PRB-2", status: "resolved" })], "ready");
    expect(status(html)).toBe("1 open problem");
    const page = text(html);
    expect(page).toContain("Not estimated");
    expect(page).toContain("Unassigned");
    expect(page).not.toContain("% Confidence");
    const file = source("src/components/views/dashboard/ProblemsView.tsx");
    for (const gone of ["ALL SYSTEMS HEALTHY", "Systems Nominal", "PIPELINE ONLINE", "0.94", "142000", "|| 12", "Barnaby (SRE AI)", "operating within normal parameters"]) {
      expect(file).not.toContain(gone);
    }
  });

  it("the page marks problems ready only on a successful answer", () => {
    const page = source("src/app/page.tsx");
    expect(page).toMatch(/if \(prbRes\.success && Array\.isArray\(prbRes\.data\)\) \{\s*setProblems\(prbRes\.data\);\s*setProblemsStatus\("ready"\);\s*\} else \{\s*setProblemsStatus\("failed"\);/);
    expect(page).toContain('useState<"loading" | "ready" | "failed">("loading")');
  });
});

describe("Voice shows a test session as a test, not as a call", () => {
  const session = {
    id: "vcall_1",
    callerName: "Sam",
    callerNumber: "+15550100",
    provider: "vapi",
    verificationLevel: "phone_match",
    status: "in_progress",
    sentiment: "neutral",
    transcript: [{ role: "assistant", text: "Hello Sam", timestamp: "t" }],
    toolsInvoked: [],
  };

  it("labels the form, the session and the list as tests and shows no sentiment or running call", () => {
    const page = text(voiceView({ phoneConfigs: [], sessions: [session] }, session));
    expect(page).toContain("No phone call is placed and no audio is recorded.");
    expect(page).toContain("Start test session");
    expect(page).toContain("Test session: vcall_1");
    expect(page).toContain("This is a test session, not a call.");
    expect(page).toContain("Real phone calls are not listed here yet.");
    expect(page).not.toContain("neutral");
    expect(page).not.toContain("Sentiment");
    expect(page).toContain("Sam +15550100 vapi phone_match - in_progress View");
    expect(page).not.toContain("Inspect Audio");
    expect(page).not.toMatch(/Simulat/);
  });

  it("says when there are no test sessions", () => {
    expect(text(voiceView({ phoneConfigs: [], sessions: [] }))).toContain("No test sessions yet.");
  });

  it("shows no invented provider ID, voice, permissions or last call for a line that has none", () => {
    const page = text(
      voiceView({
        phoneConfigs: [{ id: "cfg1", phoneNumber: "+15550100", provider: "vapi", agentName: "Sophia", remoteAgentId: "", voiceId: "", permissionScopes: [], syncStatus: "pending", minVerificationLevel: "phone_match", systemPrompt: "" }],
        sessions: [],
      })
    );
    expect(page).toContain("Not synced yet");
    expect(page).toContain("None granted");
    expect(page).toContain("Last call: none yet");
    expect(page).toContain("Not set");
    expect(page).not.toContain("asst_vapi_cfg1");
    expect(page).not.toContain("jennifer-neural-v2");
  });

  it("the chat page has no pretend voice call", () => {
    // Support's chat page mounts only the shared AgenticOS chat element.
    const file = source("src/components/views/AgenticosChatMount.tsx");
    for (const gone of ["Managed Voice WebCall", "Live Inbound Call", "Connecting to Carrier SIP", "TLS ENCRYPTED", "handleStartVoiceCall", "voiceSeconds", "Daily.co"]) {
      expect(file).not.toContain(gone);
    }
  });
});
