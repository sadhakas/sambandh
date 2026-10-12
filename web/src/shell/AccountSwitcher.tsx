import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, LogOut, Settings, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useApp, useLocalQuery, useRuntime, useSession } from './context';
import { countPending } from './SyncIndicator';

const itemClass =
  'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2';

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
          <strong className="mt-1 block text-red-800">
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
        aria-label={`Account: ${active.email}`}
        onClick={() => (setOpen((o) => !o), setConfirming(false))}
        className="flex h-9 max-w-48 items-center gap-1 rounded-md px-2 text-xs text-neutral-600 hover:bg-muted focus-visible:outline-2"
      >
        <span className="truncate" data-testid="active-account">
          {active.email}
        </span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0" />
      </button>
      {open && (
        <div
          id={panelId}
          className="absolute right-0 z-50 mt-1 w-72 max-w-[calc(100vw-1.5rem)] rounded-md border border-border bg-background p-1 shadow-md"
        >
          {confirming ? (
            <SignOutConfirm onCancel={() => setConfirming(false)} />
          ) : (
            <>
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
