import { useState } from 'react';
import { Button } from '@/components/ui/button';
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
export function ArchiveActions({ contactId, name, choices, onPurged }: { contactId: string; name: string; choices: ArchiveChoices; onPurged?: () => void }) {
  const [confirming, setConfirming] = useState<'archive' | 'purge' | null>(null);
  const local = useAction();
  const purger = useAdminAction();
  const online = useOnline();
  const busy = local.busy || purger.busy;

  const setArchived = async (archived: boolean) => {
    const ok = await local.run('set_contact_archived', (ctx) => setContactArchived(ctx, contactId, archived));
    if (ok) setConfirming(null);
  };
  const purge = async () => {
    const ok = await purger.run('Purging the contact', (api) => api.purgeContact(contactId), `${name} was purged.`);
    if (ok) {
      setConfirming(null);
      onPurged?.();
    }
  };

  if (confirming === 'archive')
    return (
      <ConfirmBar
        question={`Archive ${name}?`}
        detail="It leaves contact lists and cannot be edited until it is restored. Its notes, calls and reminders are kept."
        confirm="Archive"
        busy={busy}
        onConfirm={() => void setArchived(true)}
        onCancel={() => setConfirming(null)}
      />
    );
  if (confirming === 'purge')
    return (
      <ConfirmBar
        question={`Purge ${name} permanently?`}
        detail="This erases the contact with its notes, calls, timeline and reminders for everyone. Only a record that a purge happened is kept. It cannot be undone."
        confirm="Purge permanently"
        busy={busy}
        onConfirm={() => void purge()}
        onCancel={() => setConfirming(null)}
      />
    );
  return (
    <div className="flex flex-wrap gap-2">
      {choices.canArchive && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming('archive')}>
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
          variant="outline"
          className="border-red-300 text-red-800 hover:bg-red-50"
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
