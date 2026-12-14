/**
 * The chat's CSRF token: an HMAC, under Support's Runtime session secret, of the member's own Runtime session cookie.
 * The page reads it from GET /agenticos-chat/v1/session (same origin, the session cookie only) and the shared element
 * sends it as x-csrf-token on every write. A token is good only for the session cookie it was made from, so it ends
 * when that session ends. Writes also need a same-origin Origin header.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { readRuntimeSupportCookie } from "@/lib/service-app/runtime-session";

const PURPOSE = "servicev8.supportv8.agenticos-chat.csrf.v1";

export function chatCsrfToken(request: Request, secret = process.env.SUPPORTV8_RUNTIME_SESSION_SECRET): string | null {
  const cookie = readRuntimeSupportCookie(request);
  if (!cookie || !secret || Buffer.byteLength(secret) < 32) return null;
  return createHmac("sha256", secret).update(`${PURPOSE}\n${cookie}`).digest("base64url");
}

/** True when the request carries this session's token and comes from this host's own page. */
export function chatWriteAllowed(request: Request, secret = process.env.SUPPORTV8_RUNTIME_SESSION_SECRET): boolean {
  const expected = chatCsrfToken(request, secret);
  const presented = request.headers.get("x-csrf-token");
  if (!expected || !presented || presented.length !== expected.length) return false;
  if (!timingSafeEqual(Buffer.from(presented), Buffer.from(expected))) return false;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && url.host === host;
  } catch {
    return false;
  }
}
