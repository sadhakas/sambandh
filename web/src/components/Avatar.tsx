import { initialsOf } from '@/contacts/format';
import { cn } from '@/lib/utils';

const TONES = [
  'bg-rose-100 text-rose-900',
  'bg-amber-100 text-amber-900',
  'bg-emerald-100 text-emerald-900',
  'bg-sky-100 text-sky-900',
  'bg-violet-100 text-violet-900',
  'bg-teal-100 text-teal-900',
  'bg-orange-100 text-orange-900',
  'bg-indigo-100 text-indigo-900',
];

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
      className={cn('flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold', avatarTone(name), className)}
    >
      {initialsOf(name)}
    </span>
  );
}
