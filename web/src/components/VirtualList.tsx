import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { rowTops, visibleRangeAt, type VirtualRange } from './virtual';

interface Props<T> {
  items: readonly T[];
  /** One height for every row, or each row's own (worked out from the item, not measured). */
  rowHeight: number | ((item: T) => number);
  label: string;
  getKey: (item: T) => string;
  renderRow: (item: T, index: number) => ReactNode;
}

/**
 * A list that renders only the rows near the viewport (the page itself scrolls), so 10,000
 * rows cost the same as a screenful. Rows carry their position for assistive technology. Heights
 * are known up front, so nothing is measured while scrolling.
 */
export function VirtualList<T>({ items, rowHeight, label, getKey, renderRow }: Props<T>) {
  const ref = useRef<HTMLUListElement>(null);
  const count = items.length;
  const tops = useMemo(
    () => rowTops(items.map((item) => (typeof rowHeight === 'number' ? rowHeight : rowHeight(item)))),
    [items, rowHeight],
  );
  const [range, setRange] = useState<VirtualRange>(() =>
    visibleRangeAt(tops, 0, typeof window === 'undefined' ? 800 : window.innerHeight),
  );

  useLayoutEffect(() => {
    const update = () => {
      const top = ref.current?.getBoundingClientRect().top ?? 0;
      const next = visibleRangeAt(tops, -top, window.innerHeight);
      setRange((r) => (r.start === next.start && r.end === next.end ? r : next));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [tops]);

  // A focused row scrolled out of the window would unmount and drop focus, so it stays
  // rendered while focused. Arrow keys, Home and End move between rows.
  const [focused, setFocused] = useState<number | null>(null);
  const moveTo = useRef<number | null>(null);
  useEffect(() => {
    if (moveTo.current === null) return;
    const row = ref.current?.querySelector<HTMLElement>(`[data-index="${moveTo.current}"]`);
    moveTo.current = null;
    row?.scrollIntoView?.({ block: 'nearest' });
    row?.querySelector<HTMLElement>('a, button, [tabindex]')?.focus();
  });

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (focused === null) return;
    const target =
      e.key === 'ArrowDown' ? focused + 1 : e.key === 'ArrowUp' ? focused - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
    if (target === null || target < 0 || target >= count) return;
    e.preventDefault();
    moveTo.current = target;
    setFocused(target);
  };

  // The range is measured after a render, so it may still describe a longer list.
  const end = Math.min(range.end, count);
  const indexes: number[] = [];
  if (focused !== null && focused < range.start && focused < count) indexes.push(focused);
  for (let i = range.start; i < end; i++) indexes.push(i);
  if (focused !== null && focused >= end && focused < count) indexes.push(focused);

  const rows = indexes.map((i) => {
    const item = items[i]!;
    return (
      <li
        key={getKey(item)}
        data-index={i}
        aria-setsize={count}
        aria-posinset={i + 1}
        className="absolute inset-x-0"
        style={{ top: tops[i], height: tops[i + 1]! - tops[i]! }}
        onFocus={() => setFocused(i)}
        onBlur={() => setFocused((f) => (f === i ? null : f))}
      >
        {renderRow(item, i)}
      </li>
    );
  });
  return (
    <ul ref={ref} aria-label={label} className="relative" onKeyDown={onKeyDown} style={{ height: tops[count] }}>
      {rows}
    </ul>
  );
}
