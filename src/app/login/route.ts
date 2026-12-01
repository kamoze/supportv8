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

// ServiceV8 family mark for SupportV8, same geometry and colours as SupportV8Logo.tsx.
const LOGIN_LOGO_SVG = `<svg width="32" height="32" viewBox="0 0 31 31" aria-hidden="true"><rect x="0" y="0" width="14" height="14" rx="2" fill="#C8FF00"/><rect x="17" y="0" width="14" height="14" rx="2" fill="#2ED8B6"/><rect x="0" y="17" width="14" height="14" rx="2" fill="#C8FF00"/><rect x="17" y="17" width="14" height="14" rx="2" fill="#00F2FE"/></svg>`;

// This page is plain HTML served without the app bundle, so its styles live here.
// Colours follow the family sign-in (SignInModal.tsx); light values apply when the device asks for light.
const LOGIN_PAGE_CSS = `
:root{color-scheme:dark;--bg:#0B1017;--card:#0E1520;--field:#141C26;--line:#243140;--ink:#EAF1F8;--muted:#8E9AA8;--accent:#C8FF00;--accent-ink:#0B1017;--focus:#2ED8B6;--err:#E5484D;--err-bg:rgba(229,72,77,.12)}
@media (prefers-color-scheme: light){:root{color-scheme:light;--bg:#F3F5F8;--card:#FFFFFF;--field:#FFFFFF;--line:#D5DCE5;--ink:#111A24;--muted:#5B6877;--accent:#C8FF00;--accent-ink:#0B1017;--focus:#0E8F78;--err:#B4232A;--err-bg:rgba(180,35,42,.08)}}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.login-shell{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:32px 16px}
.login-brand{display:flex;align-items:center;gap:10px}
.login-wordmark{font-size:20px;font-weight:700;letter-spacing:-.01em}
.login-wordmark span{color:var(--muted);font-weight:600}
.login-card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:32px}
h1{margin:0;font-size:22px;line-height:1.25;font-weight:700;text-wrap:balance}
.tenant-host{margin:6px 0 0;color:var(--muted);font-size:13px;overflow-wrap:anywhere}
.form-error{margin:20px 0 0;padding:10px 12px;border:1px solid var(--err);border-radius:12px;background:var(--err-bg);font-size:14px}
.support-form{margin-top:24px;display:grid;gap:16px}
.form-group{display:grid;gap:6px}
label{font-size:13px;font-weight:600}
input[type=text],input[type=email],input[type=password]{width:100%;min-height:44px;padding:10px 14px;font:inherit;font-size:16px;color:var(--ink);background:var(--field);border:1px solid var(--line);border-radius:12px}
input::placeholder{color:var(--muted);opacity:.7}
input:focus-visible,button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
button{min-height:44px;margin-top:4px;padding:10px 16px;font:inherit;font-weight:700;color:var(--accent-ink);background:var(--accent);border:0;border-radius:12px;cursor:pointer}
button:hover{filter:brightness(.95)}
.login-foot{margin:0;color:var(--muted);font-size:12px}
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
    ? `<h1>Welcome to ${escapeHtml(displayName(tenantSlug))}</h1><p class="tenant-host">${safeSlug}.support.servicev8.com</p>`
    : `<h1>Sign In to SupportV8</h1><p class="tenant-host">Enter your workspace to continue.</p>`;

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
  <main class="login-shell">
    <div class="login-brand" aria-label="SupportV8">${LOGIN_LOGO_SVG}<span class="login-wordmark" translate="no">support<span>v8</span></span></div>
    <div class="login-card">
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
          <input id="tenant-login-password" name="password" type="password" autocomplete="current-password" placeholder="••••••••" required />
        </div>
        <button type="submit">Sign in</button>
      </form>
    </div>
    <p class="login-foot">Part of ServiceV8</p>
  </main>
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
