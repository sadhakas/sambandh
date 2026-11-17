import { dayFromToday, QUICK_DAYS } from '@/lib/dates';
import { cn } from '@/lib/utils';

/** One-tap due dates; the date box next to them stays for anything else. */
export function DayChips({ value, onChange, label }: { value: string; onChange: (date: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {QUICK_DAYS.map((q) => {
        const date = dayFromToday(q.days);
        const on = value === date;
        return (
          <button
            key={q.days}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? '' : date)}
            className={cn(
              'h-9 rounded-full border px-3 text-sm transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none',
              on ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-muted',
            )}
          >
            {q.label}
          </button>
        );
      })}
    </div>
  );
}
