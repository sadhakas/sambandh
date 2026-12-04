import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react';
import type { NoticeKind } from '@/runtime';
import { useNotices, useRuntime } from './context';

const TONES: Record<NoticeKind, string> = {
  error: 'bg-red-700 text-white',
  warning: 'bg-amber-600 text-white',
  info: 'bg-foreground text-background',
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
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-3 md:bottom-4"
    >
      {list.map((n) => {
        const Icon = ICONS[n.kind];
        return (
          <div
            key={n.id}
            role={n.kind === 'error' ? 'alert' : 'status'}
            data-kind={n.kind}
            className={`toast pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-xl py-2 pr-2 pl-3.5 text-sm shadow-lg ${TONES[n.kind]}`}
          >
            <Icon aria-hidden className="size-4 shrink-0 opacity-90" />
            <p className="flex-1 py-1">{n.text}</p>
            {n.action && (
              <button
                type="button"
                onClick={() => {
                  n.action?.run();
                  notices.dismiss(n.id);
                }}
                className="rounded-lg px-2.5 py-1.5 font-semibold underline-offset-2 hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-current"
              >
                {n.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => notices.dismiss(n.id)}
              className="rounded-lg p-1.5 hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-current"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
