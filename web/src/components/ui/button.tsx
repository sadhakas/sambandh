import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-xl text-sm font-medium transition-[background-color,color,box-shadow,scale,opacity] duration-150 ease-out select-none focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-sm shadow-primary/20 hover:brightness-110 hover:shadow-md hover:shadow-primary/25',
        outline: 'border border-border bg-card shadow-xs hover:bg-muted',
        ghost: 'hover:bg-muted',
        soft: 'bg-muted hover:bg-border',
        accent: 'bg-accent text-accent-foreground hover:brightness-95 dark:hover:brightness-110',
      },
      size: { default: 'h-10 px-4', sm: 'h-9 px-3', icon: 'size-10', 'icon-sm': 'size-9' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

type Props = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    /** Work in progress: shows a spinner and blocks further taps. */
    loading?: boolean;
  };

export function Button({ className, variant, size, loading = false, disabled, children, ...props }: Props) {
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
      {children}
    </button>
  );
}
