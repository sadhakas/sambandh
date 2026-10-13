export type SqlValue = string | number | null | Uint8Array;
export type Params = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;
export type Row = Record<string, SqlValue>;
export type Statement = { sql: string; params?: Params };

export interface LocalDbOps {
  /** Runs one or more statements without bound parameters (DDL, scripts). */
  exec(sql: string): Promise<void>;
  /** Runs a single statement with parameters; returns the number of changed rows. */
  run(sql: string, params?: Params): Promise<{ changes: number }>;
  query<T extends Row = Row>(sql: string, params?: Params): Promise<T[]>;
  /** Runs statements atomically in one round trip (a savepoint, so it nests in a transaction). */
  batch(statements: readonly Statement[]): Promise<void>;
}

export interface LocalDb extends LocalDbOps {
  readonly name: string;
  /**
   * Serialises against every other call on this db. Use only `tx` inside `fn`:
   * calling the outer db from within would wait for the transaction and deadlock.
   */
  transaction<T>(fn: (tx: LocalDbOps) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Opens and destroys per-account databases. Names are account ids. */
export interface LocalDbDriver {
  readonly kind: 'memory' | 'opfs' | 'native';
  open(name: string): Promise<LocalDb>;
  /** Deletes all local data stored under `name`; closes it first if open. */
  destroy(name: string): Promise<void>;
}

export class LocalDbError extends Error {
  readonly code: number | undefined;
  constructor(message: string, code?: number) {
    super(message);
    this.name = 'LocalDbError';
    this.code = code;
  }
}

const NAME = /^[A-Za-z0-9_-]{1,64}$/;

export function assertDbName(name: string): void {
  if (!NAME.test(name)) throw new LocalDbError(`Invalid local db name: ${name}`);
}
