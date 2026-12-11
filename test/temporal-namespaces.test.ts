import { describe, expect, it } from "vitest";
import { SINGLETON_WORKFLOW_IDS, drainNamespace, retireEach } from "@/lib/temporal/namespaces";

class NotFound extends Error {}
const isNotFound = (error: unknown) => error instanceof NotFound;

describe("drainNamespace", () => {
  it("is off when unset, blank, or the primary namespace itself", () => {
    expect(drainNamespace("supportv8", undefined)).toBeNull();
    expect(drainNamespace("supportv8", "  ")).toBeNull();
    expect(drainNamespace("supportv8", "supportv8")).toBeNull();
  });
  it("returns the old namespace during a move", () => {
    expect(drainNamespace("supportv8", " default ")).toBe("default");
  });
});

describe("retireEach", () => {
  it("retires present ids, tolerates absent ones, reports other failures without stopping", async () => {
    const seen: string[] = [];
    const out = await retireEach(
      ["a", "b", "c", "d"],
      async (id) => {
        seen.push(id);
        if (id === "b") throw new NotFound();
        if (id === "c") throw new Error("unavailable");
      },
      isNotFound,
    );
    expect(seen).toEqual(["a", "b", "c", "d"]);
    expect(out.map((o) => o.result)).toEqual(["retired", "absent", "failed", "retired"]);
  });
  it("covers every boot singleton", () => {
    expect(SINGLETON_WORKFLOW_IDS).toContain("support-operational-outbox-v1");
    expect(SINGLETON_WORKFLOW_IDS).toHaveLength(4);
  });
});
