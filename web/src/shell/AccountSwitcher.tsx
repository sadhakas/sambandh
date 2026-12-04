import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, LogOut, Settings, UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { ThemeSegments } from '@/theme';
import { useApp, useLocalQuery, useRuntime, useSession } from './context';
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

/** The signed-in accounts on this device, switching, adding one and signing out (§1.9). */
export function AccountSwitcher() {
  const runtime = useRuntime();
  const { accounts, active } = useApp();
  const { session } = useSession();
  const name = useMyName(session.accountId);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (focus: boolean) => {
      setOpen(false);
      setConfirming(false);
      if (focus) button.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(true);
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  if (!active) return null;
  const choose = (id: string) => {
    setOpen(false);
    runtime.manager.switchTo(id);
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account: ${name ?? active.email}`}
        onClick={() => (setOpen((o) => !o), setConfirming(false))}
        className="flex h-9 max-w-52 items-center gap-2 rounded-full py-1 pr-2 pl-1 text-sm transition-colors hover:bg-muted aria-expanded:bg-muted focus-visible:outline-2"
      >
        <Avatar name={name ?? active.email} className="size-7 text-[11px]" />
        <span className="hidden truncate font-medium sm:inline" data-testid="active-account">
          {name ?? active.email}
        </span>
        <ChevronDown aria-hidden className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          id={panelId}
          className="menu-in absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-border bg-card p-1.5 shadow-xl"
        >
          {confirming ? (
            <SignOutConfirm onCancel={() => setConfirming(false)} />
          ) : (
            <>
              <div className="flex items-center gap-3 px-3 pt-2 pb-3">
                <Avatar name={name ?? active.email} className="size-10" />
                <div className="min-w-0">
                  {name && <p className="truncate font-semibold">{name}</p>}
                  <p className="truncate text-sm text-muted-foreground">{active.email}</p>
                </div>
              </div>
              <div className="px-2 pb-2">
                <ThemeSegments />
              </div>
              <div className="my-1 border-t border-border" />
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
              <div className="my-1 border-t border-border" />
              <Link to="/settings" className={itemClass} onClick={() => setOpen(false)}>
                <Settings aria-hidden className="size-4" />
                Settings
              </Link>
              <Link to="/signin" className={itemClass} onClick={() => setOpen(false)}>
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
      )}
    </div>
  );
}
