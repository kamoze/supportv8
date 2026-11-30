import { randomUUID } from "node:crypto";
import type { QueryResultRow } from "pg";
import type {
  CustomerCreateInput,
  CustomerProfile,
  CustomerSourceSystem,
  CustomerTier,
  CustomerUpdateInput,
} from "@/lib/types";
import { pgClient, type DatabaseSession, type PostgresClient } from "../db/pg-client";

interface CustomerRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  name: string;
  company_name: string;
  email: string;
  phone: string;
  customer_tier: CustomerTier;
  source_system: CustomerSourceSystem;
  external_customer_ref: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
  last_synced_at: Date | string | null;
}

export interface ListCustomersOptions {
  search?: string;
  sourceSystem?: string;
  tier?: string;
  company?: string;
  limit?: number;
  offset?: number;
}

export interface SyncResult {
  success: boolean;
  sourceSystem: string;
  createdCount: number;
  updatedCount: number;
  totalCount: number;
  syncedAt: string;
  customers: CustomerProfile[];
}

export class CustomerService {
  private inMemoryStore: Map<string, CustomerProfile[]> = new Map();
  private client: PostgresClient;

  constructor(client: PostgresClient = pgClient) {
    this.client = client;
  }

  private hasDatabase(): boolean {
    return Boolean(process.env.DATABASE_URL);
  }

  /** The in-memory list for a workspace (used only without a database). It starts empty. */
  private ensureTenantMemorySeed(tenantId: string): CustomerProfile[] {
    let list = this.inMemoryStore.get(tenantId);
    if (!list) {
      list = [];
      this.inMemoryStore.set(tenantId, list);
    }
    return list;
  }

  private mapRow(row: CustomerRow): CustomerProfile {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      name: row.name,
      companyName: row.company_name || "",
      email: row.email,
      phone: row.phone || "",
      customerTier: row.customer_tier || "standard",
      sourceSystem: row.source_system || "local",
      externalCustomerRef: row.external_customer_ref || undefined,
      metadata: row.metadata || {},
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      lastSyncedAt: row.last_synced_at
        ? row.last_synced_at instanceof Date
          ? row.last_synced_at.toISOString()
          : String(row.last_synced_at)
        : null,
    };
  }

  public async listCustomers(tenantId: string, options: ListCustomersOptions = {}): Promise<CustomerProfile[]> {
    const { search, sourceSystem, tier, company, limit = 100, offset = 0 } = options;

    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const conditions: string[] = ["tenant_id = $1"];
          const params: unknown[] = [tenantId];
          let paramIdx = 2;

          if (sourceSystem && sourceSystem !== "all") {
            conditions.push(`source_system = $${paramIdx++}`);
            params.push(sourceSystem);
          }

          if (tier && tier !== "all") {
            conditions.push(`customer_tier = $${paramIdx++}`);
            params.push(tier);
          }

          if (company && company !== "all") {
            conditions.push(`LOWER(company_name) = $${paramIdx++}`);
            params.push(company.trim().toLowerCase());
          }

          if (search && search.trim()) {
            const searchTerm = `%${search.trim().toLowerCase()}%`;
            conditions.push(
              `(LOWER(name) LIKE $${paramIdx} OR LOWER(company_name) LIKE $${paramIdx} OR LOWER(email) LIKE $${paramIdx} OR phone LIKE $${paramIdx})`
            );
            params.push(searchTerm);
            paramIdx++;
          }

          const sql = `
            SELECT * FROM supportv8.customers
            WHERE ${conditions.join(" AND ")}
            ORDER BY updated_at DESC
            LIMIT $${paramIdx++} OFFSET $${paramIdx++}
          `;
          params.push(limit, offset);

          const rows = await db.query<CustomerRow>(sql, params);
          return rows.map((r) => this.mapRow(r));
        });
      } catch (err) {
        // Fall back to in-memory store if DB query fails or table does not exist yet
        console.warn("[CustomerService] Database query failed, falling back to in-memory store:", err);
      }
    }

    const list = this.ensureTenantMemorySeed(tenantId);
    let filtered = [...list];

    if (sourceSystem && sourceSystem !== "all") {
      filtered = filtered.filter((c) => c.sourceSystem === sourceSystem);
    }
    if (tier && tier !== "all") {
      filtered = filtered.filter((c) => c.customerTier === tier);
    }
    if (company && company !== "all") {
      const comp = company.trim().toLowerCase();
      filtered = filtered.filter((c) => (c.companyName || "").trim().toLowerCase() === comp);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.companyName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q)
      );
    }

    filtered.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return filtered.slice(offset, offset + limit);
  }

  public async getCustomerById(tenantId: string, id: string): Promise<CustomerProfile | null> {
    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const rows = await db.query<CustomerRow>(
            `SELECT * FROM supportv8.customers WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [tenantId, id]
          );
          if (rows[0]) return this.mapRow(rows[0]);
          return null;
        });
      } catch {
        // Fallback to memory
      }
    }

    const list = this.ensureTenantMemorySeed(tenantId);
    return list.find((c) => c.id === id) || null;
  }

  public async getCustomerByEmail(tenantId: string, email: string): Promise<CustomerProfile | null> {
    const cleanEmail = email.trim().toLowerCase();
    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const rows = await db.query<CustomerRow>(
            `SELECT * FROM supportv8.customers WHERE tenant_id = $1 AND LOWER(email) = $2 LIMIT 1`,
            [tenantId, cleanEmail]
          );
          if (rows[0]) return this.mapRow(rows[0]);
          return null;
        });
      } catch {
        // Fallback to memory
      }
    }

    const list = this.ensureTenantMemorySeed(tenantId);
    return list.find((c) => c.email.toLowerCase() === cleanEmail) || null;
  }

  public async createCustomer(tenantId: string, input: CustomerCreateInput): Promise<CustomerProfile> {
    const name = (input.name || "").trim();
    if (!name) throw new Error("Customer name is required");
    const email = (input.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("A valid customer email is required");
    }

    const companyName = (input.companyName || "").trim();
    const phone = (input.phone || "").trim();
    const customerTier = input.customerTier || "standard";
    const sourceSystem = input.sourceSystem || "local";
    const externalCustomerRef = input.externalCustomerRef || undefined;
    const metadata = input.metadata || {};

    const existing = await this.getCustomerByEmail(tenantId, email);
    if (existing) {
      // Deduplicate primarily by email: update existing profile
      return this.updateCustomer(tenantId, existing.id, {
        name,
        companyName: companyName || existing.companyName,
        phone: phone || existing.phone,
        customerTier: input.customerTier || existing.customerTier,
        sourceSystem: input.sourceSystem || existing.sourceSystem,
        externalCustomerRef: externalCustomerRef || existing.externalCustomerRef,
        metadata: { ...existing.metadata, ...metadata },
      });
    }

    const id = `cust_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();

    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const rows = await db.query<CustomerRow>(
            `INSERT INTO supportv8.customers
               (id, tenant_id, name, company_name, email, phone, customer_tier, source_system, external_customer_ref, metadata, created_at, updated_at)
             VALUES
               ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING *`,
            [
              id,
              tenantId,
              name,
              companyName,
              email,
              phone,
              customerTier,
              sourceSystem,
              externalCustomerRef || null,
              JSON.stringify(metadata),
              now,
              now,
            ]
          );
          return this.mapRow(rows[0]);
        });
      } catch (err) {
        console.warn("[CustomerService] Database insert failed, falling back to memory store:", err);
      }
    }

    const newCustomer: CustomerProfile = {
      id,
      tenantId,
      name,
      companyName,
      email,
      phone,
      customerTier,
      sourceSystem,
      externalCustomerRef,
      metadata,
      createdAt: now,
      updatedAt: now,
      lastSyncedAt: sourceSystem !== "local" && sourceSystem !== "manual" ? now : null,
    };

    const list = this.ensureTenantMemorySeed(tenantId);
    list.unshift(newCustomer);
    return newCustomer;
  }

  public async updateCustomer(
    tenantId: string,
    id: string,
    input: CustomerUpdateInput
  ): Promise<CustomerProfile> {
    const existing = await this.getCustomerById(tenantId, id);
    if (!existing) {
      throw new Error(`Customer ${id} not found`);
    }

    const name = input.name !== undefined ? input.name.trim() : existing.name;
    const companyName = input.companyName !== undefined ? input.companyName.trim() : existing.companyName;
    const email = input.email !== undefined ? input.email.trim().toLowerCase() : existing.email;
    const phone = input.phone !== undefined ? input.phone.trim() : existing.phone;
    const customerTier = input.customerTier || existing.customerTier;
    const sourceSystem = input.sourceSystem || existing.sourceSystem;
    const externalCustomerRef =
      input.externalCustomerRef !== undefined ? input.externalCustomerRef : existing.externalCustomerRef;
    const metadata = input.metadata ? { ...existing.metadata, ...input.metadata } : existing.metadata;
    const now = new Date().toISOString();

    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const rows = await db.query<CustomerRow>(
            `UPDATE supportv8.customers
             SET name = $1, company_name = $2, email = $3, phone = $4, customer_tier = $5,
                 source_system = $6, external_customer_ref = $7, metadata = $8, updated_at = $9
             WHERE tenant_id = $10 AND id = $11
             RETURNING *`,
            [
              name,
              companyName,
              email,
              phone,
              customerTier,
              sourceSystem,
              externalCustomerRef || null,
              JSON.stringify(metadata),
              now,
              tenantId,
              id,
            ]
          );
          if (rows[0]) return this.mapRow(rows[0]);
          throw new Error(`Customer ${id} not found`);
        });
      } catch (err) {
        console.warn("[CustomerService] Database update failed, falling back to memory store:", err);
      }
    }

    const list = this.ensureTenantMemorySeed(tenantId);
    const idx = list.findIndex((c) => c.id === id);
    if (idx >= 0) {
      const updated: CustomerProfile = {
        ...list[idx],
        name,
        companyName,
        email,
        phone,
        customerTier,
        sourceSystem,
        externalCustomerRef,
        metadata,
        updatedAt: now,
      };
      list[idx] = updated;
      return updated;
    }
    throw new Error(`Customer ${id} not found`);
  }

  public async deleteCustomer(tenantId: string, id: string): Promise<boolean> {
    if (this.hasDatabase()) {
      try {
        return await this.client.withTenantSession(tenantId, async (db) => {
          const res = await db.query(
            `DELETE FROM supportv8.customers WHERE tenant_id = $1 AND id = $2 RETURNING id`,
            [tenantId, id]
          );
          return res.length > 0;
        });
      } catch {
        // Fallback to memory
      }
    }

    const list = this.ensureTenantMemorySeed(tenantId);
    const idx = list.findIndex((c) => c.id === id);
    if (idx >= 0) {
      list.splice(idx, 1);
      return true;
    }
    return false;
  }

  /**
   * Pulls customer records from the workspace's connected systems. No customer
   * source is wired to a connector yet, so this reports that nothing was synced;
   * it never creates records of its own.
   */
  public async syncFromTargetSystems(
    tenantId: string,
    options: { sourceSystem?: string } = {}
  ): Promise<SyncResult> {
    const customers = await this.listCustomers(tenantId);
    return {
      success: false,
      sourceSystem: options.sourceSystem || "all",
      createdCount: 0,
      updatedCount: 0,
      totalCount: customers.length,
      syncedAt: new Date().toISOString(),
      customers,
    };
  }
}

export const customerService = new CustomerService();
