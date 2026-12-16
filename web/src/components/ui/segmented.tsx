import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Read out instead of the label, when the label is an icon. */
  name?: string;
}

/** One choice out of a few, all visible at once. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
  stretch = false,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  className?: string;
  stretch?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-xl bg-muted p-0.5', stretch && 'flex', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.name}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-10 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3 text-sm font-medium transition-[background-color,color,box-shadow] focus-visible:outline-2 mouse:h-8 mouse:px-2.5 mouse:text-[13px]',
            stretch && 'flex-1',
            value === o.value ? 'bg-card text-foreground shadow-sm dark:bg-border-strong/60' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
