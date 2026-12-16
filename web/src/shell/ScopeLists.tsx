import { useState, type ReactNode } from 'react';
import { Check, Layers } from 'lucide-react';
import { inputClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PoolEntry } from '@/runtime/orgs';
import { useScope } from './context';

const rowClass =
  'flex h-11 w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 aria-[current=true]:font-medium mouse:h-8 mouse:gap-2.5 mouse:rounded-lg mouse:px-2 mouse:text-sm';
const badgeClass = 'shrink-0 text-xs font-normal whitespace-nowrap text-muted-foreground';
const headClass = 'truncate px-3 pt-1.5 pb-1 text-xs font-medium text-muted-foreground mouse:px-2';
/** More pools than this get a search box. */
const SEARCH_ABOVE = 8;

function Row({ label, current, onChoose, children }: { label: string; current: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <li>
      <button type="button" className={rowClass} aria-label={label} aria-current={current ? 'true' : undefined} onClick={onChoose}>
        {children}
        <Check aria-hidden className={`size-4 shrink-0 text-primary ${current ? 'pop-in' : 'invisible'}`} />
      </button>
    </li>
  );
}

function PoolName({ pool }: { pool: PoolEntry }) {
  return (
    <>
      <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center mouse:size-4">
        <span className="size-2.5 rounded-full bg-border-strong" style={pool.color ? { backgroundColor: pool.color } : undefined} />
      </span>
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
    <div className="flex flex-col">
      <p className={headClass}>Pools{orgs.length > 1 ? '' : ` in ${org.name}`}</p>
      {org.pools.length > SEARCH_ABOVE && (
        <input
          type="search"
          aria-label="Find a pool"
          placeholder="Find a pool"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(inputClass, 'mx-1 mb-1 w-auto')}
        />
      )}
      {org.pools.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">You hold no role on a pool in {org.name}.</p>
      ) : (
        <ul aria-label="Pools">
          {!term && (
            <Row label="All pools" current={!pool} onChoose={() => choosePool(null)}>
              <Layers aria-hidden className="size-[18px] shrink-0 text-muted-foreground mouse:size-4" />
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
          <div className="my-1.5 border-t border-border mouse:-mx-1.5" />
          <p className={headClass}>Organisations</p>
          <ul aria-label="Organisations">
            {orgs.map((o) => (
              <Row
                key={o.id}
                label={o.role ? `${o.name}, ${o.role}` : o.name}
                current={o.id === org.id}
                onChoose={() => (selectOrg(o.id), setSearch(''))}
              >
                <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-muted text-[10px] font-semibold text-muted-foreground mouse:size-4">
                  {o.name.trim().charAt(0).toUpperCase()}
                </span>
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
