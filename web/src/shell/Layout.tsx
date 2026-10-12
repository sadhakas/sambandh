import { useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bell, Building2, Globe, Layers, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSession } from './context';
import { AccountSwitcher } from './AccountSwitcher';
import { ErrorBoundary } from './ErrorBoundary';
import { LeaseBanner } from './LeaseBanner';
import { OrgPoolSwitcher } from './OrgPoolSwitcher';
import { useRouteFocus } from './pageFocus';
import { SyncIndicator } from './SyncIndicator';

const NAV = [
  { to: '/contacts', label: 'Contacts', icon: Users },
  { to: '/reminders', label: 'Reminders', icon: Bell },
  { to: '/levels', label: 'Levels', icon: Layers },
  { to: '/org', label: 'Organisation', icon: Building2 },
];

/** Shown only to the account the server named global admin (§1.10); the database guards the calls. */
const PLATFORM = { to: '/platform', label: 'Platform', icon: Globe };

/** Mobile first: header and bottom tabs on phones, a side bar from `md` up. */
export function Layout() {
  const { session, state } = useSession();
  const { pathname } = useLocation();
  const nav = state.globalAdmin ? [...NAV, PLATFORM] : NAV;
  const main = useRef<HTMLElement>(null);
  const announcement = useRouteFocus(main, pathname);
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
        }}
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus-visible:outline-2"
      >
        Skip to content
      </a>
      <p role="status" aria-live="polite" data-testid="page-announcer" className="sr-only">
        {announcement}
      </p>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background md:static md:w-52 md:border-t-0 md:border-r"
      >
        <p className="hidden px-4 py-4 text-lg font-semibold md:block">Sambandh</p>
        <ul className="flex md:flex-col md:gap-1 md:px-2">
          {nav.map(({ to, label, icon: Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center gap-0.5 py-2 text-xs focus-visible:outline-2 md:flex-row md:gap-2 md:rounded-md md:px-3 md:text-sm',
                    isActive ? 'font-semibold text-foreground md:bg-muted' : 'text-neutral-500',
                  )
                }
              >
                <Icon aria-hidden className="size-5 md:size-4" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2">
          <OrgPoolSwitcher />
          <div className="ml-auto flex items-center gap-2">
            <SyncIndicator />
            <AccountSwitcher key={session.accountId} />
          </div>
        </header>
        <LeaseBanner />
        <main id="main" ref={main} tabIndex={-1} className="flex-1 outline-none">
          <ErrorBoundary resetKey={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
