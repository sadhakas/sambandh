import type { Account } from '@/auth';
import { InviteError, isRefusal, type InviteApi, type InviteDetails, type InviteRefusal } from '@/invites';
import { inviteErrorText } from './messages';

/** Why an invite can no longer be answered from this account. */
export type ClosedReason = Exclude<InviteRefusal, 'wrong_email'>;

export type InviteView =
  | { kind: 'loading' }
  /** No account on this device: sign in first, then come back. */
  | { kind: 'signed_out' }
  /** Pending and addressed to the active account: Accept or Decline. */
  | { kind: 'open'; account: Account; invite: InviteDetails }
  /** For another email: switch to or add the matching account; never accept here (§1.8). */
  | { kind: 'wrong_email'; account: Account; invitedEmail: string; match: Account | null }
  | { kind: 'closed'; reason: ClosedReason; invite: InviteDetails | null }
  | { kind: 'accepted'; account: Account; invite: InviteDetails }
  | { kind: 'declined'; invite: InviteDetails }
  /** The invite could not be read (offline or server); retry. */
  | { kind: 'failed'; code: 'offline' | 'server' };

export interface InviteViewState {
  view: InviteView;
  busy: boolean;
  /** Accept or decline failed for a passing reason; the invite stays open. */
  error: string | null;
}

/** The app's side of the invite screen: accounts on this device and their sessions. */
export interface InvitePort {
  accounts(): readonly Account[];
  active(): Account | null;
  /** Called after any change to the account list or the active account. */
  subscribe(listener: () => void): () => void;
  api(accountId: string): InviteApi;
  switchTo(accountId: string): void;
  /** The account joined the org: show it and sync it. */
  joined(accountId: string, orgId: string): void;
}

const failure = (e: unknown) => (e instanceof InviteError ? e.code : 'server');

/**
 * The invite accept screen's state, outside React (§1.8). Reads the invite with the active
 * account's session and only that session answers it; the token is used only on Accept or Decline.
 */
export class InviteController {
  private current: InviteViewState = { view: { kind: 'loading' }, busy: false, error: null };
  private readonly listeners = new Set<() => void>();
  /** The account the shown view was read with. */
  private readFor: string | null | undefined;
  private seq = 0;

  constructor(
    private readonly port: InvitePort,
    private readonly token: string | null,
  ) {}

  get state(): InviteViewState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads the invite now and again whenever the active account changes; returns a stop function. */
  start(): () => void {
    const unsubscribe = this.port.subscribe(() => {
      const done = this.current.view.kind === 'accepted' || this.current.view.kind === 'declined';
      if (!done && this.port.active()?.id !== this.readFor) void this.load();
    });
    void this.load();
    return () => {
      unsubscribe();
      this.seq++;
    };
  }

  async load(): Promise<void> {
    const seq = ++this.seq;
    const account = this.port.active();
    this.readFor = account?.id ?? null;
    if (!this.token) return this.set({ view: { kind: 'closed', reason: 'not_found', invite: null }, busy: false, error: null });
    if (!account) return this.set({ view: { kind: 'signed_out' }, busy: false, error: null });
    this.set({ view: { kind: 'loading' }, busy: false, error: null });
    let view: InviteView;
    try {
      const found = await this.port.api(account.id).lookup(this.token);
      if (found.state === 'not_found') view = { kind: 'closed', reason: 'not_found', invite: null };
      else if (found.state === 'wrong_email') {
        const match = this.port.accounts().find((a) => a.email === found.invitedEmail.toLowerCase()) ?? null;
        view = { kind: 'wrong_email', account, invitedEmail: found.invitedEmail, match };
      } else {
        const { state, ...invite } = found;
        view = state === 'pending' ? { kind: 'open', account, invite } : { kind: 'closed', reason: state, invite };
      }
    } catch (e) {
      const code = failure(e);
      view = isRefusal(code) ? { kind: 'closed', reason: code === 'wrong_email' ? 'not_found' : code, invite: null } : { kind: 'failed', code };
    }
    if (seq === this.seq) this.set({ view });
  }

  accept(): Promise<void> {
    return this.answer(async (api, view) => {
      const orgId = await api.accept(this.token ?? '');
      this.port.joined(view.account.id, orgId);
      return { kind: 'accepted', account: view.account, invite: view.invite };
    });
  }

  decline(): Promise<void> {
    return this.answer(async (api, view) => {
      await api.decline(this.token ?? '');
      return { kind: 'declined', invite: view.invite };
    });
  }

  switchTo(accountId: string): void {
    this.port.switchTo(accountId);
  }

  private async answer(run: (api: InviteApi, view: Extract<InviteView, { kind: 'open' }>) => Promise<InviteView>): Promise<void> {
    const view = this.current.view;
    if (view.kind !== 'open' || this.current.busy) return;
    // The account may have changed since the invite was read; read it again with the active one.
    if (this.port.active()?.id !== view.account.id) return this.load();
    const seq = this.seq;
    this.set({ busy: true, error: null });
    try {
      const next = await run(this.port.api(view.account.id), view);
      this.set({ view: next, busy: false });
    } catch (e) {
      const code = failure(e);
      if (seq !== this.seq) return this.set({ busy: false });
      if (code === 'wrong_email') return this.load();
      if (isRefusal(code)) return this.set({ view: { kind: 'closed', reason: code, invite: view.invite }, busy: false });
      this.set({ busy: false, error: inviteErrorText(code) });
    }
  }

  private set(patch: Partial<InviteViewState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }
}
