import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useOverdueCount, type NavItem } from './nav';

/** The phone's way around: the main places under the thumb. */
export function TabBar({ items }: { items: NavItem[] }) {
  const overdue = useOverdueCount();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150"
    >
      <ul className="mx-auto flex max-w-xl px-1">
        {items.map(({ to, label, icon: Icon }) => (
          <li key={to} className="min-w-0 flex-1">
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  'group relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium tracking-normal transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2',
                  'before:absolute before:top-0 before:h-[3px] before:w-8 before:rounded-b-full before:bg-signal before:opacity-0 before:transition-opacity aria-[current=page]:before:opacity-100',
                  isActive ? 'text-foreground' : 'text-muted-foreground',
                )
              }
            >
              <span className="relative flex h-7 w-14 items-center justify-center rounded-full">
                <Icon aria-hidden className="size-[21px] transition-transform group-active:scale-90" />
                {to === '/reminders' && overdue > 0 && (
                  <span className="absolute top-0 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-card">
                    {overdue > 9 ? '9+' : overdue}
                    <span className="sr-only"> overdue</span>
                  </span>
                )}
              </span>
              <span className="max-w-full truncate px-0.5">{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
