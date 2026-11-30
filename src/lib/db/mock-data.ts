/**
 * supportV8 in-memory store.
 * Holds only records created at runtime through the app's own flows.
 * It starts empty for every workspace: no seeded tenants, tickets or knowledge.
 */

import type {
  Issue,
  Problem,
  Insight,
  KnowledgeArticle,
  KnowledgeGap,
  KnowledgeProposal,
  KnowledgeDocument,
  KnowledgeDocumentChunk,
  KnowledgeWebSource,
  SourceConnector,
  OverviewMetrics,
  TenantConfig,
  OperatingMode,
} from "../types";

interface RegisteredTenant {
  tenantId: string;
  name: string;
  adminName?: string;
  mode?: OperatingMode;
  featureFlags?: TenantConfig["featureFlags"];
}

function cleanSlug(slug: string): string {
  return slug.toLowerCase().trim();
}

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

class SupportDatabase {
  // Unscoped legacy list kept for older callers. Nothing seeds it; tickets live in tenantIssues.
  public issues: Issue[] = [];
  public problems: Problem[] = [];
  public insights: Insight[] = [];
  public sources: SourceConnector[] = [];
  public articles: KnowledgeArticle[] = [];
  public gaps: KnowledgeGap[] = [];
  public proposals: KnowledgeProposal[] = [];
  public documents: KnowledgeDocument[] = [];
  public documentChunks: KnowledgeDocumentChunk[] = [];
  public webSources: KnowledgeWebSource[] = [];

  private tenantIssues: Map<string, Issue[]> = new Map();
  private dynamicTenants: Map<string, RegisteredTenant> = new Map();

  private tenantIds(slug: string): Set<string> {
    const ids = new Set([`tenant_${slug.replace(/-/g, "_")}`, `tenant_${slug.replace(/[^a-z0-9]/g, "_")}`]);
    const registered = this.dynamicTenants.get(slug)?.tenantId;
    if (registered) ids.add(registered);
    return ids;
  }

  public getTenantData(slug: string) {
    const clean = cleanSlug(slug);
    const registered = this.dynamicTenants.get(clean);
    const ids = this.tenantIds(clean);
    const issues = this.tenantIssues.get(clean) || [];

    return {
      tenant: {
        tenantId: registered?.tenantId || `tenant_${clean.replace(/-/g, "_")}`,
        name: registered?.name || titleFromSlug(clean),
        mode: registered?.mode || ("copilot" as OperatingMode),
        featureFlags: registered?.featureFlags || {
          observeMode: true,
          copilotMode: true,
          autonomousMode: false,
          problemCorrelation: false,
          businessImpact: false,
          knowledgeIntelligence: false,
          proactiveComms: false,
          staleWorkSweep: false,
        },
      } as TenantConfig,
      adminName: registered?.adminName,
      issues,
      problems: this.problems.filter((p) => ids.has(p.tenantId)),
      insights: [] as Insight[],
      sources: [] as SourceConnector[],
      documents: this.documents.filter((d) => ids.has(d.tenantId)),
      documentChunks: this.documentChunks.filter((c) => ids.has(c.tenantId)),
      webSources: this.webSources.filter((w) => ids.has(w.tenantId)),
      isClean: issues.length === 0,
    };
  }

  /** Metrics computed only from this workspace's own in-memory tickets and problems. */
  public getOverviewMetrics(tenantSlug: string): OverviewMetrics {
    const { issues, problems } = this.getTenantData(tenantSlug);
    const total = issues.length;
    const positive = issues.filter(
      (i) => (i.sentimentScore ?? 0) >= -0.3 && i.sentiment !== "angry" && i.sentiment !== "urgent"
    ).length;
    const autonomousResolved = issues.filter(
      (i) =>
        i.tags.includes("autonomous_resolved") ||
        (i.confidence >= 0.85 && (i.sourceStatus === "closed" || i.resolutionRiskScore < 0.25))
    ).length;
    const activeProblems = problems.filter((p) => p.status !== "resolved");

    return {
      csat: total > 0 ? parseFloat(((positive / total) * 100).toFixed(1)) : 0,
      csatChange: 0,
      issueVolume: total,
      issueVolumeChange: 0,
      activeProblems: activeProblems.length,
      varrRate: total > 0 ? parseFloat(((autonomousResolved / total) * 100).toFixed(1)) : 0,
      businessExposure: activeProblems.reduce((sum, p) => sum + (p.estimatedRevenueExposure || 0), 0),
      needsAttention: [],
      aiDiscovered: [],
      recentActivity: issues.slice(0, 5).map((iss, idx) => ({
        id: `act_${iss.id}_${idx}`,
        timestamp: iss.createdAt,
        type: "action_executed",
        description: `Ticket ${iss.id} created: ${iss.summary}`,
        actor: "Customer Support System",
        badgeColor: "emerald",
      })),
      aiWorkforce: [],
    };
  }

  public setTenant(
    slug: string,
    config: {
      name: string;
      adminName?: string;
      mode?: OperatingMode;
      featureFlags?: TenantConfig["featureFlags"];
    }
  ) {
    const clean = cleanSlug(slug);
    const existing = this.dynamicTenants.get(clean) || {
      tenantId: `tenant_${clean.replace(/[^a-z0-9]/g, "_")}`,
      name: config.name,
    };

    this.dynamicTenants.set(clean, {
      ...existing,
      name: config.name || existing.name,
      adminName: config.adminName || existing.adminName,
      mode: config.mode || existing.mode || "copilot",
      featureFlags: config.featureFlags || existing.featureFlags,
    });
  }

  /** The admin name given at signup, or an empty string when none is recorded. */
  public getTenantAdminName(slug: string): string {
    return this.dynamicTenants.get(cleanSlug(slug))?.adminName || "";
  }

  public addIssue(issue: Issue, tenantSlug: string) {
    const clean = cleanSlug(tenantSlug);
    if (!issue.tenantId) {
      issue.tenantId = `tenant_${clean.replace(/[^a-z0-9-]/g, "_")}`;
    }
    const existing = this.tenantIssues.get(clean) || [];
    this.tenantIssues.set(clean, [issue, ...existing.filter((i) => i.id !== issue.id)]);
  }
}

const globalForDb = globalThis as unknown as { __sv8_db?: SupportDatabase };
export const db = globalForDb.__sv8_db ?? new SupportDatabase();
if (process.env.NODE_ENV !== "production") {
  globalForDb.__sv8_db = db;
}
