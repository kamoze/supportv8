/**
 * supportV8 Stripe Payments & Billing Gateway Connector
 * Handles bidirectional communication with Stripe:
 * - Live webhook ingestion (charge.failed, payment_intent.payment_failed, charge.dispute.created, customer.subscription.deleted)
 * - Automatic ticket creation in SupportV8 with AI routing to Sophia (Billing AI Specialist)
 * - Autonomous refund execution via Stripe REST API or Action Gateway
 * - Real-time customer billing lookup and connection health checks
 */

import crypto from "crypto";
import { db } from "../db/mock-data";
import type { Issue } from "../types";

export interface StripeConnectorStatus {
  connected: boolean;
  configured: boolean;
  mode: "live" | "test" | "sandbox";
  publishableKeyMasked: string;
  secretKeyMasked: string;
  webhookEndpoint: string;
  eventsProcessedToday: number;
  lastEventAt?: string;
  supportedEvents: string[];
}

export interface StripeRefundResult {
  success: boolean;
  refundId: string;
  amount: number;
  currency: string;
  chargeId: string;
  status: "succeeded" | "pending" | "failed";
  reason?: string;
  gatewayReference: string;
  executedAt: string;
  message: string;
}

export interface StripeCustomerProfile {
  id: string;
  name: string;
  email: string;
  currency: string;
  delinquent: boolean;
  subscriptions: {
    id: string;
    status: "active" | "past_due" | "canceled" | "trialing";
    plan: string;
    amount: number;
    currentPeriodEnd: string;
  }[];
  recentCharges: {
    id: string;
    amount: number;
    currency: string;
    status: "succeeded" | "failed" | "refunded";
    createdAt: string;
    receiptUrl?: string;
  }[];
}

export type StripeCustomerLookup =
  | { found: true; customer: StripeCustomerProfile }
  | { found: false; reason: "not_connected" | "not_found" | "lookup_failed"; message: string };

export class StripeConnector {
  private secretKey: string;
  private publishableKey: string;
  private webhookSecret: string;
  private eventsProcessedToday: number = 0;
  private lastEventAt?: string;

  constructor() {
    this.secretKey = process.env.STRIPE_SECRET_KEY || "";
    this.publishableKey =
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ||
      process.env.STRIPE_PUBLISHABLE_KEY ||
      "";
    this.webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
  }

  /** True only when a real Stripe secret key is configured. */
  private hasKey(): boolean {
    return this.secretKey.startsWith("sk_") && !this.secretKey.includes("mock");
  }

  /**
   * Return connector operational status & connection health
   */
  public getStatus(): StripeConnectorStatus {
    const isConfigured = this.hasKey();
    const mode = this.secretKey.startsWith("sk_live")
      ? "live"
      : this.secretKey.startsWith("sk_test")
      ? "test"
      : "sandbox";

    return {
      connected: isConfigured,
      configured: isConfigured,
      mode,
      publishableKeyMasked: this.maskKey(this.publishableKey),
      secretKeyMasked: this.maskKey(this.secretKey),
      webhookEndpoint: "/api/webhooks/stripe",
      eventsProcessedToday: this.eventsProcessedToday,
      lastEventAt: this.lastEventAt,
      supportedEvents: [
        "charge.failed",
        "payment_intent.payment_failed",
        "charge.dispute.created",
        "customer.subscription.deleted",
        "invoice.payment_failed",
      ],
    };
  }

  private maskKey(key: string): string {
    if (!key) return "";
    if (key.length <= 8) return "••••••••";
    return `${key.slice(0, 7)}••••••••${key.slice(-4)}`;
  }

  /**
   * Cryptographically verify Stripe webhook signature (v1 scheme).
   * If in sandbox mode without a webhook secret, gracefully accepts test payloads.
   */
  public verifyWebhookSignature(payload: string, signatureHeader?: string | null): boolean {
    if (!this.webhookSecret || this.webhookSecret.includes("mock")) {
      // Sandbox mode: accept test webhook events
      return true;
    }

    if (!signatureHeader) return false;

    try {
      const parts = signatureHeader.split(",");
      let timestamp = "";
      let signature = "";

      for (const part of parts) {
        const [k, v] = part.split("=");
        if (k === "t") timestamp = v;
        if (k === "v1") signature = v;
      }

      if (!timestamp || !signature) return false;

      const signedPayload = `${timestamp}.${payload}`;
      const expectedSignature = crypto
        .createHmac("sha256", this.webhookSecret)
        .update(signedPayload)
        .digest("hex");

      return crypto.timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(expectedSignature, "hex")
      );
    } catch {
      return false;
    }
  }

  /**
   * Ingest a Stripe webhook event. A ticket is created only when the caller
   * names the workspace the event belongs to; every ticket field comes from
   * the event itself.
   */
  public async processWebhookEvent(
    event: any,
    tenantSlug?: string
  ): Promise<{
    success: boolean;
    eventId: string;
    type: string;
    issueId?: string;
    message: string;
  }> {
    const eventType = event.type || "unknown";
    const eventId = event.id || "";
    const eventData = event.data?.object || {};

    this.eventsProcessedToday += 1;
    this.lastEventAt = new Date().toISOString();

    const issue = tenantSlug ? this.issueFromEvent(eventType, eventData) : null;
    if (!issue || !tenantSlug) {
      return {
        success: true,
        eventId,
        type: eventType,
        message: tenantSlug
          ? `Received Stripe event ${eventType}`
          : `Received Stripe event ${eventType}. No workspace is mapped to this Stripe account, so no ticket was created.`,
      };
    }

    db.addIssue(issue, tenantSlug);
    return {
      success: true,
      eventId,
      type: eventType,
      issueId: issue.id,
      message: `Created support ticket ${issue.id} for Stripe event ${eventType}`,
    };
  }

  /** Build a ticket from a Stripe object, or null when the event type is not ticketed or has no id. */
  private issueFromEvent(eventType: string, data: any): Issue | null {
    if (!data.id) return null;
    const now = new Date().toISOString();
    const amount = typeof data.amount === "number" ? (data.amount / 100).toFixed(2) : null;
    const currency = String(data.currency || "").toUpperCase();
    const money = amount ? ` ${amount} ${currency}`.trimEnd() : "";

    const base = {
      id: `ISS-STRIPE-${data.id}`,
      tenantId: "",
      source: "stripe" as const,
      externalId: String(data.id),
      customerTier: "standard" as const,
      sentiment: "neutral" as const,
      sentimentScore: 0,
      sentimentTrajectory: "stable" as const,
      confidence: 0,
      sourceStatus: "open" as const,
      resolutionRiskScore: 0,
      createdAt: now,
      updatedAt: now,
    };

    if (eventType === "charge.failed" || eventType === "payment_intent.payment_failed") {
      const email = data.billing_details?.email || data.receipt_email || data.customer_email || "";
      const failureCode = data.failure_code || data.last_payment_error?.code || "";
      return {
        ...base,
        sourceUrl: `https://dashboard.stripe.com/payments/${data.id}`,
        customerRef: String(data.customer || email),
        customerName: data.billing_details?.name || data.customer_name || email,
        summary: `Stripe payment declined:${money}${failureCode ? ` (${failureCode})` : ""}`,
        category: "checkout_failure",
        product: "Stripe",
        version: "v1/charges",
        priority: "urgent",
        businessImpact: "high",
        tags: ["stripe", "payment_failure", ...(failureCode ? [failureCode] : [])],
      };
    }

    if (eventType === "charge.dispute.created") {
      return {
        ...base,
        sourceUrl: `https://dashboard.stripe.com/disputes/${data.id}`,
        customerRef: String(data.charge || ""),
        customerName: "",
        summary: `Stripe dispute filed:${money}${data.reason ? ` (reason: ${data.reason})` : ""}`,
        category: "billing_invoice",
        product: "Stripe",
        version: "v1/disputes",
        priority: "urgent",
        businessImpact: "critical",
        tags: ["stripe", "dispute"],
      };
    }

    if (eventType === "customer.subscription.deleted") {
      return {
        ...base,
        sourceUrl: `https://dashboard.stripe.com/subscriptions/${data.id}`,
        customerRef: String(data.customer || ""),
        customerName: "",
        summary: `Subscription canceled on Stripe${data.plan?.id ? `: plan ${data.plan.id}` : ""}`,
        category: "billing_invoice",
        product: "Stripe",
        version: "v1/subscriptions",
        priority: "high",
        businessImpact: "medium",
        tags: ["stripe", "subscription_deleted"],
      };
    }

    return null;
  }

  /**
   * Refund a charge through the Stripe API. Without a configured Stripe key
   * nothing is refunded and the result says so.
   */
  public async processRefund(params: {
    chargeId?: string;
    paymentIntentId?: string;
    amount?: number;
    reason?: string;
    ticketId?: string;
    tenantSlug?: string;
  }): Promise<StripeRefundResult> {
    const chargeId = params.chargeId || params.paymentIntentId || "";
    const amount = params.amount ?? 0;
    const failed = (message: string): StripeRefundResult => ({
      success: false,
      refundId: "",
      amount,
      currency: "",
      chargeId,
      status: "failed",
      reason: params.reason,
      gatewayReference: "",
      executedAt: new Date().toISOString(),
      message,
    });

    if (!chargeId) return failed("A Stripe charge or payment intent id is required to refund.");
    if (!(amount > 0)) return failed("A refund amount greater than zero is required.");
    if (!this.hasKey()) return failed("Stripe is not connected: no refund was made.");

    try {
      const bodyParams = new URLSearchParams();
      bodyParams.append(params.chargeId ? "charge" : "payment_intent", chargeId);
      bodyParams.append("amount", Math.round(amount * 100).toString());
      bodyParams.append("reason", "requested_by_customer");

      const res = await fetch("https://api.stripe.com/v1/refunds", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyParams.toString(),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.id) {
        return failed(`Stripe refused the refund: ${body?.error?.message || `HTTP ${res.status}`}`);
      }

      this.recordTicketRefund(params.tenantSlug, params.ticketId, amount, body.id);
      return {
        success: true,
        refundId: body.id,
        amount,
        currency: String(body.currency || "").toUpperCase(),
        chargeId,
        status: body.status === "pending" ? "pending" : "succeeded",
        reason: params.reason,
        gatewayReference: `stripe_${body.id}`,
        executedAt: new Date().toISOString(),
        message: `Refund of ${amount.toFixed(2)} executed via Stripe API (${body.id})`,
      };
    } catch (err) {
      return failed(`Stripe refund request failed: ${err instanceof Error ? err.message : "network error"}`);
    }
  }

  private recordTicketRefund(tenantSlug: string | undefined, ticketId: string | undefined, amount: number, refundId: string) {
    if (!tenantSlug || !ticketId) return;
    const target = db.getTenantData(tenantSlug).issues.find((i) => i.id === ticketId || i.externalId === ticketId);
    if (target) {
      target.tags = Array.from(new Set([...target.tags, "refund_issued", "stripe_refunded"]));
      target.recommendedAction = `Refund of ${amount.toFixed(2)} executed via Stripe (${refundId})`;
      target.status = "resolved";
      target.sourceStatus = "closed";
      target.updatedAt = new Date().toISOString();
    }
  }

  private async stripeGet(path: string): Promise<{ ok: boolean; status: number; body: any }> {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${this.secretKey}` },
    });
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
  }

  /**
   * Look up a Stripe customer by email or customer id through the Stripe API.
   * Without a configured key the result is "not connected"; nothing is made up.
   */
  public async lookupCustomer(emailOrId: string): Promise<StripeCustomerLookup> {
    const term = emailOrId.trim();
    if (!this.hasKey()) {
      return { found: false, reason: "not_connected", message: "Stripe is not connected for this deployment." };
    }

    try {
      let customer: any = null;
      if (term.startsWith("cus_")) {
        const res = await this.stripeGet(`customers/${encodeURIComponent(term)}`);
        if (res.ok && res.body?.id && !res.body.deleted) customer = res.body;
        else if (res.status !== 404) {
          return { found: false, reason: "lookup_failed", message: res.body?.error?.message || `HTTP ${res.status}` };
        }
      } else {
        const res = await this.stripeGet(`customers?limit=1&email=${encodeURIComponent(term.toLowerCase())}`);
        if (!res.ok) {
          return { found: false, reason: "lookup_failed", message: res.body?.error?.message || `HTTP ${res.status}` };
        }
        customer = res.body?.data?.[0] || null;
      }
      if (!customer) return { found: false, reason: "not_found", message: "No Stripe customer matches." };

      const id = encodeURIComponent(customer.id);
      const [subs, charges] = await Promise.all([
        this.stripeGet(`subscriptions?limit=10&status=all&customer=${id}`),
        this.stripeGet(`charges?limit=10&customer=${id}`),
      ]);
      const iso = (seconds: unknown) => (typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : "");

      return {
        found: true,
        customer: {
          id: customer.id,
          name: customer.name || "",
          email: customer.email || "",
          currency: String(customer.currency || "").toUpperCase(),
          delinquent: Boolean(customer.delinquent),
          subscriptions: (subs.ok ? subs.body?.data || [] : []).map((s: any) => ({
            id: s.id,
            status: s.status,
            plan: s.items?.data?.[0]?.price?.nickname || s.items?.data?.[0]?.price?.id || "",
            amount: (s.items?.data?.[0]?.price?.unit_amount || 0) / 100,
            currentPeriodEnd: iso(s.current_period_end ?? s.items?.data?.[0]?.current_period_end),
          })),
          recentCharges: (charges.ok ? charges.body?.data || [] : []).map((c: any) => ({
            id: c.id,
            amount: (c.amount || 0) / 100,
            currency: String(c.currency || "").toUpperCase(),
            status: c.refunded ? "refunded" : c.status === "succeeded" ? "succeeded" : "failed",
            createdAt: iso(c.created),
            receiptUrl: c.receipt_url || undefined,
          })),
        },
      };
    } catch (err) {
      return {
        found: false,
        reason: "lookup_failed",
        message: err instanceof Error ? err.message : "Stripe request failed",
      };
    }
  }

  /**
   * Test the connection to Stripe. Reports failure when no key is configured
   * or Stripe rejects it.
   */
  public async testConnection(): Promise<{
    success: boolean;
    mode: "live" | "test" | "sandbox";
    message: string;
    accountId?: string;
  }> {
    const mode = this.secretKey.startsWith("sk_live") ? "live" : this.secretKey.startsWith("sk_test") ? "test" : "sandbox";
    if (!this.hasKey()) {
      return { success: false, mode, message: "Stripe is not connected: no secret key is configured." };
    }

    try {
      const res = await this.stripeGet("balance");
      if (res.ok) {
        const available = res.body?.available?.[0];
        return {
          success: true,
          mode,
          message: `Connected to Stripe ${mode === "live" ? "Live" : "Test"} account. Available balance: ${(available?.amount || 0) / 100} ${String(available?.currency || "").toUpperCase()}.`,
        };
      }
      return { success: false, mode, message: `Stripe rejected the connection: ${res.body?.error?.message || `HTTP ${res.status}`}` };
    } catch (err) {
      return { success: false, mode, message: `Could not reach Stripe: ${err instanceof Error ? err.message : "network error"}` };
    }
  }
}

export const stripeConnector = new StripeConnector();
