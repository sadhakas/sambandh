export interface VirtualRange {
  start: number;
  end: number;
}

/** Each row's top, plus the list's total height last: `tops[i]` for row i, `tops[count]` for the end. */
export function rowTops(heights: readonly number[]): number[] {
  const tops = new Array<number>(heights.length + 1);
  tops[0] = 0;
  for (let i = 0; i < heights.length; i++) tops[i + 1] = tops[i]! + heights[i]!;
  return tops;
}

/**
 * Rows `[start, end)` that intersect the viewport, plus `overscan` rows on each side, given their
 * `rowTops`. `offset` is how far the viewport top is past the list top.
 */
export function visibleRangeAt(tops: readonly number[], offset: number, viewport: number, overscan = 8): VirtualRange {
  const count = tops.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  // The last row whose top is at or above `y`.
  const rowAt = (y: number) => {
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tops[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const from = Math.max(0, offset);
  const first = rowAt(from);
  const last = rowAt(from + Math.max(0, viewport)) + 1;
  const start = Math.max(0, first - overscan);
  return { start, end: Math.min(count, Math.max(start, last + overscan)) };
}
