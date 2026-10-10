import { X } from 'lucide-react';
import type { NoticeKind } from '@/runtime';
import { useNotices, useRuntime } from './context';

const TONES: Record<NoticeKind, string> = {
  error: 'border-red-300 bg-red-50 text-red-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  info: 'border-border bg-background text-foreground',
};

/** Errors and notices from sync and screens; errors and warnings stay until dismissed. */
export function NoticeRegion() {
  const { notices } = useRuntime();
  const list = useNotices();
  return (
    <section
      aria-label="Notices"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-16 z-50 flex flex-col items-center gap-2 px-3 md:bottom-4"
    >
      {list.map((n) => (
        <div
          key={n.id}
          role={n.kind === 'error' ? 'alert' : 'status'}
          data-kind={n.kind}
          className={`pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-md border p-3 text-sm shadow-sm ${TONES[n.kind]}`}
        >
          <p className="flex-1">{n.text}</p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => notices.dismiss(n.id)}
            className="rounded p-0.5 hover:bg-black/5 focus-visible:outline-2"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ))}
    </section>
  );
}
