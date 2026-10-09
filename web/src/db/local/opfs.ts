import type { Response } from './engine';
import type { WorkerCommand, WorkerReply } from './protocol';
import { serialize } from './serialized';
import { assertDbName, LocalDbError, type LocalDb, type LocalDbDriver } from './types';

class WorkerClient {
  private readonly worker = new Worker(new URL('./opfs.worker.ts', import.meta.url), { type: 'module' });
  private readonly pending = new Map<number, { resolve: (v: Response) => void; reject: (e: Error) => void }>();
  private next = 0;

  constructor() {
    this.worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      const p = this.pending.get(reply.id);
      if (!p) return;
      this.pending.delete(reply.id);
      if (reply.ok) p.resolve(reply.value);
      else p.reject(new LocalDbError(reply.message, reply.code));
    };
    this.worker.onerror = (event) => this.failAll(new LocalDbError(event.message || 'Local db worker failed'));
  }

  send(cmd: WorkerCommand): Promise<Response> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...cmd });
    });
  }

  terminate(): void {
    this.worker.terminate();
    this.failAll(new LocalDbError('Local db worker terminated'));
  }

  private failAll(error: Error): void {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }
}

/**
 * Browser driver: one dedicated worker per open account, SQLite stored in OPFS through the
 * SyncAccessHandle pool VFS (no cross-origin isolation headers needed).
 */
export function opfsDriver(): LocalDbDriver {
  const handles = new Map<string, LocalDb>();

  return {
    kind: 'opfs',
    async open(name) {
      assertDbName(name);
      if (handles.has(name)) throw new LocalDbError(`Local db ${name} is already open`);
      const client = new WorkerClient();
      try {
        await client.send({ type: 'open', name });
      } catch (e) {
        client.terminate();
        throw e;
      }
      const db = serialize(
        name,
        {
          request: (req) => client.send({ type: 'request', req }),
          close: async () => {
            await client.send({ type: 'close' });
            client.terminate();
          },
        },
        () => handles.delete(name),
      );
      handles.set(name, db);
      return db;
    },
    async destroy(name) {
      assertDbName(name);
      await handles.get(name)?.close();
      const client = new WorkerClient();
      try {
        await client.send({ type: 'destroy', name });
      } finally {
        client.terminate();
      }
    },
  };
}
