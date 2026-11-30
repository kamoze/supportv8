import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveRequestTenant } from "@/lib/auth/request-tenant";

const UNSIGNED = ["x-servicev8-source", "x-source-vertical", "x-servicev8-vertical", "x-servicev8-bound-app", "x-servicev8-app-key", "x-servicev8-account-id", "x-account-id"];
const request = (host: string, headers: Record<string, string>) =>
  new NextRequest(`https://${host}/api/customers`, {
    headers: { host, "x-servicev8-tenant-domain": host.split(".").length > 3 ? `tenant_${host.split(".")[0]}` : "tenant_default", ...headers },
  });

describe("unsigned hand-off headers", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("never sign a production request in, on the public address or a workspace address", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const host of ["support.servicev8.com", "someco.support.servicev8.com"]) {
      for (const header of UNSIGNED) {
        await expect(resolveRequestTenant(request(host, { [header]: "runtime" }), { requireAuthentication: true }), `${host} ${header}`)
          .rejects.toMatchObject({ status: 401, message: "Operator authentication is required" });
        const optional = await resolveRequestTenant(request(host, { [header]: "runtime" }));
        expect(optional.authenticated, `${host} ${header}`).not.toBe(true);
        expect(optional.roles ?? [], `${host} ${header}`).not.toContain("support_cx_lead");
      }
      await expect(resolveRequestTenant(request(host, Object.fromEntries(UNSIGNED.map((h) => [h, "runtime"]))), { requireAuthentication: true }))
        .rejects.toMatchObject({ status: 401 });
    }
  });
});
