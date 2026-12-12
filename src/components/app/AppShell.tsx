"use client";

import { Link, useLocation, useNavigationType } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  ArrowUpRight, CalendarDays, Dumbbell, FileInput, HardDrive, History, Library,
  Menu, Settings, UserRound, WandSparkles, X,
} from "lucide-react";
import { useFocusTrap } from "@/lib/workout/useFocusTrap";
import { useIsIrisMobile } from "./ThemeProvider";
import { useLocalData } from "./LocalDataProvider";

const navGroups = [
  {
    title: "Training",
    items: [
      { href: "/today", label: "Today", icon: CalendarDays },
      { href: "/programs", label: "Routines", icon: Dumbbell },
      { href: "/history", label: "History", icon: History },
      { href: "/library", label: "Library", icon: Library },
    ],
  },
  {
    title: "Planning",
    items: [
      { href: "/prompts", label: "Prompt Studio", icon: WandSparkles },
      { href: "/import", label: "Import", icon: FileInput },
    ],
  },
  {
    title: "Personal",
    items: [
      { href: "/profile", label: "Profile", icon: UserRound },
      { href: "/settings", label: "Workspace", icon: Settings },
    ],
  },
];

function Brand() {
  return (
    <span className="app-brand">
      <svg viewBox="0 0 32 32" fill="none" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <g transform="rotate(-36 16 16)" stroke="var(--accent-fg)" strokeLinecap="round" strokeWidth="2.6">
          <path d="M5 13.5v5M9.5 10.5v11M22.5 10.5v11M27 13.5v5M10 16h12" />
        </g>
      </svg>
      <span>tr<strong>AI</strong>ner</span>
    </span>
  );
}

const mobileTabs = [
  { href: "/today", label: "Today", icon: CalendarDays },
  { href: "/programs", label: "Routines", icon: Dumbbell },
  { href: "/prompts", label: "Studio", icon: WandSparkles },
  { href: "/history", label: "History", icon: History },
];

function ProfileShortcut() {
  const { profile } = useLocalData();
  const initials = profile?.name?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return (
    <Link className="iris-profile" to="/profile" aria-label="Profile">
      <span>{initials || <UserRound size={18} aria-hidden />}</span>
    </Link>
  );
}

function MobileTabs({ pathname, open, onOpen }: { pathname: string; open: boolean; onOpen: () => void }) {
  const current = /^\/programs\/[^/]+\/days\//.test(pathname) ? "/today"
    : mobileTabs.find(tab => pathname === tab.href || pathname.startsWith(tab.href + "/"))?.href;
  return (
    <nav className="iris-tabs" aria-label="Main navigation">
      {mobileTabs.map(({ href, label, icon: Icon }) => (
        <Link key={href} to={href} aria-current={current === href ? "page" : undefined}
          aria-label={href === "/prompts" ? "Prompt Studio" : label}>
          <span><Icon size={21} aria-hidden /></span>
          {label}
        </Link>
      ))}
      <button type="button" aria-expanded={open} aria-controls={open ? "navigation-menu" : undefined}
        data-active={!current || open} onClick={onOpen}>
        <span><Menu size={21} aria-hidden /></span>
        More
      </button>
    </nav>
  );
}

function NavLinks({ pathname, onNavigate, moreOnly = false }: { pathname: string; onNavigate?: () => void; moreOnly?: boolean }) {
  return (
    <nav aria-label="Main navigation">
      {navGroups.map(({ title, items }) => (
        <div key={title} className="app-nav-group">
          <p className="app-nav-scope">{title}</p>
          {items.filter(item => !moreOnly || !mobileTabs.some(tab => tab.href === item.href)).map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              to={href}
              onClick={onNavigate}
              className="app-nav-link"
              aria-current={pathname === href || pathname.startsWith(`${href}/`) ? "page" : undefined}
            >
              <Icon size={18} strokeWidth={1.8} aria-hidden />
              {label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function NavDrawer({ open, onClose, pathname }: { open: boolean; onClose: () => void; pathname: string }) {
  const irisMobile = useIsIrisMobile();
  const focusRef = useFocusTrap(open);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", dismiss);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="app-drawer-overlay">
      <div className="app-drawer-backdrop" onClick={onClose} aria-hidden />
      <section ref={focusRef} className="app-drawer" role="dialog" aria-modal="true" aria-label="Navigation menu" id="navigation-menu">
        <div className="app-drawer-heading">
          {irisMobile ? <h2>More</h2> : <Brand />}
          <button type="button" className="btn ghost app-icon-button" onClick={onClose} aria-label="Close menu"><X size={20} aria-hidden /></button>
        </div>
        <NavLinks pathname={pathname} onNavigate={onClose} moreOnly={irisMobile} />
      </section>
    </div>
  );
}

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const irisMobile = useIsIrisMobile();

  useEffect(() => {
    if (navigationType === "PUSH") window.scrollTo(0, 0);
  }, [pathname, navigationType]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="app-toolbar">
        {!irisMobile && <button type="button" className="btn ghost app-icon-button" onClick={() => setDrawerOpen(true)} aria-label="Open menu" aria-expanded={drawerOpen} aria-controls="navigation-menu"><Menu size={21} aria-hidden /></button>}
        <Brand />
        <div id="iris-toolbar-actions" />
        {irisMobile && <ProfileShortcut />}
      </header>
      <div className="app-frame">
        <aside className="app-sidebar" aria-hidden={drawerOpen || undefined}>
          <div className="app-sidebar-brand"><Brand /></div>
          <NavLinks pathname={pathname} />
          <div className="app-sidebar-note">
            <p><HardDrive size={16} aria-hidden /> Stored on this device</p>
            <Link to="/settings">Back up your data <ArrowUpRight size={14} aria-hidden /></Link>
          </div>
        </aside>
        <main className="app-main" id="main-content" tabIndex={-1}>{children}</main>
      </div>
      {irisMobile && <MobileTabs pathname={pathname} open={drawerOpen} onOpen={() => setDrawerOpen(true)} />}
      <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} pathname={pathname} />
    </div>
  );
}
