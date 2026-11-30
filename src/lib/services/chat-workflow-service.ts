import type {
  ChatStreamType,
  ChatWorkflowConfig,
  MemberGroup,
  AiChatGuardrailConfig,
} from "@/lib/types";

// =============================================================================
// Default Workflows Configuration (Configurable by Admin)
// =============================================================================

export const DEFAULT_CHAT_WORKFLOWS: Record<ChatStreamType, ChatWorkflowConfig> = {
  contractors: {
    stream: "contractors",
    title: "Contractors & Vendors",
    subtitle: "Invoicing, work orders, compliance, and subcontractor dispatch",
    icon: "HardHat",
    badgeColor: "#F5A623",
    description: "Dedicated stream for field contractors, vendor invoice tracking, work order dispatch, and insurance/compliance verifications.",
    intakeFields: [
      {
        id: "name",
        name: "name",
        label: "Contractor / Company Name",
        type: "text",
        placeholder: "Company or full name",
        required: true,
      },
      {
        id: "email",
        name: "email",
        label: "Contact Email",
        type: "email",
        placeholder: "name@company.com",
        required: true,
      },
      {
        id: "contractorId",
        name: "contractorId",
        label: "Vendor / Contractor ID",
        type: "text",
        placeholder: "Your vendor ID",
        required: true,
      },
      {
        id: "workOrderNumber",
        name: "workOrderNumber",
        label: "Work Order / PO Number (Optional)",
        type: "text",
        placeholder: "Work order or PO number",
        required: false,
      },
      {
        id: "inquiryCategory",
        name: "inquiryCategory",
        label: "Inquiry Category",
        type: "select",
        required: true,
        options: [
          "Invoice & Payment Status",
          "Work Order Dispatch & Site Access",
          "Compliance, W9 & Insurance Upload",
          "Scope of Work & Change Order",
          "Safety & Site Incident",
        ],
      },
      {
        id: "urgency",
        name: "urgency",
        label: "On-Site Urgency",
        type: "select",
        required: true,
        options: ["Normal", "High (Active On-Site)", "Urgent (Job Blocker / Hazard)"],
      },
      {
        id: "details",
        name: "details",
        label: "Issue / Request Details",
        type: "textarea",
        placeholder: "Describe the issue, work order number, or payment question...",
        required: true,
      },
    ],
    defaultAssignedGroupId: "group_contractors",
    defaultAiEmployeeId: "emp_support_lead",
    autoEscalateKeywords: ["hazard", "injury", "lawsuit", "stop work", "lien", "emergency"],
  },

  enquiries: {
    stream: "enquiries",
    title: "General Enquiries",
    subtitle: "Product capabilities, integrations, pricing, and architecture",
    icon: "HelpCircle",
    badgeColor: "#4D9FFF",
    description: "Public-facing helpdesk for prospective buyers, API integration questions, security whitepapers, and SLA tier comparisons.",
    intakeFields: [
      {
        id: "name",
        name: "name",
        label: "Contact Name",
        type: "text",
        placeholder: "Full name",
        required: true,
      },
      {
        id: "email",
        name: "email",
        label: "Work Email",
        type: "email",
        placeholder: "name@company.com",
        required: true,
      },
      {
        id: "company",
        name: "company",
        label: "Company / Organization",
        type: "text",
        placeholder: "Company name",
        required: true,
      },
      {
        id: "enquiryType",
        name: "enquiryType",
        label: "Inquiry Type",
        type: "select",
        required: true,
        options: [
          "Platform Demo & Architecture Deep-Dive",
          "Pricing & Enterprise Volume Licensing",
          "Custom API & Telephony Integrations",
          "Security, HIPAA & SOC-2 Compliance",
          "Other Technical Question",
        ],
      },
      {
        id: "details",
        name: "details",
        label: "Inquiry Details",
        type: "textarea",
        placeholder: "Tell us about your team size, current challenges, or specific questions...",
        required: true,
      },
    ],
    defaultAssignedGroupId: "group_enquiries",
    defaultAiEmployeeId: "emp_kb_refresh",
    autoEscalateKeywords: ["rfp", "custom pricing", "enterprise security", "procurement", "dpa"],
  },

  customers: {
    stream: "customers",
    title: "Customers & Clients",
    subtitle: "Account support, billing & refund, and high-priority technical triage",
    icon: "Users",
    badgeColor: "#2ED8B6",
    description: "Full-service customer care desk for active platform subscribers, billing inquiries, OrderV8 dispatch vouchers, and SLA priority incidents.",
    intakeFields: [
      {
        id: "name",
        name: "name",
        label: "Full Name",
        type: "text",
        placeholder: "Full name",
        required: true,
      },
      {
        id: "email",
        name: "email",
        label: "Account Email",
        type: "email",
        placeholder: "name@company.com",
        required: true,
      },
      {
        id: "accountOrOrderId",
        name: "accountOrOrderId",
        label: "Account / Order ID (Optional)",
        type: "text",
        placeholder: "Order or account ID",
        required: false,
      },
      {
        id: "issueType",
        name: "issueType",
        label: "Support Category",
        type: "select",
        required: true,
        options: [
          "Billing, Invoices & Refund Request",
          "Technical Outage / Bug Report",
          "Account Access & RBAC Permissions",
          "Agent Autonomy & Policy Tuning",
          "Data Ingestion & S3 Vault Help",
        ],
      },
      {
        id: "urgency",
        name: "urgency",
        label: "Priority Level",
        type: "select",
        required: true,
        options: ["Normal (P3)", "High Impact (P2)", "Critical Service Down (P1)"],
      },
      {
        id: "details",
        name: "details",
        label: "Description of Issue",
        type: "textarea",
        placeholder: "Please describe what happened, expected behavior, or steps to reproduce...",
        required: true,
      },
    ],
    defaultAssignedGroupId: "group_support",
    defaultAiEmployeeId: "emp_kb_refresh",
    autoEscalateKeywords: ["outage", "chargeback", "cancel subscription", "talk to human", "fraud"],
  },
};

// =============================================================================
// Default RBAC Groups
// =============================================================================

export const DEFAULT_MEMBER_GROUPS: MemberGroup[] = [
  {
    id: "group_contractors",
    name: "Contractors & Vendor Support",
    streamType: "contractors",
    description: "Manages contractor work orders, vendor invoice disputes, W9 compliance, and field dispatch.",
    color: "#F5A623",
    permissions: ["tickets.view", "tickets.reply", "contractors.manage", "invoices.approve", "forgev8.dispatch"],
    memberEmails: [],
    isSystem: true,
    createdAt: "2026-08-01T10:00:00Z",
  },
  {
    id: "group_enquiries",
    name: "Solutions & Architecture Desk",
    streamType: "enquiries",
    description: "Evaluates pre-sales technical requirements, RAG vector topologies, and SLA contracts.",
    color: "#4D9FFF",
    permissions: ["tickets.view", "tickets.reply", "knowledge.curate", "leads.qualify"],
    memberEmails: [],
    isSystem: true,
    createdAt: "2026-08-01T10:00:00Z",
  },
  {
    id: "group_support",
    name: "Customer Support & Triage Lead",
    streamType: "customers",
    description: "Tier 1 & Tier 2 customer support, billing reconciliations, OrderV8 credit voucher dispatches.",
    color: "#2ED8B6",
    permissions: ["tickets.view", "tickets.reply", "tickets.escalate", "refunds.issue", "forgev8.dispatch"],
    memberEmails: [],
    isSystem: true,
    createdAt: "2026-08-01T10:00:00Z",
  },
  {
    id: "group_staff",
    name: "General Staff",
    streamType: "all",
    description: "Internal operations staff with read-only knowledge and internal ticket handoff access.",
    color: "#8E9AA8",
    permissions: ["tickets.view", "knowledge.read"],
    memberEmails: [],
    isSystem: true,
    createdAt: "2026-08-01T10:00:00Z",
  },
  {
    id: "group_admin",
    name: "Platform Administrators & CX Leads",
    streamType: "all",
    description: "Full super-admin permissions to configure AI guardrails, BYOM, ForgeGW, and team RBAC.",
    color: "#E5484D",
    permissions: [
      "tickets.view",
      "tickets.reply",
      "tickets.delete",
      "orderv8.refund",
      "governance.admin",
      "byom.manage",
      "forgev8.dispatch",
      "groups.manage",
    ],
    memberEmails: [],
    isSystem: true,
    createdAt: "2026-08-01T10:00:00Z",
  },
];

// =============================================================================
// Default AI Chat Guardrails
// =============================================================================

export const DEFAULT_AI_GUARDRAILS: AiChatGuardrailConfig = {
  defaultChatRouting: "ai_first",
  enabledStreams: ["contractors", "enquiries", "customers"],
  maxAutonomousRefundAmount: 500, // Maximum $ refund AI can issue autonomously without supervisor
  escalateOnSentimentBelow: 0.45, // Trigger human escalation if sentiment drops below 0.45
  bannedTopics: [
    "Internal employee salaries and compensation",
    "Security vulnerability zero-day disclosures",
    "Legal settlement guarantees",
    "Raw database credentials or API keys",
  ],
  escalationKeywords: [
    "lawyer",
    "attorney",
    "sue",
    "fraud",
    "supervisor",
    "manager",
    "human agent",
    "speak to representative",
    "dispute charge",
  ],
  requireHumanForBilling: false,
  requireHumanForContractorPayout: true,
  enableRAGGrounding: true,
};

// =============================================================================
// In-memory chat configuration; never an authority for live staff presence.
// Chat sessions and messages live in the chat repository, not here.
// =============================================================================

export interface OnlineStaffMember {
  email: string;
  name: string;
  avatar: string;
  groupIds: string[];
  isOnline: boolean;
  activeChatCount: number;
}

let activeGroups: MemberGroup[] = [...DEFAULT_MEMBER_GROUPS];
let activeGuardrails: AiChatGuardrailConfig = { ...DEFAULT_AI_GUARDRAILS };

// =============================================================================
// Tenant-Specific Workflows & Distinctions (e.g. Asun Palace Store vs Corporate)
// =============================================================================

export function isAsunPalaceTenant(tenantIdentifier?: string | null): boolean {
  if (!tenantIdentifier) return false;
  const norm = tenantIdentifier.toLowerCase().trim();
  return (
    norm.includes("asun-palace") ||
    norm === "apalace" ||
    norm.includes("asun_palace") ||
    norm.includes("asunpalace")
  );
}

export const ASUN_PALACE_CHAT_WORKFLOWS: Record<ChatStreamType, ChatWorkflowConfig> = {
  ...DEFAULT_CHAT_WORKFLOWS,
  enquiries: {
    ...DEFAULT_CHAT_WORKFLOWS.enquiries,
    title: "Store Enquiries & Menu Help",
    subtitle: "Store menu items, allergens, opening hours, catering, and guest inquiries",
    intakeFields: [
      {
        id: "name",
        name: "name",
        label: "Your Name",
        type: "text",
        placeholder: "e.g. John Doe",
        required: true,
      },
      {
        id: "email",
        name: "email",
        label: "Contact Email",
        type: "email",
        placeholder: "john@example.com",
        required: true,
      },
      {
        id: "company",
        name: "company",
        label: "Company / Organization (Optional)",
        type: "text",
        placeholder: "Optional (e.g. Guest Shopper / Event Org)",
        required: false,
      },
      {
        id: "enquiryType",
        name: "enquiryType",
        label: "Inquiry Type",
        type: "select",
        required: true,
        options: [
          "Store Menu, Hours & General Inquiries",
          "Order Status, Delivery & Tracking",
          "Returns, Refunds & Policies",
          "Catering & Bulk Food Orders",
          "Other Question",
        ],
      },
      {
        id: "details",
        name: "details",
        label: "How can we help?",
        type: "textarea",
        placeholder: "Ask us anything about our store, menu, or placing an order...",
        required: true,
      },
    ],
  },
  customers: {
    ...DEFAULT_CHAT_WORKFLOWS.customers,
    title: "Order Care & Support",
    subtitle: "Food orders, delivery updates, returns, and customer care",
    intakeFields: [
      {
        id: "name",
        name: "name",
        label: "Full Name",
        type: "text",
        placeholder: "Full name",
        required: true,
      },
      {
        id: "email",
        name: "email",
        label: "Account / Order Email",
        type: "email",
        placeholder: "name@example.com",
        required: true,
      },
      {
        id: "accountOrOrderId",
        name: "accountOrOrderId",
        label: "Order ID (Optional)",
        type: "text",
        placeholder: "Order ID (leave blank if lost)",
        required: false,
      },
      {
        id: "issueType",
        name: "issueType",
        label: "Support Category",
        type: "select",
        required: true,
        options: [
          "Order Status, Delivery & Tracking",
          "Returns, Refunds & Damaged Items",
          "Billing, Invoices & Receipt Request",
          "Store Menu & Allergen Question",
          "General Customer Inquiry",
        ],
      },
      {
        id: "urgency",
        name: "urgency",
        label: "Urgency",
        type: "select",
        required: true,
        options: ["Normal", "High (Active Delivery)", "Critical (Missing Order / Urgent)"],
      },
      {
        id: "details",
        name: "details",
        label: "Issue Details",
        type: "textarea",
        placeholder: "Provide any additional details or your phone number to help us locate your order...",
        required: true,
      },
    ],
  },
};

let activeWorkflows: Record<ChatStreamType, ChatWorkflowConfig> = { ...DEFAULT_CHAT_WORKFLOWS };

// =============================================================================
// Service Functions
// =============================================================================

export class ChatWorkflowService {
  /**
   * Get workflow configuration for all streams or a specific stream
   */
  static getWorkflows(tenantSlug?: string | null): Record<ChatStreamType, ChatWorkflowConfig> {
    if (isAsunPalaceTenant(tenantSlug)) {
      return ASUN_PALACE_CHAT_WORKFLOWS;
    }
    return activeWorkflows;
  }

  static getWorkflow(stream: ChatStreamType, tenantSlug?: string | null): ChatWorkflowConfig {
    if (isAsunPalaceTenant(tenantSlug)) {
      return ASUN_PALACE_CHAT_WORKFLOWS[stream] || activeWorkflows[stream] || DEFAULT_CHAT_WORKFLOWS[stream];
    }
    return activeWorkflows[stream] || DEFAULT_CHAT_WORKFLOWS[stream];
  }

  static updateWorkflow(stream: ChatStreamType, config: Partial<ChatWorkflowConfig>): ChatWorkflowConfig {
    activeWorkflows[stream] = {
      ...activeWorkflows[stream],
      ...config,
    };
    return activeWorkflows[stream];
  }

  // ===========================================================================
  // Group & RBAC Management
  // ===========================================================================

  static listGroups(): MemberGroup[] {
    return activeGroups;
  }

  static createGroup(group: Omit<MemberGroup, "id" | "createdAt">): MemberGroup {
    const newGroup: MemberGroup = {
      ...group,
      id: `group_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    activeGroups.push(newGroup);
    return newGroup;
  }

  static updateGroup(groupId: string, updates: Partial<MemberGroup>): MemberGroup {
    const idx = activeGroups.findIndex((g) => g.id === groupId);
    if (idx === -1) throw new Error("Group not found");
    activeGroups[idx] = { ...activeGroups[idx], ...updates };
    return activeGroups[idx];
  }

  static deleteGroup(groupId: string): boolean {
    const idx = activeGroups.findIndex((g) => g.id === groupId);
    if (idx === -1) return false;
    activeGroups.splice(idx, 1);
    return true;
  }

  // ===========================================================================
  // Staff Presence & Online Status
  // ===========================================================================

  static listStaffPresence(): OnlineStaffMember[] {
    // Retained as a fail-closed compatibility read. Use /api/presence for real
    // tenant-scoped leases; never reconstruct presence from local data.
    return [];
  }

  static toggleStaffOnline(_email: string, _isOnline: boolean): never {
    throw new Error("Use the authenticated presence endpoint; local online toggles are not supported.");
  }

  // ===========================================================================
  // AI Guardrails Configuration
  // ===========================================================================

  static getGuardrails(): AiChatGuardrailConfig {
    return activeGuardrails;
  }

  static updateGuardrails(updates: Partial<AiChatGuardrailConfig>): AiChatGuardrailConfig {
    activeGuardrails = { ...activeGuardrails, ...updates };
    return activeGuardrails;
  }
}
