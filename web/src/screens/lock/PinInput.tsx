import { Input } from '@/components/ui/input';
import { PIN_MAX } from '@/applock';
import { Field } from '../admin/parts';
import { PIN_HINT } from './messages';

/** A masked digits-only PIN field with the numeric keypad on phones. */
export function PinInput({
  label,
  value,
  onChange,
  hint,
  autoFocus,
  disabled,
  autoComplete = 'off',
}: {
  label: string;
  value: string;
  onChange: (pin: string) => void;
  hint?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  autoComplete?: string;
}) {
  return (
    <Field label={label} hint={hint ? PIN_HINT : undefined}>
      {(id, hintId) => (
        <Input
          id={id}
          aria-describedby={hintId}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={autoComplete}
          maxLength={PIN_MAX}
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        />
      )}
    </Field>
  );
}
