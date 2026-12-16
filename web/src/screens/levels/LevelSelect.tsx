import { ArrowRightLeft } from 'lucide-react';
import { selectClass } from '@/components/ui/input';
import type { LevelContact, LevelOption } from '@/contacts';
import { setContactLevel } from '@/mutations';
import { useAction } from '../useAction';

/** Moves a contact to another level (§6.6), locally first; the database decides (§7.1). */
export function useMoveLevel() {
  const { busy, run } = useAction();
  const move = (contact: LevelContact, levelId: string | null) =>
    levelId === contact.levelId
      ? Promise.resolve(true)
      : run('set_contact_level', (ctx) => setContactLevel(ctx, contact.id, levelId));
  return { busy, move };
}

/**
 * The level of a contact as a choice. `compact` draws it as a small move button over the same
 * native select, for a board card whose lane already names the level.
 */
export function LevelSelect({ contact, levels, compact = false }: { contact: LevelContact; levels: readonly LevelOption[]; compact?: boolean }) {
  const { busy, move } = useMoveLevel();
  const select = (
    <select
      aria-label={`Level for ${contact.fullName}`}
      className={compact ? 'absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed' : selectClass}
      value={contact.levelId ?? ''}
      disabled={busy}
      onChange={(e) => void move(contact, e.target.value || null)}
    >
      <option value="">No level</option>
      {levels.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
  if (!compact) return select;
  return (
    <span
      title="Move to another level"
      className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-hover hover:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:opacity-50 mouse:size-7 mouse:opacity-0 mouse:group-hover/card:opacity-100 mouse:has-focus-visible:opacity-100"
    >
      <ArrowRightLeft aria-hidden className="size-[18px] mouse:size-4" />
      {select}
    </span>
  );
}
