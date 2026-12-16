import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { readTheme, setTheme, watchTheme, type ThemeChoice } from './theme';

const CHOICES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Device', icon: Monitor },
];

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(watchTheme, readTheme, () => 'system');
}

/** One tap in the header: light, then dark, then the device's setting. */
export function ThemeToggle() {
  const choice = useTheme();
  const at = Math.max(0, CHOICES.findIndex((c) => c.value === choice));
  const now = CHOICES[at]!;
  const next = CHOICES[(at + 1) % CHOICES.length]!;
  const Icon = now.icon;
  return (
    <button
      type="button"
      onClick={() => setTheme(next.value)}
      aria-label={`Theme: ${now.label}. Switch to ${next.label.toLowerCase()}`}
      title={`Theme: ${now.label}`}
      className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:size-8"
    >
      <Icon key={choice} aria-hidden className="pop-in size-4" />
    </button>
  );
}

/** The same choice as a segmented control, for Settings. */
export function ThemeSegments({ stretch = false }: { stretch?: boolean }) {
  const choice = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className={cn('rounded-xl bg-muted p-0.5', stretch ? 'flex' : 'inline-flex')}>
      {CHOICES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          onClick={() => setTheme(value)}
          className={cn(
            'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3 text-sm font-medium transition focus-visible:outline-2 mouse:h-7 mouse:text-[13px]',
            stretch && 'flex-1',
            choice === value ? 'bg-card text-foreground shadow-sm dark:bg-border-strong/60' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </button>
      ))}
    </div>
  );
}
