import type { ReactNode } from 'react';
import { CircleAlert, Info } from 'lucide-react';
import type { AuthViewState } from './controller';

const TAGLINE = 'Contacts, notes and reminders for your organisation, offline first.';
const TAGLINE_CLASS = 'leading-snug text-balance text-muted-foreground';

/**
 * The page a person sees before they are in: the mark and name over a soft glow, one panel for the
 * task, quiet links under it. Centred with room on a desk; on a phone it starts high so the
 * keyboard never covers the field being typed in.
 */
export function BrandFrame({ children, footer, labelledBy }: { children: ReactNode; footer?: ReactNode; labelledBy?: string }) {
  return (
    <main
      aria-labelledby={labelledBy}
      className="relative isolate flex min-h-dvh flex-col items-center px-4 pt-[max(2.5rem,calc(env(safe-area-inset-top)+9dvh))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-10 sm:pb-6"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] bg-[radial-gradient(60%_55%_at_50%_0%,color-mix(in_oklch,var(--color-primary)_16%,transparent),transparent)] dark:bg-[radial-gradient(60%_55%_at_50%_0%,color-mix(in_oklch,var(--color-primary)_13%,transparent),transparent)]"
      />
      <div className="flex w-full max-w-[26rem] flex-col gap-6 sm:my-auto">
        <div className="flex flex-col items-center gap-3 text-center">
          <img src="/icons/icon.svg" alt="" className="size-12 rounded-[0.875rem] shadow-md ring-1 ring-black/5" />
          <div className="flex flex-col gap-1">
            <p className="text-lg leading-none font-semibold tracking-tight">Sambandh</p>
            <p className={`${TAGLINE_CLASS} text-[13px] sm:hidden`}>{TAGLINE}</p>
          </div>
        </div>
        <div className="surface rise-in flex flex-col gap-5 p-5 sm:p-8">{children}</div>
        {footer && <div className="flex flex-col items-center gap-1 text-sm">{footer}</div>}
      </div>
      <p className={`${TAGLINE_CLASS} mt-10 hidden text-xs sm:block`}>{TAGLINE}</p>
    </main>
  );
}

export const noticeClass = 'flex items-start gap-2.5 rounded-xl bg-info-soft px-3.5 py-3 text-sm leading-relaxed text-info-foreground';
export const errorClass = 'flex items-start gap-2.5 rounded-xl bg-danger-soft px-3.5 py-3 text-sm leading-relaxed font-medium text-danger-foreground';

export function AuthFrame({
  title,
  state,
  children,
  footer,
}: {
  title: string;
  state: Pick<AuthViewState, 'notice' | 'error'>;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <BrandFrame footer={footer}>
      <h1 className="text-[1.375rem] leading-7 font-semibold tracking-tight">{title}</h1>
      {state.notice && (
        <p role="status" data-testid="auth-notice" className={noticeClass}>
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">{state.notice}</span>
        </p>
      )}
      {state.error && (
        <p role="alert" className={errorClass}>
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">{state.error}</span>
        </p>
      )}
      {children}
    </BrandFrame>
  );
}
