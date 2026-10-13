import { normalisePhone } from '@/matching';
import type { DeviceAddressBook } from './book';

/** A name and the numbers it is saved under; nothing else of the phone is kept (§5.2). */
export interface PersonalEntry {
  name: string;
  phones: readonly string[];
}

/**
 * §5.2, Android app only: the phone's own contacts as a read-only personal layer. They stay on
 * the phone — never written to the local database, never queued, never uploaded unless the user
 * imports them (§5.1) — and are used only to name a number the user already knows. They are not
 * part of the unified view (§3.8), which matches org contacts alone.
 *
 * The permission is never asked for here: §5.1 asks for it at import, and until then the layer
 * simply stays empty.
 */
export class DevicePersonalLayer {
  readonly entries: PersonalEntry[] = [];
  /** Numbers in E.164, per default country, because normalising a national number needs one. */
  private readonly byCountry = new Map<string, Map<string, string>>();
  private loading: Promise<boolean> | null = null;

  constructor(private readonly book: DeviceAddressBook | null) {}

  get loaded(): boolean {
    return this.entries.length > 0;
  }

  /** Reads the phone once per session. False when there is nothing to read, for any reason. */
  load(): Promise<boolean> {
    return (this.loading ??= this.read());
  }

  private async read(): Promise<boolean> {
    if (!this.book) return false;
    try {
      if ((await this.book.permission()) !== 'granted') {
        this.loading = null;
        return false;
      }
      for (const c of await this.book.read()) {
        if (c.name && c.phones.length > 0) this.entries.push({ name: c.name, phones: c.phones });
      }
    } catch {
      this.loading = null;
      return false;
    }
    this.byCountry.clear();
    return true;
  }

  /** The name this phone has for `value`, or null. The first contact holding it wins. */
  hint(value: string, country: string | null): string | null {
    const wanted = normalisePhone(value, country);
    if (!wanted) return null;
    return this.index(country).get(wanted) ?? null;
  }

  private index(country: string | null): Map<string, string> {
    const key = country ?? '';
    let index = this.byCountry.get(key);
    if (!index) {
      index = new Map();
      for (const e of this.entries) {
        for (const p of e.phones) {
          const normalised = normalisePhone(p, country);
          if (normalised && !index.has(normalised)) index.set(normalised, e.name);
        }
      }
      this.byCountry.set(key, index);
    }
    return index;
  }
}
