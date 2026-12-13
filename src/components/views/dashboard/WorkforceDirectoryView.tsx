"use client";

import React from "react";
import { Bot, MessageSquare, Users } from "@/components/ui/FlatIcon";
import { EmployeeAvatar } from "@/components/chat-ui/EmployeeAvatar";

/** One of Support's employees as GET /api/workforce returns them (read from Registry). */
export interface SupportWorkforceMember {
  id: string;
  name: string;
  role: string;
  lead?: boolean;
  status: "active" | "paused" | "setting_up";
  avatarUrl?: string;
}

/** Support's lead as Registry's plan-bundle names her, and whether this workspace has her. */
export interface SupportWorkforceLead {
  name: string;
  role: string;
  avatarUrl?: string;
  added: boolean;
}

export interface WorkforceDirectoryViewProps {
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  workforce: SupportWorkforceMember[];
  /** Null until loaded, or when not opened from a Runtime workspace. */
  workforceLead: SupportWorkforceLead | null;
  /** Runtime's Marketplace for this workspace, when Support was opened from Runtime. */
  runtimeMarketplaceUrl?: string;
}

const STATUS_LABEL: Record<SupportWorkforceMember["status"], { label: string; tone: string }> = {
  active: { label: "Active", tone: "ok" },
  paused: { label: "Paused", tone: "warn" },
  setting_up: { label: "Setting up", tone: "warn" },
};

/**
 * Support's AI employees: only those Registry holds for this workspace (owner platform rules 1 and 5). The lead
 * reads "Not added" when Registry holds no hire for her (Collections #28 precedent); nothing is invented, priced or
 * hired here. Sections stack full width.
 */
export function WorkforceDirectoryView({ setActiveTab, workforce, workforceLead, runtimeMarketplaceUrl }: WorkforceDirectoryViewProps) {
  const leadMissing = workforceLead && !workforceLead.added;
  return (
    <div className="space-y-6">
      <div className="card p-6 rounded-2xl border-[var(--line)] flex items-center gap-2">
        <span className="p-2 rounded-xl bg-[#2ED8B6]/15 text-[#2ED8B6] border border-[#2ED8B6]/30 shadow-sm">
          <Users className="w-5 h-5" />
        </span>
        <h1 className="text-xl font-bold text-[#EAF1F8] tracking-tight">AI Employees</h1>
      </div>

      <div className="space-y-3">
        {leadMissing && (
          <div className="card p-5 rounded-2xl border border-dashed border-[var(--line-2)] bg-[#121A24] flex items-start gap-4">
            <EmployeeAvatar src={workforceLead.avatarUrl} name={workforceLead.name} role={workforceLead.role} size={64}
              className="w-16 h-16 rounded-2xl object-cover border border-[var(--line)] shrink-0" />
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[#EAF1F8]">{workforceLead.name}</h2>
                <span className="pill warn text-[10px]">Not added</span>
              </div>
              <p className="text-xs text-[#8E9AA8]">{workforceLead.role}</p>
              <p className="text-xs text-[#B4C2D0]">
                {workforceLead.name} arrives with your Support plan. Ask your workspace owner to add {workforceLead.name} in Runtime.
              </p>
              {runtimeMarketplaceUrl && (
                <a href={runtimeMarketplaceUrl} className="btn btn-secondary text-xs inline-flex items-center gap-1.5 mt-1">
                  Open Runtime Marketplace
                </a>
              )}
            </div>
          </div>
        )}

        {workforce.map((emp) => {
          const status = STATUS_LABEL[emp.status] ?? STATUS_LABEL.setting_up;
          return (
            <div key={emp.id} className="card p-5 rounded-2xl border-[var(--line)] bg-[#121A24] flex items-center gap-4">
              <EmployeeAvatar src={emp.avatarUrl} name={emp.name} role={emp.role} size={64}
                className="w-16 h-16 rounded-2xl object-cover border-2 border-[#2ED8B6]/50 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-[#EAF1F8] truncate">{emp.name}</h2>
                  {emp.lead && <span className="pill text-[10px]">Lead</span>}
                  <span className={`pill ${status.tone} text-[10px]`}><i className="dot"></i>{status.label}</span>
                </div>
                {emp.role && <p className="text-xs text-[#8E9AA8] truncate">{emp.role}</p>}
              </div>
              {emp.status === "active" && (
                <button type="button" onClick={() => setActiveTab("ask")}
                  className="btn btn-secondary py-1.5 px-3 text-xs flex items-center gap-1.5 cursor-pointer shrink-0">
                  <MessageSquare className="w-3.5 h-3.5 text-[#2ED8B6] shrink-0" />
                  <span>Chat</span>
                </button>
              )}
            </div>
          );
        })}

        {workforce.length === 0 && !leadMissing && (
          <div className="card p-6 rounded-2xl border border-dashed border-[var(--line-2)] bg-[#121A24] text-center space-y-2">
            <div className="mx-auto w-10 h-10 rounded-xl bg-[#2ED8B6]/10 text-[#2ED8B6] flex items-center justify-center border border-[#2ED8B6]/20">
              <Bot className="w-5 h-5" />
            </div>
            <p className="text-xs text-[#8E9AA8] max-w-md mx-auto">
              {workforceLead === null
                ? "Open Support from your Runtime workspace to see its AI employees."
                : "This workspace has no AI employees in Support yet."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
