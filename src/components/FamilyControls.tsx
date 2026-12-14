"use client";

import React, { useEffect, useRef, useState } from "react";
import { Moon, Sun } from "@/components/ui/FlatIcon";

export function FamilyThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => { setLight(document.documentElement.dataset.familyTheme === "light"); }, []);
  const label = light ? "Switch to dark theme" : "Switch to light theme";
  return <button type="button" className="family-icon-button" title={label} aria-label={label} aria-pressed={light} onClick={() => {
    const next = !light;
    setLight(next);
    const theme = next ? "light" : "dark";
    document.documentElement.dataset.familyTheme = theme;
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("supportFamilyTheme", theme);
      // Keep the family shell's shared preference cookie (theme.sidebar.panel) in step.
      const current = document.cookie.match(/(?:^|;\s*)sv8-ui=([^;]*)/)?.[1];
      const [, sidebar = "expanded", panel = "expanded"] = current ? decodeURIComponent(current).split(".") : [];
      document.cookie = `sv8-ui=${theme}.${sidebar}.${panel}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    } catch { /* Optional presentation preference. */ }
  }}>{light ? <Moon size={18} /> : <Sun size={18} />}</button>;
}

// Presentation-only dialog focus handling. Dialogs close only through their visible close button: no Escape-to-close
// (no keyboard shortcuts in the web UI). Tab keeps focus inside the open dialog. Existing form handlers own auth.
export function useFamilyDialog<T extends HTMLElement = HTMLDivElement>(isOpen: boolean, _onClose?: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>("button,a[href],input,select,textarea,[tabindex='0']")].filter(el => !el.hasAttribute("disabled") && el.getClientRects().length);
    const timer = requestAnimationFrame(() => focusable()[0]?.focus());
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusable(), first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      cancelAnimationFrame(timer);
      document.removeEventListener("keydown", keydown);
      if (previous?.getClientRects().length) previous.focus();
      else document.querySelector<HTMLElement>("#support-workspace")?.focus();
    };
  }, [isOpen]);
  return ref;
}

export function groupSupportNavigation<T extends { id: string }>(sections: { title: string; items: T[] }[], contractor: boolean) {
  const items = sections.flatMap(section => section.items);
  const groups: [string, string[]][] = [
    [contractor ? "Field Operations" : "AGENTIC RUNTIME", contractor ? ["workspace", "problems", "issues", "cx_cockpit"] : ["ask", "workspace", "knowledge", "studio", "overview", "trends"]],
    [contractor ? "Field Assistant & Comms" : "ECOSYSTEM", contractor ? ["ask"] : ["cx_cockpit", "problems", "issues", "customers", "workforce", "studio_marketplace", "market_workforce", "market_connectors", "portal_composer"]],
    ["GOVERNANCE", contractor ? [] : ["gov_audit", "gov_reports", "approvals", "workflows", "policies"]],
    ["SETTINGS", contractor ? [] : ["market_plans", "gov_settings", "gov_members"]],
  ];
  return groups.map(([title, ids]) => ({ title, items: ids.flatMap(id => items.filter(item => item.id === id)) })).filter(group => group.items.length);
}
