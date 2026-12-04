import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Archive, Check, ChevronDown, LogOut, Settings, UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { ThemeSegments } from '@/theme';
import { useApp, useLocalQuery, useRuntime, useScope, useSession } from './context';
import { ScopeLists } from './ScopeLists';
import { countPending } from './SyncIndicator';

const itemClass =
  'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2';

/** The name this account gave itself (§1.13), as sync delivered it; the email until there is one. */
function useMyName(accountId: string): string | null {
  const query = useCallback(
    (db: LocalDb) =>
      db.query<{ full_name: string }>(
        "SELECT full_name FROM org_members WHERE user_id = ? AND trim(coalesce(full_name, '')) <> '' LIMIT 1",
        [accountId],
      ),
    [accountId],
  );
  const { data } = useLocalQuery(query);
  return data?.[0]?.full_name.trim() ?? null;
}

function SignOutConfirm({ onCancel }: { onCancel: () => void }) {
  const runtime = useRuntime();
  const { session } = useSession();
  const { data: pending = 0 } = useLocalQuery(countPending);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-2 p-2 text-sm">
      <p>
        Sign out {session.account.email} on this device? Its data is removed from this device.
        {pending > 0 && (
          <strong className="mt-1 block text-red-800 dark:text-red-200">
            {pending} {pending === 1 ? 'change has' : 'changes have'} not been sent yet and will be lost.
          </strong>
        )}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void runtime.signOut(session.accountId);
          }}
        >
          Sign out
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel} autoFocus>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * The account panel (§1.9, §2.3): who is signed in, the organisation and pool being worked in
 * with the role held there, the archive, settings and theme, other accounts and sign out. A
 * bottom sheet on a phone, a panel under the button on a wider screen.
 */
export function AccountSwitcher() {
  const runtime = useRuntime();
  const { accounts, active } = useApp();
  const { session } = useSession();
  const { org, pool, loaded } = useScope();
  const name = useMyName(session.accountId);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = useCallback((focus: boolean) => {
    setOpen(false);
    setConfirming(false);
    if (focus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-current="true"], button, a')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(true);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!active) return null;
  const who = name ?? active.email;
  const current = org ? (pool?.name ?? (org.pools.length === 0 ? 'No pools' : 'All pools')) : null;
  const role = pool ? pool.label : org?.role;
  const choose = (id: string) => {
    close(false);
    runtime.manager.switchTo(id);
  };
  // Focus stays in the panel while it is open (Tab from the last item comes back to the first).
  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('button, input, a') ?? [])];
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Account: ${who}${current && org ? `. Pool: ${current}, ${org.name}` : ''}`}
        onClick={() => (open ? close(false) : setOpen(true))}
        className="flex h-10 max-w-64 min-w-0 items-center gap-2 rounded-full py-1 pr-2 pl-1 text-left transition-colors hover:bg-muted aria-expanded:bg-muted focus-visible:outline-2"
      >
        <Avatar name={who} className="size-8 text-xs" />
        <span className="hidden min-w-0 flex-col leading-tight sm:flex">
          <span className="truncate text-sm font-medium" data-testid="active-account">
            {who}
          </span>
          {current && org && (
            <span className="truncate text-xs text-muted-foreground" data-testid="current-scope">
              {current} · {org.name}
            </span>
          )}
        </span>
        <ChevronDown aria-hidden className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open &&
        createPortal(
          <>
            <div aria-hidden className="fade-in fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] md:bg-black/5 md:backdrop-blur-none" onPointerDown={() => close(false)} />
            <div
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              onKeyDown={trap}
              className="account-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col overflow-y-auto rounded-t-3xl border-t border-border bg-card p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl md:inset-x-auto md:top-14 md:right-3 md:bottom-auto md:max-h-[calc(100dvh-5rem)] md:w-80 md:rounded-2xl md:border"
            >
              <div aria-hidden className="mx-auto mt-1 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-border md:hidden" />
              <h2 id={titleId} className="sr-only">
                Account
              </h2>
              {confirming ? (
                <SignOutConfirm onCancel={() => setConfirming(false)} />
              ) : (
                <>
                  <div className="flex items-center gap-3 px-3 pt-2 pb-3">
                    <Avatar name={who} className="size-11" />
                    <div className="min-w-0 flex-1">
                      {name && <p className="truncate font-semibold">{name}</p>}
                      <p className="truncate text-sm text-muted-foreground">{active.email}</p>
                    </div>
                    {role && <span className="shrink-0 rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-foreground">{role}</span>}
                  </div>
                  {loaded && org && (
                    <div className="border-t border-border pt-2 pb-1">
                      <ScopeLists onPool={() => close(true)} />
                    </div>
                  )}
                  <div className="my-1 border-t border-border" />
                  {org && (
                    <Link to="/contacts/archive" className={itemClass} onClick={() => close(false)}>
                      <Archive aria-hidden className="size-4" />
                      Archive
                    </Link>
                  )}
                  <Link to="/settings" className={itemClass} onClick={() => close(false)}>
                    <Settings aria-hidden className="size-4" />
                    Settings
                  </Link>
                  <div className="px-2 py-2">
                    <ThemeSegments />
                  </div>
                  <div className="my-1 border-t border-border" />
                  {accounts.length > 1 && (
                    <ul aria-label="Accounts">
                      {accounts.map((a) => (
                        <li key={a.id}>
                          <button
                            type="button"
                            className={itemClass}
                            aria-current={a.id === active.id ? 'true' : undefined}
                            onClick={() => choose(a.id)}
                          >
                            <Check aria-hidden className={`size-4 shrink-0 ${a.id === active.id ? '' : 'invisible'}`} />
                            <span className="truncate">{a.email}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link to="/signin" className={itemClass} onClick={() => close(false)}>
                    <UserPlus aria-hidden className="size-4" />
                    Add account
                  </Link>
                  <button type="button" className={itemClass} onClick={() => setConfirming(true)}>
                    <LogOut aria-hidden className="size-4" />
                    Sign out
                  </button>
                </>
              )}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
