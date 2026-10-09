import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';

describe('scaffold', () => {
  it('merges tailwind classes', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
  });
});
