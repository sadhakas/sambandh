import { useCallback, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { loadContactReminders } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { ReminderForm } from './ReminderForm';
import { ReminderRow } from './ReminderRow';
import { useNow } from './useNow';

const TITLE_ID = 'section-reminders';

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
    <Card aria-labelledby={TITLE_ID} className="overflow-hidden">
      <CardHeader
        title="Reminders"
        titleId={TITLE_ID}
        className="items-center"
        action={
          data.canAdd &&
          !adding && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden className="size-4" />
              Add reminder
            </Button>
          )
        }
      />
      {data.canAdd && adding && <ReminderForm contactId={contactId} canShare={data.canShare} onDone={() => setAdding(false)} />}
      {data.open.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground md:px-5">No open reminders.</p>
      ) : (
        <ul aria-label="Open reminders" className="border-t border-border">
          {data.open.map((r) => (
            <ReminderRow key={r.id} item={r} now={now} />
          ))}
        </ul>
      )}
      {data.done.length > 0 && (
        <div className="border-t border-border">
          <button
            type="button"
            aria-expanded={showDone}
            onClick={() => setShowDone((s) => !s)}
            className="flex h-11 w-full cursor-pointer items-center gap-1.5 px-4 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 md:px-5 mouse:h-9 mouse:text-[13px]"
          >
            <ChevronDown aria-hidden className={cn('size-4 transition-transform motion-reduce:transition-none', showDone && 'rotate-180')} />
            {showDone ? 'Hide done' : `Show done (${data.done.length})`}
          </button>
          {showDone && (
            <ul aria-label="Done reminders" className="border-t border-border">
              {data.done.map((r) => (
                <ReminderRow key={r.id} item={r} now={now} />
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
