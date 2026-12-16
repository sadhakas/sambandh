import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { inputClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ErrorText } from './parts';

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
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={label} className={cn(inputClass, 'w-auto flex-1 basis-40')} value={name} onChange={(e) => setName(e.target.value)} required />
        <Button type="submit" disabled={!online || busy || !name.trim() || name.trim() === value || problem !== null}>
          Save
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {problem && <ErrorText>{problem}</ErrorText>}
    </form>
  );
}
