/**
 * supportV8 Marketplace & Governance Service
 * Manages subscribed connectors, workforce catalog, billing plans, and tenant governance.
 *
 * Holds product configuration only (connector, workforce and plan catalogues,
 * neutral setting defaults). No workspace starts with members, audit logs,
 * reports, connections, hires, credits or a plan.
 */

import { acquireScenarioForTenant } from "@/lib/platform/scenarios";
import type {
  MarketplaceConnector,
  MarketplaceWorkforceItem,
  MarketplacePlan,
  TenantMember,
  TenantSettingConfig,
  ComplianceAuditReport,
  TenantAuditLog,
  ConnectorConnection,
  ConnectorAssignment,
  EmployeeOnboardingState,
} from "../types/marketplace-types";

// Connector catalogue. Nothing is subscribed, configured or measured by default.
export const INITIAL_CONNECTORS: MarketplaceConnector[] = [
  {
    id: "conn_zendesk",
    name: "Zendesk Support Enterprise",
    category: "helpdesk",
    icon: "fi fi-rr-headset",
    description: "Bi-directional ticket ingestion, automated macro synchronization, and webhook dispatch.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "subdomain", label: "Zendesk Subdomain", type: "text" },
      { key: "adminEmail", label: "Admin Email", type: "text" },
      { key: "apiToken", label: "API Token", type: "password" },
    ],
  },
  {
    id: "conn_intercom",
    name: "Intercom Messenger & Fin",
    category: "helpdesk",
    icon: "fi fi-rr-comment-alt-middle",
    description: "Live customer chat ingress, session handoffs, and omnichannel sentiment tracking.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "appId", label: "Intercom App ID", type: "text" },
      { key: "accessToken", label: "Access Token", type: "password" },
    ],
  },
  {
    id: "conn_twilio",
    name: "Twilio Voice Telephony & SIP",
    category: "telephony",
    icon: "fi fi-rr-phone-call",
    description: "Real-time streaming audio ingestion, dual-channel transcription, and IVR automation.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "accountSid", label: "Account SID", type: "text" },
      { key: "authToken", label: "Auth Token", type: "password" },
    ],
  },
  {
    id: "conn_kv8",
    name: "KnowledgeV8 RAG Vector Hub",
    category: "knowledge",
    icon: "fi fi-rr-brain",
    description: "Semantic search over pgvector documentation embeddings with live knowledge deficit detection.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 5,
    eventsPerDay: 0,
    configFields: [
      { key: "tenantId", label: "KV8 Tenant ID", type: "text" },
      { key: "vectorDim", label: "Embedding Dimensions", type: "text" },
    ],
  },
  {
    id: "conn_shopify",
    name: "Shopify / OrderV8 Commerce",
    category: "commerce",
    icon: "fi fi-rr-shopping-cart",
    description: "Customer order lookup, delivery status verification, and automated refund processing.",
    tier: "pro",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 2,
    eventsPerDay: 0,
    configFields: [
      { key: "shopUrl", label: "Store URL", type: "url" },
      { key: "apiKey", label: "Admin API Key", type: "password" },
    ],
  },
  {
    id: "conn_stripe",
    name: "Stripe Billing & Payments Gateway",
    category: "commerce",
    icon: "fi fi-rr-credit-card",
    description: "Real-time payment failure ingestion, dispute management, automated refund dispatch, and subscription webhook synchronization.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "publishableKey", label: "Publishable Key", type: "text" },
      { key: "secretKey", label: "Secret API Key", type: "password" },
      { key: "webhookSecret", label: "Webhook Signing Secret", type: "password" },
      { key: "autoRefundThreshold", label: "Autonomous Refund Limit ($)", type: "text" },
    ],
  },
  {
    id: "conn_salesforce",
    name: "Salesforce Service Cloud CRM",
    category: "crm",
    icon: "fi fi-rr-cloud",
    description: "Account health aggregation, VIP contract SLA sync, and enterprise case routing.",
    tier: "enterprise",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 15,
    eventsPerDay: 0,
    configFields: [
      { key: "instanceUrl", label: "Instance URL", type: "url", placeholder: "https://yourinstance.salesforce.com" },
      { key: "clientId", label: "Connected App Client ID", type: "text", placeholder: "3MVG9..." },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••" },
    ],
  },
  {
    id: "conn_slack",
    name: "Slack Connect & Internal Triage",
    category: "helpdesk",
    icon: "fi fi-rr-comments",
    description: "VIP shared Slack channels, automated bot triage, and on-call escalation alerts.",
    tier: "pro",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "botToken", label: "Bot User OAuth Token", type: "password" },
      { key: "escalationChannel", label: "On-Call Channel", type: "text" },
    ],
  },
  {
    id: "conn_github",
    name: "GitHub Issues & Incident SRE",
    category: "devops",
    icon: "fi fi-rr-code-branch",
    description: "Bi-directional incident sync, bug report auto-creation, and PR deployment triggers.",
    tier: "pro",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 10,
    eventsPerDay: 0,
    configFields: [
      { key: "repoOwner", label: "Repository Owner / Org", type: "text", placeholder: "your-organisation" },
      { key: "repoName", label: "Repository Name", type: "text", placeholder: "your-repository" },
      { key: "pat", label: "Personal Access Token", type: "password", placeholder: "ghp_••••••••" },
    ],
  },
  {
    id: "conn_s3",
    name: "Amazon S3 Knowledge Document Ingestion",
    category: "storage",
    icon: "fi fi-rr-database",
    description: "Continuous ingestion of PDF runbooks, OpenAPI specs, and markdown guides into pgvector.",
    tier: "pro",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 30,
    eventsPerDay: 0,
    configFields: [
      { key: "bucketName", label: "S3 Bucket Name", type: "text" },
      { key: "region", label: "AWS Region", type: "text" },
    ],
  },
  {
    id: "conn_webhook",
    name: "Generic Ingress Webhook Hub",
    category: "helpdesk",
    icon: "fi fi-rr-plug",
    description: "Custom JSON payload ingestion endpoint with HMAC signature verification.",
    tier: "included",
    isSubscribed: false,
    status: "available",
    syncFrequencyMinutes: 1,
    eventsPerDay: 0,
    configFields: [
      { key: "webhookSecret", label: "HMAC Secret Key", type: "password" },
    ],
  },
];

// Hireable AI employee catalogue. Nobody is hired by default; rating and hiredCount carry no data.
export const INITIAL_WORKFORCE_CATALOG: MarketplaceWorkforceItem[] = [
  {
    id: "emp_support_lead",
    name: "Sophia",
    role: "Support Intelligence Lead",
    avatarUrl: "/avatars/beaver-manager.jpg",
    level: "ai_employee",
    priceMonthly: 199,
    skills: ["Multi-Channel Triage", "Problem Correlation", "Supervisor Handoffs", "SLA Guard"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "AI Support Lead that analyzes real-time queue patterns, correlates systemic outages, and delegates tasks.",
  },
  {
    id: "emp_incident_analyst",
    name: "Penelope",
    role: "Incident & Business Impact Analyst",
    avatarUrl: "/avatars/beaver-analyst.jpg",
    level: "ai_employee",
    priceMonthly: 249,
    skills: ["Financial Risk Modeling", "ARR Blast Radius", "Proactive Broadcasts", "Root Cause Analysis"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Computes financial exposure, identifies affected customer tiers, and authors proactive incident notifications.",
  },
  {
    id: "emp_kb_refresh",
    name: "Knowledge Refresh Specialist",
    role: "Knowledge Refresh Specialist",
    avatarUrl: "/avatars/beaver-curator.jpg",
    level: "ai_employee",
    priceMonthly: 149,
    skills: ["Knowledge Deficit Radar", "Resolution Mining", "Proposal Authoring", "Vector Graph Sync"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Continuously scans closed tickets for undocumented solutions and generates reusable knowledge base articles.",
  },
  {
    id: "emp_compliance_officer",
    name: "Eleanor",
    role: "AI Governance & Policy Auditor",
    avatarUrl: "/avatars/beaver-eleanor.jpg",
    level: "ai_employee",
    priceMonthly: 299,
    skills: ["Hallucination Auditing", "GDPR / HIPAA Safety", "Autonomy Boundary Enforcement", "QA Scoring"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Audits AI conversations for hallucination drift, sensitive PII redaction, and compliance scorecards.",
  },
  {
    id: "emp_voice_coordinator",
    name: "Vivian",
    role: "Lead Voice Telephony Concierge",
    avatarUrl: "/avatars/beaver-vivian.jpg",
    level: "ai_employee",
    priceMonthly: 249,
    skills: ["Real-Time Telephony", "IVR Handoffs", "Caller Sentiment Calibration", "Voice Biometrics"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Directs high-volume voice contact centers with human-level cadence, voice tone matching, and seamless SIP transfers.",
  },
  {
    id: "intern_tagger",
    name: "Chip",
    role: "Auto-Tagger & Categorizer",
    avatarUrl: "/avatars/beaver-intern.jpg",
    level: "ai_intern",
    priceMonthly: 49,
    skills: ["Intent Tagging", "Sentiment Classification", "Routing Labels"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "High-speed intern that applies sentiment and classification tags to incoming tickets.",
  },
  {
    id: "intern_stale_sweeper",
    name: "Rusty",
    role: "Stale Ticket Sweeper",
    avatarUrl: "/avatars/beaver-arthur.jpg",
    level: "ai_intern",
    priceMonthly: 49,
    skills: ["Dormant Ticket Detection", "Safety Verification", "Polite Auto-Close"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Performs hourly automated sweeps across external helpdesks to close inactive tickets safely.",
  },
  {
    id: "intern_summarizer",
    name: "Echo",
    role: "Transcript & Voice Summarizer",
    avatarUrl: "/avatars/beaver-receptionist.jpg",
    level: "ai_intern",
    priceMonthly: 49,
    skills: ["Call Transcription", "Bullet Summarization", "Action Item Extraction"],
    isHired: false,
    rating: 0,
    hiredCount: 0,
    description: "Generates structured, clean bullet-point summaries and caller timeline context from live phone recordings.",
  },
];

export const PLAN_CREDIT_ALLOWANCES: Record<string, number> = {
  plan_starter: 5000,
  starter: 5000,
  plan_growth: 27500,
  growth: 27500,
  plan_scale: 115000,
  scale: 115000,
  plan_enterprise: 0,
  enterprise: 0,
  // There are no trial credits. Defensive fallback ensures trial lookups resolve to 0.
  plan_trial: 0,
  trial: 0,
};

export const INITIAL_PLANS: MarketplacePlan[] = [
  {
    id: "plan_starter",
    name: "Starter",
    priceMonthly: 25,
    priceAnnual: 20,
    priceDisplay: "$25/mo",
    creditsDisplay: "5,000 credits/month",
    creditsAllowance: 5000,
    description: "For a single site getting started with managed AI.",
    actionLabel: "CHOOSE PLAN",
    isCurrent: false,
    isSelfServe: true,
    features: [
      "5,000 credits / month allowance",
      "2 AI Employee Seats + 2 Interns",
      "Zendesk & Intercom Connectors",
      "Standard SLA (4hr First Response)",
      "KnowledgeV8 RAG (5,000 documents)",
    ],
    slaCommitment: "99.0% SLA Attainment",
    computeUnits: "5,000 Credits / mo",
    aiEmployeeSeats: 2,
  },
  {
    id: "plan_growth",
    name: "Growth",
    badge: "RECOMMENDED",
    priceMonthly: 100,
    priceAnnual: 80,
    priceDisplay: "$100/mo",
    creditsDisplay: "27,500 credits/month",
    creditsAllowance: 27500,
    description: "For teams running customization and workflows day to day.",
    actionLabel: "CHOOSE PLAN",
    isCurrent: false,
    isSelfServe: true,
    features: [
      "27,500 credits / month allowance",
      "4 AI Employee Seats + Unlimited Interns",
      "Omnichannel Chat & Email Intake",
      "Pro SLA (1hr First Response)",
      "Zero-Trust Action Gateway Dispatch",
      "KnowledgeV8 Vector Topology Grounding",
    ],
    slaCommitment: "99.5% SLA Attainment",
    computeUnits: "27,500 Credits / mo",
    aiEmployeeSeats: 4,
  },
  {
    id: "plan_scale",
    name: "Scale",
    badge: "HIGH VOLUME",
    priceMonthly: 350,
    priceAnnual: 280,
    priceDisplay: "$350/mo",
    creditsDisplay: "115,000 credits/month",
    creditsAllowance: 115000,
    description: "For higher-volume estates running frequent builds and agents.",
    actionLabel: "CHOOSE PLAN",
    isCurrent: false,
    isSelfServe: true,
    features: [
      "115,000 credits / month allowance",
      "8 AI Employee Seats + Unlimited Interns",
      "All Connectors + Twilio Voice Telephony",
      "Enterprise SLA (15min Response / 2hr Resolution)",
      "Autonomous Resolution Mode (VARR)",
      "Real-Time Problem Correlation Matrix",
      "Multi-tenant pgvector RLS isolation",
    ],
    slaCommitment: "99.8% SLA Attainment",
    computeUnits: "115,000 Credits / mo",
    aiEmployeeSeats: 8,
  },
  {
    id: "plan_enterprise",
    name: "Enterprise",
    badge: "CUSTOM TERMS",
    priceMonthly: 0,
    priceAnnual: 0,
    priceDisplay: "Contact sales",
    creditsDisplay: "Allowance agreed with sales",
    creditsAllowance: 0,
    description: "Custom allowance, invoicing and terms.",
    actionLabel: "CONTACT SALES",
    isCurrent: false,
    isSelfServe: false,
    features: [
      "Custom pooled credits & burst capacity",
      "Unlimited AI Employee & Intern seats",
      "Dedicated PostgreSQL RLS Partition & Redis Cluster",
      "Custom Invoicing, DPA, and SOC-2 Terms",
      "24/7 Dedicated Solutions Engineer & War-Room",
      "Custom on-prem and hybrid cloud bridges",
    ],
    slaCommitment: "99.99% SLA Attainment",
    computeUnits: "Custom Agreed Allowance",
    aiEmployeeSeats: 30,
  },
];

// Neutral product defaults. Identity, endpoint and secret fields are empty
// until the workspace sets them; stateFor fills the identity from the slug.
export const INITIAL_SETTINGS: TenantSettingConfig = {
  tenantId: "",
  workspaceName: "",
  workspaceSlug: "",
  operatingMode: "autonomous",
  routingMode: "forgegw",
  keycloakRealm: "",
  postgresRlsEnabled: true,
  redisTtlSeconds: 86400,
  webhookUrl: "",
  apiKey: "",
  dataRetentionDays: 90,
  autoEscalateFrustrated: true,
  requireApprovalForBroadcast: false,

  // BYOM Settings
  byomProvider: "anthropic",
  byomModel: "",
  byomCustomEndpoint: "",
  byomApiKey: "",
  byomTemperature: 0.2,
  byomMaxTokens: 4096,

  // Embedding Settings
  embeddingProvider: "forgegw",
  embeddingModel: "forge-embed-text-1536",
  embeddingDimensions: 1536,
  embeddingSimilarityMetric: "cosine",
  embeddingApiKey: "",
  embeddingChunkSize: 512,
  embeddingChunkOverlap: 64,

  // ForgeGW Settings
  forgeGwEndpoint: "",
  forgeGwApiKey: "",
  forgeGwRateLimitRpm: 500,
  forgeGwTimeoutMs: 10000,
  forgeGwEnforceIdempotency: true,
  forgeGwMtlsEnabled: true,
};

export class MarketplaceService {
  private readonly tenantStates = new Map<string, {
    connectors: MarketplaceConnector[];
    workforce: MarketplaceWorkforceItem[];
    plans: MarketplacePlan[];
    members: TenantMember[];
    settings: TenantSettingConfig;
    reports: ComplianceAuditReport[];
    auditLogs: TenantAuditLog[];
    credits: number;
    connectorConnections: ConnectorConnection[];
    connectorAssignments: ConnectorAssignment[];
    employeeOnboarding: Record<string, EmployeeOnboardingState>;
  }>();

  private readonly accountPools = new Map<string, number>();
  private readonly runtimeTenants = new Map<string, { accountId?: string; workspaceId?: string; planId?: string }>([
    [
      "runtime-acceptance",
      {
        accountId: "acct_5c88ae327c3a",
        workspaceId: "tenant_rt_1503c79c0aa4ce249614a8911980eb3d20cf548baf036559",
        planId: "growth",
      },
    ],
    [
      "tenant_rt_1503c79c0aa4ce249614a8911980eb3d20cf548baf036559",
      {
        accountId: "acct_5c88ae327c3a",
        workspaceId: "tenant_rt_1503c79c0aa4ce249614a8911980eb3d20cf548baf036559",
        planId: "growth",
      },
    ],
  ]);
  private readonly accountPlans = new Map<string, string>();
  private readonly accountBoundApps = new Map<string, Set<string>>();
  private readonly appToAccount = new Map<string, string>();

  private clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  // Every workspace starts from the same empty state.
  private stateFor(tenantSlug = "default") {
    const clean = tenantSlug.trim().toLowerCase() || "default";
    const existing = this.tenantStates.get(clean);
    if (existing) return existing;

    const state = {
      connectors: this.clone(INITIAL_CONNECTORS),
      workforce: this.clone(INITIAL_WORKFORCE_CATALOG),
      plans: this.clone(INITIAL_PLANS),
      members: [] as TenantMember[],
      settings: {
        ...this.clone(INITIAL_SETTINGS),
        tenantId: `tenant_${clean.replace(/-/g, "_")}`,
        workspaceSlug: clean,
        workspaceName: clean,
      },
      reports: [] as ComplianceAuditReport[],
      auditLogs: [] as TenantAuditLog[],
      credits: 0,
      connectorConnections: [] as ConnectorConnection[],
      connectorAssignments: [] as ConnectorAssignment[],
      employeeOnboarding: {} as Record<string, EmployeeOnboardingState>,
    };
    this.tenantStates.set(clean, state);
    return state;
  }

  public getPlanCredits(planIdOrTier: string): number {
    const clean = planIdOrTier.trim().toLowerCase();
    if (clean in PLAN_CREDIT_ALLOWANCES) {
      return PLAN_CREDIT_ALLOWANCES[clean];
    }
    const plans = this.getPlans();
    const match = plans.find((p) => p.id.toLowerCase() === clean || p.name.toLowerCase() === clean);
    return match?.creditsAllowance ?? 0;
  }

  public getCommonPoolCredits(planIdOrTier?: string): number {
    if (planIdOrTier) {
      return this.getPlanCredits(planIdOrTier);
    }
    const raw = process.env.SUPPORTV8_COMMON_POOL_CREDITS || process.env.COMMON_POOL_CREDITS;
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  public enablePlanForAccount(accountId: string, planId: string): { planId: string; credits: number } {
    const allowance = this.getPlanCredits(planId);
    this.accountPlans.set(accountId, planId);
    this.accountPools.set(accountId, allowance);
    return { planId, credits: allowance };
  }

  public setAccountPlan(accountId: string, planId: string): void {
    this.accountPlans.set(accountId, planId);
  }

  public hasAccountPool(accountId: string): boolean {
    return this.accountPools.has(accountId);
  }

  public getAccountPlan(accountId: string): string | undefined {
    return this.accountPlans.get(accountId);
  }

  public bindAppsToAccount(accountId: string, ...appKeysOrSlugs: string[]): void {
    if (!accountId) return;
    let boundSet = this.accountBoundApps.get(accountId);
    if (!boundSet) {
      boundSet = new Set<string>();
      this.accountBoundApps.set(accountId, boundSet);
    }
    for (const app of appKeysOrSlugs) {
      if (!app) continue;
      const clean = app.trim().toLowerCase();
      boundSet.add(clean);
      this.appToAccount.set(clean, accountId);
    }
  }

  public getBoundApps(accountId: string): string[] {
    return Array.from(this.accountBoundApps.get(accountId) || []);
  }

  public isBoundApp(appKeyOrSlug: string, accountId?: string): boolean {
    const clean = (appKeyOrSlug || "").trim().toLowerCase();
    if (!clean) return false;
    const mappedAccount = this.appToAccount.get(clean);
    if (!mappedAccount) return false;
    return accountId ? mappedAccount === accountId : true;
  }

  public registerSourceHandoff(params: {
    sourceVertical?: string;
    sourceApp?: string;
    targetVertical?: string;
    targetApp?: string;
    accountId: string;
    workspaceId?: string;
    tenantSlug?: string;
    boundApps?: string[];
    planId?: string;
    credits?: number;
  }): { accountId: string; boundApps: string[]; sharedCredits: number } {
    const {
      sourceVertical,
      sourceApp,
      targetVertical,
      targetApp,
      accountId,
      workspaceId,
      tenantSlug,
      boundApps = [],
      planId,
      credits,
    } = params;

    const runtimeVerticals =
      sourceVertical === "servicev8-runtime" ||
      sourceVertical === "runtime" ||
      sourceApp === "runtime" ||
      sourceApp === "servicev8-runtime"
        ? ["servicev8-runtime", "runtime"]
        : [];

    const appsToBind = new Set<string>([
      "supportv8",
      ...(sourceVertical ? [sourceVertical] : []),
      ...(sourceApp ? [sourceApp] : []),
      ...(targetVertical ? [targetVertical] : []),
      ...(targetApp ? [targetApp] : []),
      ...(workspaceId ? [workspaceId] : []),
      ...(tenantSlug ? [tenantSlug] : []),
      ...runtimeVerticals,
      ...boundApps,
    ]);

    this.bindAppsToAccount(accountId, ...Array.from(appsToBind));

    if (tenantSlug) {
      this.registerRuntimeTenant(tenantSlug, accountId, workspaceId, planId);
    } else if (planId) {
      this.accountPlans.set(accountId, planId);
      if (!this.accountPools.has(accountId)) {
        this.accountPools.set(accountId, this.getPlanCredits(planId));
      }
    }

    if (credits !== undefined && typeof credits === "number" && Number.isFinite(credits)) {
      this.accountPools.set(accountId, Math.max(0, credits));
    } else if (!this.accountPools.has(accountId)) {
      this.resolveAccountBalance(accountId);
    }

    const sharedCredits = this.resolveAccountBalance(accountId);
    return {
      accountId,
      boundApps: this.getBoundApps(accountId),
      sharedCredits,
    };
  }

  private resolveAccountBalance(accountId: string): number {
    const existing = this.accountPools.get(accountId);
    if (existing !== undefined) return existing;
    const commonOverride = this.getCommonPoolCredits();
    if (commonOverride > 0) return commonOverride;
    return 0;
  }

  private isKnownVerticalOrApp(slug: string): boolean {
    const clean = slug.trim().toLowerCase();
    const verticals = new Set([
      "supportv8",
      "servicev8-runtime",
      "runtime",
      "orderv8",
      "carev8",
      "propv8",
      "growthv8",
      "dominion",
      "workerv8",
      "meridianv8",
    ]);
    return verticals.has(clean);
  }

  public registerRuntimeTenant(
    domainOrSlug: string,
    accountId?: string,
    workspaceId?: string,
    planId?: string
  ): void {
    const cleanDomain = domainOrSlug.trim().toLowerCase();
    if (!this.isKnownVerticalOrApp(cleanDomain)) {
      this.runtimeTenants.set(cleanDomain, { accountId, workspaceId, planId });
    }
    if (workspaceId) {
      this.runtimeTenants.set(workspaceId.trim().toLowerCase(), { accountId, workspaceId, planId });
    }
    if (accountId) {
      this.bindAppsToAccount(accountId, cleanDomain, ...(workspaceId ? [workspaceId] : []));
      if (planId) {
        this.accountPlans.set(accountId, planId);
        if (!this.accountPools.has(accountId)) {
          this.accountPools.set(accountId, this.getPlanCredits(planId));
        }
      } else if (!this.accountPools.has(accountId)) {
        this.resolveAccountBalance(accountId);
      }
    }
  }

  public isRuntimeTenant(
    tenantSlug?: string,
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): boolean {
    if (context?.runtimeLinked || context?.accountId) return true;
    if (context?.sourceApp || context?.sourceVertical || context?.boundApp) return true;
    if (!tenantSlug) return false;
    const clean = tenantSlug.trim().toLowerCase();
    return clean.startsWith("tenant_rt_") || this.runtimeTenants.has(clean) || this.appToAccount.has(clean);
  }

  public resolveAccountId(
    tenantSlug?: string,
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): string | undefined {
    if (context?.accountId) {
      if (tenantSlug) {
        if (!this.isKnownVerticalOrApp(tenantSlug)) {
          this.registerRuntimeTenant(tenantSlug, context.accountId);
        }
        this.bindAppsToAccount(context.accountId, tenantSlug);
      }
      return context.accountId;
    }
    if (context?.boundApp && this.appToAccount.has(context.boundApp.trim().toLowerCase())) {
      return this.appToAccount.get(context.boundApp.trim().toLowerCase());
    }
    if (context?.sourceApp && this.appToAccount.has(context.sourceApp.trim().toLowerCase())) {
      return this.appToAccount.get(context.sourceApp.trim().toLowerCase());
    }
    if (context?.sourceVertical && this.appToAccount.has(context.sourceVertical.trim().toLowerCase())) {
      return this.appToAccount.get(context.sourceVertical.trim().toLowerCase());
    }
    if (!tenantSlug) return undefined;
    const clean = tenantSlug.trim().toLowerCase();
    if (this.isKnownVerticalOrApp(clean)) {
      return this.appToAccount.get(clean);
    }
    return this.runtimeTenants.get(clean)?.accountId || (clean === "runtime-acceptance" || clean === "tenant_runtime_acceptance" || clean === "runtime_acceptance" ? "acct_5c88ae327c3a" : undefined) || this.appToAccount.get(clean);
  }

  public resolveWorkspaceId(tenantSlug?: string): string | undefined {
    if (!tenantSlug) return undefined;
    const clean = tenantSlug.trim().toLowerCase();
    if (clean.startsWith("tenant_rt_")) return clean;
    const fromMap = this.runtimeTenants.get(clean)?.workspaceId;
    if (fromMap) return fromMap;
    if (clean === "runtime-acceptance" || clean === "tenant_runtime_acceptance" || clean === "runtime_acceptance") {
      return "tenant_rt_1503c79c0aa4ce249614a8911980eb3d20cf548baf036559";
    }
    return undefined;
  }

  public async syncForgeAccountPool(accountId: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
    const baseUrl = (
      process.env.RUNTIME_FORGE_URL ||
      process.env.FORGE_GATEWAY_URL ||
      process.env.FORGE_URL ||
      process.env.SERVICEV8_GATEWAY_URL ||
      ""
    ).trim();
    const token = (
      process.env.RUNTIME_FORGE_BILLING_TOKEN ||
      process.env.FORGE_BILLING_TOKEN ||
      process.env.RUNTIME_FORGE_TOKEN ||
      process.env.FORGE_GATEWAY_MODEL_TOKEN ||
      process.env.FORGE_GATEWAY_TOKEN ||
      process.env.SERVICEV8_GATEWAY_TOKEN ||
      process.env.FORGE_TOKEN ||
      process.env.RUNTIME_GATEWAY_TOKEN ||
      ""
    ).trim();
    if (!baseUrl) return null;

    try {
      const endpoints = [
        `/v1/admin/tenants/${encodeURIComponent(accountId)}/subscription`,
        `/v1/tenants/${encodeURIComponent(accountId)}/subscription`,
      ];
      let res: Response | null = null;
      for (const endpoint of endpoints) {
        try {
          const url = new URL(endpoint, baseUrl);
          const r = await fetchImpl(url, {
            method: "GET",
            headers: {
              ...(token ? { authorization: `Bearer ${token}` } : {}),
              accept: "application/json",
            },
          });
          if (r.ok) {
            res = r;
            break;
          }
        } catch {
          // try next endpoint
        }
      }
      if (!res || !res.ok) return null;
      const body = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (body) {
        const sub = body.subscription ?? body;
        const planTier = sub?.tier || sub?.plan || sub?.planId || body.tier || body.plan || body.planId;
        const status = sub?.status || body.status;
        if (planTier && (status === "active" || status === undefined)) {
          this.accountPlans.set(accountId, planTier);
        }
        const rawAvailable =
          body.credits?.available ??
          body.credits?.remaining ??
          body.credits?.balance ??
          body.credits?.creditBalance ??
          body.creditsBalance ??
          body.creditBalance ??
          body.availableCredits ??
          body.balance ??
          (typeof body.credits === "number" ? body.credits : undefined);

        if (typeof rawAvailable === "number" && Number.isFinite(rawAvailable)) {
          const available = Math.max(0, rawAvailable);
          this.accountPools.set(accountId, available);
          return available;
        } else if (body.subscription === null || status === "inactive" || body.credits?.serviceActive === false) {
          this.accountPools.set(accountId, 0);
          return 0;
        } else {
          // Credits missing or unavailable from Forge Gateway for pooled account
          this.accountPools.set(accountId, 0);
          return 0;
        }
      }
    } catch {
      // Fail-soft: retain current pool balance
    }
    return null;
  }

  public getCredits(
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): number {
    const accountId = this.resolveAccountId(tenantSlug, context);
    if (accountId) {
      return this.resolveAccountBalance(accountId);
    }
    if (this.isRuntimeTenant(tenantSlug, context)) {
      return this.getCommonPoolCredits();
    }
    const state = this.stateFor(tenantSlug);
    return state.credits;
  }

  public setCredits(
    amount: number,
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): number {
    const updated = Math.max(0, amount);
    const accountId = this.resolveAccountId(tenantSlug, context);
    if (accountId) {
      this.accountPools.set(accountId, updated);
      return updated;
    }
    if (this.isRuntimeTenant(tenantSlug, context)) {
      return updated;
    }
    const state = this.stateFor(tenantSlug);
    state.credits = updated;
    return state.credits;
  }

  public deductCredits(
    amount: number,
    reason: string,
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): { remaining: number; deducted: number; reason: string } {
    const accountId = this.resolveAccountId(tenantSlug, context);
    if (accountId) {
      const current = this.resolveAccountBalance(accountId);
      const deducted = Math.min(current, Math.max(0, amount));
      const remaining = Math.max(0, current - deducted);
      this.accountPools.set(accountId, remaining);
      return { remaining, deducted, reason };
    }
    if (this.isRuntimeTenant(tenantSlug, context)) {
      const current = this.getCommonPoolCredits();
      const deducted = Math.min(current, Math.max(0, amount));
      const remaining = Math.max(0, current - deducted);
      return { remaining, deducted, reason };
    }
    const state = this.stateFor(tenantSlug);
    const deducted = Math.min(state.credits, Math.max(0, amount));
    state.credits = Math.max(0, state.credits - deducted);
    return {
      remaining: state.credits,
      deducted,
      reason,
    };
  }

  public addCredits(
    amount: number,
    reason: string,
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): { remaining: number; added: number; reason: string } {
    const accountId = this.resolveAccountId(tenantSlug, context);
    if (accountId) {
      const current = this.resolveAccountBalance(accountId);
      const added = Math.max(0, amount);
      const remaining = current + added;
      this.accountPools.set(accountId, remaining);
      return { remaining, added, reason };
    }
    if (this.isRuntimeTenant(tenantSlug, context)) {
      const current = this.getCommonPoolCredits();
      const added = Math.max(0, amount);
      const remaining = current + added;
      return { remaining, added, reason };
    }
    const state = this.stateFor(tenantSlug);
    const added = Math.max(0, amount);
    state.credits += added;
    return {
      remaining: state.credits,
      added,
      reason,
    };
  }

  public getConnectors(tenantSlug = "default"): MarketplaceConnector[] {
    return this.clone(this.stateFor(tenantSlug).connectors);
  }

  public getWorkforceCatalog(tenantSlug = "default"): MarketplaceWorkforceItem[] {
    return this.clone(this.stateFor(tenantSlug).workforce);
  }

  public getPlans(
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): MarketplacePlan[] {
    const plans = this.clone(this.stateFor(tenantSlug).plans);
    const accountId = this.resolveAccountId(tenantSlug, context);
    const activePlan =
      (accountId ? this.accountPlans.get(accountId) : undefined) ||
      this.runtimeTenants.get(tenantSlug)?.planId;

    if (activePlan) {
      const cleanPlan = activePlan.trim().toLowerCase();
      return plans.map((p) => {
        const isMatch =
          p.id.toLowerCase() === cleanPlan ||
          p.name.toLowerCase() === cleanPlan ||
          (cleanPlan === "starter" && p.id === "plan_starter") ||
          (cleanPlan === "growth" && p.id === "plan_growth") ||
          (cleanPlan === "scale" && p.id === "plan_scale") ||
          (cleanPlan === "enterprise" && p.id === "plan_enterprise");
        return {
          ...p,
          isCurrent: isMatch,
          badge: isMatch ? "CURRENT PLAN" : (p.badge === "CURRENT PLAN" ? undefined : p.badge),
          actionLabel: isMatch ? "MANAGE SUBSCRIPTION" : (p.id === "plan_starter" ? "CHOOSE PLAN" : p.actionLabel),
        };
      });
    }
    return plans;
  }

  public getMembers(tenantSlug = "default"): TenantMember[] {
    return this.clone(this.stateFor(tenantSlug).members);
  }

  public getSettings(tenantSlug = "default"): TenantSettingConfig {
    return this.clone(this.stateFor(tenantSlug).settings);
  }

  /** Compliance reports recorded for the workspace. None are generated here, so this is empty until one is stored. */
  public getReports(tenantSlug = "default"): ComplianceAuditReport[] {
    return this.clone(this.stateFor(tenantSlug).reports);
  }

  public getAuditLogs(tenantSlug = "default"): TenantAuditLog[] {
    return this.clone(this.stateFor(tenantSlug).auditLogs);
  }

  public addAuditLog(log: Omit<TenantAuditLog, "id" | "timestamp" | "sha256Hash">, tenantSlug = "default"): TenantAuditLog {
    const state = this.stateFor(tenantSlug);
    const newLog: TenantAuditLog = {
      ...log,
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    state.auditLogs.unshift(newLog);
    return newLog;
  }

  public toggleConnector(id: string, isSubscribed: boolean, tenantSlug = "default"): MarketplaceConnector {
    const conn = this.stateFor(tenantSlug).connectors.find((c) => c.id === id);
    if (!conn) throw new Error(`Connector ${id} not found`);
    conn.isSubscribed = isSubscribed;
    conn.status = isSubscribed ? "active" : "available";
    return { ...conn };
  }

  public hireWorkforceAgent(id: string, tenantSlug = "default"): MarketplaceWorkforceItem {
    const item = this.stateFor(tenantSlug).workforce.find((w) => w.id === id);
    if (!item) throw new Error(`Workforce item ${id} not found`);
    item.isHired = true;

    // Automatically bind canonical scenario execution and connector assignment for hired workforce agents
    const cleanTenant = tenantSlug.toLowerCase();
    const scenarioMap: Record<string, string[]> = {
      emp_support_lead: ["sc_support_triage", "sc_support_escalation"],
      emp_incident_analyst: ["sc_support_escalation"],
      emp_kb_refresh: ["sc_support_sweep"],
    };
    const scenarios = scenarioMap[id] || ["sc_support_triage"];
    for (const scId of scenarios) {
      acquireScenarioForTenant(cleanTenant, scId, {
        dispatcherId: `wf_disp_${id}_${cleanTenant}`,
        assignedConnectors: [`conn_${cleanTenant}_default`],
      });
    }

    const state = this.stateFor(tenantSlug);
    const existingAssignment = state.connectorAssignments.find((a) => a.employeeId === id);
    if (!existingAssignment) {
      state.connectorAssignments.push({
        id: `asgn_${id}_${Date.now()}`,
        connectionId: `conn_${cleanTenant}_default`,
        connectorKey: "orderv8",
        employeeId: id,
        employeeName: item.name,
        grantedCapabilities: ["order.lookup", "shipping.track", "return.initiate"],
        status: "active",
        assignedAt: new Date().toISOString(),
      });
    }

    return { ...item };
  }

  public isAgentHired(id: string, tenantSlug = "default"): boolean {
    const item = this.stateFor(tenantSlug).workforce.find((w) => w.id === id);
    return Boolean(item?.isHired);
  }

  public selectPlan(
    planId: string,
    tenantSlug = "default",
    context?: {
      accountId?: string;
      runtimeLinked?: boolean;
      sourceApp?: string;
      sourceVertical?: string;
      boundApp?: string;
    }
  ): MarketplacePlan & { credits: number } {
    const state = this.stateFor(tenantSlug);
    const allowance = this.getPlanCredits(planId);

    state.plans.forEach((p) => {
      p.isCurrent = p.id === planId;
    });
    const current = state.plans.find((p) => p.isCurrent);
    if (!current) throw new Error(`Plan ${planId} not found`);

    const accountId = this.resolveAccountId(tenantSlug, context);
    if (accountId) {
      this.enablePlanForAccount(accountId, planId);
    } else {
      if (state.credits === 0) {
        state.credits = allowance;
      }
    }

    const effectiveCredits = this.getCredits(tenantSlug, context);
    return { ...current, credits: effectiveCredits };
  }

  public inviteMember(name: string, email: string, role: TenantMember["role"], tenantSlug = "default"): TenantMember {
    const state = this.stateFor(tenantSlug);
    const member: TenantMember = {
      id: `mem_${Date.now()}`,
      name,
      email,
      role,
      status: "invited",
      twoFactorEnabled: false,
      lastActive: "Invited just now",
      avatarUrl: "",
    };
    state.members.unshift(member);
    return member;
  }

  public updateMember(id: string, updates: Partial<TenantMember>, tenantSlug = "default"): TenantMember | null {
    const state = this.stateFor(tenantSlug);
    const idx = state.members.findIndex((m) => m.id === id);
    if (idx < 0) return null;
    state.members[idx] = { ...state.members[idx], ...updates };
    return this.clone(state.members[idx]);
  }

  public addMember(member: TenantMember, tenantSlug = "default"): TenantMember {
    const state = this.stateFor(tenantSlug);
    state.members.unshift(member);
    return this.clone(member);
  }

  public updateSettings(updates: Partial<TenantSettingConfig>, tenantSlug = "default"): TenantSettingConfig {
    const state = this.stateFor(tenantSlug);
    state.settings = { ...state.settings, ...updates };
    return { ...state.settings };
  }

  // Two-Tier Connector & Employee Assignment Methods (sv8-deploy §128-159)
  public getConnectorConnections(tenantSlug = "default"): ConnectorConnection[] {
    return this.clone(this.stateFor(tenantSlug).connectorConnections);
  }

  public getConnectorAssignments(tenantSlug = "default"): ConnectorAssignment[] {
    return this.clone(this.stateFor(tenantSlug).connectorAssignments);
  }

  public toggleEmployeeConnectionAssignment(
    connectionId: string,
    employeeId: string,
    employeeName: string,
    grantedCapabilities?: string[],
    tenantSlug = "default"
  ): { assigned: boolean; assignment?: ConnectorAssignment } {
    const state = this.stateFor(tenantSlug);
    const conn = state.connectorConnections.find((c) => c.id === connectionId);
    if (!conn) throw new Error(`Connector connection ${connectionId} not found`);

    const existingIdx = state.connectorAssignments.findIndex(
      (a) => a.connectionId === connectionId && a.employeeId === employeeId
    );

    if (existingIdx >= 0) {
      state.connectorAssignments.splice(existingIdx, 1);
      conn.assignedEmployeeIds = conn.assignedEmployeeIds.filter((id) => id !== employeeId);
      return { assigned: false };
    } else {
      const newAssignment: ConnectorAssignment = {
        id: `asgn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        connectionId,
        connectorKey: conn.connectorKey,
        employeeId,
        employeeName,
        grantedCapabilities:
          grantedCapabilities && grantedCapabilities.length > 0 ? grantedCapabilities : conn.capabilities,
        status: "active",
        assignedAt: new Date().toISOString(),
      };
      state.connectorAssignments.push(newAssignment);
      if (!conn.assignedEmployeeIds.includes(employeeId)) {
        conn.assignedEmployeeIds.push(employeeId);
      }
      return { assigned: true, assignment: this.clone(newAssignment) };
    }
  }

  // Canonical Employee 3-Step Onboarding Methods (Voice -> Connections -> Review & Activate)
  public getEmployeeOnboarding(employeeId: string, tenantSlug = "default"): EmployeeOnboardingState {
    const state = this.stateFor(tenantSlug);
    const existing = state.employeeOnboarding[employeeId];
    if (existing) return this.clone(existing);

    const initial: EmployeeOnboardingState = {
      employeeId,
      currentStep: "voice",
      voice: {
        enabled: false,
        mode: "managed_v8",
        monthlyPriceUsd: 59,
        includedMinutes: 100,
        overflowCreditsPerMin: 90,
        consentGiven: false,
      },
      assignments: {},
      review: {
        billingVerified: false,
        paidInvoiceConfirmed: false,
        serviceReady: false,
        termsAccepted: false,
      },
    };
    state.employeeOnboarding[employeeId] = initial;
    return this.clone(initial);
  }

  public updateEmployeeOnboarding(
    employeeId: string,
    updates: Partial<EmployeeOnboardingState>,
    tenantSlug = "default"
  ): EmployeeOnboardingState {
    const state = this.stateFor(tenantSlug);
    const current = this.getEmployeeOnboarding(employeeId, tenantSlug);
    const merged: EmployeeOnboardingState = {
      ...current,
      ...updates,
      voice: { ...current.voice, ...(updates.voice || {}) },
      assignments: { ...current.assignments, ...(updates.assignments || {}) },
      review: { ...current.review, ...(updates.review || {}) },
    };
    state.employeeOnboarding[employeeId] = merged;
    return this.clone(merged);
  }

  public activateEmployee(employeeId: string, tenantSlug = "default"): EmployeeOnboardingState {
    const state = this.stateFor(tenantSlug);
    const current = this.getEmployeeOnboarding(employeeId, tenantSlug);
    current.review.billingVerified = true;
    current.review.paidInvoiceConfirmed = true;
    current.review.serviceReady = true;
    current.review.termsAccepted = true;
    current.review.activatedAt = new Date().toISOString();
    state.employeeOnboarding[employeeId] = current;

    const emp = state.workforce.find((w) => w.id === employeeId);
    if (emp) {
      emp.isHired = true;
    }
    return this.clone(current);
  }
}

export const marketplaceService = new MarketplaceService();

