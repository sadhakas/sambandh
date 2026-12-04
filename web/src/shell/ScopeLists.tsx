import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { PoolEntry } from '@/runtime/orgs';
import { useScope } from './context';

const rowClass =
  'flex w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted aria-[current=true]:bg-accent aria-[current=true]:font-medium aria-[current=true]:text-accent-foreground focus-visible:outline-2';
const badgeClass = 'shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs whitespace-nowrap text-foreground/80';
/** More pools than this get a search box. */
const SEARCH_ABOVE = 8;

function Row({ label, current, onChoose, children }: { label: string; current: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <li>
      <button type="button" className={rowClass} aria-label={label} aria-current={current ? 'true' : undefined} onClick={onChoose}>
        <Check aria-hidden className={`size-4 shrink-0 text-primary ${current ? 'pop-in' : 'invisible'}`} />
        {children}
      </button>
    </li>
  );
}

function PoolName({ pool }: { pool: PoolEntry }) {
  return (
    <>
      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={pool.color ? { backgroundColor: pool.color } : undefined} />
      <span className="min-w-0 flex-1 truncate">{pool.name}</span>
      <span className={badgeClass}>{pool.label}</span>
    </>
  );
}

/**
 * Org and pool choice with the account's role on each pool (§2.3), shown in the account panel.
 * The organisation list shows only for an account in more than one. `onPool` runs after a pool
 * is chosen (the panel closes); choosing an org keeps it open for a pool.
 */
export function ScopeLists({ onPool }: { onPool: () => void }) {
  const { orgs, org, pool, loaded, selectOrg, selectPool } = useScope();
  const [search, setSearch] = useState('');
  if (!loaded || !org) return null;
  const term = search.trim().toLowerCase();
  const pools = term ? org.pools.filter((p) => p.name.toLowerCase().includes(term)) : org.pools;
  const choosePool = (id: string | null) => {
    selectPool(id);
    setSearch('');
    onPool();
  };
  return (
    <div className="flex flex-col gap-1">
      <p className="truncate px-3 pt-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Pool{orgs.length > 1 ? '' : <span className="font-normal normal-case"> · {org.name}</span>}
      </p>
      {org.pools.length > SEARCH_ABOVE && (
        <input
          type="search"
          aria-label="Find a pool"
          placeholder="Find a pool"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="mx-1 h-10 rounded-xl border border-border bg-muted/50 px-3 text-sm"
        />
      )}
      {org.pools.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">You hold no role on a pool in {org.name}.</p>
      ) : (
        <ul aria-label="Pools">
          {!term && (
            <Row label="All pools" current={!pool} onChoose={() => choosePool(null)}>
              <span className="min-w-0 flex-1 truncate">All pools</span>
              {org.role && <span className={badgeClass}>{org.role}</span>}
            </Row>
          )}
          {pools.map((p) => (
            <Row key={p.id} label={`${p.name}, ${p.label}`} current={p.id === pool?.id} onChoose={() => choosePool(p.id)}>
              <PoolName pool={p} />
            </Row>
          ))}
          {pools.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No pool matches.</li>}
        </ul>
      )}
      {orgs.length > 1 && (
        <>
          <p className="mt-1 border-t border-border px-3 pt-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Organisation</p>
          <ul aria-label="Organisations">
            {orgs.map((o) => (
              <Row
                key={o.id}
                label={o.role ? `${o.name}, ${o.role}` : o.name}
                current={o.id === org.id}
                onChoose={() => (selectOrg(o.id), setSearch(''))}
              >
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                {o.role && <span className={badgeClass}>{o.role}</span>}
              </Row>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
