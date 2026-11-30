"use client";

import React from "react";
import { Layers } from "@/components/ui/FlatIcon";

interface WorkforceWorkflowsViewProps {
  onNotify?: (text: string, type?: "success" | "error" | "info") => void;
}

/**
 * Workforce workflows.
 *
 * There is no workflow store or runner behind this page yet. It used to show
 * built-in starter pipelines and report a successful run after a timer. Until
 * workflows are loaded from a tenant-scoped source, the page states that
 * plainly instead of showing sample pipelines or a run that does nothing.
 */
export function WorkforceWorkflowsView(_props: WorkforceWorkflowsViewProps) {
  return (
    <div className="space-y-6 w-full">
      <div className="card p-6 bg-gradient-to-r from-[#121A24] via-[#15202E] to-[#121A24] border-[var(--line)] flex items-center gap-2">
        <span className="p-2 rounded-xl bg-[#2ED8B6]/15 text-[#2ED8B6] border border-[#2ED8B6]/30 shadow-sm">
          <Layers className="w-5 h-5" />
        </span>
        <h1 className="text-xl font-bold text-[#EAF1F8] tracking-tight">Workforce Workflows</h1>
      </div>

      <div className="card p-12 rounded-2xl border border-dashed border-[var(--line)] bg-[#0E1520] text-center space-y-3" data-testid="workflows-empty">
        <div className="w-12 h-12 rounded-2xl bg-[#18222E] text-[#8E9AA8] flex items-center justify-center mx-auto">
          <Layers className="w-6 h-6" />
        </div>
        <h2 className="text-sm font-bold text-[#EAF1F8]">No workflows yet</h2>
        <p className="text-xs text-[#8E9AA8] max-w-md mx-auto">
          Workflows you build for this workspace will appear here with their run history.
        </p>
      </div>
    </div>
  );
}
