import { describe, it, expect, beforeEach } from "vitest";
import { CustomerService } from "@/lib/services/customer-service";
import type { PostgresClient } from "@/lib/db/pg-client";

describe("CustomerService", () => {
  let service: CustomerService;
  const tenantId = "tenant_test_customers";

  beforeEach(() => {
    // Provide dummy client without DATABASE_URL so in-memory store is used
    service = new CustomerService({} as PostgresClient);
  });

  const elena = { name: "Elena Rostova", companyName: "Apex Global Logistics", email: "elena.rostova@apexlogistics.com", phone: "+1 (555) 234-8901", customerTier: "enterprise" as const, sourceSystem: "manual" as const };

  it("starts a fresh workspace with no customers", async () => {
    expect(await service.listCustomers(tenantId)).toEqual([]);
    expect(await service.listCustomers("another_fresh_workspace", { search: "a" })).toEqual([]);
  });

  it("filters customers by search query across name, company, email, and phone", async () => {
    await service.createCustomer(tenantId, elena);
    await service.createCustomer(tenantId, { ...elena, name: "Marcus Vance", companyName: "Vance Retail", email: "marcus@vanceretail.example", phone: "+1 (555) 000-1111" });
    const byName = await service.listCustomers(tenantId, { search: "Elena" });
    expect(byName.length).toBe(1);
    expect(byName[0].name).toBe("Elena Rostova");

    const byCompany = await service.listCustomers(tenantId, { search: "Vance Retail" });
    expect(byCompany.map((c) => c.name)).toEqual(["Marcus Vance"]);

    const byEmail = await service.listCustomers(tenantId, { search: "vanceretail.example" });
    expect(byEmail.map((c) => c.name)).toEqual(["Marcus Vance"]);

    const byPhone = await service.listCustomers(tenantId, { search: "000-1111" });
    expect(byPhone.map((c) => c.name)).toEqual(["Marcus Vance"]);
  });

  it("filters customers by exact company name", async () => {
    await service.createCustomer(tenantId, elena);
    await service.createCustomer(tenantId, { ...elena, name: "Marcus Vance", companyName: "Vance Retail", email: "marcus@vanceretail.example", phone: "+1 (555) 000-1111" });
    const apexCustomers = await service.listCustomers(tenantId, { company: "Apex Global Logistics" });
    expect(apexCustomers.length).toBe(1);
    expect(apexCustomers[0].name).toBe("Elena Rostova");
    expect(apexCustomers[0].companyName).toBe("Apex Global Logistics");

    const nonExistent = await service.listCustomers(tenantId, { company: "NonExistent Corp" });
    expect(nonExistent.length).toBe(0);
  });

  it("creates a new local customer profile", async () => {
    const created = await service.createCustomer(tenantId, {
      name: "Gregory House",
      companyName: "Princeton-Plainsboro",
      email: "house@ppth.org",
      phone: "+1 (555) 392-1000",
      customerTier: "vip",
      sourceSystem: "local",
    });

    expect(created.id).toMatch(/^cust_/);
    expect(created.name).toBe("Gregory House");
    expect(created.companyName).toBe("Princeton-Plainsboro");
    expect(created.email).toBe("house@ppth.org");
    expect(created.customerTier).toBe("vip");

    const retrieved = await service.getCustomerById(tenantId, created.id);
    expect(retrieved?.id).toBe(created.id);
  });

  it("deduplicates primarily by email when creating customer", async () => {
    const first = await service.createCustomer(tenantId, {
      name: "Lisa Cuddy",
      companyName: "PPTH Admin",
      email: "cuddy@ppth.org",
      phone: "+1 (555) 392-2000",
      customerTier: "standard",
    });

    // Create again with same email (different case)
    const second = await service.createCustomer(tenantId, {
      name: "Dean Lisa Cuddy",
      companyName: "Princeton-Plainsboro Teaching Hospital",
      email: "CUDDY@ppth.org",
      phone: "+1 (555) 392-2001",
      customerTier: "enterprise",
    });

    expect(second.id).toBe(first.id);
    expect(second.name).toBe("Dean Lisa Cuddy");
    expect(second.companyName).toBe("Princeton-Plainsboro Teaching Hospital");
    expect(second.phone).toBe("+1 (555) 392-2001");
    expect(second.customerTier).toBe("enterprise");

    const list = await service.listCustomers(tenantId, { search: "cuddy@ppth.org" });
    expect(list.length).toBe(1);
  });

  it("updates existing customer biodata", async () => {
    const customer = await service.createCustomer(tenantId, {
      name: "James Wilson",
      companyName: "Oncology Dept",
      email: "wilson@ppth.org",
      phone: "+1 (555) 392-3000",
    });

    const updated = await service.updateCustomer(tenantId, customer.id, {
      companyName: "Department of Oncology & Palliative Care",
      customerTier: "vip",
    });

    expect(updated.companyName).toBe("Department of Oncology & Palliative Care");
    expect(updated.customerTier).toBe("vip");
    expect(updated.name).toBe("James Wilson");
  });

  it("deletes a customer", async () => {
    const customer = await service.createCustomer(tenantId, {
      name: "Robert Chase",
      companyName: "Intensive Care",
      email: "chase@ppth.org",
      phone: "+1 (555) 392-4000",
    });

    const deleted = await service.deleteCustomer(tenantId, customer.id);
    expect(deleted).toBe(true);

    const lookup = await service.getCustomerById(tenantId, customer.id);
    expect(lookup).toBeNull();
  });

  it("sync creates nothing of its own and reports that no source is connected", async () => {
    await service.createCustomer(tenantId, elena);
    for (const sourceSystem of ["stripe", "all"]) {
      const result = await service.syncFromTargetSystems(tenantId, { sourceSystem });
      expect(result).toMatchObject({ success: false, sourceSystem, createdCount: 0, updatedCount: 0, totalCount: 1 });
    }
    expect((await service.listCustomers(tenantId)).map((c) => c.email)).toEqual([elena.email]);
  });
});
