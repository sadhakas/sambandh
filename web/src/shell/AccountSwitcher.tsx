import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Archive, Check, ChevronDown, ChevronsUpDown, LogOut, Settings, UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { LocalDb } from '@/db/local';
import { ThemeSegments } from '@/theme';
import { useApp, useLocalQuery, useRuntime, useScope, useSession } from './context';
import { ScopeLists } from './ScopeLists';
import { countPending } from './SyncIndicator';

const itemClass =
  'flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 mouse:h-8 mouse:gap-2.5 mouse:rounded-lg mouse:px-2 mouse:text-sm';
const itemIcon = 'size-[18px] shrink-0 text-muted-foreground mouse:size-4';
const rule = 'my-1.5 border-t border-border mouse:-mx-1.5';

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
    <div className="flex flex-col gap-3 p-3 text-sm">
      <p className="leading-relaxed">
        Sign out <span className="font-medium">{session.account.email}</span> on this device? Its data is removed from this device.
        {pending > 0 && (
          <strong className="mt-2 block rounded-lg bg-danger-soft px-2.5 py-2 font-medium text-danger-foreground">
            {pending} {pending === 1 ? 'change has' : 'changes have'} not been sent yet and will be lost.
          </strong>
        )}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="danger"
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
export function AccountSwitcher({ variant }: { variant: 'sidebar' | 'header' }) {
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

  const label = `Account: ${who}${current && org ? `. Pool: ${current}, ${org.name}` : ''}`;
  const toggle = () => (open ? close(false) : setOpen(true));

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          ref={button}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          onClick={toggle}
          className="-mx-1 flex h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl px-1.5 text-left transition-colors hover:bg-hover focus-visible:outline-2 aria-expanded:bg-hover"
        >
          {org ? (
            <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-[13px] font-semibold text-primary-foreground shadow-button">
              {org.name.trim().charAt(0).toUpperCase()}
            </span>
          ) : (
            <Avatar name={who} className="size-7 text-[11px]" />
          )}
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-sm font-semibold">{org?.name ?? who}</span>
            {current && (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-testid="current-scope">
                {pool?.color && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: pool.color }} />}
                <span className="truncate">{current}</span>
              </span>
            )}
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-subtle" />
        </button>
      ) : (
        <button
          ref={button}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          onClick={toggle}
          className="flex h-9 max-w-40 min-w-0 cursor-pointer items-center gap-1.5 rounded-full bg-card py-1 pr-2 pl-1 text-left shadow-surface transition active:scale-[0.97] focus-visible:outline-2 motion-reduce:transition-none"
        >
          <Avatar name={who} className="size-7 text-[11px]" />
          {current && (
            <span className="min-w-0 truncate text-[13px] font-medium" data-testid="current-scope">
              {current}
            </span>
          )}
          <ChevronDown aria-hidden className={cn('size-3.5 shrink-0 text-subtle transition-transform', open && 'rotate-180')} />
        </button>
      )}
      {open &&
        createPortal(
          <>
            <div aria-hidden className="fade-in fixed inset-0 z-50 bg-overlay backdrop-blur-[3px] md:bg-transparent md:backdrop-blur-none" onPointerDown={() => close(false)} />
            <div
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              onKeyDown={trap}
              className="account-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col overflow-y-auto overscroll-contain rounded-t-3xl bg-popover p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-modal md:inset-x-auto md:top-14 md:bottom-auto md:left-2 md:max-h-[calc(100dvh-4.5rem)] md:w-80 md:rounded-2xl md:p-1.5 md:shadow-float"
            >
              <div aria-hidden className="mx-auto mt-0.5 mb-1 h-1 w-9 shrink-0 rounded-full bg-border-strong md:hidden" />
              <h2 id={titleId} className="sr-only">
                Account
              </h2>
              {confirming ? (
                <SignOutConfirm onCancel={() => setConfirming(false)} />
              ) : (
                <>
                  <div className="flex items-center gap-3 px-3 pt-2 pb-3 mouse:px-2 mouse:pt-1.5 mouse:pb-2.5">
                    <Avatar name={who} className="size-10 text-sm" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate text-[15px] font-semibold mouse:text-sm" data-testid="active-account">
                        {who}
                      </p>
                      {name && <p className="truncate text-sm text-muted-foreground mouse:text-[13px]">{active.email}</p>}
                    </div>
                    {role && <Badge tone="primary">{role}</Badge>}
                  </div>
                  {loaded && org && (
                    <div className="border-t border-border pt-1.5 mouse:-mx-1.5 mouse:px-1.5">
                      <ScopeLists onPool={() => close(true)} />
                    </div>
                  )}
                  <div className={rule} />
                  {org && (
                    <Link to="/contacts/archive" className={itemClass} onClick={() => close(false)}>
                      <Archive aria-hidden className={itemIcon} />
                      Archive
                    </Link>
                  )}
                  <Link to="/settings" className={itemClass} onClick={() => close(false)}>
                    <Settings aria-hidden className={itemIcon} />
                    Settings
                  </Link>
                  <div className="px-3 py-2 mouse:px-2">
                    <ThemeSegments stretch />
                  </div>
                  <div className={rule} />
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
                            <Avatar name={a.email} className="size-6 text-[10px]" />
                            <span className="min-w-0 flex-1 truncate">{a.email}</span>
                            {a.id === active.id && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link to="/signin" className={itemClass} onClick={() => close(false)}>
                    <UserPlus aria-hidden className={itemIcon} />
                    Add account
                  </Link>
                  <button type="button" className={itemClass} onClick={() => setConfirming(true)}>
                    <LogOut aria-hidden className={itemIcon} />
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
