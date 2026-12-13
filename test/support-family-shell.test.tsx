// @vitest-environment jsdom
import React, { act } from "react";
import { existsSync, readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SUPPORT_MENU, SUPPORT_NAV_ICONS, SUPPORT_SHELL_TOOLS, supportBadgeLabel, supportCountText, supportEntryOf, supportEntryView, supportSectionTabs, supportShellBadges, supportShellNav } from "@/components/shell/support-nav";
import { SupportSectionTabs } from "@/components/shell/SupportSectionTabs";
import { SupportFamilyShell } from "@/components/shell/SupportFamilyShell";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");

// The incumbent sidebar's entries for a CX lead, in allNavSections order (ids and labels from page.tsx).
const CX_LEAD_SECTIONS = [
  { title: "AGENTIC RUNTIME", items: [["ask", "AgenticOS Chat"], ["workspace", "Workspace"], ["knowledge", "Learning Graph"], ["studio", "Studio"], ["overview", "Overview"], ["trends", "Trend Radar"]] },
  { title: "ECOSYSTEM", items: [["cx_cockpit", "Applications"], ["problems", "Problem Matrix"], ["issues", "Issues Explorer"], ["customers", "Customers"], ["workforce", "Workforce"], ["studio_marketplace", "Marketplace"], ["market_workforce", "Installed Products"], ["market_connectors", "Connectors"], ["portal_composer", "Support Portal"]] },
  { title: "GOVERNANCE", items: [["gov_audit", "Audit"], ["gov_reports", "Logs"], ["approvals", "Approvals"], ["workflows", "Workflows"], ["policies", "Policies"]] },
  { title: "SETTINGS", items: [["market_plans", "Plan"], ["gov_settings", "Credits"], ["gov_members", "Members"]] },
].map((s) => ({ title: s.title, items: s.items.map(([id, label]) => ({ id, label })) }));

// The family icon set (@kamoze/servicev8-family-ui src/icons.ts).
const KIT_ICONS = ["chat", "home", "workspace", "workforce", "objectives", "scenarios", "knowledge", "integrations", "activity", "applications", "marketplace", "audit", "logs", "api-keys", "users", "plan", "credits", "settings", "tasks", "calendar", "phone", "chart", "bolt", "folder", "sprint", "layers", "flag", "branch", "decision", "change", "package", "building", "user-plus", "search", "sparkle"];

describe("SupportV8 navigation data for the family shell", () => {
  it("consolidates the menu to 14 entries in five groups, in TasksV8's order", () => {
    const nav = supportShellNav(CX_LEAD_SECTIONS, { contractor: false });
    expect(nav.map((g) => g.label)).toEqual(["Work", "Service", "Ecosystem", "Governance", "Settings"]);
    const flat = nav.flatMap((g) => g.items.map((i) => `${i.id}:${i.label}:${i.href}`));
    expect(flat).toEqual([
      "home:Home:/?tab=overview", "desk:Work desk:/?tab=workspace", "issues:Issues:/?tab=issues", "customers:Customers:/?tab=customers",
      "knowledge:Knowledge:/?tab=knowledge", "portal:Portal:/?tab=portal_composer", "voice:Voice:/?tab=voice", "workflows:Workflows:/?tab=workflows", "policies:Policies:/?tab=policies",
      "workforce:Workforce:/?tab=workforce", "chat:Chat:/?tab=ask",
      "audit:Audit:/?tab=gov_audit", "logs:Logs:/?tab=gov_reports",
      "settings:Settings:/?tab=gov_settings",
    ]);
    for (const item of nav.flatMap((g) => g.items)) {
      expect(KIT_ICONS).toContain(item.icon);
      // Every entry stays in the app; pages Runtime runs are tabs (see the tab strip).
      expect(item.embedded).toBeUndefined();
    }
  });

  it("removes no page: every view page.tsx can show belongs to an entry and keeps its address", () => {
    const page = source("src/app/page.tsx");
    const roleTable = page.slice(page.indexOf("const allNavSections = ["), page.indexOf("const navSections = allNavSections"));
    const views = [...new Set([...roleTable.matchAll(/\bid: "([a-z_]+)",/g)].map((m) => m[1])), "voice"];
    expect(views).toHaveLength(24);
    for (const view of views) expect(supportEntryOf(view), view).toBeDefined();
    const placed = SUPPORT_MENU.flatMap((g) => g.entries).flatMap((e) => [...e.tabs, ...(e.action ? [e.action] : [])]).map((t) => t.view);
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual([...views].sort());
  });

  it("opens an entry on the first tab the role may open, and a view id on itself", () => {
    const operator = new Set(["ask", "workspace", "knowledge", "overview", "trends", "problems", "issues", "customers", "voice"]);
    expect(supportEntryView("home", operator)).toBe("overview");
    expect(supportEntryView("home", new Set(["trends"]))).toBe("trends");
    expect(supportEntryView("settings", new Set(["gov_members"]))).toBe("gov_members");
    expect(supportEntryView("workspace", operator)).toBe("workspace");
    expect(supportEntryOf("studio_marketplace")?.id).toBe("workforce");
    expect(supportEntryOf("problems")?.id).toBe("issues");
  });

  it("shows a role only the entries and tabs it may open", () => {
    const operator = [{ title: "X", items: ["ask", "workspace", "knowledge", "overview", "trends", "problems", "issues", "customers"].map((id) => ({ id, label: id })) }];
    expect(supportShellNav(operator, { contractor: false }).flatMap((g) => g.items.map((i) => i.id))).toEqual(["home", "desk", "issues", "customers", "knowledge", "voice", "chat"]);
    const allowed = new Set([...operator[0].items.map((i) => i.id), "voice"]);
    expect(supportSectionTabs("overview", allowed, { mode: "standalone" })?.tabs.map((t) => t.label)).toEqual(["Overview", "Trend radar"]);
    expect(supportSectionTabs("customers", allowed, { mode: "standalone" })?.tabs).toHaveLength(1);
  });

  it("follows the embedded contract in the tabs: Plan and Marketplace open in Runtime, or are left out without a Runtime URL", () => {
    const all = new Set([...CX_LEAD_SECTIONS.flatMap((s) => s.items.map((i) => i.id)), "voice"]);
    const runtimeUrl = "https://acme.runtime.servicev8.com/workspace/acme/";
    const standalone = supportSectionTabs("gov_settings", all, { mode: "standalone", runtimeUrl });
    expect(standalone?.tabs.map((t) => `${t.label}:${t.href}:${t.runtime}`)).toEqual(["General:/?tab=gov_settings:false", "Members:/?tab=gov_members:false", "Plan & credits:/?tab=market_plans:false"]);
    const embedded = supportSectionTabs("gov_settings", all, { mode: "embedded", runtimeUrl });
    expect(embedded?.tabs.at(-1)).toMatchObject({ href: "https://acme.runtime.servicev8.com/workspace/acme/settings/plan", runtime: true, current: false });
    expect(supportSectionTabs("workforce", all, { mode: "embedded", runtimeUrl })?.action).toMatchObject({ label: "Add from Marketplace", href: "https://acme.runtime.servicev8.com/auth/marketplace", runtime: true });
    expect(supportSectionTabs("workforce", all, { mode: "standalone" })?.action).toMatchObject({ href: "/?tab=studio_marketplace", runtime: false });
    const noUrl = supportSectionTabs("gov_settings", all, { mode: "embedded" });
    expect(noUrl?.tabs.map((t) => t.view)).toEqual(["gov_settings", "gov_members"]);
    expect(supportSectionTabs("workforce", all, { mode: "embedded" })?.action).toBeUndefined();
    expect(supportSectionTabs("workforce", all, { mode: "embedded", runtimeUrl: "not a url" })?.action).toBeUndefined();
  });

  it("keeps the field roles' own wording and leaves Voice out for them", () => {
    const contractor = [{ title: "Field Operations", items: [{ id: "ask", label: "Field Assistant (AI)" }, { id: "workspace", label: "Field Work Desk" }, { id: "issues", label: "Work Orders Explorer" }] }];
    const nav = supportShellNav(contractor, { contractor: true });
    expect(nav.flatMap((g) => g.items.map((i) => `${i.id}:${i.label}`))).toEqual(["desk:Field Work Desk", "issues:Work Orders Explorer", "chat:Field Assistant (AI)"]);
  });

  it("carries the entry's count from its view and has a kit icon for every entry", () => {
    const nav = supportShellNav([{ title: "X", items: [{ id: "issues", label: "Issues Explorer", badge: 4 }, { id: "problems", label: "Problem Matrix", badge: 9 }, { id: "overview", label: "Overview" }, { id: "cx_cockpit", label: "Applications", badge: 0 }] }], { contractor: false });
    const item = (id: string) => nav.flatMap((g) => g.items).find((i) => i.id === id);
    expect(item("issues")?.badge).toBe(4);
    expect(item("home")?.badge).toBeUndefined();
    expect(supportShellBadges({ cx_cockpit: 2, issues: 7, problems: 3, gov_audit: 120 })).toEqual({ home: 2, issues: 7 });
    expect(Object.keys(SUPPORT_NAV_ICONS)).toHaveLength(14);
    for (const icon of Object.values(SUPPORT_NAV_ICONS)) expect(KIT_ICONS).toContain(icon);
  });
  it("gives every count badge an accurate accessible label with {n}", () => {
    const labels = (contractor: boolean) => Object.fromEntries(
      supportShellNav(CX_LEAD_SECTIONS, { contractor }).flatMap((g) => g.items).filter((i) => i.badgeLabel).map((i) => [i.id, i.badgeLabel]),
    );
    expect(labels(false)).toEqual({ home: "{n} at risk of SLA breach", issues: "{n} issues" });
    expect(supportBadgeLabel("issues", true)).toBe("{n} work orders");
    // Every id page.tsx gives a count badge has a label (none falls back to "N pending").
    const counted = [...source("src/app/page.tsx").matchAll(/id: "([a-z_]+)",[^}]*?\n\s+badge: /g)].map((m) => m[1]);
    expect(counted.length).toBeGreaterThanOrEqual(6);
    for (const id of counted) expect(supportBadgeLabel(id, false), id).toBeDefined();
  });
});

describe("SupportFamilyShell", () => {
  it("renders one <sv8-shell> with the sidebar as a leaf element", () => {
    const html = renderToStaticMarkup(
      <SupportFamilyShell mode="embedded" active="workspace" nav={[]} tools={SUPPORT_SHELL_TOOLS} tenant="acme" onNavigate={vi.fn()} onSignOut={vi.fn()} onTool={vi.fn()}>
        <div id="support-workspace">content</div>
      </SupportFamilyShell>,
    );
    // family-ui 0.1.3+ makes app/mode writable, so React renders them directly.
    expect(html).toMatch(/<sv8-shell[^>]*id="support-shell"[^>]*app="support"[^>]*mode="embedded"/);
    expect(html).toMatch(/<sv8-sidebar[^>]*active="workspace"[^>]*sign-out=""[^>]*><\/sv8-sidebar>/);
    expect(html).not.toContain("runtime-url");
    expect(html).toContain('<div id="support-workspace">content</div>');
  });

  const roots: Root[] = [];
  beforeAll(async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    // Register the real vendored elements, exactly as the browser would load them.
    await import("../public/vendor/family-ui/family.js");
  });
  afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    document.body.innerHTML = "";
    delete document.documentElement.dataset.familyTheme;
  });

  async function mount(mode: "standalone" | "embedded", handlers = { onNavigate: vi.fn(), onSignOut: vi.fn(), onTool: vi.fn() }) {
    const nav = supportShellNav(CX_LEAD_SECTIONS, { contractor: false });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => root.render(
      <SupportFamilyShell mode={mode} active="issues" nav={nav} tools={SUPPORT_SHELL_TOOLS} tenant="acme" tenantSub="acme.support.servicev8.com" userName="Ada · CX Lead" {...handlers}>
        <div id="support-workspace">content</div>
      </SupportFamilyShell>,
    ));
    await act(async () => { await customElements.whenDefined("sv8-sidebar"); });
    return { container, handlers };
  }
  const desktopLinks = (c: Element) => [...c.querySelectorAll(".sv8-sidebar-desktop a.sv8-nav-item")] as HTMLAnchorElement[];

  it("hands the navigation to the real sidebar and marks the current view", async () => {
    const { container } = await mount("standalone");
    const shell = container.querySelector("sv8-shell")!;
    expect(shell.getAttribute("app")).toBe("support");
    expect(shell.getAttribute("mode")).toBe("standalone");
    expect(document.documentElement.dataset.app).toBe("support");
    const links = desktopLinks(container);
    expect(links.map((a) => a.dataset.id)).toContain("voice");
    expect(links).toHaveLength(14);
    expect(links.find((a) => a.dataset.id === "issues")?.getAttribute("aria-current")).toBe("page");
    expect(links.find((a) => a.dataset.id === "home")?.getAttribute("href")).toBe("/?tab=overview");
  });

  it("keeps every entry when embedded, Voice included", async () => {
    const { container } = await mount("embedded");
    expect(container.querySelector("sv8-shell")!.getAttribute("mode")).toBe("embedded");
    const ids = desktopLinks(container).map((a) => a.dataset.id);
    expect(ids).not.toContain("studio_marketplace");
    expect(ids).not.toContain("market_plans");
    expect(ids).toHaveLength(14);
    for (const id of ["voice", "settings", "workforce", "desk"]) expect(ids).toContain(id);
  });

  it("keeps the theme the early script set on <html> when the shell connects", async () => {
    document.cookie = "sv8-ui=; Max-Age=0; Path=/";
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.familyTheme = "light";
    const { container } = await mount("standalone");
    expect(container.querySelector("sv8-shell")!.getAttribute("theme")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.familyTheme).toBe("light");
    delete document.documentElement.dataset.theme;
  });

  it("follows a mode change from the session without re-mounting", async () => {
    const nav = supportShellNav(CX_LEAD_SECTIONS, { contractor: false });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    const render = (mode: "standalone" | "embedded") => root.render(
      <SupportFamilyShell mode={mode} active="issues" nav={nav} tools={SUPPORT_SHELL_TOOLS} tenant="acme" onNavigate={vi.fn()} onSignOut={vi.fn()} onTool={vi.fn()}><main /></SupportFamilyShell>,
    );
    await act(async () => render("standalone"));
    await act(async () => { await customElements.whenDefined("sv8-sidebar"); });
    const shell = container.querySelector("sv8-shell")!;
    expect(shell.getAttribute("mode")).toBe("standalone");
    await act(async () => render("embedded"));
    expect(container.querySelector("sv8-shell")).toBe(shell);
    expect(shell.getAttribute("mode")).toBe("embedded");
    expect(desktopLinks(container).map((a) => a.dataset.id)).not.toContain("market_plans");
  });

  it("lets links marked data-runtime or data-external navigate instead of routing them in the app", async () => {
    const { container, handlers } = await mount("embedded");
    const shell = container.querySelector("sv8-shell")!;
    await act(async () => { shell.setAttribute("runtime-url", "https://runtime.servicev8.com/workspace/acme"); });
    const sidebar = container.querySelector("sv8-sidebar") as HTMLElement & { nav: unknown };
    await act(async () => { sidebar.nav = [{ items: [{ id: "plan", label: "Plan", href: "/?tab=market_plans", embedded: "runtime", runtimePath: "/settings/plan" }, { id: "docs", label: "Docs", href: "https://docs.example.com/", external: true }, { id: "issues", label: "Issues", href: "/?tab=issues" }] }]; });
    const marketplace = desktopLinks(container).find((a) => a.dataset.id === "plan")!;
    expect(marketplace.hasAttribute("data-runtime")).toBe(true);
    const toRuntime = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    marketplace.dispatchEvent(toRuntime);
    expect(toRuntime.defaultPrevented).toBe(false);
    expect(handlers.onNavigate).not.toHaveBeenCalled();

    const external = container.querySelector('.sv8-sidebar-desktop a[data-id="docs"]') as HTMLAnchorElement;
    expect(external.hasAttribute("data-external")).toBe(true);
    const toExternal = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    external.dispatchEvent(toExternal);
    expect(toExternal.defaultPrevented).toBe(false);
    expect(handlers.onNavigate).not.toHaveBeenCalled();

    // An ordinary in-app link is still routed through the app.
    const issues = container.querySelector('.sv8-sidebar-desktop a[data-id="issues"]') as HTMLAnchorElement;
    const inApp = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    issues.dispatchEvent(inApp);
    expect(inApp.defaultPrevented).toBe(true);
    expect(handlers.onNavigate).toHaveBeenCalledWith("issues");
  });

  it("routes plain clicks through the app, keeps modified clicks, and wires sign out, Ask and theme", async () => {
    const { container, handlers } = await mount("standalone");
    const voice = desktopLinks(container).find((a) => a.dataset.id === "voice")!;
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    voice.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(handlers.onNavigate).toHaveBeenCalledWith("voice");
    const newTab = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
    voice.dispatchEvent(newTab);
    expect(newTab.defaultPrevented).toBe(false);
    expect(handlers.onNavigate).toHaveBeenCalledTimes(1);

    (container.querySelector('.sv8-sidebar-desktop [data-sv8="sign-out"]') as HTMLButtonElement).click();
    expect(handlers.onSignOut).toHaveBeenCalledTimes(1);
    (container.querySelector('.sv8-sidebar-desktop [data-tool="ask"]') as HTMLButtonElement).click();
    expect(handlers.onTool).toHaveBeenCalledWith("ask");

    (container.querySelector('.sv8-sidebar-desktop [data-sv8="theme"]') as HTMLButtonElement).click();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.familyTheme).toBe("light");
  });
});

describe("SupportV8 page on the shell", () => {
  const page = source("src/app/page.tsx");
  it("renders one navigation through SupportFamilyShell and derives the mode from the session", () => {
    expect(page).toContain("<SupportFamilyShell");
    expect(page).not.toContain("<SupportWorkspaceNavigation");
    expect(page).toContain('const shellMode: "standalone" | "embedded" = runtimeHandoff ? "embedded" : "standalone";');
    expect(page).toContain("supportShellNav(navSections, { contractor: isContractorRole })");
    expect(page).not.toContain("groupSupportNavigation");
    expect(page).toContain("active={activeEntry?.id ?? activeTab}");
    expect(page).toContain("onNavigate={(id) => setActiveTab(supportEntryView(id, allowedViews))}");
    expect(page).toMatch(/<\/SupportWorkspaceHeaderFrame>[\s\S]{0,200}<SupportSectionTabs\s+view=\{activeTab\}/);
    // Embedded: the workspace's shared credits, read-only, linking to Runtime's credits page. No BYOM or credit purchase here.
    expect(page).toContain("shared credits`}");
    expect(page).toContain("/settings/credits");
    expect(page).not.toContain("setIsForgeGwModalOpen");
  });

  it("vendors family-ui 0.1.5 and serves it from the app's own origin with system fonts", () => {
    expect(source("public/vendor/family-ui/VERSION").trim()).toBe("@kamoze/servicev8-family-ui 0.1.5");
    expect(existsSync(`${process.cwd()}/public/vendor/family-ui/family.css`)).toBe(true);
    const layout = source("src/app/layout.tsx");
    expect(layout).toContain('href="/vendor/family-ui/family.css"');
    expect(layout).toContain('import "./support-family-bridge.css"');
    expect(layout).not.toContain("fonts.googleapis.com");
    expect(source("src/components/shell/SupportFamilyShell.tsx")).toContain('"/vendor/family-ui/family.js"');
  });

  it("bridges the app palette onto the family tokens: lime primary, teal selected, charcoal base", () => {
    const bridge = source("src/app/support-family-bridge.css");
    expect(bridge).toMatch(/#support-shell \.btn-primary,[\s\S]*?background: var\(--sv8-lime\) !important/);
    expect(bridge).toMatch(/\[class~="text-\[#2ED8B6\]"\][^{]*\{ color: var\(--sv8-sec-text\); \}/);
    expect(bridge).toContain("--ground: var(--sv8-bg);");
    expect(bridge).toContain("font-family: var(--sv8-font-ui);");
  });
});

describe("SupportFamilyShell badges", () => {
  it("patches counts in place and clears them when they drop to zero", async () => {
    await import("../public/vendor/family-ui/family.js");
    const nav = supportShellNav([{ title: "X", items: [{ id: "issues", label: "Issues Explorer", badge: 2 }] }], { contractor: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (count: number) => root.render(
      <SupportFamilyShell mode="standalone" active="issues" nav={nav} badges={{ issues: count }} tools={[]} tenant="acme" onNavigate={vi.fn()} onSignOut={vi.fn()} onTool={vi.fn()}><main /></SupportFamilyShell>,
    );
    await act(async () => render(3));
    await act(async () => { await customElements.whenDefined("sv8-sidebar"); });
    const badge = () => container.querySelector('.sv8-sidebar-desktop a[data-id="issues"] .sv8-badge')?.textContent;
    expect(badge()).toBe("3");
    const label = () => container.querySelector('.sv8-sidebar-desktop a[data-id="issues"] .sv8-badge')?.getAttribute("aria-label");
    expect(label()).toBe("3 work orders");
    await act(async () => render(5));
    expect(badge()).toBe("5");
    expect(label()).toBe("5 work orders");
    await act(async () => render(0));
    expect(badge()).toBeUndefined();
    act(() => root.unmount());
  });
});

describe("SupportFamilyShell badge labels", () => {
  it("reads the Home and Issues counts by what they are, not as pending", async () => {
    await import("../public/vendor/family-ui/family.js");
    const nav = supportShellNav(CX_LEAD_SECTIONS, { contractor: false });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (badges: Record<string, number>) => root.render(
      <SupportFamilyShell mode="standalone" active="issues" nav={nav} badges={badges} tools={[]} tenant="acme" onNavigate={vi.fn()} onSignOut={vi.fn()} onTool={vi.fn()}><main /></SupportFamilyShell>,
    );
    await act(async () => render(supportShellBadges({ cx_cockpit: 1, problems: 3, issues: 7 })));
    await act(async () => { await customElements.whenDefined("sv8-sidebar"); });
    const label = (id: string) => container.querySelector(`.sv8-sidebar-desktop a[data-id="${id}"] .sv8-badge`)?.getAttribute("aria-label");
    expect(label("home")).toBe("1 at risk of SLA breach");
    expect(label("issues")).toBe("7 issues");
    // The drawer copy carries the same label.
    expect(container.querySelector('dialog a[data-id="issues"] .sv8-badge')?.getAttribute("aria-label")).toBe("7 issues");
    await act(async () => render(supportShellBadges({ cx_cockpit: 1, problems: 3, issues: 8 })));
    expect(label("issues")).toBe("8 issues");
    act(() => root.unmount());
  });
});

describe("SupportSectionTabs", () => {
  it("shortens large counts on the tab and keeps the exact figure in the label", () => {
    expect([0, 7, 999, 1000, 1250, 9999, 12_400, 99_999, 100_000, 4_200_000].map(supportCountText))
      .toEqual(["0", "7", "999", "1k", "1.2k", "9.9k", "12k", "99k", "99k+", "99k+"]);
    const all = new Set(SUPPORT_MENU.flatMap((g) => g.entries.flatMap((e) => e.tabs.map((t) => t.view))));
    const html = renderToStaticMarkup(<SupportSectionTabs view="issues" allowed={all} mode="standalone" counts={{ issues: 248_113 }} onNavigate={vi.fn()} />);
    expect(html).toContain('aria-label="248,113 issues">99k+<');
  });

  const all = new Set([...CX_LEAD_SECTIONS.flatMap((s) => s.items.map((i) => i.id)), "voice"]);
  it("renders the entry's pages as links, marks the current one and shows each tab's count", () => {
    const html = renderToStaticMarkup(<SupportSectionTabs view="problems" allowed={all} mode="standalone" counts={{ issues: 7, problems: 3 }} onNavigate={vi.fn()} />);
    expect(html).toMatch(/<nav id="support-section-tabs" class="support-section-tabs" aria-label="Issues sections">/);
    expect(html).toMatch(/<a class="support-section-tab" href="\/\?tab=issues" data-view="issues"><span>Tickets<\/span><span class="support-section-count" aria-label="7 issues">7<\/span><\/a>/);
    expect(html).toMatch(/<a class="support-section-tab" href="\/\?tab=problems" data-view="problems" aria-current="page"><span>Problems<\/span><span class="support-section-count" aria-label="3 problems">3<\/span><\/a>/);
  });

  it("puts Add from Marketplace at the end of Workforce as an action, current on its own page", () => {
    const html = renderToStaticMarkup(<SupportSectionTabs view="studio_marketplace" allowed={all} mode="standalone" onNavigate={vi.fn()} />);
    expect([...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1])).toEqual(["Employees", "Approvals", "Studio", "Installed", "Connectors", "Add from Marketplace"]);
    expect(html).toMatch(/<a class="support-section-action" href="\/\?tab=studio_marketplace" data-view="studio_marketplace" aria-current="page">/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  it("renders nothing for an entry with one page, an unknown view, or a role with one tab", () => {
    for (const view of ["workspace", "customers", "ask", "voice", "nonsense"]) {
      expect(renderToStaticMarkup(<SupportSectionTabs view={view} allowed={all} mode="standalone" onNavigate={vi.fn()} />)).toBe("");
    }
    expect(renderToStaticMarkup(<SupportSectionTabs view="overview" allowed={new Set(["overview"])} mode="standalone" onNavigate={vi.fn()} />)).toBe("");
  });

  it("switches the view on a plain click and leaves modified clicks and Runtime links to the browser", async () => {
    const onNavigate = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<SupportSectionTabs view="gov_settings" allowed={all} mode="embedded" runtimeUrl="https://acme.runtime.servicev8.com/workspace/acme" onNavigate={onNavigate} />));
    const tab = (view: string) => container.querySelector<HTMLAnchorElement>(`a[data-view="${view}"]`)!;
    const click = (el: Element, init: MouseEventInit = {}) => { const e = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }); act(() => { el.dispatchEvent(e); }); return e; };
    expect(click(tab("gov_members")).defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith("gov_members");
    expect(click(tab("gov_members"), { metaKey: true }).defaultPrevented).toBe(false);
    expect(tab("market_plans").getAttribute("href")).toBe("https://acme.runtime.servicev8.com/workspace/acme/settings/plan");
    expect(tab("market_plans").hasAttribute("data-runtime")).toBe(true);
    expect(click(tab("market_plans")).defaultPrevented).toBe(false);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();
  });
});
