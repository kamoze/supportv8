import type { ToolCallDefinition, ToolExecutionResult, AgentContext } from "../types";
import { ForgeSymphonyClient, KnowledgeV8Client, DominionClient } from "@/lib/services/interservice-client";
import { enqueueSupportTriage } from "@/lib/temporal/client";
import { WorkforceSpine } from "@/lib/workforce-spine/orchestrator";
import { WorkforceGovernance } from "@/lib/workforce-spine/governance";

/** A dollar amount the customer stated ("$40", "40.50 USD", "40 dollars"), or undefined. Never a default. */
export function requestedAmountUsd(message: string): number | undefined {
  const num = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,7}(?:\.\d{1,2})?)`;
  const match = new RegExp(String.raw`\$\s?${num}(?!\d|,\d)|\b${num}\s?(?:usd|dollars?)\b`, "i").exec(message);
  const raw = match?.[1] ?? match?.[2];
  if (!raw) return undefined;
  const amount = Number(raw.replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

export class ToolPlanner {
  /**
   * Plans which tools (if any) should be invoked based on customer intent
   */
  static planTools(context: AgentContext): ToolCallDefinition[] {
    const lastMsg = context.conversationHistory[context.conversationHistory.length - 1]?.content || "";
    const lower = lastMsg.toLowerCase();
    const plannedTools: ToolCallDefinition[] = [];

    if (lower.includes("refund") || lower.includes("credit") || lower.includes("reimburse")) {
      // The amount is only what the customer asked for. With none stated, no amount is sent and the approving
      // workspace admin sets it; the email is only the customer's own.
      const amountUsd = requestedAmountUsd(lastMsg);
      plannedTools.push({
        name: "order_refund",
        arguments: {
          tenantId: context.tenantId,
          ...(amountUsd !== undefined ? { amountUsd } : {}),
          ...(context.customer.email ? { customerEmail: context.customer.email } : {}),
          reason: "Customer requested a refund",
        },
      });
    }

    const tenantStr = (context.tenantId || "").toLowerCase();
    const isRetailOrderTenant =
      tenantStr.includes("asun-palace") ||
      tenantStr === "apalace" ||
      tenantStr.includes("asun") ||
      tenantStr.includes("store");

    if (
      isRetailOrderTenant &&
      (lower.includes("order") ||
        lower.includes("track") ||
        lower.includes("delivery") ||
        lower.includes("package") ||
        lower.includes("where is") ||
        lower.includes("status") ||
        lower.includes("lookup"))
    ) {
      plannedTools.push({
        name: "order_lookup",
        arguments: {
          tenantId: context.tenantId,
          orderId:
            (context.intakeData?.accountOrOrderId as string) ||
            (context.intakeData?.orderId as string) ||
            (context.intakeData?.workOrderNumber as string) ||
            undefined,
          email: context.customer.email || (context.intakeData?.email as string) || undefined,
          customerName: context.customer.name || (context.intakeData?.name as string) || undefined,
          query: lastMsg,
        },
      });
    }

    if (lower.includes("pin") || lower.includes("lockbox") || lower.includes("gate code") || lower.includes("site access")) {
      plannedTools.push({
        name: "site_access_pin",
        arguments: {
          tenantId: context.tenantId,
          contractorId: (context.intakeData?.contractorId as string) || "VND-ACTIVE",
          siteId: "SITE-MAIN-ENTRANCE",
        },
      });
    }

    if (lower.includes("supervisor") || lower.includes("human") || lower.includes("escalate") || context.customer.sentimentScore < 0.45) {
      plannedTools.push({
        name: "human_escalate",
        arguments: {
          tenantId: context.tenantId,
          reason: "Customer sentiment threshold breach or explicit supervisor request",
          priority: "urgent",
        },
      });
    }

    return plannedTools;
  }

  /**
   * Executes a planned tool call through the Workforce Spine
   */
  static async executeTool(tool: ToolCallDefinition, context: AgentContext): Promise<ToolExecutionResult> {
    const startTime = Date.now();

    try {
      if (tool.name === "human_escalate") {
        await DominionClient.emitAlert({
          tenantId: context.tenantId,
          severity: "high",
          title: `Live Human Chat Escalation: ${context.customer.name}`,
          description: (tool.arguments.reason as string) || "Human agent requested",
        });

        return {
          toolName: tool.name,
          success: true,
          result: {
            assignedGroup: "group_support",
            status: "transferred_to_human_queue",
            priority: "urgent",
          },
          executionTimeMs: Date.now() - startTime,
        };
      }

      // Tools act only as the workspace's own active Registry lead; without one nothing runs.
      const employee = await WorkforceGovernance.resolveEmployee(context.registry);
      if (!employee) {
        return {
          toolName: tool.name,
          success: false,
          result: { error: "No AI employee is hired for this workspace." },
          executionTimeMs: Date.now() - startTime,
        };
      }

      const spineRes = await WorkforceSpine.orchestrateAction({
        actionId: `act_${Date.now()}`,
        tenantId: context.tenantId,
        employee,
        stream: context.stream,
        operation:
          tool.name === "order_refund"
            ? "orderv8.refund"
            : tool.name === "order_lookup"
            ? "orderv8.order_lookup"
            : tool.name === "site_access_pin"
            ? "contractor.site_pin"
            : tool.name,
        payload: tool.arguments,
        sessionId: context.sessionId,
      });

      return {
        toolName: tool.name,
        success: spineRes.success,
        result: spineRes.output,
        executionTimeMs: spineRes.executionTimeMs,
      };
    } catch (err: any) {
      return {
        toolName: tool.name,
        success: false,
        result: { error: err.message || "Tool execution failed" },
        executionTimeMs: Date.now() - startTime,
      };
    }
  }
}
