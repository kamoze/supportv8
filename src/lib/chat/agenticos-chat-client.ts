/**
 * Runtime's address and the dedicated signals secret for Support's OLG signal consumer (src/lib/signals/olg-consumer.ts).
 * The central chat dispatch that used to live here is gone: Support's in-app chat is the shared AgenticOS chat
 * (src/lib/agenticos-chat), answered through Forge Gateway on the employee's own hire.
 */

export function getAgenticRuntimeBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const url =
    env.SERVICEV8_RUNTIME_URL ||
    env.SUPPORT_RUNTIME_URL ||
    env.RUNTIME_URL ||
    "https://runtime.servicev8.com";
  return url.replace(/\/+$/, "");
}

/**
 * The OLG signal query's dedicated shared secret, and nothing else. A session or hand-off secret, or a Forge
 * model token, never doubles as this credential: when the dedicated value is unset this answers "" and the
 * consumer fails closed without calling Runtime.
 */
export function getRuntimeSignalsSecret(env: Record<string, string | undefined> = process.env): string {
  return (env.RUNTIME_SIGNALS_SECRET ?? "").trim();
}
