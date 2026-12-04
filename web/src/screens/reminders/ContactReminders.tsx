import { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { loadContactReminders } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { Section } from '../contacts/Section';
import { ReminderForm } from './ReminderForm';
import { ReminderRow } from './ReminderRow';
import { useNow } from './useNow';

/** §3.7, §6.5: a contact's reminders on its detail screen, with Add reminder. */
export function ContactReminders({ contactId }: { contactId: string }) {
  const { session } = useSession();
  const userId = session.accountId;
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const query = useCallback((db: LocalDb) => loadContactReminders(db, contactId, { userId, now }), [contactId, userId, now]);
  const { data } = useLocalQuery(query);
  if (!data) return null;
  return (
    <Section title="Reminders">
      {data.canAdd &&
        (adding ? (
          <ReminderForm contactId={contactId} canShare={data.canShare} onDone={() => setAdding(false)} />
        ) : (
          <Button size="sm" variant="outline" className="mb-2" onClick={() => setAdding(true)}>
            <Plus aria-hidden className="mr-1 size-4" />
            Add reminder
          </Button>
        ))}
      {data.open.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open reminders.</p>
      ) : (
        <ul aria-label="Open reminders">
          {data.open.map((r) => (
            <ReminderRow key={r.id} item={r} now={now} />
          ))}
        </ul>
      )}
      {data.done.length > 0 && (
        <div className="mt-2">
          <Button size="sm" variant="outline" aria-expanded={showDone} onClick={() => setShowDone((s) => !s)}>
            {showDone ? 'Hide done' : `Show done (${data.done.length})`}
          </Button>
          {showDone && (
            <ul aria-label="Done reminders" className="mt-2">
              {data.done.map((r) => (
                <ReminderRow key={r.id} item={r} now={now} />
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}
