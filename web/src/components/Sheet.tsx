import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A panel over the page: slides up from the bottom on phones, centred from `sm`. Closes on
 * Escape, a tap outside, the close button, or a downward drag of its handle.
 */
export function Sheet({
  title,
  open,
  onClose,
  children,
  className,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ y: number; moved: number } | null>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const onDown = (e: PointerEvent) => {
    drag.current = { y: e.clientY, moved: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !dialog.current) return;
    d.moved = Math.max(0, e.clientY - d.y);
    dialog.current.style.translate = `0 ${d.moved}px`;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (dialog.current) dialog.current.style.translate = '';
    if (d && d.moved > 80) onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      className={cn(
        'sheet fixed m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-3xl border border-border bg-card p-0 text-foreground shadow-2xl sm:m-auto sm:w-[min(30rem,calc(100vw-2rem))] sm:rounded-3xl',
        className,
      )}
    >
      {open && (
        <div className="flex flex-col pb-[env(safe-area-inset-bottom)]">
          <div
            className="flex cursor-grab touch-none justify-center pt-2 pb-1 sm:hidden"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            <span aria-hidden className="h-1.5 w-10 rounded-full bg-border" />
          </div>
          <div className="flex items-center gap-2 px-4 pt-1 pb-2 sm:pt-4">
            <h2 id={`${id}-title`} className="flex-1 text-lg font-semibold tracking-tight">
              {title}
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="inline-flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground transition hover:text-foreground active:scale-95 focus-visible:outline-2"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <div className="px-4 pb-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}
