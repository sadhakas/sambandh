import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const TONES = {
  neutral: 'bg-muted text-muted-foreground',
  primary: 'bg-accent text-accent-foreground',
  success: 'bg-success-soft text-success-foreground',
  warning: 'bg-warning-soft text-warning-foreground',
  danger: 'bg-danger-soft text-danger-foreground',
  info: 'bg-info-soft text-info-foreground',
  outline: 'border border-border text-muted-foreground',
} as const;

export type BadgeTone = keyof typeof TONES;

export const badgeClass = (tone: BadgeTone = 'neutral') =>
  cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium whitespace-nowrap', TONES[tone]);

/** A small label for a state, role or count. */
export function Badge({ tone = 'neutral', className, ...props }: ComponentProps<'span'> & { tone?: BadgeTone }) {
  return <span className={cn(badgeClass(tone), className)} {...props} />;
}

/** A count next to a tab or a nav item. */
export function CountBadge({ tone = 'neutral', className, ...props }: ComponentProps<'span'> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn('inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums', TONES[tone], className)}
      {...props}
    />
  );
}
