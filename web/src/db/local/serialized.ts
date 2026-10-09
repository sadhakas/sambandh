import type { Request, Response } from './engine';
import { LocalDbError, type LocalDb, type LocalDbOps, type Params, type Row, type Statement } from './types';

export interface Connection {
  request(req: Request): Promise<Response>;
  close(): Promise<void>;
}

class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

function ops(send: (req: Request) => Promise<Response>): LocalDbOps {
  return {
    exec: async (sql: string) => {
      await send({ op: 'exec', sql });
    },
    run: async (sql: string, params?: Params) => (await send({ op: 'run', sql, params })) as { changes: number },
    query: async <T extends Row = Row>(sql: string, params?: Params) =>
      (await send({ op: 'query', sql, params })) as T[],
    batch: async (statements: readonly Statement[]) => {
      await send({ op: 'batch', statements });
    },
  };
}

/** Turns a raw connection into a LocalDb: one call at a time, transactions hold the lock. */
export function serialize(name: string, conn: Connection, onClose: () => void): LocalDb {
  const mutex = new Mutex();
  let closed = false;

  const guarded = (req: Request) =>
    mutex.run(() => {
      if (closed) throw new LocalDbError(`Local db ${name} is closed`);
      return conn.request(req);
    });

  return {
    name,
    ...ops(guarded),
    transaction: <T>(fn: (tx: LocalDbOps) => Promise<T>) =>
      mutex.run(async () => {
        if (closed) throw new LocalDbError(`Local db ${name} is closed`);
        let active = true;
        const tx = ops((req) => {
          if (!active) return Promise.reject(new LocalDbError('Transaction already finished'));
          return conn.request(req);
        });
        await conn.request({ op: 'exec', sql: 'BEGIN IMMEDIATE' });
        try {
          const result = await fn(tx);
          await conn.request({ op: 'exec', sql: 'COMMIT' });
          return result;
        } catch (e) {
          await conn.request({ op: 'exec', sql: 'ROLLBACK' }).catch(() => undefined);
          throw e;
        } finally {
          active = false;
        }
      }),
    close: () =>
      mutex.run(async () => {
        if (closed) return;
        closed = true;
        await conn.close();
        onClose();
      }),
  };
}
