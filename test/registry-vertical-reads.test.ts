// Support's Registry client may read installation projections only with exactly one selector (verticalId or
// installationId); the untargeted account and tenant roster is servicev8-runtime's alone and answers Support 401
// (servicev8-registry src/registry/workload-auth.ts). In production that left the AgenticOS chat `unavailable`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/request-tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/request-tenant")>();
  return {
    ...actual,
    resolveRequestTenant: vi.fn(async () => ({
      tenantSlug: "acme", tenantId: "workspace_acme", runtimeLinked: false, accountId: "acct_a",
      registry: { accountId: "acct_a", tenantId: "tenant_reg_a" },
    })),
  };
});

import { MAX_INSTALLATION_VERTICALS, RegistrySupportAuthority, unionInstallations } from "@/lib/service-app/runtime-access";
import { readSupportWorkforce } from "@/lib/workforce/registry-workforce";
import { readSupportConnectors } from "@/lib/connectors/registry-connectors";
import { GET as marketplaceGET } from "@/app/api/marketplace/route";

const ACCOUNT = "acct_a";
const TENANT = "tenant_reg_a";
const scope = { accountId: ACCOUNT, tenantId: TENANT };
const env = {
  REGISTRY_URL: "https://registry.example/", SERVICEV8_OIDC_ISSUER: "https://id.example/realms/servicev8",
  SUPPORTV8_RUNTIME_REGISTRY_CLIENT_ID: "supportv8-runtime-registry", SUPPORTV8_RUNTIME_REGISTRY_CLIENT_SECRET: "secret",
};

const base = { accountId: ACCOUNT, tenantId: TENANT, entitlementStatus: "active", installationState: "active" };
const sophia = { ...base, productKind: "ai_employee", productId: "servicev8.ai-support-agent", productName: "Sophia", leadFor: ["supportv8"],
  verticalId: "runtime", installationId: "inst:acq_sophia", hireId: "hire_sophia" };
const gmail = { ...base, productKind: "connector_dependent", productId: "servicev8.connector.gmail", productName: "Gmail",
  verticalId: "runtime", installationId: "inst:acq_gmail", missingCapabilities: [] };
const zendesk = { ...base, productKind: "connector_dependent", productId: "servicev8.connector.zendesk", productName: "Zendesk",
  verticalId: "supportv8", installationId: "inst:acq_zendesk", missingCapabilities: [] };
const drive = { ...base, productKind: "connector_dependent", productId: "servicev8.connector.drive", productName: "Drive",
  verticalId: "knowledgev8", installationId: "inst:acq_drive", missingCapabilities: [] };
const ROWS = [sophia, gmail, zendesk, drive];

/** A fake Registry projection reader with Registry's rule for Support's client: exactly one selector, or 401. */
function fakeRegistry() {
  const reads: URL[] = [];
  const refused: URL[] = [];
  const request = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith("/openid-connect/token")) return Response.json({ access_token: "token" });
    if (url.pathname !== "/v1/projections/installations") return new Response("not found", { status: 404 });
    const selectors = ["verticalId", "installationId"].filter((k) => url.searchParams.has(k));
    if (selectors.length !== 1 || url.searchParams.get("accountId") !== ACCOUNT || url.searchParams.get("tenantId") !== TENANT) {
      refused.push(url);
      return new Response("unauthorized", { status: 401 });
    }
    reads.push(url);
    const vertical = url.searchParams.get("verticalId");
    // A stray row from another vertical is never trusted by the reader.
    return Response.json({ installations: [...ROWS.filter((r) => r.verticalId === vertical), ...(vertical === "runtime" ? [{ ...drive, installationId: "inst:stray" }] : [])] });
  }) as typeof fetch;
  return { request, reads, refused, verticals: () => reads.map((u) => u.searchParams.get("verticalId")).sort() };
}

describe("Support reads Registry installations one vertical at a time", () => {
  let registry: ReturnType<typeof fakeRegistry>;
  beforeEach(() => {
    registry = fakeRegistry();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.stubGlobal("fetch", registry.request);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("the chat's workforce (default reader) finds Sophia through runtime and supportv8 reads, never the roster", async () => {
    const workforce = await readSupportWorkforce(scope);
    expect(workforce.state).toBe("ready");
    expect(workforce.state === "ready" && workforce.lead?.name).toBe("Sophia");
    expect(registry.verticals()).toEqual(["runtime", "supportv8"]);
    expect(registry.refused).toEqual([]);
  });

  it("connectors (default reader) come from runtime and supportv8 installs only", async () => {
    const connectors = await readSupportConnectors(scope);
    expect(connectors.map((c) => c.name)).toEqual(["Gmail", "Zendesk"]);
    expect(registry.verticals()).toEqual(["runtime", "supportv8"]);
    expect(registry.refused).toEqual([]);
  });

  it("Marketplace lists employees and connectors from one read per vertical, shared by both", async () => {
    const res = await marketplaceGET(new NextRequest("https://acme.support.example/api/marketplace"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.workforce.state).toBe("ready");
    expect(body.data.workforce.lead.name).toBe("Sophia");
    expect(body.data.connectors.map((c: { name: string }) => c.name)).toEqual(["Gmail", "Zendesk"]);
    expect(registry.verticals()).toEqual(["runtime", "supportv8"]);
    expect(registry.refused).toEqual([]);
  });

  it("a failed vertical read is unavailable, never an empty workforce", async () => {
    vi.stubGlobal("fetch", (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/openid-connect/token")) return Response.json({ access_token: "token" });
      return url.searchParams.get("verticalId") === "supportv8" ? new Response("down", { status: 503 }) : registry.request(input);
    }) as typeof fetch);
    expect(await readSupportWorkforce(scope)).toEqual({ state: "unavailable" });
  });
});

describe("unionInstallations", () => {
  it("unions by installation id, reads each vertical once, and keeps the bound", async () => {
    const asked: string[] = [];
    const rows = await unionInstallations(["runtime", "supportv8", "runtime"], async (v) => {
      asked.push(v);
      return v === "runtime" ? [{ installationId: "a", verticalId: v }, { installationId: "b", verticalId: v }] : [{ installationId: "a", verticalId: v }];
    });
    expect(asked.sort()).toEqual(["runtime", "supportv8"]);
    expect(rows.map((r) => r.installationId)).toEqual(["a", "b"]);
    await expect(unionInstallations([], async () => [])).rejects.toThrow("authority_unavailable");
    const many = Array.from({ length: MAX_INSTALLATION_VERTICALS + 1 }, (_, i) => `v${i}`);
    await expect(unionInstallations(many, async () => [])).rejects.toThrow("authority_unavailable");
  });
});

describe("guard: no untargeted installation roster read in Support's runtime code", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : [];
  });
  const root = new URL("../", import.meta.url).pathname;
  const sources = [...files(join(root, "src")), ...["audit13-acquisition-worker.ts"].map((f) => join(root, f))]
    .map((path) => ({ path: path.slice(root.length), text: readFileSync(path, "utf8") }));

  it("RegistrySupportAuthority has no untargeted installations(accountId, tenantId) read", () => {
    expect("installations" in RegistrySupportAuthority.prototype).toBe(false);
    const offenders = sources.filter(({ text }) => /RegistrySupportAuthority\([^)]*\)\s*\.installations\s*\(|authority\??\.installations\s*\(/.test(text));
    expect(offenders.map((f) => f.path)).toEqual([]);
  });

  it("every /v1/projections/installations read names a verticalId or installationId selector", () => {
    const offenders: string[] = [];
    for (const { path, text } of sources) {
      const pattern = /["'`]\/v1\/projections\/installations["'`]/g;
      for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
        const window = text.slice(m.index, m.index + 600);
        if (!/["'`](verticalId|installationId)["'`]|\binstallationId\s*[,}]/.test(window)) offenders.push(`${path}@${m.index}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
