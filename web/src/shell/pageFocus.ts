import { useEffect, useRef, useState, type RefObject } from 'react';

const APP = 'Sambandh';
const body = () => document.body;

/** The browser title for a page headed `heading` (WCAG 2.4.2). */
export function pageTitle(heading: string | null | undefined): string {
  const text = heading?.replace(/\s+/g, ' ').trim();
  if (!text || text === APP) return APP;
  return text.includes(APP) ? text : `${text} · ${APP}`;
}

/** Keeps `document.title` on the first visible level-one heading, whatever screen shows it. */
export function useDocumentTitle(root: () => HTMLElement = body): void {
  useEffect(() => {
    const el = root();
    const update = () => {
      const title = pageTitle(el.querySelector('h1')?.textContent);
      if (document.title !== title) document.title = title;
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [root]);
}

/** Focus was lost to the change: the element that had it (e.g. a link on the old page) is gone. */
export function focusLost(active: Element | null): boolean {
  return !active || active === document.body || active === document.documentElement;
}

/** Frames to keep watching after a route change: the old page can linger while the new one loads. */
const SETTLE_FRAMES = 60;

/**
 * After a route change, puts focus that was lost back on the new page's heading, so keyboard and
 * screen reader users start on the new content; focus that is still somewhere (the tab bar, a
 * field the screen focused, a dialog) stays. Returns the page name to announce in a live region.
 */
export function useRouteFocus(main: RefObject<HTMLElement | null>, pathname: string): string {
  const shown = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const el = main.current;
    const before = shown.current;
    shown.current = pathname;
    if (!el || before === null || before === pathname) return;
    let frames = 0;
    let frame = 0;
    const watch = () => {
      const heading = el.querySelector<HTMLElement>('h1');
      const last = frames + 1 >= SETTLE_FRAMES;
      if (focusLost(document.activeElement) && (heading || last)) {
        const target = heading ?? el;
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        target.focus();
      }
      if (last) {
        setAnnouncement(pageTitle(heading?.textContent));
        return;
      }
      frames++;
      frame = requestAnimationFrame(watch);
    };
    frame = requestAnimationFrame(watch);
    return () => cancelAnimationFrame(frame);
  }, [main, pathname]);
  return announcement;
}
