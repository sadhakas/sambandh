import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A key to press, shown only where there is a keyboard. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'hidden h-5 min-w-5 items-center justify-center rounded-[5px] border border-border bg-card px-1 font-sans text-[11px] leading-none font-medium text-muted-foreground mouse:inline-flex',
        className,
      )}
      {...props}
    />
  );
}
