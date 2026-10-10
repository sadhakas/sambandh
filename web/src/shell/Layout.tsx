import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bell, Layers, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSession } from './context';
import { ErrorBoundary } from './ErrorBoundary';
import { OrgPoolSwitcher } from './OrgPoolSwitcher';
import { SyncIndicator } from './SyncIndicator';

const NAV = [
  { to: '/contacts', label: 'Contacts', icon: Users },
  { to: '/reminders', label: 'Reminders', icon: Bell },
  { to: '/levels', label: 'Levels', icon: Layers },
];

/** Mobile first: header and bottom tabs on phones, a side bar from `md` up. */
export function Layout() {
  const { session } = useSession();
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background md:static md:w-52 md:border-t-0 md:border-r"
      >
        <p className="hidden px-4 py-4 text-lg font-semibold md:block">Sambandh</p>
        <ul className="flex md:flex-col md:gap-1 md:px-2">
          {NAV.map(({ to, label, icon: Icon }) => (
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
            <span className="hidden max-w-48 truncate text-xs text-neutral-500 sm:inline" title={session.account.email}>
              {session.account.email}
            </span>
          </div>
        </header>
        <main className="flex-1">
          <ErrorBoundary resetKey={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
