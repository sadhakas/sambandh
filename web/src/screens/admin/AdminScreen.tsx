import { Link, NavLink, Outlet } from 'react-router-dom';
import { Boxes, Layers, ListChecks, MailPlus, Shapes, UserPlus, Users } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import type { OrgEntry } from '@/runtime';
import { cn } from '@/lib/utils';
import { NoOrgState, useScope } from '@/shell';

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
  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2';

/** Org administration: members, invites, pools, fields, field groups and levels of the current org. */
export function AdminScreen() {
  const { org } = useScope();
  const tabs = adminTabs(org);
  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="admin-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 id="admin-title" className="text-xl font-semibold tracking-tight">
              Organisation
            </h1>
            {org && (
              <p className="truncate text-sm text-muted-foreground">
                {org.name}
                {org.role && <> · you are {org.role}</>}
              </p>
            )}
          </div>
          {org && tabs.invites && (
            <Link to="invites" className={buttonVariants({ size: 'sm' })}>
              <UserPlus aria-hidden className="size-4" />
              Invite
            </Link>
          )}
        </div>
        {org && (
          <nav
            aria-label="Organisation sections"
            className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {[
              { to: 'members', label: 'Members', icon: Users, show: true },
              { to: 'invites', label: 'Invites', icon: MailPlus, show: tabs.invites },
              { to: 'pools', label: 'Pools', icon: Boxes, show: tabs.pools },
              { to: 'fields', label: 'Fields', icon: ListChecks, show: true },
              { to: 'groups', label: 'Groups', icon: Shapes, show: true },
              { to: 'levels', label: 'Levels', icon: Layers, show: true },
            ]
              .filter((t) => t.show)
              .map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    cn(
                      tab,
                      isActive
                        ? 'bg-foreground text-background shadow-sm'
                        : 'border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
                    )
                  }
                >
                  <Icon aria-hidden className="size-4" />
                  {label}
                </NavLink>
              ))}
          </nav>
        )}
      </div>
      <div className="px-4 pt-2 pb-6">{org ? <Outlet /> : <NoOrgState className="px-0" />}</div>
    </section>
  );
}
