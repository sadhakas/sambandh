// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { focusLost, pageTitle } from '@/shell/pageFocus';

describe('page titles (WCAG 2.4.2)', () => {
  it('names the page by its heading and the app', () => {
    expect(pageTitle('Reminders')).toBe('Reminders · Sambandh');
    expect(pageTitle('  Asha\n  Rao ')).toBe('Asha Rao · Sambandh');
    expect(pageTitle('Sambandh is locked')).toBe('Sambandh is locked');
    expect(pageTitle('Sambandh')).toBe('Sambandh');
    expect(pageTitle('')).toBe('Sambandh');
    expect(pageTitle(null)).toBe('Sambandh');
    expect(pageTitle(undefined)).toBe('Sambandh');
  });
});

describe('focus after a route change', () => {
  it('is put back only when it fell to the body; the tab bar, a field or a dialog keep it', () => {
    document.body.innerHTML = `
      <nav><a id="nav" href="/reminders">Reminders</a></nav>
      <main><h1>Contacts</h1><input id="search" /></main>
      <div role="dialog"><button id="dialog">OK</button></div>`;
    const get = (id: string) => document.getElementById(id);
    expect(focusLost(null)).toBe(true);
    expect(focusLost(document.body)).toBe(true);
    expect(focusLost(document.documentElement)).toBe(true);
    expect(focusLost(get('nav'))).toBe(false);
    expect(focusLost(get('search'))).toBe(false);
    expect(focusLost(get('dialog'))).toBe(false);
  });
});
