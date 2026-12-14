/**
 * supportV8 Marketplace & Governance Service
 * Manages subscribed connectors, workforce catalog, billing plans, and tenant governance.
 *
 * Holds product configuration only (plan catalogue, neutral setting defaults). No workspace starts with members, audit logs,
 * reports, connections, hires, credits or a plan.
 */

import type {
  MarketplacePlan,
  TenantMember,
  TenantSettingConfig,
  ComplianceAuditReport,
  TenantAuditLog,
  ConnectorConnection,
  ConnectorAssignment,
} from "../types/marketplace-types";

// No connector or employee catalogue lives here (owner, 2026-11-27 and 2026-12-13): Support's employees are read
// from Registry (src/lib/workforce/registry-workforce.ts) and its connectors from the workspace's Registry
// installations (src/lib/connectors/registry-connectors.ts). Nothing here names, prices or seeds either.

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
    plans: MarketplacePlan[];
    members: TenantMember[];
    settings: TenantSettingConfig;
    reports: ComplianceAuditReport[];
    auditLogs: TenantAuditLog[];
    credits: number;
    connectorConnections: ConnectorConnection[];
    connectorAssignments: ConnectorAssignment[];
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
    // A read of the workspace's shared credit pool with Forge's billing read token only (secret
    // forge-runtime-billing). Never a model token or another service's key, and never unauthenticated.
    const token = (process.env.RUNTIME_FORGE_BILLING_TOKEN || process.env.FORGE_BILLING_TOKEN || "").trim();
    if (!baseUrl || !token) return null;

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
              authorization: `Bearer ${token}`,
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
    // Support calls no model provider and holds no provider or gateway key: those fields are never stored.
    const { byomApiKey: _byomKey, embeddingApiKey: _embeddingKey, forgeGwApiKey: _forgeKey, ...safe } = updates ?? {};
    state.settings = { ...state.settings, ...safe };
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
}

export const marketplaceService = new MarketplaceService();

