import { describe, it } from 'vitest';
import { localDbContract } from '@/db/local/contract';
import { memoryDriver } from '@/db/local/memory';

describe('LocalDb contract (in-memory)', () => {
  const driver = memoryDriver();
  for (const c of localDbContract) it(c.name, () => c.run(driver, 'mem-'));
});
