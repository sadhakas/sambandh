import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { CountBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { VirtualList } from '@/components/VirtualList';
import type { LevelContact, LevelContacts } from '@/contacts';
import { useMedia } from '@/lib/useMedia';
import { LevelSelect } from './LevelSelect';

const FINE = '(hover: hover) and (pointer: fine)';
const HEAD_HEIGHT = 36;

/** §6.6 list view: every contact in level order with its level, changed in place where allowed. */
export function LevelList({ data }: { data: LevelContacts }) {
  const rowHeight = useMedia(FINE) ? 48 : 60;
  // Contacts come in level order, so a level's heading rides on its first row.
  const heads = useMemo(() => {
    const counts = new Map<string | null, number>();
    const first = new Set<string>();
    data.contacts.forEach((c, i) => {
      if (i === 0 || data.contacts[i - 1]!.levelId !== c.levelId) first.add(c.id);
      counts.set(c.levelId, (counts.get(c.levelId) ?? 0) + 1);
    });
    return { counts, first };
  }, [data.contacts]);
  const height = useCallback((c: LevelContact) => rowHeight + (heads.first.has(c.id) ? HEAD_HEIGHT : 0), [rowHeight, heads]);
  return (
    <Card bleed className="overflow-hidden">
      <VirtualList
        items={data.contacts}
        rowHeight={height}
        label="Contacts by level"
        getKey={(c) => c.id}
        renderRow={(c) => (
          <div className="flex h-full flex-col">
            {heads.first.has(c.id) && (
              <h2
                className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/60 px-4 text-[13px] font-semibold md:px-5"
                style={{ height: HEAD_HEIGHT }}
              >
                <span className="min-w-0 truncate">{c.levelName ?? 'No level'}</span>
                <CountBadge aria-hidden className="bg-card text-muted-foreground ring-1 ring-border">
                  {heads.counts.get(c.levelId)}
                </CountBadge>
              </h2>
            )}
            <div className="flex min-h-0 flex-1 items-center gap-3 border-b border-border px-4 md:px-5">
              <Avatar name={c.fullName} className="mouse:size-7 mouse:text-[11px]" />
              <span className="min-w-0 flex-1">
                <Link
                  to={`/contacts/${c.id}`}
                  className="block truncate rounded-sm text-[15px] font-medium underline-offset-4 hover:underline focus-visible:outline-2 mouse:text-sm"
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
          </div>
        )}
      />
    </Card>
  );
}
