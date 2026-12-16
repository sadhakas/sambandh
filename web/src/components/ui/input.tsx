import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** The one look for text boxes and selects: 44px and 16px type for a finger, 36px and 14px for a mouse. */
export const inputClass =
  'h-11 w-full min-w-0 rounded-xl border border-border-strong/80 bg-card px-3 text-base text-foreground shadow-xs hover:border-border-strong disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 mouse:h-9 mouse:px-2.5 mouse:text-sm';

export const textareaClass = cn(inputClass, 'h-auto min-h-24 py-2.5 leading-relaxed mouse:h-auto mouse:py-2');

/** For a box that grows with its text (a textarea, or an input given its own height). */
export const fieldClass = cn(inputClass, 'h-auto min-h-11 py-2 mouse:h-auto mouse:min-h-9 mouse:py-1.5');

/** A select that sits in a row of other things: as wide as its choice, not the row. */
export const selectClass =
  'h-11 max-w-full min-w-0 rounded-xl border border-border-strong/80 bg-card pl-3 text-base text-foreground shadow-xs disabled:cursor-not-allowed disabled:opacity-60 mouse:h-9 mouse:pl-2.5 mouse:text-sm';

/** A checkbox drawn as a chip: the box stays for keyboards and screen readers, hidden from sight. */
export const chipClass =
  'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong/80 bg-card px-3.5 text-sm font-medium shadow-xs transition-colors select-none hover:bg-muted/70 has-checked:border-primary/40 has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-default has-disabled:opacity-60 mouse:min-h-8 mouse:px-3 mouse:text-[13px]';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(inputClass, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(textareaClass, className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(inputClass, className)} {...props} />;
}
