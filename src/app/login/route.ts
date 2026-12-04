import { NextRequest, NextResponse } from "next/server";
import { credentialStore } from "@/lib/auth/credential-store";
import { AuthService } from "@/lib/auth-service";
import {
  mapRealmRolesToSupportRole,
  supportOperatorDisplayName,
  supportRolesFromClaims,
  verifyKeycloakPassword,
} from "@/lib/auth/keycloak";
import { tenantIdFromSlug, tenantSlugFromId } from "@/lib/auth/request-tenant";
import {
  validateIngressHost,
  browserTenantSlugFromHostname,
  safeNextPath,
  isTrustedServiceV8Hostname,
} from "@/lib/tenant-host";

export const dynamic = "force-dynamic";

function displayName(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => `${w[0]?.toUpperCase() || ""}${w.slice(1)}`)
    .join(" ") || "Your organization";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
}

// Shown on the sign-in page after a failed form sign-in. The page never echoes text from the URL.
const SIGN_IN_ERRORS: Record<string, string> = {
  credentials: "The email or password is incorrect.",
  missing: "Enter your email and password.",
  workspace: "This account does not belong to this workspace.",
  role: "This account does not have access to SupportV8 in this workspace.",
};

// ServiceV8 family mark for SupportV8: lime left column, teal top-right, cyan bottom-right (SupportV8Logo.tsx).
const LOGIN_BRAND = `<a class="brand-link" href="/" aria-label="SupportV8 home" translate="no"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span>support<span>v8</span></span></a>`;

// Same split layout as the Assistant and Runtime workspace sign-in pages (Assistant src/web/auth-chrome.ts):
// brand and product line on the left, the workspace welcome and form on the right. This page is plain HTML
// served without the app bundle, so its styles live here.
const LOGIN_PAGE_CSS = `
:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;--ground:#080b12;--surface:#0e141f;--field:#0a0f18;--line:#273342;--line-strong:#415266;--ink:#f4f7fa;--ink-2:#b9c6d1;--muted:#8797a6;--lime:#c8ff00;--lime-ink:#0b1017;--teal:#2ed8b6;--cyan:#00f2fe;--focus:#2ed8b6;--err-line:#813d4a;--err-bg:#321920;--err-ink:#ffccd4}
@media (prefers-color-scheme: light){:root{color-scheme:light;--ground:#f5f7fa;--surface:#ffffff;--field:#ffffff;--line:#d9e0e8;--line-strong:#b3bfcc;--ink:#101822;--ink-2:#3d4a59;--muted:#5d6b7a;--focus:#0e8f78;--err-line:#d9a0a6;--err-bg:#fdecee;--err-ink:#8a1c24}}
*{box-sizing:border-box}
html{background:var(--ground)}
body{min-width:0;min-height:100vh;margin:0;background:var(--ground);color:var(--ink)}
a{color:inherit;text-underline-offset:4px}
:is(a,button,input):focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.auth-shell{min-height:100vh;display:grid;grid-template-columns:minmax(280px,.82fr) minmax(420px,1.18fr)}
.auth-context{display:flex;flex-direction:column;justify-content:space-between;padding:clamp(28px,5vw,72px);border-right:1px solid var(--line);background:var(--surface)}
.brand-link{min-height:44px;display:inline-flex;align-items:center;gap:11px;align-self:flex-start;color:var(--ink);font-size:17px;font-weight:780;letter-spacing:-.02em;text-decoration:none}
.brand-link>span:last-child>span{color:var(--teal)}
.brand-mark{display:grid;grid-template-columns:repeat(2,8px);gap:3px}
.brand-mark i{width:8px;height:8px;border-radius:2px}
.brand-mark i:nth-child(1),.brand-mark i:nth-child(3){background:var(--lime)}
.brand-mark i:nth-child(2){background:var(--teal)}
.brand-mark i:nth-child(4){background:var(--cyan)}
.auth-thesis{max-width:560px;margin-block:72px}
.auth-thesis h2{max-width:12ch;margin:0;font-size:clamp(38px,5vw,76px);font-weight:670;letter-spacing:-.04em;line-height:.97;text-wrap:balance}
.auth-thesis p{max-width:55ch;margin:24px 0 0;color:var(--ink-2);font-size:16px;line-height:1.65}
.auth-boundary{max-width:54ch;margin:0;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:12px;line-height:1.55}
.auth-form-area{display:grid;place-items:center;padding:clamp(28px,6vw,84px)}
main{width:min(100%,500px)}
.tenant-host{display:block;margin:0 0 12px;color:var(--teal);font:700 12px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.08em;overflow-wrap:anywhere}
h1{margin:0 0 10px;font-size:30px;letter-spacing:-.025em;text-wrap:balance}
main>p.auth-copy{margin:0 0 30px;color:var(--ink-2);line-height:1.6}
label{display:block;margin:17px 0 7px;color:var(--ink-2);font-size:13px;font-weight:680}
input[type=text],input[type=email],input[type=password]{width:100%;min-height:48px;padding:12px 13px;border:1px solid var(--line-strong);border-radius:7px;background:var(--field);color:var(--ink);font:inherit;font-size:16px}
input:hover{border-color:var(--muted)}
input:focus{border-color:var(--focus)}
button{width:100%;min-height:48px;display:inline-flex;align-items:center;justify-content:center;margin-top:24px;padding:12px 16px;border:1px solid var(--lime);border-radius:7px;background:var(--lime);color:var(--lime-ink);font-family:inherit;font-size:15px;font-weight:700;cursor:pointer}
button:hover{filter:brightness(.94)}
.form-error{margin:0 0 14px;padding:12px 14px;border:1px solid var(--err-line);border-radius:7px;background:var(--err-bg);color:var(--err-ink);font-size:14px}
small.auth-note{display:block;margin-top:20px;color:var(--muted);line-height:1.55;text-align:center}
@media (prefers-color-scheme: light){.tenant-host,.brand-link>span:last-child>span{color:var(--focus)}}
@media(max-width:820px){.auth-shell{grid-template-columns:1fr}.auth-context{min-height:auto;padding:20px;border-right:0;border-bottom:1px solid var(--line)}.auth-thesis{display:none}.auth-boundary{margin-top:16px}.auth-form-area{padding:42px 18px 64px}}
`;

export async function GET(req: NextRequest) {
  const hostCheck = validateIngressHost(
    req.headers.get("host"),
    req.headers.get("x-forwarded-host")
  );
  if (!hostCheck.valid) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status || 400 });
  }

  const hostname = hostCheck.hostname || req.headers.get("host") || "";
  const tenantSlug =
    req.headers.get("x-servicev8-tenant-slug") ||
    browserTenantSlugFromHostname(hostname);
  const nextPath = safeNextPath(req.nextUrl.searchParams.get("next"));

  const safeSlug = escapeHtml(tenantSlug || "");
  const errorMessage = SIGN_IN_ERRORS[req.nextUrl.searchParams.get("error") || ""] || "";

  const tenantHeader = tenantSlug
    ? `<span class="tenant-host">${safeSlug}.support.servicev8.com</span><h1>Welcome to ${escapeHtml(displayName(tenantSlug))}</h1><p class="auth-copy">You've reached this company's private SupportV8 workspace. Sign in to work on customer issues.</p>`
    : `<h1>Sign In to SupportV8</h1><p class="auth-copy">Enter your workspace to continue.</p>`;

  const workspaceInput = tenantSlug
    ? `<input type="hidden" name="workspace" value="${safeSlug}" />`
    : `<div class="form-group">
        <label for="panel-login-workspace">Workspace</label>
        <input id="panel-login-workspace" name="workspace" type="text" autocomplete="organization" placeholder="your-workspace" required />
       </div>`;

  const errorBlock = errorMessage ? `<p class="form-error" role="alert">${escapeHtml(errorMessage)}</p>` : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Sign In - SupportV8</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" href="/favicon.svg" />
  <style>${LOGIN_PAGE_CSS}</style>
</head>
<body>
  <div class="auth-shell">
    <aside class="auth-context">
      ${LOGIN_BRAND}
      <div class="auth-thesis"><h2>One desk. Every path to resolution.</h2><p>Bring customer issues, field work and recurring problems into a shared work desk. Keep human decisions, AI assistance and governed actions in context.</p></div>
      <p class="auth-boundary">SupportV8 is part of ServiceV8.</p>
    </aside>
    <div class="auth-form-area">
      <main>
        ${tenantHeader}
        ${errorBlock}
        <form method="POST" action="/login?next=${encodeURIComponent(nextPath)}" class="support-form">
          ${workspaceInput}
          <div class="form-group">
            <label for="tenant-login-email">Email</label>
            <input id="tenant-login-email" name="email" type="email" autocomplete="email" placeholder="name@company.com" required />
          </div>
          <div class="form-group">
            <label for="tenant-login-password">Password</label>
            <input id="tenant-login-password" name="password" type="password" autocomplete="current-password" required />
          </div>
          <button type="submit">Sign in</button>
        </form>
        <small class="auth-note">Your company membership and permissions are checked before any information is shown.</small>
      </main>
    </div>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest) {
  const hostCheck = validateIngressHost(
    req.headers.get("host"),
    req.headers.get("x-forwarded-host")
  );
  if (!hostCheck.valid) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status || 400 });
  }

  // Validate Origin if present
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).hostname;
      if (!isTrustedServiceV8Hostname(originHost)) {
        return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
    }
  }

  const contentType = req.headers.get("content-type") || "";
  const nextParam = safeNextPath(req.nextUrl.searchParams.get("next"));

  // A browser form post goes back to the sign-in page with a message; API callers keep the JSON answer.
  const isFormSubmission = contentType.includes("application/x-www-form-urlencoded");
  const fail = (status: number, error: string, code: keyof typeof SIGN_IN_ERRORS) =>
    isFormSubmission
      ? NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(nextParam)}&error=${code}`, req.url), 303)
      : NextResponse.json({ success: false, error }, { status });

  let email = "";
  let password = "";
  const hostname = hostCheck.hostname || req.headers.get("host") || "";
  let tenantSlug =
    req.headers.get("x-servicev8-tenant-slug") ||
    browserTenantSlugFromHostname(hostname) ||
    "";

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const text = await req.text();
    const params = new URLSearchParams(text);
    email = params.get("email") || "";
    password = params.get("password") || "";
    if (!tenantSlug) tenantSlug = params.get("workspace") || params.get("tenantSlug") || "";
  } else {
    try {
      const body = await req.json();
      email = body.email || "";
      password = body.password || "";
      if (!tenantSlug) tenantSlug = body.workspace || body.tenantSlug || "";
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
  }

  if (!email || !password) {
    return fail(400, "Missing email or password", "missing");
  }

  const cleanEmail = email.trim().toLowerCase();
  let user: any;
  let keycloakAccessToken: string | undefined;
  let keycloakRefreshToken: string | undefined;
  let refreshExpiresIn: number | undefined;
  let tokenExpiresAt: number | undefined;

  if (process.env.NODE_ENV === "production") {
    const keycloak = await verifyKeycloakPassword(cleanEmail, password);
    if (!keycloak.ok || !keycloak.accessToken) {
      return fail(401, "Identity provider authentication failed.", "credentials");
    }
    const claimTenant =
      keycloak.decodedClaims?.tenant_id ||
      keycloak.decodedClaims?.attributes?.tenant_id?.[0];
    if (typeof claimTenant !== "string") {
      return fail(403, "Identity provider tenant claim is missing or invalid.", "workspace");
    }
    let resolvedTenantSlug: string;
    try {
      resolvedTenantSlug = tenantSlugFromId(claimTenant);
    } catch {
      return fail(403, "Identity provider tenant claim is missing or invalid.", "workspace");
    }
    if (
      tenantSlug &&
      tenantSlug.trim().toLowerCase() !== "global" &&
      claimTenant !== tenantIdFromSlug(tenantSlug)
    ) {
      return fail(403, "Authenticated tenant claim does not match this workspace.", "workspace");
    }
    const role = mapRealmRolesToSupportRole(supportRolesFromClaims(keycloak.decodedClaims || {}));
    if (!role) {
      return fail(403, "A SupportV8 role is required for this workspace.", "role");
    }
    const operatorDisplayName = supportOperatorDisplayName(keycloak.decodedClaims || {}, resolvedTenantSlug);
    user = {
      id: String(keycloak.decodedClaims?.sub || cleanEmail),
      email: cleanEmail,
      name: operatorDisplayName,
      tenantSlug: resolvedTenantSlug,
      role,
    };
    keycloakAccessToken = keycloak.accessToken;
    keycloakRefreshToken = keycloak.refreshToken;
    refreshExpiresIn = keycloak.refreshExpiresIn;
    tokenExpiresAt = Number(keycloak.decodedClaims?.exp || 0) * 1000 || undefined;
  } else {
    const authResult = await credentialStore.authenticate(cleanEmail, password, tenantSlug);
    if (!authResult.success || !authResult.user) {
      return fail(401, authResult.error || "Invalid credentials.", "credentials");
    }
    user = authResult.user;
  }

  const session = AuthService.createSession(
    user.tenantSlug,
    user.email,
    user.role,
    user.name
  );
  if (refreshExpiresIn) {
    session.expiresAt = Date.now() + Math.min(refreshExpiresIn, 8 * 60 * 60) * 1000;
  }

  const redirectDest = safeNextPath(nextParam);
  const isFormPost = contentType.includes("application/x-www-form-urlencoded");

  const response = isFormPost
    ? NextResponse.redirect(new URL(redirectDest, req.url), 302)
    : NextResponse.json({
        success: true,
        message: `Successfully authenticated as ${user.name}`,
        session,
        redirectUrl: redirectDest,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          tenantSlug: user.tenantSlug,
          role: user.role,
        },
      });

  const cookieToken = keycloakAccessToken || session.token;
  response.cookies.set("sv8_access_token", cookieToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(60, Math.floor(((tokenExpiresAt || Date.now() + 8 * 60 * 60 * 1000) - Date.now()) / 1000)),
  });

  if (keycloakRefreshToken) {
    response.cookies.set("sv8_refresh_token", keycloakRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/auth",
      maxAge: Math.max(60, Math.min(refreshExpiresIn || 8 * 60 * 60, 8 * 60 * 60)),
    });
  }

  return response;
}
