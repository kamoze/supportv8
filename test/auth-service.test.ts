import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { AuthService } from "../src/lib/auth-service";

describe("SupportV8 AuthService & Zero-Trust Session Management", () => {
  beforeEach(() => {
    AuthService.clearSession();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("should create a valid operator session with cryptographic token and expiry", () => {
    const session = AuthService.createSession("acme", "operator@acme.com", "operator", "Dee");
    expect(session.tenantSlug).toBe("acme");
    expect(session.email).toBe("operator@acme.com");
    expect(session.name).toBe("Dee");
    expect(session.token).toMatch(/^sv8_tk_acme_\d+_[a-z0-9]+$/);
    expect(session.expiresAt).toBeGreaterThan(Date.now());
  });

  it("should clear session securely on logout", () => {
    AuthService.createSession("meridian", "tech@meridian.com");
    expect(AuthService.getActiveSession()).toBeDefined();

    AuthService.clearSession();
    expect(AuthService.getActiveSession()).toBeNull();
  });
});

it('expired browser display metadata never logs out a newly issued HttpOnly handoff',()=>{
 const data=new Map([['sv8_operator_session',JSON.stringify({expiresAt:1})]]);
 vi.stubGlobal('window',{});
 vi.stubGlobal('sessionStorage',{getItem:(k:string)=>data.get(k)??null,removeItem:(k:string)=>data.delete(k)});
 vi.stubGlobal('localStorage',{removeItem:vi.fn()});
 const fetcher=vi.fn().mockResolvedValue(new Response());vi.stubGlobal('fetch',fetcher);
 expect(AuthService.getActiveSession()).toBeNull();expect(fetcher).not.toHaveBeenCalled();
 vi.unstubAllGlobals();
});
