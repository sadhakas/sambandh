import { ArrowRight } from 'lucide-react';
import { Sheet } from '@/components/Sheet';
import { OfflineNote } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';

type PoolChoice = { id: string; name: string; color: string | null };

/**
 * Org owners and admins move contacts from one pool to another in one step (Appendix A). Online
 * only; the contacts join the chosen pool before they leave this one.
 */
export function MoveContactsSheet({
  open,
  contactIds,
  from,
  pools,
  onClose,
}: {
  open: boolean;
  contactIds: readonly string[];
  from: PoolChoice;
  pools: readonly PoolChoice[];
  onClose: (moved: boolean) => void;
}) {
  const { busy, run } = useAdminAction();
  const online = useOnline();
  const n = contactIds.length;
  const targets = pools.filter((p) => p.id !== from.id);

  const move = async (to: PoolChoice) => {
    const what = n === 1 ? 'Contact' : `${n} contacts`;
    const done = await run('Moving', (api) => api.moveContacts(contactIds, from.id, to.id), `${what} moved to ${to.name}`);
    if (done) onClose(true);
  };

  return (
    <Sheet title={`Move ${n === 1 ? 'contact' : `${n} contacts`} from ${from.name} to`} open={open} onClose={() => onClose(false)}>
      {!online && <OfflineNote>Moving contacts needs a connection.</OfflineNote>}
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">There is no other pool to move to.</p>
      ) : (
        <ul aria-label="Pools" className="flex flex-col">
          {targets.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy || !online}
                onClick={() => void move(p)}
                className="-mx-2 flex h-12 w-[calc(100%+1rem)] cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] transition hover:bg-hover active:scale-[0.99] focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-50 motion-reduce:transition-none mouse:h-9 mouse:text-sm"
              >
                <span aria-hidden className="size-2.5 rounded-full bg-border-strong" style={{ backgroundColor: p.color || undefined }} />
                <span className="flex-1 truncate font-medium">{p.name}</span>
                <ArrowRight aria-hidden className="size-4 text-subtle" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {busy && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          Moving…
        </p>
      )}
    </Sheet>
  );
}
