import { initialsOf } from '@/contacts/format';
import { cn } from '@/lib/utils';

const TONES = [
  'bg-rose-100 dark:bg-rose-900/40 text-rose-900 dark:text-rose-200',
  'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200',
  'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-200',
  'bg-sky-100 dark:bg-sky-900/40 text-sky-900 dark:text-sky-200',
  'bg-violet-100 dark:bg-violet-900/40 text-violet-900 dark:text-violet-200',
  'bg-teal-100 dark:bg-teal-900/40 text-teal-900 dark:text-teal-200',
  'bg-orange-100 dark:bg-orange-900/40 text-orange-900 dark:text-orange-200',
  'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-900 dark:text-indigo-200',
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
