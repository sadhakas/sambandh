/// <reference lib="webworker" />
import type { SAHPoolUtil } from '@sqlite.org/sqlite-wasm';
import { Engine, loadSqlite } from './engine';
import type { Response } from './engine';
import type { WorkerCommand, WorkerMessage, WorkerReply } from './protocol';
import { LocalDbError } from './types';

declare const self: DedicatedWorkerGlobalScope;

const FILE = '/local.sqlite3';

let pool: SAHPoolUtil | undefined;
let engine: Engine | undefined;

/** One VFS (own OPFS directory) per account, so a purge removes exactly that account's files. */
async function installPool(name: string): Promise<SAHPoolUtil> {
  const sqlite = await loadSqlite();
  pool ??= await sqlite.installOpfsSAHPoolVfs({ name: `sambandh-${name}`, directory: `.sambandh-${name}` });
  return pool;
}

async function handle(cmd: WorkerCommand): Promise<Response> {
  switch (cmd.type) {
    case 'open': {
      const p = await installPool(cmd.name);
      engine = new Engine(new p.OpfsSAHPoolDb(FILE));
      return;
    }
    case 'request':
      if (!engine) throw new LocalDbError('Local db is not open');
      return engine.handle(cmd.req);
    case 'close':
      engine?.close();
      engine = undefined;
      pool?.pauseVfs();
      return;
    case 'destroy': {
      engine?.close();
      engine = undefined;
      const p = await installPool(cmd.name);
      await p.removeVfs();
      return;
    }
  }
}

self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const { id, ...cmd } = event.data;
  let reply: WorkerReply;
  try {
    reply = { id, ok: true, value: await handle(cmd) };
  } catch (e) {
    const code = e instanceof LocalDbError ? e.code : undefined;
    reply = { id, ok: false, message: e instanceof Error ? e.message : String(e), code };
  }
  self.postMessage(reply);
};
