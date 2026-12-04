import { useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bell, Building2, Globe, Layers, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSession } from './context';
import { AccountSwitcher } from './AccountSwitcher';
import { ErrorBoundary } from './ErrorBoundary';
import { LeaseBanner } from './LeaseBanner';
import { HeaderSlot } from './PageHeader';
import { useRouteFocus } from './pageFocus';
import { SyncIndicator } from './SyncIndicator';
import { ThemeToggle } from '@/theme';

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
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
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
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:sticky md:top-0 md:h-dvh md:w-56 md:shrink-0 md:border-t-0 md:border-r md:bg-card/60"
      >
        <p className="hidden items-center gap-2 px-5 py-5 text-lg font-semibold tracking-tight md:flex">
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-lg" />
          Sambandh
        </p>
        <ul className="flex px-1 md:flex-col md:gap-0.5 md:px-3">
          {nav.map(({ to, label, icon: Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                className={({ isActive }) =>
                  cn(
                    'group flex flex-col items-center gap-1 py-2 text-[11px] font-medium transition-colors focus-visible:outline-2 md:flex-row md:gap-2.5 md:rounded-xl md:px-3 md:py-2 md:text-sm',
                    isActive ? 'text-primary md:bg-accent md:text-accent-foreground' : 'text-muted-foreground hover:text-foreground md:hover:bg-muted',
                  )
                }
              >
                <span className="flex h-7 w-12 items-center justify-center rounded-full transition-colors group-aria-[current=page]:bg-accent md:h-auto md:w-auto md:group-aria-[current=page]:bg-transparent">
                  <Icon aria-hidden className="size-5 transition-transform group-active:scale-90 md:size-4" />
                </span>
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-border bg-background/80 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-xl sm:px-4">
          <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-1.5" />
          <div className="flex shrink-0 items-center gap-1">
            <SyncIndicator />
            <span className="hidden sm:contents">
              <ThemeToggle />
            </span>
            <AccountSwitcher key={session.accountId} />
          </div>
        </header>
        <LeaseBanner />
        <main id="main" ref={main} tabIndex={-1} className="rise-in flex-1 outline-none" key={pathname.split('/')[1]}>
          <HeaderSlot value={slot}>
            <ErrorBoundary resetKey={pathname}>
              <Outlet />
            </ErrorBoundary>
          </HeaderSlot>
        </main>
      </div>
    </div>
  );
}
