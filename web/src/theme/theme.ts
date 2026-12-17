/** Light, dark or the device's choice; kept per device, not per account. */
export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_KEY = 'sambandh.theme';
const CHANGE = 'sambandh:theme';
const dark = () => window.matchMedia('(prefers-color-scheme: dark)');

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolvedTheme(choice: ThemeChoice): 'light' | 'dark' {
  return choice === 'system' ? (dark().matches ? 'dark' : 'light') : choice;
}

/** Puts the choice on `<html>` and the browser chrome colour to match. */
export function applyTheme(choice: ThemeChoice): void {
  const mode = resolvedTheme(choice);
  const root = document.documentElement;
  root.classList.toggle('dark', mode === 'dark');
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0c0f1c' : '#f5f6f9');
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Kept for this visit only.
  }
  const swap = () => applyTheme(choice);
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (doc.startViewTransition && !still) doc.startViewTransition(swap);
  else swap();
  window.dispatchEvent(new Event(CHANGE));
}

/** Follows the device's setting while the choice is "system", and choices made in other tabs. */
export function watchTheme(onChange: () => void): () => void {
  const media = dark();
  const follow = () => {
    applyTheme(readTheme());
    onChange();
  };
  const onStorage = (e: StorageEvent) => e.key === THEME_KEY && follow();
  media.addEventListener('change', follow);
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE, onChange);
  return () => {
    media.removeEventListener('change', follow);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE, onChange);
  };
}
