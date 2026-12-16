import type { ComponentType, ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { Blank } from '@/runtime';
import { cn } from '@/lib/utils';

/** Loading and empty states, one look everywhere: loading is a live status, empty says what to do next. */
export function BlankState({
  blank,
  action,
  icon: Icon,
  className,
}: {
  blank: Blank;
  action?: ReactNode;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  className?: string;
}) {
  if (blank.kind === 'loading') return <LoadingState className={className}>{blank.title}</LoadingState>;
  return (
    <div data-testid="blank-state" className={cn('mx-auto flex max-w-sm flex-col items-center gap-1 px-6 py-10 text-center text-sm', className)}>
      {Icon && (
        <span aria-hidden className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground shadow-xs ring-1 ring-border">
          <Icon aria-hidden className="size-5" />
        </span>
      )}
      <p className="text-[15px] font-semibold text-foreground">{blank.title}</p>
      <p className="leading-relaxed text-balance text-muted-foreground">{blank.hint}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function LoadingState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="status" className={cn('flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted-foreground', className)}>
      <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      {children}
    </p>
  );
}
