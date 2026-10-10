export interface VirtualRange {
  start: number;
  end: number;
}

/**
 * Rows `[start, end)` of a fixed-height list that intersect the viewport, plus `overscan`
 * rows on each side. `offset` is how far the viewport top is past the list top.
 */
export function visibleRange(count: number, rowHeight: number, offset: number, viewport: number, overscan = 8): VirtualRange {
  if (count === 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, offset) / rowHeight);
  const last = Math.ceil((Math.max(0, offset) + Math.max(0, viewport)) / rowHeight);
  const start = Math.min(count, Math.max(0, first - overscan));
  return { start, end: Math.min(count, Math.max(start, last + overscan)) };
}
