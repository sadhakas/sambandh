import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronsUpDown } from 'lucide-react';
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
 * Org and pool choice with the account's role on each pool (§2.3): one button naming the current
 * pool and org, opening a bottom sheet on a phone and a panel under the button on a wider screen.
 * The organisation list shows only for an account in more than one. The sheet is rendered at the
 * top of the page: inside the sticky header the phone's tab bar would cover its lower rows.
 */
export function OrgPoolSwitcher() {
  const { orgs, org, pool, loaded, selectOrg, selectPool } = useScope();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [anchor, setAnchor] = useState({ top: 0, left: 0 });
  const titleId = useId();
  const sheetId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const show = () => {
    const r = button.current?.getBoundingClientRect();
    if (r) setAnchor({ top: r.bottom + 4, left: r.left });
    setOpen(true);
  };

  const close = (focus: boolean) => {
    setOpen(false);
    setSearch('');
    if (focus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-current="true"], input, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Without an org the screen itself says why (and whether data is still downloading).
  if (!loaded || !org) return null;
  const role = pool ? pool.label : org.role;
  const current = pool?.name ?? (org.pools.length === 0 ? 'No pools' : 'All pools');
  const term = search.trim().toLowerCase();
  const pools = term ? org.pools.filter((p) => p.name.toLowerCase().includes(term)) : org.pools;

  // Focus stays in the sheet while it is open (Tab from the last item comes back to the first).
  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('button, input') ?? [])];
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
  };

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={sheetId}
        aria-label={`Organisation and pool: ${current}, ${org.name}`}
        onClick={() => (open ? close(false) : show())}
        className="flex h-9 min-w-0 items-center gap-1.5 rounded-xl px-2.5 text-sm transition-colors hover:bg-muted aria-expanded:bg-muted focus-visible:outline-2 md:max-w-80"
      >
        <span className="truncate font-medium">{current}</span>
        <span className="hidden truncate text-muted-foreground min-[480px]:inline">· {org.name}</span>
        <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {role && (
        <span data-testid="current-role" className={badgeClass}>
          {role}
        </span>
      )}
      {open &&
        createPortal(
          <>
            <div aria-hidden className="fade-in fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] md:bg-transparent md:backdrop-blur-none" onPointerDown={() => close(false)} />
            <div
              ref={panel}
              id={sheetId}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              onKeyDown={trap}
              style={{ '--anchor-top': `${anchor.top}px`, '--anchor-left': `${anchor.left}px` } as CSSProperties}
              className="scope-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] flex-col gap-1 overflow-y-auto rounded-t-3xl border-t border-border bg-card p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl md:inset-x-auto md:bottom-auto md:top-(--anchor-top) md:left-(--anchor-left) md:max-h-[70vh] md:w-80 md:rounded-2xl md:border md:shadow-xl"
            >
              <div aria-hidden className="mx-auto mt-1 mb-1 h-1.5 w-10 rounded-full bg-border md:hidden" />
              <h2 id={titleId} className="sr-only">
                Organisation and pool
              </h2>
              <p className="px-3 pt-1 text-xs font-medium text-muted-foreground">Pool</p>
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
                    <Row label="All pools" current={!pool} onChoose={() => (selectPool(null), close(true))}>
                      <span className="min-w-0 flex-1 truncate">All pools</span>
                    </Row>
                  )}
                  {pools.map((p) => (
                    <Row key={p.id} label={`${p.name}, ${p.label}`} current={p.id === pool?.id} onChoose={() => (selectPool(p.id), close(true))}>
                      <PoolName pool={p} />
                    </Row>
                  ))}
                  {pools.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No pool matches.</li>}
                </ul>
              )}
              {orgs.length > 1 && (
                <>
                  <p className="mt-1 border-t border-border px-3 pt-2 text-xs font-medium text-muted-foreground">Organisation</p>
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
          </>,
          document.body,
        )}
    </div>
  );
}
