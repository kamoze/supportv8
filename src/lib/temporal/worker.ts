import http from "node:http";
import { NativeConnection, Worker } from "@temporalio/worker";
import { Client, Connection, ScheduleNotFoundError, WorkflowNotFoundError } from "@temporalio/client";
import * as activities from "./activities";
import { deriveIssueFromInteractionActivity } from "./interaction-workflow";
import { purgeExpiredRawContextActivity } from "./activities";
import { TASK_QUEUE, TEMPORAL_ADDRESS, TEMPORAL_NAMESPACE, TEMPORAL_DRAIN_NAMESPACE } from "./config";
import { SINGLETON_WORKFLOW_IDS, retireEach } from "./namespaces";
import { ensureTemporalSchedules, SUPPORT_SCHEDULED_EVENTS } from "./schedules";

// Health check server for Kubernetes readiness & liveness probes
function startHealthServer(port: number, isHealthy: () => boolean) {
  const server = http.createServer((req, res) => {
    if (req.url === "/health" || req.url === "/live" || req.url === "/ready") {
      if (isHealthy()) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("ok");
      } else {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("not ready");
      }
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    }
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`[supportv8-worker] health probe server listening on 0.0.0.0:${port}`);
  });

  return server;
}

async function connectWithRetry(
  initialAddress: string,
  maxAttempts = 10
): Promise<{ connection: NativeConnection; resolvedAddress: string }> {
  const candidateAddresses = [initialAddress];

  // If initial address is an in-cluster DNS name and running outside or fallback needed:
  if (initialAddress.includes(".cluster.local") || !process.env.KUBERNETES_SERVICE_HOST) {
    if (!candidateAddresses.includes("127.0.0.1:7233")) candidateAddresses.push("127.0.0.1:7233");
    if (!candidateAddresses.includes("temporal-workload.tail703aea.ts.net:7233")) {
      candidateAddresses.push("temporal-workload.tail703aea.ts.net:7233");
    }
    if (!candidateAddresses.includes("100.91.170.67:7233")) {
      candidateAddresses.push("100.91.170.67:7233");
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    for (const address of candidateAddresses) {
      try {
        console.log(`[supportv8-worker] (attempt ${attempt}/${maxAttempts}) connecting to Temporal at ${address}...`);
        const connection = await NativeConnection.connect({ address });
        return { connection, resolvedAddress: address };
      } catch (err: any) {
        console.warn(`[supportv8-worker] failed to connect to ${address}: ${err?.message || err}`);
      }
    }

    if (attempt < maxAttempts) {
      const backoffMs = Math.min(attempt * 1500, 10000);
      console.log(`[supportv8-worker] retrying in ${backoffMs}ms...`);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  throw new Error(`[supportv8-worker] Could not connect to Temporal cluster after ${maxAttempts} attempts across [${candidateAddresses.join(", ")}]`);
}

async function drainPendingInteractionsActivity(limit = 50) {
  const { interactionOutboxRelay } = await import("@/lib/connectors/interaction-outbox-relay");
  return await interactionOutboxRelay.drainPendingInteractions(limit);
}

async function main() {
  const address = TEMPORAL_ADDRESS || process.env.TEMPORAL_ADDRESS || "temporal-workload-frontend.default.svc.cluster.local:7233";

  let healthy = false;
  const healthPort = parseInt(process.env.HEALTH_PORT || "8080", 10);
  const healthServer = startHealthServer(healthPort, () => healthy);

  const isDebug = process.env.LOG_LEVEL === "debug" || process.env.DEBUG === "*";
  if (isDebug) {
    console.log("[supportv8-worker][DEBUG] Running with debug mode active:", {
      address,
      namespace: TEMPORAL_NAMESPACE,
      taskQueue: TASK_QUEUE,
      healthPort,
      nodeEnv: process.env.NODE_ENV,
      logLevel: process.env.LOG_LEVEL,
      debug: process.env.DEBUG,
    });
  }

  const { connection, resolvedAddress } = await connectWithRetry(address);

  const createWorker = (namespace: string) =>
    Worker.create({
      connection,
      namespace,
      taskQueue: TASK_QUEUE,
      workflowsPath: new URL("./workflows.ts", import.meta.url).pathname,
      activities: {
        ...activities,
        deriveIssueFromInteractionActivity,
        purgeExpiredRawContextActivity,
        drainPendingInteractionsActivity,
      },
      maxConcurrentActivityTaskExecutions: 25,
    });
  const worker = await createWorker(TEMPORAL_NAMESPACE);

  console.log(
    `[supportv8-worker] connected to ${resolvedAddress} ns=${TEMPORAL_NAMESPACE} queue=${TASK_QUEUE}`
  );

  // Namespace move (see ./namespaces.ts): poll the same queue in the old
  // namespace, poll-only, so workflows started there before the switch finish.
  const drainWorker = TEMPORAL_DRAIN_NAMESPACE ? await createWorker(TEMPORAL_DRAIN_NAMESPACE) : null;
  if (drainWorker) {
    console.log(`[supportv8-worker] draining ns=${TEMPORAL_DRAIN_NAMESPACE} queue=${TASK_QUEUE} (poll-only)`);
  }

  const clientConnection = await Connection.connect({ address: resolvedAddress });
  const client = new Client({ connection: clientConnection, namespace: TEMPORAL_NAMESPACE });
  try { await client.workflow.start("managedSupportRegistrationReconcilerWorkflow",{workflowId:"support-managed-registration-reconciler-v1",taskQueue:TASK_QUEUE}); }
  catch(error){if((error as {name?:string}).name!=="WorkflowExecutionAlreadyStartedError")throw error;}
  try { await client.workflow.start("operationalSupportOutboxWorkflow",{workflowId:"support-operational-outbox-v1",taskQueue:TASK_QUEUE}); }
  catch(error){if((error as Error).name!=="WorkflowExecutionAlreadyStartedError")throw error;}
  if(process.env.SUPPORT_TASK_WORK_ENABLED==='true') {
    try { await client.workflow.start('supportTaskWorkOutboxWorkflow',{workflowId:'support-task-work-outbox-v1',taskQueue:TASK_QUEUE}); }
    catch(error){if((error as Error).name!=='WorkflowExecutionAlreadyStartedError')throw error;}
  }
  if(process.env.SUPPORTV8_WORKSPACE_ACCESS_SYNC_ENABLED==='true'&&process.env.SUPPORTV8_WORKSPACE_ACCESS_SYNC_WORKER_DISABLED!=='true') {
    try { await client.workflow.start('runtimeWorkspaceAccessWorkflow',{workflowId:'support-workspace-access-v1',taskQueue:TASK_QUEUE}); }
    catch(error){if((error as Error).name!=='WorkflowExecutionAlreadyStartedError')throw error;}
  }
  // Register periodic Schedules (idempotent)
  try {
    const res = await ensureTemporalSchedules(client);
    console.log(
      `[supportv8-worker] registered schedules: created=[${res.created.join(", ")}] existing=[${res.existing.join(", ")}]`
    );
  } catch (err) {
    console.warn("[supportv8-worker] schedule registration warning:", err);
  }
  // Namespace move: the primary singletons and schedules now exist, so retire the
  // old namespace's copies (they loop forever and would never let it drain).
  // Cancel, not terminate: the loops are SQL-lease based and the in-flight batch
  // finishes under its own lease. Schedules are paused (reversible), not deleted.
  if (TEMPORAL_DRAIN_NAMESPACE) {
    try {
      const oldClient = new Client({ connection: clientConnection, namespace: TEMPORAL_DRAIN_NAMESPACE });
      const wf = await retireEach(
        SINGLETON_WORKFLOW_IDS,
        async (id) => { await oldClient.workflow.getHandle(id).cancel(); },
        (e) => e instanceof WorkflowNotFoundError,
      );
      const sch = await retireEach(
        SUPPORT_SCHEDULED_EVENTS.map((e) => e.scheduleId),
        (id) => oldClient.schedule.getHandle(id).pause("namespace move: now scheduled in " + TEMPORAL_NAMESPACE),
        (e) => e instanceof ScheduleNotFoundError,
      );
      console.log(`[supportv8-worker] retired old-namespace loops ns=${TEMPORAL_DRAIN_NAMESPACE}`, JSON.stringify({ wf, sch }));
    } catch (err) {
      console.warn("[supportv8-worker] drain retirement warning:", err);
    }
  }
  await clientConnection.close();

  // Side loops below belong to the primary namespace only (drain worker is poll-only).
  // Sophia's phone calls through Voice (SUPPORT_VOICE_CALLS_ENABLED, off): serves the two Work Delegation capabilities.
  const { startVoiceCallConsumer } = await import("@/lib/voice-calls/consumer");
  const voiceCalls = await startVoiceCallConsumer().catch(() => {
    console.warn(JSON.stringify({ event: "voice_calls.disabled", component: "voice-calls", reason: "start_failed" }));
    return undefined;
  });

  // Sophia answers Agent Messaging (SUPPORT_SOPHIA_MESSAGING_ENABLED, off): off, the module is not even loaded.
  const sophiaMessaging = process.env.SUPPORT_SOPHIA_MESSAGING_ENABLED === "true"
    ? await import("@/lib/sophia-messaging/start").then(({ startSophiaMessaging }) => startSophiaMessaging()).catch(() => {
        console.warn(JSON.stringify({ event: "sophia_messaging.disabled", component: "sophia-messaging", reason: "start_failed" }));
        return undefined;
      })
    : undefined;

  healthy = true;

  const shutdown = async () => {
    console.log("[supportv8-worker] shutting down gracefully...");
    healthy = false;
    healthServer.close();
    await voiceCalls?.stop().catch(() => undefined);
    await sophiaMessaging?.stop().catch(() => undefined);
    await Promise.all([worker.shutdown(), drainWorker?.shutdown()]);
    await connection.close();
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  console.log(`[supportv8-worker] listening for workflow tasks on queue "${TASK_QUEUE}"`);
  await Promise.all([worker.run(), drainWorker?.run()]);
}

main().catch((err) => {
  console.error("[supportv8-worker] fatal worker exception:", err);
  process.exit(1);
});
