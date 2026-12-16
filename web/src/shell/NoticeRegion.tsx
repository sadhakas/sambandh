import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react';
import type { NoticeKind } from '@/runtime';
import { useNotices, useRuntime } from './context';

const INK: Record<NoticeKind, string> = {
  error: 'text-[oklch(0.72_0.19_25)] dark:text-danger',
  warning: 'text-[oklch(0.82_0.15_80)] dark:text-[oklch(0.6_0.14_70)]',
  info: 'text-[oklch(0.78_0.15_160)] dark:text-success',
};

const ICONS = { error: CircleAlert, warning: TriangleAlert, info: CircleCheck } as const;

/** Toasts for what just happened: info goes away by itself, errors and warnings stay until dismissed. */
export function NoticeRegion() {
  const { notices } = useRuntime();
  const list = useNotices();
  return (
    <section
      aria-label="Notices"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-3 md:bottom-6 md:left-(--sidebar-w)"
    >
      {list.map((n) => {
        const Icon = ICONS[n.kind];
        return (
          <div
            key={n.id}
            role={n.kind === 'error' ? 'alert' : 'status'}
            data-kind={n.kind}
            className="toast pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl bg-inverse py-1.5 pr-1.5 pl-3.5 text-sm text-inverse-foreground shadow-lg md:w-auto md:min-w-72"
          >
            <Icon aria-hidden className={`size-[18px] shrink-0 ${INK[n.kind]}`} />
            <p className="min-w-0 flex-1 py-1.5 leading-snug font-medium">{n.text}</p>
            {n.action && (
              <button
                type="button"
                onClick={() => {
                  n.action?.run();
                  notices.dismiss(n.id);
                }}
                className="h-8 shrink-0 cursor-pointer rounded-lg bg-inverse-foreground/12 px-2.5 text-[13px] font-semibold transition-colors hover:bg-inverse-foreground/20 focus-visible:outline-2 focus-visible:outline-current"
              >
                {n.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => notices.dismiss(n.id)}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-inverse-foreground/60 transition-colors hover:bg-inverse-foreground/12 hover:text-inverse-foreground focus-visible:outline-2 focus-visible:outline-current"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
