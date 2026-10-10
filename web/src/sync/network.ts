/** Whether the device has a network at all; reachability of the server is learnt from sync calls. */
export interface NetworkMonitor {
  online(): boolean;
  subscribe(listener: (online: boolean) => void): () => void;
}

/** `navigator.onLine` with the window's online and offline events. */
export function browserNetwork(target: Window = window): NetworkMonitor {
  return {
    online: () => target.navigator.onLine,
    subscribe(listener) {
      const on = () => listener(true);
      const off = () => listener(false);
      target.addEventListener('online', on);
      target.addEventListener('offline', off);
      return () => {
        target.removeEventListener('online', on);
        target.removeEventListener('offline', off);
      };
    },
  };
}

/** For environments without network events (tests, Node): always online. */
export const alwaysOnline: NetworkMonitor = { online: () => true, subscribe: () => () => undefined };
