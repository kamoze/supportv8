import { setTenantTicketsForTesting } from "@/lib/platform/runtime-records";

/** Gives the two test workspaces their own tickets. Production code seeds none. */
export function seedRuntimeTestTickets(tenants: string[] = ["tenant-a", "tenant-b"]): void {
  const now = new Date().toISOString();
  for (const tenant of tenants) {
    setTenantTicketsForTesting(
      tenant,
      ["1", "2", "3"].map((n) => ({
        id: `${tenant}-T${n}`,
        ticketRef: `SV8-${tenant}-T${n}`,
        customerRef: `${tenant}-cust-${n}`,
        customerName: `Test Customer ${n}`,
        status: "open",
        priority: "normal",
        summary: `Test ticket ${n} for ${tenant}`,
        source: "portal",
        createdAt: now,
        updatedAt: now,
      }))
    );
  }
}
