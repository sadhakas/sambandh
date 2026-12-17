import type { ReactNode } from 'react';
import { CircleAlert, Info } from 'lucide-react';
import { Lattice, Mark } from '@/components/Mark';
import type { AuthViewState } from './controller';

const TAGLINE = 'Contacts, notes and reminders for your organisation, offline first.';

/**
 * The page a person sees before they are in. The indigo cloth carries the name: a band across the
 * top of a phone (short, so the keyboard never covers the field being typed in), the left half of
 * a desk. The task itself sits on the plain page beside it, with nothing around it.
 */
export function BrandFrame({ children, footer, labelledBy }: { children: ReactNode; footer?: ReactNode; labelledBy?: string }) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="cloth relative isolate flex shrink-0 flex-col overflow-hidden px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-5 sm:px-8 lg:w-[44%] lg:max-w-2xl lg:justify-between lg:p-12">
        <Lattice
          at={[5, 2]}
          className="pointer-events-none absolute inset-0 -z-10 fill-none stroke-white/[0.09] [mask-image:linear-gradient(to_right,transparent,black_55%)] lg:hidden"
        />
        <Lattice
          at={[5, 7]}
          className="pointer-events-none absolute inset-0 -z-10 fill-none stroke-white/[0.09] [mask-image:linear-gradient(to_bottom,transparent_8%,black_45%,black_70%,transparent)] max-lg:hidden"
        />
        <div className="flex items-center gap-2.5">
          <Mark className="h-6 w-auto lg:h-7" />
          <p className="wide text-lg leading-none font-semibold lg:text-xl">Sambandh</p>
        </div>
        <p className="mt-6 max-w-[22rem] text-[15px] leading-snug text-balance text-muted-foreground lg:mt-0 lg:max-w-[30rem] lg:text-[2.125rem] lg:leading-[1.14] lg:font-medium lg:text-foreground lg:[font-stretch:112%]">
          {TAGLINE}
        </p>
      </div>
      <main
        aria-labelledby={labelledBy}
        className="flex flex-1 flex-col px-5 pt-7 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 lg:justify-center lg:px-16 lg:pt-6"
      >
        <div className="mx-auto flex w-full max-w-[24rem] flex-col gap-6 lg:mx-0">
          <div className="flex flex-col gap-5">{children}</div>
          {footer && <div className="-mx-2 flex flex-col items-start gap-0.5 text-sm">{footer}</div>}
        </div>
      </main>
    </div>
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
      <h1 className="text-[1.625rem] leading-8 font-semibold lg:text-[2rem] lg:leading-10">{title}</h1>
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
