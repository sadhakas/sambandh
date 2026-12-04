import { Link } from 'react-router-dom';
import { VirtualList } from '@/components/VirtualList';
import type { LevelContacts } from '@/contacts';
import { LevelSelect } from './LevelSelect';

const ROW_HEIGHT = 56;

/** §6.6 list view: every contact in level order with its level, changed in place where allowed. */
export function LevelList({ data }: { data: LevelContacts }) {
  return (
    <VirtualList
      items={data.contacts}
      rowHeight={ROW_HEIGHT}
      label="Contacts by level"
      getKey={(c) => c.id}
      renderRow={(c) => (
        <div className="flex h-full items-center gap-3 border-b border-border px-4">
          <span className="min-w-0 flex-1">
            <Link
              to={`/contacts/${c.id}`}
              className="block truncate font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {c.fullName}
            </Link>
            {c.queued && <span className="block text-xs text-muted-foreground">not synced yet</span>}
          </span>
          {c.canEdit ? (
            <LevelSelect contact={c} levels={data.levels} />
          ) : (
            <span className="shrink-0 text-sm text-muted-foreground">{c.levelName ?? 'No level'}</span>
          )}
        </div>
      )}
    />
  );
}
