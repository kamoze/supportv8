"use client";

import React from "react";
import { Shield, Clock } from "@/components/ui/FlatIcon";

interface WorkforceApprovalsViewProps {
  onNotify?: (text: string, type?: "success" | "error" | "info") => void;
}

/**
 * Workforce approvals.
 *
 * There is no approvals source yet: nothing in SupportV8 queues an action for
 * sign-off, and a decision made here was never saved or audited. Until a
 * tenant-scoped queue exists, the page states that plainly instead of showing
 * sample requests or buttons that only change the screen.
 */
export function WorkforceApprovalsView(_props: WorkforceApprovalsViewProps) {
  return (
    <div className="space-y-6 w-full">
      <div className="card p-6 bg-gradient-to-r from-[#121A24] via-[#15202E] to-[#121A24] border-[var(--line)] flex items-center gap-2">
        <span className="p-2 rounded-xl bg-[#2ED8B6]/15 text-[#2ED8B6] border border-[#2ED8B6]/30 shadow-sm">
          <Shield className="w-5 h-5" />
        </span>
        <h1 className="text-xl font-bold text-[#EAF1F8] tracking-tight">Workforce Approvals</h1>
      </div>

      <div className="card p-12 rounded-2xl border border-dashed border-[var(--line)] bg-[#0E1520] text-center space-y-3" data-testid="approvals-empty">
        <div className="w-12 h-12 rounded-2xl bg-[#18222E] text-[#8E9AA8] flex items-center justify-center mx-auto">
          <Clock className="w-6 h-6" />
        </div>
        <h2 className="text-sm font-bold text-[#EAF1F8]">No approvals waiting</h2>
        <p className="text-xs text-[#8E9AA8] max-w-md mx-auto">
          Actions your AI employees need a person to sign off will appear here, with the decision recorded in Audit.
        </p>
      </div>
    </div>
  );
}
