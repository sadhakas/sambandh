import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Sizes follow the pointer: 44px for a finger, 36px for a mouse. */
export const buttonVariants = cva(
  'relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,scale,opacity,filter] duration-150 ease-out select-none focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-button hover:bg-primary-hover',
        outline: 'border border-border-strong/80 bg-card text-foreground shadow-xs hover:border-border-strong hover:bg-muted/60 dark:hover:bg-muted',
        ghost: 'text-foreground hover:bg-hover',
        soft: 'bg-muted text-foreground hover:bg-border',
        accent: 'bg-accent text-accent-foreground hover:brightness-[0.97] dark:hover:brightness-110',
        danger: 'bg-danger text-white shadow-button-danger hover:brightness-95',
        'danger-outline': 'border border-danger/35 bg-card text-danger-foreground shadow-xs hover:bg-danger-soft',
      },
      size: {
        default: 'h-11 px-4 text-[15px] mouse:h-9 mouse:px-3.5 mouse:text-sm',
        sm: 'h-9 px-3 text-sm mouse:h-8 mouse:px-2.5 mouse:text-[13px]',
        lg: 'h-12 px-5 text-base mouse:h-10 mouse:px-4 mouse:text-sm',
        icon: 'size-11 mouse:size-9',
        'icon-sm': 'size-9 mouse:size-8',
      },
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
