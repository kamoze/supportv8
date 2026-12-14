"use client";

import React from "react";
import { CheckCircle2, ArrowRight } from "@/components/ui/FlatIcon";
import type { MarketplacePlan } from "@/lib/types/marketplace-types";

interface MarketplacePlansViewProps {
  /** Forge Gateway's tiers for this workspace's account (GET /api/marketplace). Never a local catalogue. */
  plans: MarketplacePlan[];
  /** Runtime's workspace address when Support was opened from Runtime; plans and credits are managed there. */
  runtimeUrl?: string;
}

function priceText(plan: MarketplacePlan): string | null {
  if (plan.priceMonthly === undefined || !plan.currency) return null;
  return `${new Intl.NumberFormat("en-US", { style: "currency", currency: plan.currency, currencyDisplay: "code" }).format(plan.priceMonthly)} / month`;
}

export function MarketplacePlansView({ plans, runtimeUrl }: MarketplacePlansViewProps) {
  return (
    <div className="space-y-6 w-full">
      <div className="space-y-2">
        <h1 className="text-2xl font-extrabold text-[#EAF1F8]">Plan</h1>
        <p className="text-sm text-[#B4C2D0]">
          Your plan and shared credits are managed in Runtime for the whole workspace.
        </p>
      </div>

      {!runtimeUrl ? (
        <div className="card p-5 rounded-2xl border border-[var(--line)] bg-[#0E1520] text-sm text-[#B4C2D0]">
          Open Support from Runtime to see this workspace&apos;s plan and credits.
        </div>
      ) : (
        <>
          {plans.length === 0 ? (
            <div className="card p-5 rounded-2xl border border-[var(--line)] bg-[#0E1520] text-sm text-[#B4C2D0]">
              Plans are unavailable right now. You can still view them in Runtime.
            </div>
          ) : (
            <div className="space-y-3">
              {plans.map((plan) => {
                const price = priceText(plan);
                return (
                  <div
                    key={plan.id}
                    className={`card p-5 rounded-2xl border w-full flex flex-col gap-2 ${
                      plan.isCurrent ? "bg-[#121A24] border-2 border-[#2ED8B6]" : "bg-[#0E1520] border-[var(--line)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-bold text-[#EAF1F8]">{plan.name}</h3>
                      {plan.isCurrent && (
                        <span className="flex items-center gap-1.5 text-xs font-bold text-[#4CC38A]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Current plan</span>
                        </span>
                      )}
                    </div>
                    {price && <p className="text-lg font-extrabold text-[#EAF1F8] font-mono">{price}</p>}
                    <p className="text-xs font-mono text-[#2ED8B6]">{plan.credits.toLocaleString()} credits per month</p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-col gap-3">
            <a
              href={`${runtimeUrl}/settings/plan`}
              className="btn btn-primary w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <span>Change plan in Runtime</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
            <a
              href={`${runtimeUrl}/settings/credits`}
              className="btn btn-secondary w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <span>Buy credits in Runtime</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </>
      )}
    </div>
  );
}
