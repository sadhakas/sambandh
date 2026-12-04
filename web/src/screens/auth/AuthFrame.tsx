import type { ReactNode } from 'react';
import type { AuthViewState } from './controller';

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
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-6">
      <p className="text-center text-sm font-semibold text-muted-foreground">Sambandh</p>
      <h1 className="text-center text-xl font-semibold">{title}</h1>
      {state.notice && (
        <p role="status" data-testid="auth-notice" className="rounded-md bg-sky-50 dark:bg-sky-950/40 p-3 text-sm text-sky-900 dark:text-sky-200">
          {state.notice}
        </p>
      )}
      {state.error && (
        <p role="alert" className="rounded-md bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-900 dark:text-red-200">
          {state.error}
        </p>
      )}
      {children}
      {footer && <div className="flex flex-col items-center gap-2 text-sm">{footer}</div>}
    </main>
  );
}
