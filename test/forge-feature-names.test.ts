import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SOPHIA_MODEL_FEATURE } from '../src/lib/sophia-messaging/hire';

// Forge Gateway's ForgeGatewayFeature (servicev8-forge-gateway src/gateway/modelGateway.ts). Anything else is a 400.
const FORGE_FEATURES = ['build', 'decomposition', 'iteration', 'verification', 'runs', 'writeback', 'catalog:reasoning', 'catalog:image'];

describe('Forge model features', () => {
  it("Sophia's answers use a feature Forge Gateway admits", () => {
    expect(FORGE_FEATURES).toContain(SOPHIA_MODEL_FEATURE);
  });

  it('no source sends a feature Forge Gateway refuses', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) files.push(path);
      }
    };
    walk('src');
    const bad: string[] = [];
    const pattern = /(?:feature:\s*|FEATURE\s*=\s*)['"]([a-z_:]+)['"]/g;
    for (const file of files) {
      for (const m of readFileSync(file, 'utf8').matchAll(pattern)) {
        if (!FORGE_FEATURES.includes(m[1])) bad.push(`${file}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
