import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const WIDTHS = {
  narrow: 'max-w-2xl',
  default: 'max-w-4xl',
  wide: 'max-w-6xl',
  full: 'max-w-none',
} as const;

/** A screen's body: one set of margins, one of four widths. */
export function Page({ width = 'default', className, ...props }: ComponentProps<'div'> & { width?: keyof typeof WIDTHS }) {
  return <div className={cn('mx-auto flex w-full flex-col gap-4 px-4 py-4 md:gap-6 md:px-8 md:py-6', WIDTHS[width], className)} {...props} />;
}
