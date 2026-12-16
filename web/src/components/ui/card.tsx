import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A white panel on the canvas. Full-bleed on a phone when `bleed` is set, so lists reach the screen edges. */
export function Card({ className, bleed = false, ...props }: ComponentProps<'section'> & { bleed?: boolean }) {
  return <section className={cn('surface', bleed && 'max-md:rounded-none max-md:shadow-none max-md:border-y max-md:border-border', className)} {...props} />;
}

/** A card's heading row: what it is, a line about it, and its one action. */
export function CardHeader({
  title,
  titleId,
  description,
  action,
  className,
}: {
  title: ReactNode;
  titleId?: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start gap-3 px-4 pt-4 pb-3 md:px-5', className)}>
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="text-[15px] leading-6 font-semibold">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}
