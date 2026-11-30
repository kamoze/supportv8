/**
 * SupportV8's one navigation, as data for the family shell's <sv8-sidebar>.
 *
 * The menu is consolidated the way TasksV8's was: 14 entries in five groups
 * (Work, Service, Ecosystem, Governance, Settings). Pages that used to be menu
 * entries of their own are tabs of an entry (see `SupportSectionTabs`), and
 * Marketplace is the Workforce entry's "Add from Marketplace" action.
 *
 * No page is removed and no address changes: every view keeps its id and its
 * `/?tab=<view>` address, so an old link opens the same page, now shown under
 * its entry with its tab marked current. Role rules stay per view: an entry
 * shows only the tabs the signed-in role may open, and is left out when it has
 * none.
 */

/** Mirrors @kamoze/servicev8-family-ui NavGroup/NavItem (the vendored build ships no types). */
export interface ShellNavItem {
  id: string;
  label: string;
  href: string;
  icon?: string;
  badge?: string | number;
  /** Accessible badge text; "{n}" is replaced by the count (family-ui 0.1.5). */
  badgeLabel?: string;
  embedded?: "show" | "hide" | "runtime";
  runtimePath?: string;
  runtimeFromOrigin?: boolean;
}
export interface ShellNavGroup {
  label?: string;
  items: ShellNavItem[];
}
export interface ShellTool {
  id: string;
  label: string;
  icon?: string;
}

/** A page Runtime runs: opened in Runtime when SupportV8 is embedded. */
interface RuntimePage {
  runtimePath: string;
  /** Resolve the path against the Runtime origin rather than the workspace URL. */
  runtimeFromOrigin?: boolean;
}
export interface SupportTab extends Partial<RuntimePage> {
  /** The view id (the `activeTab` value and the `?tab=` address). */
  view: string;
  label: string;
}
export interface SupportEntry {
  id: string;
  label: string;
  icon: string;
  tabs: readonly SupportTab[];
  /** A page reached from an action at the end of the tab strip, not a tab. */
  action?: SupportTab;
}
export interface SupportMenuGroup {
  label: string;
  entries: readonly SupportEntry[];
}

export const SUPPORT_MENU: readonly SupportMenuGroup[] = Object.freeze([
  { label: "Work", entries: [
    { id: "home", label: "Home", icon: "home", tabs: [
      { view: "overview", label: "Overview" },
      { view: "cx_cockpit", label: "CX cockpit" },
      { view: "trends", label: "Trend radar" },
    ] },
    { id: "desk", label: "Work desk", icon: "workspace", tabs: [{ view: "workspace", label: "Work desk" }] },
    { id: "issues", label: "Issues", icon: "tasks", tabs: [
      { view: "issues", label: "Tickets" },
      { view: "problems", label: "Problems" },
    ] },
    { id: "customers", label: "Customers", icon: "users", tabs: [{ view: "customers", label: "Customers" }] },
  ] },
  { label: "Service", entries: [
    { id: "knowledge", label: "Knowledge", icon: "knowledge", tabs: [{ view: "knowledge", label: "Knowledge" }] },
    { id: "portal", label: "Portal", icon: "building", tabs: [{ view: "portal_composer", label: "Portal" }] },
    { id: "voice", label: "Voice", icon: "phone", tabs: [{ view: "voice", label: "Voice" }] },
    { id: "workflows", label: "Workflows", icon: "scenarios", tabs: [{ view: "workflows", label: "Workflows" }] },
    { id: "policies", label: "Policies", icon: "flag", tabs: [{ view: "policies", label: "Policies" }] },
  ] },
  { label: "Ecosystem", entries: [
    { id: "workforce", label: "Workforce", icon: "workforce",
      tabs: [
        { view: "workforce", label: "Employees" },
        { view: "approvals", label: "Approvals" },
        { view: "studio", label: "Studio" },
        { view: "market_workforce", label: "Installed" },
        { view: "market_connectors", label: "Connectors" },
      ],
      action: { view: "studio_marketplace", label: "Add from Marketplace", runtimePath: "/auth/marketplace", runtimeFromOrigin: true },
    },
    { id: "chat", label: "Chat", icon: "chat", tabs: [{ view: "ask", label: "Chat" }] },
  ] },
  { label: "Governance", entries: [
    { id: "audit", label: "Audit", icon: "audit", tabs: [{ view: "gov_audit", label: "Audit" }] },
    { id: "logs", label: "Logs", icon: "logs", tabs: [{ view: "gov_reports", label: "Logs" }] },
  ] },
  { label: "Settings", entries: [
    { id: "settings", label: "Settings", icon: "settings", tabs: [
      { view: "gov_settings", label: "General" },
      { view: "gov_members", label: "Members" },
      { view: "market_plans", label: "Plan & credits", runtimePath: "/settings/plan" },
    ] },
  ] },
]);

const ENTRIES: readonly SupportEntry[] = SUPPORT_MENU.flatMap((group) => group.entries);

/** Family icon per menu entry. */
export const SUPPORT_NAV_ICONS: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries(ENTRIES.map((e) => [e.id, e.icon])));

/** The view whose count an entry's sidebar badge shows. */
const ENTRY_BADGE_VIEW: Readonly<Record<string, string>> = Object.freeze({ home: "cx_cockpit", issues: "issues" });

/** What each count means, for screen readers (the shell's default reads "N pending"). Keyed by view id. */
export function supportBadgeLabel(id: string, contractor: boolean): string | undefined {
  switch (id) {
    case "cx_cockpit": return "{n} at risk of SLA breach";
    case "problems": return "{n} problems";
    case "issues": return contractor ? "{n} work orders" : "{n} issues";
    case "workforce": return "{n} in the workforce";
    case "gov_audit": return "{n} audit entries";
    case "gov_members": return "{n} members";
    default: return undefined;
  }
}

/**
 * A count as shown on a tab: exact below 1,000, then "1.2k", "12k", and "99k+"
 * from 100,000 up. The exact figure stays in the accessible label.
 */
export function supportCountText(count: number): string {
  if (count < 1000) return String(count);
  if (count >= 100_000) return "99k+";
  const thousands = Math.floor(count / 100) / 10;
  return `${thousands < 10 ? thousands : Math.floor(thousands)}k`;
}

export const SUPPORT_SHELL_TOOLS: readonly ShellTool[] = Object.freeze([{ id: "ask", label: "Ask supportV8", icon: "sparkle" }]);

/** The real address of a view, so links can be opened in a new tab or copied. */
export function supportViewHref(id: string): string {
  return `/?tab=${encodeURIComponent(id)}`;
}

/** The menu entry a view belongs to (as a tab or as the entry's action). */
export function supportEntryOf(view: string): SupportEntry | undefined {
  return ENTRIES.find((entry) => entry.tabs.some((tab) => tab.view === view) || entry.action?.view === view);
}

/**
 * The view to open for a sidebar id: an entry opens its first tab the role may
 * open; a view id (for example the brand link's "workspace") opens itself.
 */
export function supportEntryView(id: string, allowed: ReadonlySet<string>): string {
  const entry = ENTRIES.find((e) => e.id === id);
  return entry?.tabs.find((tab) => allowed.has(tab.view))?.view ?? id;
}

/** Sidebar counts per entry id, from the per-view counts. */
export function supportShellBadges(viewCounts: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(Object.entries(ENTRY_BADGE_VIEW).map(([entry, view]) => [entry, viewCounts[view] ?? 0]));
}

/** Where a Runtime-run page lives for this hand-off, or undefined when there is no Runtime URL. */
export function supportRuntimeHref(page: Partial<RuntimePage>, runtimeUrl: string | undefined): string | undefined {
  if (!page.runtimePath || !runtimeUrl) return undefined;
  try {
    const base = page.runtimeFromOrigin ? new URL(runtimeUrl).origin : runtimeUrl.replace(/\/+$/, "");
    return `${base}${page.runtimePath}`;
  } catch {
    return undefined;
  }
}

export interface SectionTabLink {
  view: string;
  label: string;
  href: string;
  current: boolean;
  /** True when the link leaves SupportV8 for Runtime (embedded mode). */
  runtime: boolean;
}
export interface SectionTabs {
  entry: SupportEntry;
  tabs: SectionTabLink[];
  action?: SectionTabLink;
}

/**
 * The tab strip for the view on screen: the entry's tabs the role may open,
 * and its action. When SupportV8 is embedded, pages Runtime runs link to
 * Runtime, and are left out when the hand-off carried no Runtime URL.
 */
export function supportSectionTabs(
  view: string,
  allowed: ReadonlySet<string>,
  options: { mode: "standalone" | "embedded"; runtimeUrl?: string },
): SectionTabs | undefined {
  const entry = supportEntryOf(view);
  if (!entry) return undefined;
  const link = (tab: SupportTab): SectionTabLink | undefined => {
    if (!allowed.has(tab.view)) return undefined;
    if (options.mode === "embedded" && tab.runtimePath) {
      const href = supportRuntimeHref(tab, options.runtimeUrl);
      return href ? { view: tab.view, label: tab.label, href, current: false, runtime: true } : undefined;
    }
    return { view: tab.view, label: tab.label, href: supportViewHref(tab.view), current: tab.view === view, runtime: false };
  };
  const tabs = entry.tabs.flatMap((tab) => link(tab) ?? []);
  const action = entry.action ? link(entry.action) : undefined;
  return { entry, tabs, ...(action ? { action } : {}) };
}

/**
 * The sidebar for a role. `sections` is the role-filtered list of views from
 * page.tsx (id, label and count per view); its grouping is not used.
 */
export function supportShellNav(
  sections: { title: string; items: { id: string; label: string; badge?: number }[] }[],
  options: { contractor: boolean },
): ShellNavGroup[] {
  const views = new Map(sections.flatMap((section) => section.items).map((item) => [item.id, item]));
  // Voice is core in both modes for every role that may open it (the tab guard allows it for non-contractors).
  const allowed = (view: string) => views.has(view) || (view === "voice" && !options.contractor);
  return SUPPORT_MENU.flatMap((group) => {
    const items = group.entries.flatMap((entry): ShellNavItem[] => {
      const tabs = entry.tabs.filter((tab) => allowed(tab.view));
      if (!tabs.length) return [];
      const badgeView = ENTRY_BADGE_VIEW[entry.id];
      const badge = badgeView ? views.get(badgeView)?.badge : undefined;
      const badgeLabel = badgeView && views.has(badgeView) ? supportBadgeLabel(badgeView, options.contractor) : undefined;
      // Field roles keep the wording of their own pages ("Field Work Desk", "Work Orders Explorer").
      const label = options.contractor && tabs.length === 1 ? views.get(tabs[0].view)?.label ?? entry.label : entry.label;
      return [{
        id: entry.id,
        label,
        href: supportViewHref(tabs[0].view),
        icon: entry.icon,
        ...(badge ? { badge } : {}),
        ...(badgeLabel ? { badgeLabel } : {}),
      }];
    });
    return items.length ? [{ label: group.label, items }] : [];
  });
}
