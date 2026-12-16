import { useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useMedia, WIDE } from '@/lib/useMedia';
import { useSession } from './context';
import { AccountSwitcher } from './AccountSwitcher';
import { CommandPalette } from './CommandPalette';
import { ErrorBoundary } from './ErrorBoundary';
import { LeaseBanner } from './LeaseBanner';
import { NAV, PLATFORM } from './nav';
import { ActionsSlot, HeaderSlot } from './PageHeader';
import { useRouteFocus } from './pageFocus';
import { Sidebar } from './Sidebar';
import { SyncIndicator } from './SyncIndicator';
import { TabBar } from './TabBar';

/** Screens that are one task with their own bar at the bottom: the phone's tabs step aside. */
const FOCUSED = /^\/contacts\/(new|[^/]+\/edit)$/;

/**
 * Two shells over the same screens. A phone gets a slim header and tabs under the thumb; from
 * `md` up a side bar holds the workspace, search and navigation, and the header is the page's own.
 */
export function Layout() {
  const { session, state } = useSession();
  const { pathname } = useLocation();
  const wide = useMedia(WIDE);
  const items = state.globalAdmin ? [...NAV, PLATFORM] : NAV;
  const main = useRef<HTMLElement>(null);
  const announcement = useRouteFocus(main, pathname);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const tabs = !wide && !FOCUSED.test(pathname);
  return (
    <div className="flex min-h-dvh flex-col md:pl-(--sidebar-w)">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
        }}
        className="sr-only z-50 rounded-lg bg-card px-3 py-2 text-sm font-medium shadow-float focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus-visible:outline-2"
      >
        Skip to content
      </a>
      <p role="status" aria-live="polite" data-testid="page-announcer" className="sr-only">
        {announcement}
      </p>
      {wide && <Sidebar items={items} accountId={session.accountId} />}
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150">
        <div className="flex h-(--header-h) items-center gap-2 px-3 md:gap-3 md:px-8">
          <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-1.5 md:gap-2" />
          <div ref={setActions} className="flex shrink-0 items-center gap-1.5 md:gap-2" />
          {!wide && (
            <div className="flex shrink-0 items-center gap-1">
              <SyncIndicator variant="icon" />
              <AccountSwitcher key={session.accountId} variant="header" />
            </div>
          )}
        </div>
      </header>
      <LeaseBanner />
      <main
        id="main"
        ref={main}
        tabIndex={-1}
        className={cn('rise-in flex-1 outline-none', tabs && 'pb-[calc(3.5rem+env(safe-area-inset-bottom))]')}
        key={pathname.split('/')[1]}
      >
        <HeaderSlot value={slot}>
          <ActionsSlot value={actions}>
            <ErrorBoundary resetKey={pathname}>
              <Outlet />
            </ErrorBoundary>
          </ActionsSlot>
        </HeaderSlot>
      </main>
      {tabs && <TabBar items={items} />}
      <CommandPalette />
    </div>
  );
}
