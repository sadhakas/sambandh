import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-10 w-full rounded-xl border border-border bg-card px-3 text-base shadow-xs placeholder:text-muted-foreground/70 disabled:opacity-50 sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}
