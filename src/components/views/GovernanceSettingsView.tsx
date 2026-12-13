"use client";

import React, { useState, useEffect } from "react";
import {
  Settings,
  Shield,
  Key,
  Database,
  Lock,
  Zap,
  Globe,
  Sliders,
  CheckCircle2,
  RefreshCw,
  Eye,
  EyeOff,
  Bot,
  Cpu,
  Server,
  Layers,
  Sparkles,
  Copy,
  Check,
  Radio,
  Clock,
  AlertTriangle,
  FileCode,
  Plus,
  Volume2,
  VolumeX,
  ArrowRight,
} from "@/components/ui/FlatIcon";
import type { TenantSettingConfig } from "@/lib/types/marketplace-types";
import type { ChatStreamType } from "@/lib/types";
import { ChatWorkflowService } from "@/lib/services/chat-workflow-service";
import { soundAlertService } from "@/lib/services/sound-alert-service";

interface GovernanceSettingsViewProps {
  settings: TenantSettingConfig;
  onUpdateSettings: (updates: Partial<TenantSettingConfig>) => void;
  onNotify?: (msg: string, type?: "success" | "error" | "info") => void;
  /**
   * The tenant's stored AI mode (tenant policy). When given it wins over the
   * workspace settings copy; null means the tenant has not set one.
   */
  tenantOperatingMode?: "observe" | "copilot" | "autonomous" | null;
}

export function GovernanceSettingsView({
  settings,
  onUpdateSettings,
  onNotify,
  tenantOperatingMode,
}: GovernanceSettingsViewProps) {
  const [activeSettingsTab, setActiveSettingsTab] = useState<"guardrails" | "api_tokens" | "general">("guardrails");

  // Issued Tokens & API Credentials State
  // Issued API keys. None are issued from this page, so the list is empty.
  const [issuedTokens, setIssuedTokens] = useState<Array<{
    id: string;
    name: string;
    tokenSecret: string;
    maskedSecret: string;
    scopes: string[];
    expiresAt: string;
    createdAt: string;
    lastUsedAt: string;
    status: "active" | "revoked";
  }>>([]);

  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  const handleCopyToken = (id: string, secret: string) => {
    if (typeof navigator !== "undefined") {
      navigator.clipboard.writeText(secret);
      setCopiedTokenId(id);
      setTimeout(() => setCopiedTokenId(null), 2000);
    }
  };

  const handleRevokeToken = (id: string) => {
    setIssuedTokens((prev) =>
      prev.map((t) => (t.id === id ? { ...t, status: "revoked" as const } : t))
    );
  };

  // AI Chat Guardrails State
  const [guardrails, setGuardrails] = useState(ChatWorkflowService.getGuardrails());
  const [newKeyword, setNewKeyword] = useState("");

  // Audio & Sound Alerts State
  const [soundConfig, setSoundConfig] = useState(() => soundAlertService.getConfig());
  useEffect(() => {
    return soundAlertService.subscribe((cfg) => setSoundConfig(cfg));
  }, []);

  // General & Security
  const [workspaceName, setWorkspaceName] = useState<string>(settings.workspaceName || "");
  const [webhookUrl, setWebhookUrl] = useState<string>(settings.webhookUrl || "");
  // Never default to a mode the tenant did not choose: null shows "Not set".
  const [operatingMode, setOperatingMode] = useState<"observe" | "copilot" | "autonomous" | null>(
    tenantOperatingMode !== undefined ? tenantOperatingMode : settings.operatingMode || null
  );
  useEffect(() => {
    if (tenantOperatingMode !== undefined) setOperatingMode(tenantOperatingMode);
  }, [tenantOperatingMode]);
  const [retentionDays, setRetentionDays] = useState<number>(settings.dataRetentionDays || 90);
  const [autoEscalate, setAutoEscalate] = useState<boolean>(settings.autoEscalateFrustrated ?? true);
  const [requireApproval, setRequireApproval] = useState<boolean>(
    settings.requireApprovalForBroadcast ?? false
  );

  const handleSaveAll = () => {
    onUpdateSettings({
      workspaceName,
      webhookUrl,
      ...(operatingMode ? { operatingMode } : {}),
      dataRetentionDays: retentionDays,
      autoEscalateFrustrated: autoEscalate,
      requireApprovalForBroadcast: requireApproval,
    });
  };

  return (
    <div className="space-y-6 w-full">
      {/* Top Banner */}
      <div className="card p-6 bg-gradient-to-r from-[#121A24] via-[#15202E] to-[#121A24] border-[var(--line)] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-[#2ED8B6]/15 text-[#2ED8B6] border border-[#2ED8B6]/30">
              <Settings className="w-5 h-5" />
            </span>
            <h1 className="text-lg font-bold text-[#EAF1F8]">Governance Settings</h1>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSaveAll}
          className="btn btn-primary px-5 py-2.5 text-xs font-bold flex items-center gap-2 shadow-lg cursor-pointer self-start md:self-auto shrink-0"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>Save All Settings</span>
        </button>
      </div>

      {/* Model access: Forge Gateway only (owner, 2026-12-13). Support holds no provider key and no model list. */}
      <div className="p-4 rounded-2xl bg-[#141C26] border border-[var(--line)] space-y-1">
        <span className="text-xs font-bold text-[#EAF1F8] flex items-center gap-2">
          <Zap className="w-3.5 h-3.5 text-[#2ED8B6]" />
          <span>Model access</span>
        </span>
        <p className="text-xs text-[#B4C2D0] leading-relaxed">
          Support&apos;s AI employees answer through Forge Gateway. Every answer is metered and taken from this
          workspace&apos;s shared credits. Support does not call a model provider directly.
        </p>
      </div>

      {/* Settings Navigation Tabs */}
      <div className="flex flex-wrap items-center p-1 rounded-xl bg-[#18222E] border border-[var(--line)] gap-1">
        {[
          { id: "guardrails", label: "Chat Guardrails", icon: Bot },
          { id: "api_tokens", label: "API Keys", icon: Key },
          { id: "general", label: "Workspace Security", icon: Shield },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSettingsTab(tab.id as any)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                activeSettingsTab === tab.id
                  ? "bg-[#2ED8B6] text-[#04201C] shadow-sm"
                  : "text-[#6B7C8D] hover:text-[#EAF1F8]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ========================================================================= */}
      {/* TAB 4: AI CHAT GUARDRAILS & ROUTING RULES */}
      {/* ========================================================================= */}
      {activeSettingsTab === "guardrails" && (
        <div className="card p-6 rounded-2xl border-[var(--line)] bg-[#121A24] space-y-6">
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#EAF1F8] font-mono flex items-center gap-2">
                <Bot className="w-4 h-4 text-[#2ED8B6]" />
                <span>Chat Guardrails</span>
              </h3>
            </div>
            <span className="pill ok text-[10px] font-mono">Guardrails Active</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
            {/* Enabled Streams */}
            <div className="space-y-3">
              <label className="text-[#6B7C8D] font-mono block uppercase text-[10px]">
                Autonomous AI Channels
              </label>
              <div className="space-y-2">
                {[
                  { id: "contractors", label: "Contractors & Vendors Desk", desc: "Work order triage & emergency lockbox PINs" },
                  { id: "enquiries", label: "General Enquiries Desk", desc: "Knowledge graph citations & pre-sales" },
                  { id: "customers", label: "Customers & Clients Desk", desc: "OrderV8 refund vouchers & account support" },
                ].map((st) => {
                  const isEnabled = guardrails.enabledStreams.includes(st.id as any);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        const next = isEnabled
                          ? guardrails.enabledStreams.filter((s) => s !== st.id)
                          : [...guardrails.enabledStreams, st.id as ChatStreamType];
                        const updated = ChatWorkflowService.updateGuardrails({ enabledStreams: next });
                        setGuardrails({ ...updated });
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                        isEnabled
                          ? "bg-[#2ED8B6]/15 border-[#2ED8B6] text-[#EAF1F8]"
                          : "bg-[#18222E] border-[var(--line)] text-[#6B7C8D]"
                      }`}
                    >
                      <div className={`w-4 h-4 rounded border mt-0.5 flex items-center justify-center shrink-0 ${
                        isEnabled ? "bg-[#2ED8B6] border-[#2ED8B6] text-[#090E15]" : "border-[#6B7C8D]"
                      }`}>
                        {isEnabled && <Check className="w-3 h-3" />}
                      </div>
                      <div>
                        <div className="font-bold">{st.label}</div>
                        <div className="text-[10px] text-[#8E9AA8]">{st.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Thresholds & Controls */}
            <div className="space-y-4">
              <div>
                <label className="text-[#6B7C8D] block mb-1 font-mono">
                  Max Autonomous Refund Cap ($ USD)
                </label>
                <input
                  type="number"
                  value={guardrails.maxAutonomousRefundAmount}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const updated = ChatWorkflowService.updateGuardrails({ maxAutonomousRefundAmount: val });
                    setGuardrails({ ...updated });
                  }}
                  className="w-full bg-[#18222E] text-[#EAF1F8] p-2.5 rounded-xl border border-[var(--line-2)] font-mono focus:outline-none focus:border-[#2ED8B6]"
                />
                <span className="text-[10px] text-[#6B7C8D] font-mono mt-1 block">
                  Refunds above this value require mandatory supervisor approval.
                </span>
              </div>

              <div>
                <label className="text-[#6B7C8D] block mb-1 font-mono">
                  Sentiment Escalation Floor: <strong className="text-[#2ED8B6]">{guardrails.escalateOnSentimentBelow}</strong>
                </label>
                <input
                  type="range"
                  min="0.1"
                  max="0.9"
                  step="0.05"
                  value={guardrails.escalateOnSentimentBelow}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const updated = ChatWorkflowService.updateGuardrails({ escalateOnSentimentBelow: val });
                    setGuardrails({ ...updated });
                  }}
                  className="w-full accent-[#2ED8B6]"
                />
                <span className="text-[10px] text-[#6B7C8D] font-mono mt-1 block">
                  Auto-escalates chat to human queue if customer sentiment drops below floor.
                </span>
              </div>

              <div className="pt-2 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guardrails.requireHumanForContractorPayout}
                    onChange={(e) => {
                      const updated = ChatWorkflowService.updateGuardrails({ requireHumanForContractorPayout: e.target.checked });
                      setGuardrails({ ...updated });
                    }}
                    className="accent-[#2ED8B6]"
                  />
                  <span className="text-xs text-[#EAF1F8]">Mandatory Human Review for Contractor Invoice Payouts</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={guardrails.enableRAGGrounding}
                    onChange={(e) => {
                      const updated = ChatWorkflowService.updateGuardrails({ enableRAGGrounding: e.target.checked });
                      setGuardrails({ ...updated });
                    }}
                    className="accent-[#2ED8B6]"
                  />
                  <span className="text-xs text-[#EAF1F8]">Enforce 1536-Dim Vector Topology Grounding on AI Responses</span>
                </label>
              </div>
            </div>
          </div>

          {/* Default Inbound Chat Routing Mode */}
          <div className="space-y-2 pt-4 border-t border-[var(--line)]">
            <label className="text-[#6B7C8D] font-mono block uppercase text-[10px] font-bold">
              Default Inbound Live Chat Routing Engine
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  const updated = ChatWorkflowService.updateGuardrails({ defaultChatRouting: "ai_first" });
                  setGuardrails({ ...updated });
                }}
                className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start justify-between ${
                  (guardrails.defaultChatRouting || "ai_first") === "ai_first"
                    ? "bg-[#2ED8B6]/10 border-[#2ED8B6] shadow-sm ring-1 ring-[#2ED8B6]/30"
                    : "bg-[#141C26] border-[var(--line)] opacity-70 hover:opacity-100 hover:border-[var(--line-2)]"
                }`}
              >
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[#EAF1F8] flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5 text-[#2ED8B6]" />
                    <span>AI Autonomous Agent (Default First)</span>
                  </span>
                  <p className="text-[10px] text-[#B4C2D0]">
                    Configured active AI employees triage, synthesize knowledge citations, and resolve issues autonomously.
                  </p>
                </div>
                <span
                  className={`pill text-[9px] font-mono shrink-0 ml-2 ${
                    (guardrails.defaultChatRouting || "ai_first") === "ai_first"
                      ? "ok font-bold"
                      : "text-[#6B7C8D]"
                  }`}
                >
                  {(guardrails.defaultChatRouting || "ai_first") === "ai_first" ? "ACTIVE" : "SELECT"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const updated = ChatWorkflowService.updateGuardrails({ defaultChatRouting: "direct_human" });
                  setGuardrails({ ...updated });
                }}
                className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start justify-between ${
                  guardrails.defaultChatRouting === "direct_human"
                    ? "bg-[#4D9FFF]/10 border-[#4D9FFF] shadow-sm ring-1 ring-[#4D9FFF]/30"
                    : "bg-[#141C26] border-[var(--line)] opacity-70 hover:opacity-100 hover:border-[var(--line-2)]"
                }`}
              >
                <div className="space-y-1">
                  <span className="text-xs font-bold text-[#EAF1F8] flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-[#4D9FFF]" />
                    <span>Direct Human Staff Queue (Live Operator First)</span>
                  </span>
                  <p className="text-[10px] text-[#B4C2D0]">
                    Incoming chat requests bypass AI triage and alert on-call human support agents directly in the Work Desk queue.
                  </p>
                </div>
                <span
                  className={`pill text-[9px] font-mono shrink-0 ml-2 ${
                    guardrails.defaultChatRouting === "direct_human"
                      ? "border-[#4D9FFF]/50 text-[#4D9FFF] bg-[#4D9FFF]/15 font-bold"
                      : "text-[#6B7C8D]"
                  }`}
                >
                  {guardrails.defaultChatRouting === "direct_human" ? "ACTIVE" : "SELECT"}
                </span>
              </button>
            </div>
          </div>

          {/* Auto-Escalation Keywords */}
          <div className="space-y-2 pt-2 border-t border-[var(--line)]">
            <label className="text-[#6B7C8D] font-mono block uppercase text-[10px]">
              Live Escalation Trigger Keywords (Forces Human Handover)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {guardrails.escalationKeywords.map((kw, i) => (
                <span
                  key={i}
                  className="px-2.5 py-1 rounded-lg bg-[#E5484D]/10 border border-[#E5484D]/30 text-[11px] font-mono text-[#EAF1F8] flex items-center gap-1.5"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = guardrails.escalationKeywords.filter((_, idx) => idx !== i);
                      const updated = ChatWorkflowService.updateGuardrails({ escalationKeywords: next });
                      setGuardrails({ ...updated });
                    }}
                    className="text-[#E5484D] hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-2 max-w-sm">
              <input
                type="text"
                value={newKeyword}
                onChange={(e) => setNewKeyword(e.target.value)}
                placeholder="Add trigger keyword..."
                className="flex-1 bg-[#18222E] text-[#EAF1F8] p-2 rounded-xl border border-[var(--line-2)] text-xs focus:outline-none focus:border-[#2ED8B6]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newKeyword.trim()) return;
                  const next = [...guardrails.escalationKeywords, newKeyword.trim().toLowerCase()];
                  const updated = ChatWorkflowService.updateGuardrails({ escalationKeywords: next });
                  setGuardrails({ ...updated });
                  setNewKeyword("");
                }}
                className="btn btn-secondary px-3 py-2 text-xs font-mono cursor-pointer"
              >
                + Add
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: API KEYS & ACCESS CREDENTIALS (SUPPORTV8 INBOUND & SERVICE ACCESS) */}
      {/* ========================================================================= */}
      {activeSettingsTab === "api_tokens" && (
        <div className="space-y-6">
          <div className="card p-6 rounded-2xl border-[var(--line)] bg-[#121A24] space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--line)] pb-4">
              <div>
                <h3 className="text-sm font-bold text-[#EAF1F8] font-mono flex items-center gap-2">
                  <Key className="w-4 h-4 text-[#2ED8B6]" />
                  <span>API Keys</span>
                </h3>
              </div>

            </div>

            {/* Issued Tokens Table */}
            <div className="space-y-3">
              <div className="text-xs font-bold text-[#EAF1F8] font-mono flex items-center justify-between">
                <span>Active Issued Tokens ({issuedTokens.filter((t) => t.status === "active").length})</span>
                <span className="text-[10px] text-[#6B7C8D]">Cryptographically Signed SHA-256</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse font-mono">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-[#6B7C8D] text-[10px] uppercase">
                      <th className="py-2.5 px-3">Token Name &amp; Client</th>
                      <th className="py-2.5 px-3">Masked Secret</th>
                      <th className="py-2.5 px-3">Scopes</th>
                      <th className="py-2.5 px-3">Expires</th>
                      <th className="py-2.5 px-3">Last Active</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {issuedTokens.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 px-3 text-center text-[#6B7C8D]">
                          No API keys have been issued for this workspace.
                        </td>
                      </tr>
                    )}
                    {issuedTokens.map((tok) => {
                      const isRevoked = tok.status === "revoked";
                      return (
                        <tr key={tok.id} className={`hover:bg-[#18222E]/50 ${isRevoked ? "opacity-40" : ""}`}>
                          <td className="py-3 px-3">
                            <div className="font-bold text-[#EAF1F8] font-sans">{tok.name}</div>
                            <div className="text-[10px] text-[#6B7C8D] font-mono">{tok.id}</div>
                          </td>
                          <td className="py-3 px-3 text-[#2ED8B6] font-mono text-[11px]">
                            {tok.maskedSecret}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap gap-1">
                              {tok.scopes.map((s) => (
                                <span key={s} className="pill route text-[9px] py-0 px-1.5">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[#B4C2D0] text-[11px]">
                            {tok.expiresAt}
                          </td>
                          <td className="py-3 px-3 text-[#6B7C8D] text-[11px]">
                            {tok.lastUsedAt}
                          </td>
                          <td className="py-3 px-3 text-right">
                            {!isRevoked ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCopyToken(tok.id, tok.tokenSecret)}
                                  title="Copy Token Secret"
                                  className="p-1.5 rounded-lg bg-[#18222E] border border-[var(--line)] text-[#6B7C8D] hover:text-[#2ED8B6] cursor-pointer"
                                >
                                  {copiedTokenId === tok.id ? <Check className="w-3.5 h-3.5 text-[#2ED8B6]" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRevokeToken(tok.id)}
                                  title="Revoke Token"
                                  className="p-1.5 rounded-lg bg-[#18222E] border border-[var(--line)] text-[#6B7C8D] hover:text-[#E5484D] cursor-pointer"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="pill err text-[9px]">REVOKED</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 6: GENERAL WORKSPACE & RETENTION */}
      {/* ========================================================================= */}
      {activeSettingsTab === "general" && (
        <div className="space-y-6">
          {/* General Workspace Info */}
          <div className="card p-6 rounded-2xl border-[var(--line)] bg-[#121A24] space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h3 className="text-sm font-bold text-[#EAF1F8] font-mono flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#2ED8B6]" />
                <span>Workspace Information</span>
              </h3>
              <span className="pill ok text-[10px]">ORGANIZATION LEVEL</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="text-[#6B7C8D] block mb-1">Organization Name</label>
                <input
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  className="w-full bg-[#18222E] text-[#EAF1F8] p-2 rounded-lg border border-[var(--line-2)] focus:outline-none focus:border-[#2ED8B6]"
                />
              </div>

              <div>
                <label className="text-[#6B7C8D] block mb-1">Global Webhook Ingress URL</label>
                <input
                  type="text"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  className="w-full bg-[#18222E] text-[#EAF1F8] p-2 rounded-lg border border-[var(--line-2)] font-mono text-[11px] focus:outline-none focus:border-[#2ED8B6]"
                />
              </div>
            </div>
          </div>

          {/* Operating Mode */}
          <div className="card p-5 rounded-2xl border-[var(--line)] space-y-4 bg-[#121A24]">
            <div className="flex items-center gap-2 text-xs font-bold text-[#EAF1F8] border-b border-[var(--line)] pb-2">
              <Sliders className="w-4 h-4 text-[#2ED8B6]" />
              <span>Operating Autonomy Mode</span>
              {!operatingMode && <span className="ml-auto text-[10px] font-mono font-normal text-[#8E9AA8]">Not set</span>}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { id: "autonomous", label: "Autonomous", desc: "AI executes directly", icon: Bot },
                { id: "copilot", label: "Copilot", desc: "Agent approves drafts", icon: Zap },
                { id: "observe", label: "Observe", desc: "Read-only analytics", icon: Eye },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setOperatingMode(m.id as any)}
                    className={`p-3 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center gap-1.5 ${
                      operatingMode === m.id
                        ? "bg-[#2ED8B6]/15 border-[#2ED8B6] text-[#2ED8B6] font-bold"
                        : "bg-[#18222E] border-[var(--line)] text-[#6B7C8D] hover:text-[#EAF1F8]"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-xs">{m.label}</span>
                    <span className="text-[9px] opacity-75">{m.desc}</span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--line)] text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-[#EAF1F8]">Auto-Escalate Frustrated Users</div>
                  <div className="text-[10px] text-[#6B7C8D]">Instantly routes sentiment &lt; 0.35 to human tier 2</div>
                </div>
                <input
                  type="checkbox"
                  checked={autoEscalate}
                  onChange={(e) => setAutoEscalate(e.target.checked)}
                  className="w-4 h-4 accent-[#2ED8B6] cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--line)]">
                <div>
                  <div className="font-bold text-[#EAF1F8]">Require Human Approval for Broadcasts</div>
                  <div className="text-[10px] text-[#6B7C8D]">Outbound broadcasts must be signed off before sending</div>
                </div>
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="w-4 h-4 accent-[#2ED8B6] cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Sound & Audio Alerts Card */}
          <div className="card p-6 rounded-2xl border-[var(--line)] bg-[#121A24] space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <h3 className="text-sm font-bold text-[#EAF1F8] font-mono flex items-center gap-2">
                <Volume2 className="w-4 h-4 text-[#2ED8B6]" />
                <span>Sound Alerts</span>
              </h3>
              <span
                className={`pill text-[10px] ${
                  soundConfig.enabled ? "ok text-[#2ED8B6] border-[#2ED8B6]/40" : "text-[#6B7C8D]"
                }`}
              >
                {soundConfig.enabled ? "ACTIVE" : "MUTED"}
              </span>
            </div>

            <div className="space-y-4 text-xs">
              {/* Master Toggle */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#18222E] border border-[var(--line)]">
                <div>
                  <div className="font-bold text-[#EAF1F8]">Master Sound Alerts</div>
                  <div className="text-[11px] text-[#6B7C8D]">Enable or disable all audio notifications globally across this workspace</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = soundAlertService.toggleMaster();
                    if (next) void soundAlertService.playTestChatAlert();
                  }}
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer flex items-center ${
                    soundConfig.enabled ? "bg-[#2ED8B6]" : "bg-[#101722] border border-[var(--line)]"
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      soundConfig.enabled ? "translate-x-4 shadow" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {/* Per Event Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Incoming Tickets */}
                <div className="p-4 rounded-xl bg-[#18222E] border border-[var(--line)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-[#EAF1F8]">Incoming Tickets</div>
                      <div className="text-[11px] text-[#6B7C8D] flex items-center gap-1">
                        <span>Two-tone executive chime (D5</span>
                        <ArrowRight className="w-2.5 h-2.5 inline" />
                        <span>A5)</span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={soundConfig.ticketAlerts}
                      onChange={(e) => soundAlertService.updateConfig({ ticketAlerts: e.target.checked })}
                      className="w-4 h-4 accent-[#2ED8B6] cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void soundAlertService.playTestTicketAlert()}
                    className="btn btn-secondary text-xs px-3 py-1 flex items-center gap-1.5 cursor-pointer text-[#2ED8B6]"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Audition Ticket Chime</span>
                  </button>
                </div>

                {/* Incoming Chat */}
                <div className="p-4 rounded-xl bg-[#18222E] border border-[var(--line)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-[#EAF1F8]">Incoming Chat Messages</div>
                      <div className="text-[11px] text-[#6B7C8D]">Ascending double-pop messaging tone</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={soundConfig.chatAlerts}
                      onChange={(e) => soundAlertService.updateConfig({ chatAlerts: e.target.checked })}
                      className="w-4 h-4 accent-[#2ED8B6] cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void soundAlertService.playTestChatAlert()}
                    className="btn btn-secondary text-xs px-3 py-1 flex items-center gap-1.5 cursor-pointer text-[#2ED8B6]"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Audition Chat Pop</span>
                  </button>
                </div>
              </div>

              {/* Volume Slider */}
              <div className="p-3 rounded-xl bg-[#18222E] border border-[var(--line)] space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-[#8E9AA8]">NOTIFICATION VOLUME</span>
                  <span className="font-bold text-[#EAF1F8]">{Math.round(soundConfig.volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={soundConfig.volume}
                  onChange={(e) => soundAlertService.updateConfig({ volume: parseFloat(e.target.value) })}
                  className="w-full accent-[#2ED8B6] cursor-pointer h-2 bg-[#101722] rounded-lg"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
