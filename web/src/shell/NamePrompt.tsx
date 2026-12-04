import { useCallback, useId, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/Sheet';
import type { LocalDb } from '@/db/local';
import { adminErrorText } from '@/runtime';
import { useLocalQuery, useRuntime, useSession } from './context';

const dismissedKey = (accountId: string) => `sambandh.account.${accountId}.namePromptDismissed`;

/**
 * Asks a member who has no full name yet for one, once per device (§1.13): people who joined
 * before names existed. It opens on the contact list only, never over something being typed.
 * "Later" keeps it in Settings.
 */
export function NamePrompt() {
  const id = useId();
  const { session, state } = useSession();
  const { notices } = useRuntime();
  const accountId = session.accountId;
  const query = useCallback(
    (db: LocalDb) => db.query<{ full_name: string | null }>('SELECT full_name FROM org_members WHERE user_id = ? LIMIT 1', [accountId]),
    [accountId],
  );
  const { data } = useLocalQuery(query);
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(dismissedKey(accountId)) === '1';
    } catch {
      return true;
    }
  });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const onList = useLocation().pathname === '/contacts';

  const nameless = data?.[0] !== undefined && !data[0].full_name?.trim();
  const open = onList && nameless && !closed && state.status === 'ready' && state.live.network !== 'offline';
  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(dismissedKey(accountId), '1');
    } catch {
      // Asked again next time; nothing is lost.
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await session.adminChange((api) => api.setProfileName(name.trim()));
      notices.push({ kind: 'info', text: 'Name saved' });
      close();
    } catch (err) {
      notices.push({ kind: 'error', text: adminErrorText('Saving your name', err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="What is your name?" open={open} onClose={close}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Teammates see it on your notes, calls and reminders instead of your email.</p>
        <label htmlFor={id} className="sr-only">
          Full name
        </label>
        <Input id={id} autoComplete="name" autoFocus maxLength={120} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" loading={busy} disabled={!name.trim()}>
            Save
          </Button>
          <Button type="button" variant="ghost" onClick={close}>
            Later
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
