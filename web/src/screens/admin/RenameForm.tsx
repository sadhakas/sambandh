import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { fieldClass } from './parts';

/** One labelled name box with Save, enabled once the name changed and is not blank. */
export function RenameForm({
  label,
  value,
  online,
  busy,
  onSave,
  onCancel,
  taken,
}: {
  label: string;
  value: string;
  online: boolean;
  busy: boolean;
  onSave: (name: string) => Promise<boolean>;
  onCancel?: () => void;
  /** Why this name cannot be used, if it cannot. */
  taken?: (name: string) => string | null;
}) {
  const [name, setName] = useState(value);
  const problem = taken?.(name) ?? null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await onSave(name);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={label} className={`${fieldClass} min-w-0 flex-1 basis-40`} value={name} onChange={(e) => setName(e.target.value)} required />
        <Button type="submit" size="sm" disabled={!online || busy || !name.trim() || name.trim() === value || problem !== null}>
          Save
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {problem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {problem}
        </p>
      )}
    </form>
  );
}
