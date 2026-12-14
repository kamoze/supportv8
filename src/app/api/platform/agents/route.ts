import { NextResponse } from "next/server";
import { AgentPlatform, type AgentClass } from "@/lib/chatbot/platform/agent-platform";
import { InteractiveRunner } from "@/lib/chatbot/platform/interactive-runner";
import { AutonomousRunner } from "@/lib/chatbot/platform/autonomous-runner";
import { WorkforceGovernance } from "@/lib/workforce-spine/governance";
import { sessionContext } from "@/lib/api/session-tenant";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const missing = (field: string) => NextResponse.json({ error: `${field} is required` }, { status: 400 });

// Every branch runs for the signed-in workspace only: the tenant comes from the verified session, never from the
// body or query, and a request without one is refused before anything is read or dispatched.
export async function GET(request: Request) {
  const ctx = await sessionContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const { searchParams } = new URL(request.url);
  const filterClass = searchParams.get("class") as AgentClass | null;

  const agents = filterClass ? AgentPlatform.listByClass(filterClass) : AgentPlatform.listAgents();

  const interactive = agents.filter((a) => a.agentClass === "interactive");
  const autonomous = agents.filter((a) => a.agentClass === "autonomous");

  return NextResponse.json({
    success: true,
    platform: "ServiceV8 Agent Platform",
    summary: {
      totalAgents: agents.length,
      interactiveAgentsCount: interactive.length,
      autonomousAgentsCount: autonomous.length,
    },
    matrix: {
      interactive: {
        chatbot: interactive.find((a) => a.role === "chatbot"),
        copilot: interactive.find((a) => a.role === "copilot"),
        assistant: interactive.find((a) => a.role === "assistant"),
      },
      autonomous: {
        // AI employees are the workspace's Registry hires (GET /api/workforce), never a list held here.
        aiEmployees: [],
        aiIntern: autonomous.find((a) => a.role === "ai_intern"),
        backgroundAgent: autonomous.find((a) => a.role === "background_agent"),
      },
    },
    allAgents: agents,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(request: Request) {
  const ctx = await sessionContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const tenantId = ctx.tenantId;
  const registry = ctx.registry ? { accountId: ctx.registry.accountId, tenantId: ctx.registry.tenantId } : undefined;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { agentClass, role } = body;
    const stream = body.stream === "contractors" || body.stream === "enquiries" ? body.stream : "customers";

    // 1. Interactive Agent Dispatch
    if (agentClass === "interactive" || role === "copilot") {
      const content = text(body.content);
      if (!content) return missing("content");
      if (role === "copilot") {
        const copilotResult = await InteractiveRunner.runCopilot({
          sessionId: text(body.sessionId) || `copilot_${Date.now()}`,
          stream,
          customerName: text(body.customerName) || "Customer",
          latestCustomerMessage: content,
          tenantId,
        });
        return NextResponse.json({ success: true, mode: "interactive_copilot", result: copilotResult });
      }

      if (role === "assistant") {
        const assistantResult = await InteractiveRunner.runAssistant({
          query: content,
          tenantId,
          customerEmail: text(body.customerEmail),
        });
        return NextResponse.json({ success: true, mode: "interactive_assistant", result: assistantResult });
      }

      const chatResult = await InteractiveRunner.runChatbot({
        sessionId: text(body.sessionId) || `chat_${Date.now()}`,
        stream,
        customerName: text(body.customerName) || "Customer",
        customerEmail: text(body.customerEmail),
        content,
        tenantId,
        registry,
      });
      return NextResponse.json({ success: true, mode: "interactive_chatbot", result: chatResult });
    }

    // 2. Autonomous Agent Dispatch
    if (agentClass === "autonomous" || role === "ai_employee" || role === "ai_intern" || role === "background_agent") {
      if (role === "ai_intern") {
        const ticketId = text(body.ticketId), ticketTitle = text(body.ticketTitle), ticketBody = text(body.ticketBody);
        if (!ticketId || !ticketTitle || !ticketBody) return missing("ticketId, ticketTitle and ticketBody");
        const internResult = await AutonomousRunner.runAiIntern({ tenantId, ticketId, ticketTitle, ticketBody });
        return NextResponse.json({ success: true, mode: "autonomous_ai_intern", result: internResult });
      }

      if (role === "background_agent") {
        const sweepType = body.sweepType === "problem_correlation" || body.sweepType === "rag_vector_sync" ? body.sweepType : "stale_work";
        const bgResult = await AutonomousRunner.runBackgroundAgent({ sweepType, tenantId });
        return NextResponse.json({ success: true, mode: "autonomous_background_agent", result: bgResult });
      }

      // An AI employee acts only as the signed-in workspace's own active Registry hire.
      const objective = text(body.objective);
      if (!objective) return missing("objective");
      const employee = await WorkforceGovernance.resolveEmployee(registry, text(body.employeeId));
      if (!employee) {
        return NextResponse.json({ error: "No AI employee is hired for this workspace." }, { status: 409 });
      }
      const empResult = await AutonomousRunner.runAiEmployee({
        employee,
        tenantId,
        stream,
        objective,
        customerEmail: text(body.customerEmail),
        priority: body.priority as Parameters<typeof AutonomousRunner.runAiEmployee>[0]["priority"],
      });
      return NextResponse.json({ success: true, mode: "autonomous_ai_employee", result: empResult });
    }

    return NextResponse.json({ error: "Invalid agentClass or role" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Platform dispatch error" }, { status: 500 });
  }
}
