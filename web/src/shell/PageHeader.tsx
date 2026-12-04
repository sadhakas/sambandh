import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const Slot = createContext<HTMLElement | null>(null);

/** Where `PageHeader` draws: the left of the app header (set by the layout). */
export const HeaderSlot = Slot.Provider;

/**
 * A screen's title (and Back, when the screen sits under another) in the app header, so the page
 * itself starts with its content. `back` is where Back goes when there is no history to go back to.
 */
export function PageHeader({ title, titleId, back, children }: { title?: ReactNode; titleId?: string; back?: string; children?: ReactNode }) {
  const slot = useContext(Slot);
  const navigate = useNavigate();
  const location = useLocation();
  if (!slot) return null;
  return createPortal(
    <>
      {back && (
        <button
          type="button"
          aria-label="Back"
          onClick={() => (location.key !== 'default' ? navigate(-1) : navigate(back))}
          className="-ml-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full transition hover:bg-muted active:scale-95 focus-visible:outline-2 motion-reduce:transition-none"
        >
          <ArrowLeft aria-hidden className="size-5" />
        </button>
      )}
      {title && (
        <h1 id={titleId} className="min-w-0 truncate text-lg font-semibold tracking-tight">
          {title}
        </h1>
      )}
      {children}
    </>,
    slot,
  );
}
