import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The inside margin every row of a settings panel shares. */
export const rowClass = 'px-4 py-4 md:px-5';
export const rowTitleClass = 'text-[15px] leading-snug font-medium mouse:text-sm';
export const rowHelpClass = 'text-sm leading-relaxed text-muted-foreground mouse:text-[13px]';
export const bodyClass = 'text-sm leading-relaxed text-foreground/85';
/** Words on the left, their control at the end, once the panel is wide enough; stacked before that. */
export const splitClass = 'flex flex-col gap-x-6 gap-y-3 @lg:flex-row @lg:items-center';
export const alertClass = 'px-4 py-3 text-sm font-medium text-danger-foreground md:px-5';

/**
 * One group of settings. With room, what it is sits on the left and its rows in a panel on the
 * right; on a phone the title heads the panel.
 */
export function SettingsSection({
  titleId,
  title,
  description,
  children,
}: {
  titleId: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={titleId} className="grid gap-2.5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-10">
      <div className="px-1 lg:px-0 lg:pt-4">
        <h2 id={titleId} className="text-[15px] leading-6 font-semibold break-words">
          {title}
        </h2>
        {description && <p className="mt-1 text-sm leading-relaxed text-pretty text-muted-foreground lg:text-[13px]">{description}</p>}
      </div>
      <div className="surface @container flex min-w-0 flex-col divide-y divide-border">{children}</div>
    </section>
  );
}

/** A setting: its name and a line about it, with its control at the end of the row (under it on a phone). */
export function SettingsRow({ title, help, children, className }: { title?: ReactNode; help?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn(rowClass, splitClass, className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title && <p className={rowTitleClass}>{title}</p>}
        {help && <p className={title ? rowHelpClass : bodyClass}>{help}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 @lg:shrink-0">{children}</div>}
    </div>
  );
}

/** A small coloured dot that says on, off or needs attention at a glance; the words next to it say it in full. */
export function StateDot({ tone }: { tone: 'on' | 'off' | 'warn' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-[0.4375rem] size-2 shrink-0 rounded-full',
        tone === 'on' ? 'bg-success ring-4 ring-success-soft' : tone === 'warn' ? 'bg-warning ring-4 ring-warning-soft' : 'bg-border-strong ring-4 ring-muted',
      )}
    />
  );
}
