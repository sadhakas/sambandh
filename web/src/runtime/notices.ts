export type NoticeKind = 'error' | 'warning' | 'info';

export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
  /** One button on the notice, e.g. Undo; tapping it also dismisses the notice. */
  action?: NoticeAction;
}

export interface NoticeInput {
  kind: NoticeKind;
  text: string;
  /** Dismissed by itself after this long; errors and warnings stay until dismissed by default. */
  ttlMs?: number;
  action?: NoticeAction;
}

const INFO_TTL_MS = 4_000;

/** App-wide notices (errors, rejected and discarded edits, info), newest last. */
export class Notices {
  private list: readonly Notice[] = [];
  private next = 1;
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  get current(): readonly Notice[] {
    return this.list;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  push(input: NoticeInput): number {
    const existing = this.list.find((n) => n.kind === input.kind && n.text === input.text);
    if (existing) return existing.id;
    const id = this.next++;
    this.set([...this.list, { id, kind: input.kind, text: input.text, ...(input.action && { action: input.action }) }]);
    const ttl = input.ttlMs ?? (input.kind === 'info' ? INFO_TTL_MS : undefined);
    if (ttl !== undefined) this.timers.set(id, setTimeout(() => this.dismiss(id), ttl));
    return id;
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    if (this.list.some((n) => n.id === id)) this.set(this.list.filter((n) => n.id !== id));
  }

  clear(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.set([]);
  }

  private set(list: readonly Notice[]): void {
    this.list = list;
    for (const l of this.listeners) l();
  }
}
