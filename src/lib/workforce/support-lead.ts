/**
 * Support's included lead exactly as Registry's plan-bundle names her (servicev8-registry src/registry/plan-bundle.ts:
 * `{ id: "sophia", name: "Sophia", homes: { supportv8: "Support agent" }, leadFor: ["supportv8"] }`, product
 * servicev8.ai-support-agent). Used only to name the lead on her "Not added" card and the chat's set-up page; every
 * listed hire takes Registry's own name. Safe for the browser (no server imports).
 */
export const SUPPORT_LEAD = Object.freeze({
  handle: "sophia",
  productId: "servicev8.ai-support-agent",
  name: "Sophia",
  role: "Support agent",
});
