import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { setContactArchived } from '@/mutations';
import { ConfirmBar } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { useAction } from '../useAction';

export interface ArchiveChoices {
  archived: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canPurge: boolean;
}

/**
 * Archive and restore (§3.3) are local-first edits; purge is an online org-owner call whose
 * result arrives with the sync that follows it. The database decides all three.
 */
export function ArchiveActions({
  contactId,
  name,
  choices,
  onPurged,
  className,
}: {
  contactId: string;
  name: string;
  choices: ArchiveChoices;
  onPurged?: () => void;
  className?: string;
}) {
  const [confirming, setConfirming] = useState<'purge' | null>(null);
  const local = useAction();
  const purger = useAdminAction();
  const online = useOnline();
  const busy = local.busy || purger.busy;

  // Archiving is undone by restoring, so it needs no question: the notice offers Undo.
  const setArchived = (archived: boolean) =>
    local.run(
      'set_contact_archived',
      (ctx) => setContactArchived(ctx, contactId, archived),
      archived ? `${name} archived` : `${name} restored`,
      (ctx) => setContactArchived(ctx, contactId, !archived),
    );
  const purge = async () => {
    const ok = await purger.run('Purging the contact', (api) => api.purgeContact(contactId), `${name} was purged.`);
    if (ok) {
      setConfirming(null);
      onPurged?.();
    }
  };

  if (confirming === 'purge')
    return (
      <div className="w-full lg:col-span-full">
        <ConfirmBar
          question={`Purge ${name} permanently?`}
          detail="This erases the contact with its notes, calls, timeline and reminders for everyone. Only a record that a purge happened is kept. It cannot be undone."
          confirm="Purge permanently"
          danger
          busy={busy}
          onConfirm={() => void purge()}
          onCancel={() => setConfirming(null)}
        />
      </div>
    );
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {choices.canArchive && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void setArchived(true)}>
          Archive
        </Button>
      )}
      {choices.archived && choices.canRestore && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void setArchived(false)} aria-label={`Restore ${name}`}>
          Restore
        </Button>
      )}
      {choices.canPurge && (
        <Button
          size="sm"
          variant="danger-outline"
          disabled={busy || !online}
          title={online ? undefined : 'Purging needs a connection'}
          onClick={() => setConfirming('purge')}
          aria-label={`Purge ${name}`}
        >
          Purge
        </Button>
      )}
    </div>
  );
}
