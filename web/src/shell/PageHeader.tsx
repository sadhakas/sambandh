import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const Slot = createContext<HTMLElement | null>(null);
const Actions = createContext<HTMLElement | null>(null);

/** Where `PageHeader` draws: the left of the app header (set by the layout). */
export const HeaderSlot = Slot.Provider;
/** Where `PageActions` draws: the right of the app header. */
export const ActionsSlot = Actions.Provider;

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
          className="-ml-1.5 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition hover:bg-hover hover:text-foreground active:scale-95 focus-visible:outline-2 motion-reduce:transition-none mouse:size-8 mouse:rounded-lg"
        >
          <ArrowLeft aria-hidden className="size-5 mouse:size-[18px]" />
        </button>
      )}
      {title && (
        <h1 id={titleId} className="min-w-0 truncate text-[17px] leading-6 font-semibold md:text-lg">
          {title}
        </h1>
      )}
      {children}
    </>,
    slot,
  );
}

/** A screen's own buttons, at the right of the app header: the one place to look for "what can I do here". */
export function PageActions({ children }: { children: ReactNode }) {
  const slot = useContext(Actions);
  return slot ? createPortal(children, slot) : null;
}
