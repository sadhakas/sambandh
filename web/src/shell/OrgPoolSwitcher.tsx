import { useScope } from './context';

const selectClass =
  'h-9 min-w-0 max-w-full truncate rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-1';

/** Org and pool choice with the account's role on each pool (§2.3). */
export function OrgPoolSwitcher() {
  const { orgs, org, pool, loaded, selectOrg, selectPool } = useScope();
  if (!loaded) return null;
  if (!org) return <p className="text-sm text-neutral-600">No organisation yet</p>;
  const role = pool ? pool.label : org.role;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="org-switcher">
        Organisation
      </label>
      <select id="org-switcher" className={selectClass} value={org.id} onChange={(e) => selectOrg(e.target.value)}>
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="pool-switcher">
        Pool
      </label>
      <select
        id="pool-switcher"
        className={selectClass}
        value={pool?.id ?? ''}
        onChange={(e) => selectPool(e.target.value || null)}
        disabled={org.pools.length === 0}
      >
        <option value="">{org.pools.length === 0 ? 'No pools' : 'All pools'}</option>
        {org.pools.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.label}
          </option>
        ))}
      </select>
      {role && (
        <span data-testid="current-role" className="rounded-full bg-muted px-2 py-0.5 text-xs text-neutral-700">
          {role}
        </span>
      )}
    </div>
  );
}
