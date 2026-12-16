import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One titled card of the contact page. */
export function Section({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const id = `section-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id} className={cn('surface px-4 pt-3.5 pb-4 md:px-5', className)}>
      <div className="mb-2.5 flex min-h-8 flex-wrap items-center gap-2">
        <h2 id={id} className="mr-auto text-[15px] font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
