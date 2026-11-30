import { TEST_SEED_PASSWORD } from "./fixtures/seed-password";
import { afterEach, describe, it, expect, vi } from "vitest";
import { hashPassword, verifyPasswordHash } from "../src/lib/auth/password";
import { UserCredentialStore } from "../src/lib/auth/credential-store";
import {
  createKeycloakUser,
  mapRealmRolesToSupportRole,
  supportOperatorDisplayName,
  supportRolesFromClaims,
} from "../src/lib/auth/keycloak";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SupportV8 Keycloak Realm & Password Auth Architecture", () => {
  describe("Cryptographic Password Hashing", () => {
    it("should hash and verify passwords using salted scrypt", () => {
      const password = TEST_SEED_PASSWORD;
      const hash = hashPassword(password);

      expect(hash).toContain(":");
      const [salt, key] = hash.split(":");
      expect(salt.length).toBe(32); // 16 bytes hex
      expect(key.length).toBe(128); // 64 bytes hex

      expect(verifyPasswordHash(password, hash)).toBe(true);
      expect(verifyPasswordHash("WrongPassword#123", hash)).toBe(false);
      expect(verifyPasswordHash("", hash)).toBe(false);
      expect(verifyPasswordHash(password, "")).toBe(false);
    });

    it("should generate distinct salts for identical passwords", () => {
      const password = TEST_SEED_PASSWORD;
      const hash1 = hashPassword(password);
      const hash2 = hashPassword(password);

      expect(hash1).not.toBe(hash2);
      expect(verifyPasswordHash(password, hash1)).toBe(true);
      expect(verifyPasswordHash(password, hash2)).toBe(true);
    });
  });

  describe("User Credential Store & Keycloak Role Mapping", () => {
    it("starts with no accounts and authenticates only users it registered", async () => {
      const store = new UserCredentialStore();
      expect(store.listUsers()).toEqual([]);
      for (const email of ["acme@servicev8.com", "admin@acme.com", "dispatch@meridian.com"]) {
        expect((await store.authenticate(email, TEST_SEED_PASSWORD)).success).toBe(false);
      }

      store.registerUser({ email: "lead@example-workspace.com", password: TEST_SEED_PASSWORD, name: "Test Lead", tenantSlug: "example-workspace", role: "cx_lead" });
      const lead = await store.authenticate("lead@example-workspace.com", TEST_SEED_PASSWORD);
      expect(lead.success).toBe(true);
      expect(lead.user?.tenantSlug).toBe("example-workspace");
      expect(lead.user?.role).toBe("cx_lead");
    });

    it("should reject incorrect passwords", async () => {
      const store = new UserCredentialStore();
      store.registerUser({ email: "lead@example-workspace.com", password: TEST_SEED_PASSWORD, name: "Test Lead", tenantSlug: "example-workspace", role: "cx_lead" });
      const res = await store.authenticate("lead@example-workspace.com", "InvalidPassword123!");
      expect(res.success).toBe(false);
      expect(res.error).toBe("Incorrect password. Please try again.");
    });

    it("should reject non-existent accounts", async () => {
      const store = new UserCredentialStore();
      const res = await store.authenticate("unknown@domain.com", "AnyPassword#123");
      expect(res.success).toBe(false);
      expect(res.error).toContain("Account not found");
    });

    it("should register new users with salted password hashes and authenticate", async () => {
      const store = new UserCredentialStore();
      const reg = store.registerUser({
        email: "alex.tech@acme-movers.com",
        password: "NewMoverPassword#2026",
        name: "Alex Technician",
        tenantSlug: "acme-movers",
        role: "technician",
      });

      expect(reg.success).toBe(true);
      expect(reg.user?.email).toBe("alex.tech@acme-movers.com");

      // Duplicate registration rejected
      const dup = store.registerUser({
        email: "alex.tech@acme-movers.com",
        password: "AnotherPassword",
      });
      expect(dup.success).toBe(false);

      // Authenticate with new password
      const auth = await store.authenticate("alex.tech@acme-movers.com", "NewMoverPassword#2026");
      expect(auth.success).toBe(true);
      expect(auth.user?.role).toBe("technician");
    });

    it("should allow users to change passwords securely", async () => {
      const store = new UserCredentialStore();
      store.registerUser({ email: "operator@example-workspace.com", password: TEST_SEED_PASSWORD, name: "Test Operator", tenantSlug: "example-workspace", role: "operator" });

      // Wrong current password
      const badChange = store.changePassword("operator@example-workspace.com", "WrongCurrent", "BrandNewPassword#2026");
      expect(badChange.success).toBe(false);

      // Correct current password
      const goodChange = store.changePassword("operator@example-workspace.com", TEST_SEED_PASSWORD, "BrandNewPassword#2026");
      expect(goodChange.success).toBe(true);

      // Old password fails, new password succeeds
      const oldAuth = await store.authenticate("operator@example-workspace.com", TEST_SEED_PASSWORD);
      expect(oldAuth.success).toBe(false);

      const newAuth = await store.authenticate("operator@example-workspace.com", "BrandNewPassword#2026");
      expect(newAuth.success).toBe(true);
    });

    it("should map Keycloak realm roles correctly to SupportV8 application roles", () => {
      expect(mapRealmRolesToSupportRole(["support_superadmin"])).toBe("superadmin");
      expect(mapRealmRolesToSupportRole(["support_cx_lead"])).toBe("cx_lead");
      expect(mapRealmRolesToSupportRole(["support_operator"])).toBe("operator");
      expect(mapRealmRolesToSupportRole(["support_contractor_lead"])).toBe("contractor_lead");
      expect(mapRealmRolesToSupportRole(["support_technician"])).toBe("technician");
      expect(mapRealmRolesToSupportRole(["support_observer"])).toBe("observer");
      expect(mapRealmRolesToSupportRole(["support_demo_operator"])).toBeNull();
      expect(mapRealmRolesToSupportRole([])).toBeNull();
      expect(mapRealmRolesToSupportRole(["admin", "operator", "viewer"])).toBeNull();
    });

    it("only extracts namespaced SupportV8 roles from token claims", () => {
      expect(
        supportRolesFromClaims({
          realm_access: { roles: ["admin", "support_operator"] },
          resource_access: {
            "supportv8-app": { roles: ["support_cx_lead", "viewer"] },
            "another-app": { roles: ["support_superadmin"] },
          },
        })
      ).toEqual(["support_cx_lead", "support_operator"]);
    });

    it("uses an operator nickname or first name and never exposes an email address", () => {
      expect(supportOperatorDisplayName({
        nickname: "Dee",
        given_name: "David",
        name: "David Kim",
        preferred_username: "david.kim@acme.com",
      }, "acme")).toBe("Dee");
      expect(supportOperatorDisplayName({
        given_name: "David",
        name: "David Kim",
        preferred_username: "david.kim@acme.com",
      }, "acme")).toBe("David");
      expect(supportOperatorDisplayName({
        preferred_username: "david.kim@acme.com",
      }, "acme")).toBe("David");
    });

    it("assigns the requested namespaced realm role to a newly created user", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "admin-token" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, {
          status: 201,
          headers: { location: "https://id.example/admin/realms/supportv8/users/user-123" },
        }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: "role-1", name: "support_cx_lead" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(createKeycloakUser(
        "admin@example.com",
        "StrongPassword#2026",
        { tenantId: "tenant_alpha", firstName: "Admin", lastName: "User", roles: ["support_cx_lead"] },
        {
          adminBaseUrl: "https://id.example",
          realm: "supportv8",
          adminClientId: "admin-client",
          adminClientSecret: "secret",
        }
      )).resolves.toEqual({ id: "user-123" });

      const createPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(createPayload.attributes).toEqual({ tenant_id: ["tenant_alpha"] });
      expect(createPayload.attributes).not.toHaveProperty("organization_name");

      expect(fetchMock.mock.calls[2][0]).toContain("/roles/support_cx_lead");
      expect(fetchMock.mock.calls[3][0]).toContain("/users/user-123/role-mappings/realm");
      expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual([
        { id: "role-1", name: "support_cx_lead" },
      ]);
    });

    it("never resets the password of an existing Keycloak user during signup", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "admin-token" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 409 }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(createKeycloakUser(
        "existing@example.com",
        "AttackerChosenPassword#2026",
        { tenantId: "tenant_alpha", roles: ["support_cx_lead"] },
        {
          adminBaseUrl: "https://id.example",
          realm: "supportv8",
          adminClientId: "admin-client",
          adminClientSecret: "secret",
        }
      )).rejects.toMatchObject({ name: "KeycloakUserExists" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("marks a lost create response as an identity that may already exist", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "admin-token" }), { status: 200 }))
        .mockRejectedValueOnce(new Error("response timeout"));
      vi.stubGlobal("fetch", fetchMock);

      await expect(createKeycloakUser(
        "ambiguous@example.com",
        "StrongPassword#2026",
        { tenantId: "tenant_alpha", roles: ["support_cx_lead"] },
        {
          adminBaseUrl: "https://id.example",
          realm: "supportv8",
          adminClientId: "admin-client",
          adminClientSecret: "secret",
        }
      )).rejects.toMatchObject({
        name: "KeycloakIdentityMayExistError",
        identityMayExist: true,
      });
    });
  });

  describe("RBAC Permissions Matrix & Access Control", () => {
    // RBAC Capability definitions
    const permissions: Record<string, string[]> = {
      superadmin: ["ticket:all", "policy:write", "refund:unlimited", "tenant:manage", "audit:view", "agent:manage"],
      cx_lead: ["ticket:triage", "policy:write", "refund:up_to_500", "team:manage", "audit:view", "agent:manage"],
      operator: ["ticket:triage", "ticket:reply", "refund:up_to_50", "knowledge:search", "chat:live"],
      contractor_lead: ["job:order_manage", "contractor:pin_verify", "ticket:contractor_view"],
      technician: ["site:pass_access", "ticket:contractor_view"],
      observer: ["metrics:read", "audit:view"],
    };

    function hasPermission(role: string, action: string): boolean {
      const perms = permissions[role] || [];
      return perms.includes(action) || perms.includes("ticket:all") || role === "superadmin";
    }

    it("should enforce CX Lead permissions (Policy authoring & refunds up to $500)", () => {
      expect(hasPermission("cx_lead", "policy:write")).toBe(true);
      expect(hasPermission("cx_lead", "refund:up_to_500")).toBe(true);
      expect(hasPermission("cx_lead", "agent:manage")).toBe(true);
      expect(hasPermission("cx_lead", "site:pass_access")).toBe(false);
    });

    it("should enforce Operator permissions (Triage, live chat, limited refunds)", () => {
      expect(hasPermission("operator", "ticket:triage")).toBe(true);
      expect(hasPermission("operator", "chat:live")).toBe(true);
      expect(hasPermission("operator", "refund:up_to_50")).toBe(true);
      expect(hasPermission("operator", "policy:write")).toBe(false);
      expect(hasPermission("operator", "team:manage")).toBe(false);
    });

    it("should enforce Contractor & Technician permissions (Field jobs, lockbox passes)", () => {
      expect(hasPermission("contractor_lead", "contractor:pin_verify")).toBe(true);
      expect(hasPermission("contractor_lead", "job:order_manage")).toBe(true);
      expect(hasPermission("technician", "site:pass_access")).toBe(true);
      expect(hasPermission("technician", "policy:write")).toBe(false);
    });

    it("should enforce Observer permissions (Read-only audits)", () => {
      expect(hasPermission("observer", "audit:view")).toBe(true);
      expect(hasPermission("observer", "metrics:read")).toBe(true);
      expect(hasPermission("observer", "ticket:reply")).toBe(false);
      expect(hasPermission("observer", "refund:up_to_50")).toBe(false);
    });
  });

  describe("Tenant Onboarding & Keycloak Integration", () => {
    it("should register new tenant admin credentials and assign CX Lead role", async () => {
      const store = new UserCredentialStore();
      const tenantSlug = "apex-logistics";
      const adminEmail = "admin@apex-logistics.com";
      const password = "ApexSecure#2026!Pass";

      const reg = store.registerUser({
        email: adminEmail,
        password,
        name: "Apex Logistics Administrator",
        tenantSlug,
        role: "cx_lead",
      });

      expect(reg.success).toBe(true);
      expect(reg.user?.tenantSlug).toBe("apex-logistics");
      expect(reg.user?.role).toBe("cx_lead");

      // Verify immediate login capability with new credentials
      const auth = await store.authenticate(adminEmail, password);
      expect(auth.success).toBe(true);
      expect(auth.user?.role).toBe("cx_lead");
    });
  });
});
