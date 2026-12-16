import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useMedia } from '@/lib/useMedia';

const NARROW = '(max-width: 39.99rem)';

/**
 * A small panel for a menu or a filter. With room it sits under its anchor, drawn over the page
 * (so a scrolling chip row does not clip it) and follows it as the page scrolls; on a phone it is
 * a sheet from the bottom, in reach of the thumb. Closes on Escape or a tap outside; Escape puts
 * focus back on the anchor.
 */
export function Popover({
  anchor,
  open,
  onClose,
  label,
  children,
  width = 288,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  width?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const sheet = useMedia(NARROW);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || sheet) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(width, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      const below = window.innerHeight - r.bottom - 12;
      setPos({ top: r.bottom + 6, left, width: w, maxHeight: Math.max(200, below) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, sheet, anchor, width]);

  useEffect(() => {
    if (!open) return;
    const back = anchor.current;
    const focusFirst = requestAnimationFrame(() => {
      panel.current?.querySelector<HTMLElement>('input, [role^="menuitem"], button')?.focus({ preventScroll: true });
    });
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        back?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(focusFirst);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchor, sheet]);

  if (!open || (!sheet && !pos)) return null;
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    if (items.length === 0) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1;
    items[next]?.focus();
  };
  if (sheet) {
    return createPortal(
      <>
        <div aria-hidden className="fade-in fixed inset-0 z-50 bg-overlay backdrop-blur-[3px]" />
        <div
          ref={panel}
          role="dialog"
          aria-label={label}
          onKeyDown={onKeyDown}
          className="sheet-in fixed inset-x-0 bottom-0 z-50 flex max-h-[80dvh] flex-col overflow-hidden rounded-t-3xl bg-popover pb-[env(safe-area-inset-bottom)] shadow-modal"
        >
          <div aria-hidden className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-border-strong" />
          <p aria-hidden className="px-4 pt-3 pb-1 text-[17px] font-semibold">
            {label}
          </p>
          {children}
        </div>
      </>,
      document.body,
    );
  }
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      className="menu-in fixed z-50 flex flex-col overflow-hidden rounded-2xl bg-popover shadow-float"
      style={pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight } : undefined}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  );
}
