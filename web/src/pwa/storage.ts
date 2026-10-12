/** The parts of `navigator.storage` the app reads (§8.5: the PWA relies on browser storage). */
export interface StorageEnv {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
}

export interface StorageStatus {
  /** True when the browser promised not to clear the data under storage pressure; null when unknown. */
  persisted: boolean | null;
  canAsk: boolean;
  usage: number | null;
  quota: number | null;
}

export const browserStorage = (): StorageEnv => (typeof navigator !== 'undefined' ? navigator.storage ?? {} : {});

export async function storageStatus(env: StorageEnv): Promise<StorageStatus> {
  const [persisted, estimate] = await Promise.all([
    env.persisted ? env.persisted.call(env).catch(() => null) : Promise.resolve(null),
    env.estimate ? env.estimate.call(env).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    persisted,
    canAsk: !!env.persist && persisted !== true,
    usage: estimate?.usage ?? null,
    quota: estimate?.quota ?? null,
  };
}

/** Asks the browser to keep the data; browsers decide by themselves and may say no without asking. */
export async function requestPersistence(env: StorageEnv): Promise<boolean> {
  return env.persist ? env.persist.call(env).catch(() => false) : false;
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
