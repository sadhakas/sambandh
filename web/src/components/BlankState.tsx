import type { ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { Blank } from '@/runtime';
import { cn } from '@/lib/utils';

/** Loading and empty states, one look everywhere: loading is a live status, empty says what to do next. */
export function BlankState({ blank, action, className }: { blank: Blank; action?: ReactNode; className?: string }) {
  if (blank.kind === 'loading') return <LoadingState className={className}>{blank.title}</LoadingState>;
  return (
    <div data-testid="blank-state" className={cn('flex flex-col items-start gap-1 p-4 text-sm', className)}>
      <p className="font-medium text-foreground">{blank.title}</p>
      <p className="text-muted-foreground">{blank.hint}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function LoadingState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="status" className={cn('flex items-center gap-2 p-4 text-sm text-muted-foreground', className)}>
      <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      {children}
    </p>
  );
}
