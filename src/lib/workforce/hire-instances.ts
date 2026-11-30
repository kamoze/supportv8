/**
 * The Forge hire instance that meters a workspace's AI employee.
 *
 * No workspace has one yet: hires are not provisioned with an instance id, so
 * this returns undefined and Ask and reply drafting use the workspace's own
 * knowledge and the safe template. When hires carry an instance id, resolve it
 * here; the routes already hand it to Forge and the central chat.
 */
export function hireInstanceIdFor(_tenantSlug: string): string | undefined {
  return undefined;
}
