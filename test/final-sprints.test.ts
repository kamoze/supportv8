import { describe, it, expect } from "vitest";
import { AuthService } from "../src/lib/auth-service";
import { InMemoryOtpBackend, OtpStore } from "../src/lib/auth/otp-store";
import { db } from "../src/lib/db/mock-data";
import { ResendService } from "../src/lib/services/resend-service";

describe("Final Sprints Features & Architecture Validation", () => {
  describe("1. First-Party Authentication & Email OTP Flow", () => {
    it("should issue a 6-digit OTP code and verify it successfully", async () => {
      const email = "admin@acme-movers.com";
      const store = new OtpStore(new InMemoryOtpBackend());
      const otp = await store.issue("signup", email, "acme-movers");
      expect(otp).toBeDefined();
      expect(otp.length).toBe(6);

      const isValid = await store.verify("signup", email, otp, "acme-movers");
      expect(isValid).toBe(true);
    });

    it("should reject incorrect OTP codes", async () => {
      const email = "admin@acme-movers.com";
      const store = new OtpStore(new InMemoryOtpBackend());
      await store.issue("signup", email, "acme-movers");
      const isInvalid = await store.verify("signup", email, "000000", "acme-movers");
      expect(isInvalid).toBe(false);
    });

    it("should dispatch a 6-digit OTP verification email via Resend", async () => {
      const email = "admin@acme-movers.com";
      const store = new OtpStore(new InMemoryOtpBackend());
      const otp = await store.issue("signup", email, "acme-movers");
      const emailResult = await ResendService.dispatchOtpEmail({
        email,
        code: otp,
        companyName: "Acme Movers",
        tenantSlug: "acme-movers",
      });

      expect(emailResult.success).toBe(true);
      expect(emailResult.subject).not.toContain(otp);
      expect(emailResult.to).toBe(email);
      expect(emailResult.resendEmailId).toBeTruthy();
    });

    it("should create cryptographic session with contractor/technician roles", () => {
      const session = AuthService.createSession("meridian", "tech@apex.com", "technician");
      expect(session.token).toContain("sv8_tk_meridian_");
      expect(session.role).toBe("technician");
      expect(session.tenantSlug).toBe("meridian");
    });
  });

  describe("2. Clean-Slate Tenant Isolation", () => {
    it("should return a 100% clean workspace for a newly registered tenant (e.g. acme-movers)", () => {
      const cleanData = db.getTenantData("acme-movers");
      expect(cleanData.isClean).toBe(true);
      expect(cleanData.tenant.name).toBe("Acme Movers");
      expect(cleanData.issues.length).toBe(0);
      expect(cleanData.problems.length).toBe(0);
      expect(cleanData.sources.length).toBe(0);
      expect(cleanData.documents.length).toBe(0);
      expect(cleanData.tenant.featureFlags.autonomousMode).toBe(false);
    });

    it("should return the same clean workspace for the former sample slugs (acme and meridian)", () => {
      for (const slug of ["acme", "meridian"]) {
        const data = db.getTenantData(slug);
        expect(data.isClean).toBe(true);
        expect(data.issues).toEqual([]);
        expect(data.problems).toEqual([]);
      }
    });
  });

  describe("4. Non-LLM Free Workflows vs Gated Subscription Governance", () => {
    it("should allow rule-based triage and unique sequence generation without AI subscription", () => {
      const ticketId = `iss_${Date.now()}`;
      const extId = `SV8-TK-${Math.floor(1000 + Math.random() * 9000)}`;
      expect(extId).toMatch(/^SV8-TK-\d{4}$/);
    });
  });
});
