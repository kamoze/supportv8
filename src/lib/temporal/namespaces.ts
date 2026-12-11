// Namespace migration support (one Temporal namespace per app).
//
// SupportV8 moves its workflows from the shared `default` namespace into its own
// (`supportv8`). New work always starts in TEMPORAL_NAMESPACE. While workflows
// started before the switch are still open in the old namespace, the deployment
// sets TEMPORAL_DRAIN_NAMESPACE to it:
//   - the worker also polls the same task queue there, poll-only (no singleton
//     starts, no schedule create/update, no side loops), so in-flight work ends;
//   - once the primary singletons run, the old namespace's never-ending singleton
//     loops are cancelled and its schedules paused, so it can drain to zero.
// When the old namespace has no open SupportV8 workflows, the deployment drops
// TEMPORAL_DRAIN_NAMESPACE and all of this switches off.

// The drain namespace, or null when unset or the same as the primary one.
export function drainNamespace(
  primary: string,
  raw: string | undefined = process.env.TEMPORAL_DRAIN_NAMESPACE,
): string | null {
  const value = (raw || "").trim();
  return value && value !== primary ? value : null;
}

// Workflow ids of the continueAsNew singletons the worker starts at boot.
// Every one of them is a SQL-lease loop (claim_* functions with lease token and
// generation; only the current lease can ack), so a copy left in the old
// namespace cannot double-send; retiring it just lets the drain finish.
export const SINGLETON_WORKFLOW_IDS = [
  "support-managed-registration-reconciler-v1",
  "support-operational-outbox-v1",
  "support-task-work-outbox-v1",
  "support-workspace-access-v1",
] as const;

export type RetireOutcome = { id: string; result: "retired" | "absent" | "failed" };

// Run `retire` for each id. A "not found" (already closed or never existed) is
// fine; any other error is reported but never aborts the others or the boot.
export async function retireEach(
  ids: readonly string[],
  retire: (id: string) => Promise<void>,
  isNotFound: (error: unknown) => boolean,
): Promise<RetireOutcome[]> {
  const out: RetireOutcome[] = [];
  for (const id of ids) {
    try {
      await retire(id);
      out.push({ id, result: "retired" });
    } catch (error) {
      out.push({ id, result: isNotFound(error) ? "absent" : "failed" });
    }
  }
  return out;
}
