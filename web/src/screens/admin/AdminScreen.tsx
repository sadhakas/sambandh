import { NavLink, Outlet } from 'react-router-dom';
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
  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2';

/** Org administration: members, invites, pools, fields, field groups and levels of the current org. */
export function AdminScreen() {
  const { org } = useScope();
  const tabs = adminTabs(org);
  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="admin-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <div>
          <h1 id="admin-title" className="text-lg font-semibold">
            Organisation
          </h1>
          {org && (
            <p className="text-sm text-neutral-600">
              {org.name}
              {org.role && <> · you are {org.role}</>}
            </p>
          )}
        </div>
        {org && (
          <nav aria-label="Organisation sections" className="flex flex-wrap gap-1">
            {[
              { to: 'members', label: 'Members', show: true },
              { to: 'invites', label: 'Invites', show: tabs.invites },
              { to: 'pools', label: 'Pools', show: tabs.pools },
              { to: 'fields', label: 'Fields', show: true },
              { to: 'groups', label: 'Groups', show: true },
              { to: 'levels', label: 'Levels', show: true },
            ]
              .filter((t) => t.show)
              .map((t) => (
                <NavLink
                  key={t.to}
                  to={t.to}
                  className={({ isActive }) =>
                    cn(tab, isActive ? 'bg-primary text-primary-foreground' : 'border border-border hover:bg-muted')
                  }
                >
                  {t.label}
                </NavLink>
              ))}
          </nav>
        )}
      </div>
      <div className="px-4 pb-6">{org ? <Outlet /> : <NoOrgState className="px-0" />}</div>
    </section>
  );
}
