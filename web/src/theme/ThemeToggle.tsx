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
      className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-2"
    >
      <Icon key={choice} aria-hidden className="pop-in size-[18px]" />
    </button>
  );
}

/** The same choice as a segmented control, for Settings. */
export function ThemeSegments() {
  const choice = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-xl bg-muted p-1">
      {CHOICES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          onClick={() => setTheme(value)}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition focus-visible:outline-2',
            choice === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </button>
      ))}
    </div>
  );
}
