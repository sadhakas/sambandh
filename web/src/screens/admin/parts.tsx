import { useId, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const fieldClass =
  'w-full rounded-xl border border-border bg-card shadow-xs px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';
export const selectClass = 'h-9 min-w-0 max-w-full rounded-xl border border-border bg-card shadow-xs px-2 text-sm focus-visible:outline-2';

/** A checkbox drawn as a chip: the box stays for keyboards and screen readers, hidden from sight. */
export const chipClass =
  'inline-flex min-h-9 cursor-pointer select-none items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm transition-colors hover:bg-muted has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:cursor-default has-disabled:opacity-60';

/** An inline "are you sure" with the consequence spelled out, as on the timeline. */
export function ConfirmBar({
  question,
  detail,
  confirm,
  busy,
  onConfirm,
  onCancel,
}: {
  question: string;
  detail?: string;
  confirm: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label={question} className="mt-2 flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm">
      <p className="font-medium">{question}</p>
      {detail && <p className="text-muted-foreground">{detail}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={onConfirm} autoFocus>
          {confirm}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function OfflineNote({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
      {children}
    </p>
  );
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs', className)}>{children}</span>;
}

/** A labelled select of pool roles; `none` adds a "No role" choice. */
export function PoolRoleSelect({
  label,
  value,
  onChange,
  none,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (role: string) => void;
  none?: boolean;
  disabled?: boolean;
}) {
  return (
    <select aria-label={label} className={selectClass} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {none && <option value="">No role</option>}
      <option value="viewer">viewer</option>
      <option value="editor">editor</option>
      <option value="admin">admin</option>
    </select>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
