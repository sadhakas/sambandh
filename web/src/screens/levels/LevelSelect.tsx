import type { LevelContact, LevelOption } from '@/contacts';
import { setContactLevel } from '@/mutations';
import { selectClass } from '../reminders/ReminderRow';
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

export function LevelSelect({ contact, levels }: { contact: LevelContact; levels: readonly LevelOption[] }) {
  const { busy, move } = useMoveLevel();
  return (
    <select
      aria-label={`Level for ${contact.fullName}`}
      className={selectClass}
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
}
