import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Contact, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PickedContact } from '@/bulk';
import { appAddressBook, chosenDeviceContacts, deviceContactLine, searchDeviceContacts, type DeviceContact } from '@/device';

const alertClass = 'text-sm leading-relaxed font-medium text-danger-foreground';
const inlineLink = 'font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2';

/** Rows drawn at once; the search narrows a long address book rather than scrolling it all. */
const SHOWN = 200;

type Stage = { at: 'start' } | { at: 'reading' } | { at: 'choosing'; list: DeviceContact[] } | { at: 'refused' } | { at: 'failed'; message: string };

/**
 * §5.1 in the Android app: the phone's own contacts, multi-selected in the app. `READ_CONTACTS`
 * is asked for here and nowhere else, when the user starts an import and after the upload
 * notice has been read.
 */
export function DeviceChooser({ chosen, disabled, onChosen }: { chosen: boolean; disabled: boolean; onChosen: (picked: PickedContact[]) => void }) {
  const [stage, setStage] = useState<Stage>({ at: 'start' });

  const open = async () => {
    const book = appAddressBook();
    if (!book) return setStage({ at: 'failed', message: 'This phone’s contacts are not available.' });
    setStage({ at: 'reading' });
    try {
      if ((await book.request()) !== 'granted') return setStage({ at: 'refused' });
      setStage({ at: 'choosing', list: await book.read() });
    } catch (e) {
      setStage({ at: 'failed', message: e instanceof Error ? e.message : String(e) });
    }
  };

  if (stage.at === 'choosing')
    return (
      <ChooseList
        list={stage.list}
        onCancel={() => setStage({ at: 'start' })}
        onDone={(picked) => {
          onChosen(picked);
          setStage({ at: 'start' });
        }}
      />
    );

  return (
    <div className="flex flex-col gap-2">
      <Button
        variant={chosen ? 'outline' : 'default'}
        className="self-start max-sm:w-full"
        loading={stage.at === 'reading'}
        disabled={disabled || stage.at === 'reading'}
        onClick={() => void open()}
      >
        {stage.at !== 'reading' && <Contact aria-hidden className="size-4" />}
        {stage.at === 'reading' ? 'Opening your contacts…' : chosen ? 'Choose again' : 'Choose contacts'}
      </Button>
      {stage.at === 'refused' && (
        <p role="alert" className={alertClass}>
          Sambandh may not read the contacts on this phone. Allow contacts for Sambandh in Android’s app settings, or{' '}
          <Link className={inlineLink} to="/contacts/import">
            import a CSV file
          </Link>{' '}
          instead.
        </p>
      )}
      {stage.at === 'failed' && (
        <p role="alert" className={alertClass}>
          {stage.message}
        </p>
      )}
    </div>
  );
}

function ChooseList({ list, onCancel, onDone }: { list: DeviceContact[]; onCancel: () => void; onDone: (picked: PickedContact[]) => void }) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const found = useMemo(() => searchDeviceContacts(list, query), [list, query]);
  const shown = found.slice(0, SHOWN);

  const toggle = (id: string) =>
    setChosen((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-border">
      <label className="flex flex-col gap-1.5 border-b border-border bg-muted/40 px-3.5 py-3 text-sm font-medium">
        Search your contacts
        <span className="relative font-normal">
          <Search aria-hidden className="pointer-events-none absolute top-3.5 left-3 size-4 text-subtle mouse:top-2.5" />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, number or email" className="pl-9 mouse:pl-9" />
        </span>
      </label>
      {list.length === 0 ? (
        <p className="px-3.5 py-8 text-center text-sm text-muted-foreground">This phone has no contacts.</p>
      ) : found.length === 0 ? (
        <p className="px-3.5 py-8 text-center text-sm text-muted-foreground">No contact on this phone matches “{query}”.</p>
      ) : (
        <>
          <ul aria-label="Contacts on this phone" className="max-h-[55dvh] divide-y divide-border overflow-y-auto overscroll-contain">
            {shown.map((c) => (
              <li key={c.id}>
                <label className="flex min-h-14 cursor-pointer items-center gap-3 px-3.5 py-2 transition-colors hover:bg-hover has-checked:bg-accent/50">
                  <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium mouse:text-sm">{c.name || 'No name'}</span>
                    {deviceContactLine(c) && <span className="block truncate text-sm text-muted-foreground tabular-nums mouse:text-[13px]">{deviceContactLine(c)}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {found.length > shown.length && (
            <p className="border-t border-border px-3.5 py-2.5 text-sm text-muted-foreground">
              Showing the first {SHOWN} of {found.length}. Search to narrow the list.
            </p>
          )}
        </>
      )}
      <div className="flex gap-2 border-t border-border bg-muted/40 px-3.5 py-3 max-sm:*:flex-1">
        <Button disabled={chosen.size === 0} onClick={() => onDone(chosenDeviceContacts(list, chosen))}>
          {chosen.size === 1 ? 'Use 1 contact' : `Use ${chosen.size} contacts`}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
