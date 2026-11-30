import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

describe("PWA Manifest & Service Worker", () => {
  it("provides a valid Web App Manifest with required PWA fields", () => {
    const manifestPath = resolve(process.cwd(), "public/manifest.webmanifest");
    expect(existsSync(manifestPath)).toBe(true);

    const raw = readFileSync(manifestPath, "utf-8");
    const manifest = JSON.parse(raw);

    expect(manifest.name).toBe("SupportV8 Client Portal");
    expect(manifest.short_name).toBe("Support");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/?source=pwa");
    expect(manifest.theme_color).toBe("#0B1017");
    expect(manifest.background_color).toBe("#090E15");
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThan(0);
  });

  it("provides a service worker script for offline shell caching", () => {
    const swPath = resolve(process.cwd(), "public/sw.js");
    expect(existsSync(swPath)).toBe(true);

    const content = readFileSync(swPath, "utf-8");
    expect(content).toContain("addEventListener('install'");
    expect(content).toContain("addEventListener('fetch'");
  });

  it("includes PWA meta tags and manifest link in root layout", () => {
    const layoutPath = resolve(process.cwd(), "src/app/layout.tsx");
    const content = readFileSync(layoutPath, "utf-8");

    expect(content).toContain('rel="manifest"');
    expect(content).toContain('href="/manifest.webmanifest"');
    expect(content).toContain('name="mobile-web-app-capable"');
    expect(content).toContain('name="apple-mobile-web-app-capable"');
  });

  it("provides offline fallback handling in service worker fetch handler", () => {
    const swPath = resolve(process.cwd(), "public/sw.js");
    const content = readFileSync(swPath, "utf-8");
    expect(content).toContain("request.mode === 'navigate'");
    expect(content).toContain("Service Unavailable");
  });
});

// Runs public/sw.js against a fake browser to prove what it serves.
function loadWorker(options: { online?: boolean; cached?: Record<string, string>; caches?: string[] } = {}) {
  const vm = require("node:vm") as typeof import("node:vm");
  const handlers: Record<string, (event: any) => void> = {};
  const stores = new Map<string, Map<string, any>>();
  for (const name of options.caches ?? ["supportv8-pwa-v2"]) stores.set(name, new Map());
  const current = () => { if (!stores.has("supportv8-pwa-v2")) stores.set("supportv8-pwa-v2", new Map()); return stores.get("supportv8-pwa-v2")!; };
  const response = (body: string, url: string) => ({ status: 200, type: "basic", body, url, clone() { return this; } });
  for (const [url, body] of Object.entries(options.cached ?? {})) current().set(url, response(body, url));
  const key = (request: any) => (typeof request === "string" ? request : new URL(request.url).pathname + new URL(request.url).search);
  const fetched: string[] = [];
  const navigated: string[] = [];
  const state = { online: options.online ?? true };
  const context: any = {
    URL, Promise,
    Response: class { status: number; body: string; constructor(body: string, init: any) { this.body = body; this.status = init.status; } },
    caches: {
      open: async (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); const store = stores.get(name)!; return { addAll: async () => undefined, put: async (request: any, value: any) => { store.set(key(request), value); } }; },
      match: async (request: any) => { for (const store of stores.values()) { const hit = store.get(key(request)); if (hit) return hit; } return undefined; },
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetch: async (request: any) => { fetched.push(key(request)); if (!state.online) throw new Error("offline"); return response(`network:${key(request)}`, request.url); },
  };
  context.self = {
    location: { origin: "https://acme.support.servicev8.com" },
    addEventListener: (name: string, handler: (event: any) => void) => { handlers[name] = handler; },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined, matchAll: async () => [{ url: "https://acme.support.servicev8.com/", navigate: async (url: string) => { navigated.push(url); } }] },
  };
  vm.runInNewContext(readFileSync(resolve(process.cwd(), "public/sw.js"), "utf-8"), context);
  const request = (path: string, mode = "navigate", method = "GET") => ({ url: path.startsWith("http") ? path : `https://acme.support.servicev8.com${path}`, mode, method });
  const get = async (path: string, mode = "navigate") => {
    let answer: Promise<any> | undefined;
    handlers.fetch({ request: request(path, mode), respondWith: (value: Promise<any>) => { answer = value; } });
    return answer ? await answer : undefined;
  };
  const activate = async () => { let done: Promise<any> = Promise.resolve(); handlers.activate({ waitUntil: (value: Promise<any>) => { done = value; } }); await done; };
  return { get, activate, fetched, navigated, stores, state, handlers, request };
}

describe("service worker never shows a saved page while the network is reachable", () => {
  it("answers a page load from the network even when an older copy is saved, and saves the new one", async () => {
    const worker = loadWorker({ cached: { "/": "old release", "/?view=cockpit&handoff=runtime": "old release" } });
    for (const path of ["/", "/?view=cockpit&handoff=runtime", "/?tab=issues"]) {
      expect((await worker.get(path)).body).toBe(`network:${path}`);
    }
    await Promise.resolve();
    expect(worker.stores.get("supportv8-pwa-v2")!.get("/").body).toBe("network:/");
  });

  it("falls back to the saved page, then the saved home page, then an offline page, only when the network is down", async () => {
    const worker = loadWorker({ online: false, cached: { "/": "saved home", "/?tab=issues": "saved issues" } });
    expect((await worker.get("/?tab=issues")).body).toBe("saved issues");
    expect((await worker.get("/?tab=customers")).body).toBe("saved home");
    const empty = loadWorker({ online: false });
    const offline = await empty.get("/");
    expect(offline.status).toBe(503);
    expect(offline.body).toContain("<!DOCTYPE html>");
    expect((await empty.get("/favicon.svg", "no-cors")).status).toBe(503);
  });

  it("serves hashed build files from the cache and leaves the API, writes and other origins alone", async () => {
    const worker = loadWorker({ cached: { "/_next/static/chunks/app/page-abc.js": "saved chunk" } });
    expect((await worker.get("/_next/static/chunks/app/page-abc.js", "no-cors")).body).toBe("saved chunk");
    expect(worker.fetched).toEqual([]);
    expect(await worker.get("/api/issues", "cors")).toBeUndefined();
    expect(await worker.get("https://cdn-uicons.flaticon.com/x.css", "no-cors")).toBeUndefined();
    let answered = false;
    worker.handlers.fetch({ request: worker.request("/", "navigate", "POST"), respondWith: () => { answered = true; } });
    expect(answered).toBe(false);
  });

  it("drops the earlier cache on activation and reloads the tabs it was serving, once", async () => {
    const upgraded = loadWorker({ caches: ["supportv8-pwa-v1", "supportv8-pwa-v2"] });
    await upgraded.activate();
    expect([...upgraded.stores.keys()]).toEqual(["supportv8-pwa-v2"]);
    expect(upgraded.navigated).toEqual(["https://acme.support.servicev8.com/"]);
    const fresh = loadWorker();
    await fresh.activate();
    expect(fresh.navigated).toEqual([]);
  });
});
