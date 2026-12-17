import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import { Page } from '@/components/Page';
import { buttonVariants } from '@/components/ui/button';
import { useMedia, WIDE } from '@/lib/useMedia';
import type { OrgEntry } from '@/runtime';
import { cn } from '@/lib/utils';
import { NoOrgState, PageActions, PageHeader, useScope } from '@/shell';

export interface AdminTabs {
  invites: boolean;
  pools: boolean;
}

/**
 * Invites are for org owners and admins (§1.7); pools for them and for pool admins (§1.4, §2.4).
 * Fields, groups and levels show to every member, read-only unless an org owner or admin (§2.4).
 */
export function adminTabs(org: OrgEntry | null): AdminTabs {
  const orgAdmin = org?.role === 'owner' || org?.role === 'admin';
  return { invites: orgAdmin, pools: orgAdmin || (org?.pools.some((p) => p.role === 'admin') ?? false) };
}

const tab =
  'relative inline-flex h-11 shrink-0 items-center px-0.5 text-[15px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 mouse:h-10 mouse:text-sm';
const tabOn = 'text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-signal';
const tabOff = 'text-muted-foreground hover:text-foreground';
/** The page column the tabs and the screens under them share. */
const column = 'mx-auto w-full max-w-4xl px-4 md:px-8';

/** Org administration: members, invites, pools, fields, field groups and levels of the current org. */
export function AdminScreen() {
  const { org } = useScope();
  const tabs = adminTabs(org);
  const wide = useMedia(WIDE);
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On a phone the tabs scroll sideways: keep the open one in sight.
  useEffect(() => {
    const bar = nav.current;
    const open = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !open) return;
    const room = 24;
    const left = open.offsetLeft - bar.offsetLeft;
    if (left - room < bar.scrollLeft) bar.scrollLeft = left - room;
    else if (left + open.offsetWidth + room > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = left + open.offsetWidth + room - bar.clientWidth;
  }, [pathname, tabs.invites, tabs.pools]);
  const invite = org && tabs.invites && (
    <Link to="invites" className={buttonVariants({ size: wide ? 'default' : 'sm' })}>
      <UserPlus aria-hidden className="size-4" />
      Invite
    </Link>
  );
  return (
    <section aria-labelledby="admin-title">
      <PageHeader titleId="admin-title" title="Organisation" />
      {wide && invite && <PageActions>{invite}</PageActions>}
      {org && (
        <>
          <div className={cn(column, 'flex min-h-9 items-center gap-3 pt-3 md:pt-5')}>
            <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{org.name}</span>
              {org.role && <> · you are {org.role}</>}
            </p>
            {!wide && invite}
          </div>
          <div className="sticky top-[calc(var(--header-h)+env(safe-area-inset-top))] z-20 mt-1 border-b border-border bg-background/85 backdrop-blur-xl backdrop-saturate-150">
            <nav ref={nav} aria-label="Organisation sections" className={cn(column, 'no-scrollbar flex gap-5 overflow-x-auto md:gap-6')}>
              {[
                { to: 'members', label: 'Members', show: true },
                { to: 'invites', label: 'Invites', show: tabs.invites },
                { to: 'pools', label: 'Pools', show: tabs.pools },
                { to: 'fields', label: 'Fields', show: true },
                { to: 'groups', label: 'Groups', show: true },
                { to: 'levels', label: 'Levels', show: true },
              ]
                .filter((t) => t.show)
                .map(({ to, label }) => (
                  <NavLink key={to} to={to} className={({ isActive }) => cn(tab, isActive ? tabOn : tabOff)}>
                    {label}
                  </NavLink>
                ))}
            </nav>
          </div>
        </>
      )}
      <Page>{org ? <Outlet /> : <NoOrgState />}</Page>
    </section>
  );
}
