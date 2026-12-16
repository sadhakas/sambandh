import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Archive, Bell, Building2, CornerDownLeft, FileUp, Layers, Mail, Moon, Search, Settings, Sun, UserPlus, Users, type LucideIcon } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Kbd } from '@/components/ui/kbd';
import { EMPTY_FILTER, listContacts } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { formatPhone } from '@/phone';
import { setTheme } from '@/theme';
import { useLocalQuery, useScope, useSession } from './context';

const EVENT = 'sambandh:palette';
const CONTACTS_SHOWN = 7;

/** Opens the palette from anywhere (the side bar's search button). */
export const openPalette = () => window.dispatchEvent(new Event(EVENT));
export const MOD_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl ';

interface Command {
  id: string;
  label: string;
  hint?: string;
  icon?: LucideIcon;
  avatar?: string;
  group: 'Contacts' | 'Go to' | 'Actions';
  run: () => void;
}

function Body({ onClose }: { onClose: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  const { session } = useSession();
  const { org } = useScope();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const term = text.trim();
  const orgId = org?.id ?? null;
  const userId = session.accountId;

  const query = useCallback(
    async (db: LocalDb) =>
      orgId && term ? (await listContacts(db, { orgId, poolId: null, userId }, { ...EMPTY_FILTER, text: term })).slice(0, CONTACTS_SHOWN) : [],
    [orgId, term, userId],
  );
  const { data: contacts = [] } = useLocalQuery(query);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => navigate(to);
    const dark = document.documentElement.classList.contains('dark');
    const fixed: Command[] = [
      { id: 'contacts', label: 'Contacts', icon: Users, group: 'Go to', run: go('/contacts') },
      { id: 'reminders', label: 'Reminders', icon: Bell, group: 'Go to', run: go('/reminders') },
      { id: 'levels', label: 'Levels', icon: Layers, group: 'Go to', run: go('/levels') },
      { id: 'org', label: 'Organisation', icon: Building2, group: 'Go to', run: go('/org') },
      { id: 'archive', label: 'Archive', icon: Archive, group: 'Go to', run: go('/contacts/archive') },
      { id: 'settings', label: 'Settings', icon: Settings, group: 'Go to', run: go('/settings') },
      { id: 'new', label: 'Add contact', icon: UserPlus, group: 'Actions', run: go('/contacts/new') },
      { id: 'import', label: 'Import contacts', icon: FileUp, group: 'Actions', run: go('/contacts/import') },
      { id: 'invite', label: 'Invite people', icon: Mail, group: 'Actions', run: go('/org/invites') },
      {
        id: 'theme',
        label: dark ? 'Switch to light theme' : 'Switch to dark theme',
        icon: dark ? Sun : Moon,
        group: 'Actions',
        run: () => setTheme(dark ? 'light' : 'dark'),
      },
    ];
    const wanted = term.toLowerCase();
    const found: Command[] = contacts.map((c) => ({
      id: c.id,
      label: c.full_name,
      hint: c.about || (c.phone ? formatPhone(c.phone_normalised ?? c.phone, null) : undefined),
      avatar: c.full_name,
      group: 'Contacts',
      run: go(`/contacts/${c.id}`),
    }));
    return [...found, ...fixed.filter((c) => !wanted || c.label.toLowerCase().includes(wanted))];
  }, [contacts, navigate, term]);

  const active = Math.min(at, Math.max(0, commands.length - 1));
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = commands.length;
      if (n > 0) setAt((active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(commands[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <>
      <div aria-hidden className="fade-in fixed inset-0 z-[70] bg-overlay backdrop-blur-[3px]" onPointerDown={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onKeyDown={onKeyDown}
        className="pop-in fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[70] mx-auto flex max-h-[min(32rem,calc(100dvh-1.5rem))] max-w-xl flex-col overflow-hidden rounded-2xl bg-popover shadow-modal md:top-[14vh]"
      >
        <div className="flex items-center gap-2.5 border-b border-border px-4">
          <Search aria-hidden className="size-[18px] shrink-0 text-subtle" />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={commands[active] ? `${id}-${commands[active].id}` : undefined}
            aria-label="Jump to a contact or a page"
            placeholder="Find a contact or jump to…"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setAt(0);
            }}
            className="h-13 min-w-0 flex-1 bg-transparent text-base outline-none focus-visible:shadow-none! mouse:h-12 mouse:text-[15px]"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          {commands.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing matches “{term}”.</li>}
          {commands.map((c, i) => {
            const Icon = c.icon;
            return (
              <li key={c.id} role="presentation">
                {c.group !== commands[i - 1]?.group && (
                  <p aria-hidden className="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
                    {c.group}
                  </p>
                )}
                <button
                  type="button"
                  id={`${id}-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  tabIndex={-1}
                  onPointerMove={() => setAt(i)}
                  onClick={() => run(c)}
                  className={cn(
                    'flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[15px] mouse:h-9 mouse:rounded-lg mouse:text-sm',
                    i === active && 'bg-hover',
                  )}
                >
                  {c.avatar ? (
                    <Avatar name={c.avatar} className="size-6 text-[10px]" />
                  ) : (
                    Icon && <Icon aria-hidden className="mx-1 size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 shrink truncate font-medium">{c.label}</span>
                  {c.hint && <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.hint}</span>}
                  {i === active && <CornerDownLeft aria-hidden className="ml-auto hidden size-3.5 shrink-0 text-subtle mouse:block" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

/** Search and jump from anywhere: ⌘K (Ctrl K), or the side bar's search button. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener(EVENT, show);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(EVENT, show);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  const close = useCallback(() => setOpen(false), []);
  return open ? createPortal(<Body onClose={close} />, document.body) : null;
}
