import { initialsOf } from '@/contacts/format';
import { cn } from '@/lib/utils';

/** Eight dyes of the one cloth (index.css): a person keeps theirs everywhere. */
const TONES = ['dye-neel', 'dye-manjistha', 'dye-haldi', 'dye-mehndi', 'dye-lac', 'dye-teal', 'dye-kesar', 'dye-jamun'];

/** A steady colour per name, so a person looks the same on every screen. */
export function avatarTone(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return TONES[h % TONES.length]!;
}

/** Initials on a colour: who a row is about, at a glance. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold',
        avatarTone(name),
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
