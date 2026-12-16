import { NavLink } from 'react-router-dom';
import { Search, Settings } from 'lucide-react';
import { CountBadge } from '@/components/ui/badge';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/theme';
import { AccountSwitcher } from './AccountSwitcher';
import { MOD_KEY, openPalette } from './CommandPalette';
import { useOverdueCount, type NavItem } from './nav';
import { SyncIndicator } from './SyncIndicator';

const itemClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'group flex h-8 items-center gap-2.5 rounded-lg px-2 text-sm font-medium transition-colors focus-visible:outline-2',
    isActive ? 'bg-card text-foreground shadow-surface' : 'text-muted-foreground hover:bg-hover hover:text-foreground',
  );
const iconClass = 'size-4 shrink-0 text-subtle transition-colors group-hover:text-muted-foreground group-aria-[current=page]:text-primary';

/** The desk's way around: where you are working, search, the main places, and how sync is doing. */
export function Sidebar({ items, accountId }: { items: NavItem[]; accountId: string }) {
  const overdue = useOverdueCount();
  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex w-(--sidebar-w) flex-col gap-3 border-r border-border bg-background px-3 pt-2.5 pb-3">
      <AccountSwitcher key={accountId} variant="sidebar" />
      <button
        type="button"
        onClick={openPalette}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-card/70 px-2 text-sm text-muted-foreground shadow-xs transition-colors hover:border-border-strong hover:bg-card hover:text-foreground focus-visible:outline-2"
      >
        <Search aria-hidden className="size-4 shrink-0 text-subtle" />
        <span className="flex-1 text-left">Search</span>
        <Kbd>{MOD_KEY}K</Kbd>
      </button>
      <nav aria-label="Main" className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1">
        <ul className="flex flex-col gap-0.5">
          {items.map(({ to, label, icon: Icon }) => (
            <li key={to}>
              <NavLink to={to} className={itemClass}>
                <Icon aria-hidden className={iconClass} />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {to === '/reminders' && overdue > 0 && (
                  <CountBadge tone="danger">
                    {overdue}
                    <span className="sr-only"> overdue</span>
                  </CountBadge>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
        <ul className="mt-auto flex flex-col gap-0.5 pt-3">
          <li>
            <SyncIndicator variant="row" />
          </li>
          <li className="flex items-center gap-1">
            <NavLink to="/settings" className={(s) => cn(itemClass(s), 'flex-1')}>
              <Settings aria-hidden className={iconClass} />
              Settings
            </NavLink>
            <ThemeToggle />
          </li>
        </ul>
      </nav>
    </aside>
  );
}
