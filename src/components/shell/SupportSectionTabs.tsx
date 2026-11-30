"use client";

/**
 * The tab strip of a menu entry: the pages that used to be sidebar entries of
 * their own (see support-nav.ts). Tabs are real links (`/?tab=<view>`), so they
 * can be opened in a new tab or copied; a plain click switches the view in
 * place. Nothing is rendered for an entry with a single page and no action.
 */
import React from "react";
import { supportBadgeLabel, supportCountText, supportSectionTabs, type SectionTabLink } from "./support-nav";

export function SupportSectionTabs({
  view,
  allowed,
  mode,
  runtimeUrl,
  counts = {},
  contractor = false,
  onNavigate,
}: {
  view: string;
  allowed: ReadonlySet<string>;
  mode: "standalone" | "embedded";
  runtimeUrl?: string;
  /** Counts per view id, shown beside the tab's label. */
  counts?: Readonly<Record<string, number>>;
  contractor?: boolean;
  onNavigate: (view: string) => void;
}) {
  const section = supportSectionTabs(view, allowed, { mode, runtimeUrl });
  if (!section || (section.tabs.length < 2 && !section.action)) return null;

  const follow = (link: SectionTabLink) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    // Runtime links and modified clicks (new tab, new window) are real navigations.
    if (link.runtime || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(link.view);
  };
  const anchor = (link: SectionTabLink, className: string) => {
    const count = counts[link.view] || 0;
    const countLabel = (supportBadgeLabel(link.view, contractor) ?? "{n}").replace("{n}", count.toLocaleString("en"));
    return (
      <a
        key={link.view}
        className={className}
        href={link.href}
        data-view={link.view}
        aria-current={link.current ? "page" : undefined}
        {...(link.runtime ? { "data-runtime": "", title: `${link.label} (opens in Runtime)` } : {})}
        onClick={follow(link)}
      >
        <span>{link.label}</span>
        {count > 0 && <span className="support-section-count" aria-label={countLabel}>{supportCountText(count)}</span>}
      </a>
    );
  };

  return (
    <nav id="support-section-tabs" className="support-section-tabs" aria-label={`${section.entry.label} sections`}>
      {section.tabs.map((tab) => anchor(tab, "support-section-tab"))}
      {section.action && anchor(section.action, "support-section-action")}
    </nav>
  );
}
