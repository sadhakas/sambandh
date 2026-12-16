import { useId, type ReactNode } from 'react';
import { CloudOff, Info } from 'lucide-react';
import { Badge as Chip, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { chipClass, fieldClass, selectClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export { chipClass, fieldClass, selectClass };

/** An inline "are you sure" with the consequence spelled out, as on the timeline. */
export function ConfirmBar({
  question,
  detail,
  confirm,
  busy,
  onConfirm,
  onCancel,
  danger,
}: {
  question: string;
  detail?: string;
  confirm: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** The confirm cannot be taken back: its button is drawn as a warning. */
  danger?: boolean;
}) {
  return (
    <div role="group" aria-label={question} className="pop-in mt-2 flex flex-col gap-1 rounded-xl border border-border bg-muted/60 p-3 text-sm">
      <p className="font-semibold">{question}</p>
      {detail && <p className="leading-relaxed text-muted-foreground">{detail}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant={danger ? 'danger' : 'default'} disabled={busy} onClick={onConfirm} autoFocus>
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
    <p role="status" className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2.5 text-sm text-warning-foreground">
      <CloudOff aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Says a screen is for reading only, and who can change it. */
export function ReadOnlyNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-muted px-3 py-2.5 text-sm text-muted-foreground">
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function ErrorText({ children, alert = true }: { children: ReactNode; alert?: boolean }) {
  return (
    <p role={alert ? 'alert' : undefined} className="text-sm text-danger-foreground">
      {children}
    </p>
  );
}

export function Badge({ children, className, tone = 'neutral' }: { children: ReactNode; className?: string; tone?: BadgeTone }) {
  return (
    <Chip tone={tone} className={className}>
      {children}
    </Chip>
  );
}

/** A labelled select of pool roles; `none` adds a "No role" choice. */
export function PoolRoleSelect({
  label,
  value,
  onChange,
  none,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (role: string) => void;
  none?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select aria-label={label} className={cn(selectClass, className)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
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
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium mouse:text-[13px]">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-[13px] leading-snug text-muted-foreground">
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
