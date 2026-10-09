/** Synchronous string store (localStorage shape) for sessions and the account list. */
export interface KvStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

export function memoryKv(): KvStore {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    keys: () => [...map.keys()],
  };
}

export function browserKv(storage: Storage = globalThis.localStorage): KvStore {
  return {
    getItem: (k) => storage.getItem(k),
    setItem: (k, v) => storage.setItem(k, v),
    removeItem: (k) => storage.removeItem(k),
    keys: () => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null),
  };
}

/** A view of `store` under `prefix`; `clear` removes only this prefix. */
export function prefixedKv(store: KvStore, prefix: string): KvStore & { clear(): void } {
  const keys = () => store.keys().filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  return {
    getItem: (k) => store.getItem(prefix + k),
    setItem: (k, v) => store.setItem(prefix + k, v),
    removeItem: (k) => store.removeItem(prefix + k),
    keys,
    clear: () => keys().forEach((k) => store.removeItem(prefix + k)),
  };
}
