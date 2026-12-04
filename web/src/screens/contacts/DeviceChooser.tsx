import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Contact } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PickedContact } from '@/bulk';
import { appAddressBook, chosenDeviceContacts, deviceContactLine, searchDeviceContacts, type DeviceContact } from '@/device';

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
      <Button variant={chosen ? 'outline' : 'default'} className="self-start" disabled={disabled || stage.at === 'reading'} onClick={() => void open()}>
        <Contact aria-hidden className="mr-1.5 size-4" />
        {stage.at === 'reading' ? 'Opening your contacts…' : chosen ? 'Choose again' : 'Choose contacts'}
      </Button>
      {stage.at === 'refused' && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          Sambandh may not read the contacts on this phone. Allow contacts for Sambandh in Android’s app settings, or{' '}
          <Link className="underline" to="/contacts/import">
            import a CSV file
          </Link>{' '}
          instead.
        </p>
      )}
      {stage.at === 'failed' && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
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
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <label className="flex flex-col gap-1 text-sm font-medium">
        Search your contacts
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Name, number or email"
          className="h-10 rounded-xl border border-border bg-card px-3 text-base font-normal focus-visible:outline-2 focus-visible:outline-offset-2"
        />
      </label>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">This phone has no contacts.</p>
      ) : found.length === 0 ? (
        <p className="text-sm text-muted-foreground">No contact on this phone matches “{query}”.</p>
      ) : (
        <>
          <ul aria-label="Contacts on this phone" className="divide-y divide-border">
            {shown.map((c) => (
              <li key={c.id}>
                <label className="flex items-center gap-3 py-2 text-sm">
                  <input type="checkbox" className="size-4" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{c.name || 'No name'}</span>
                    {deviceContactLine(c) && <span className="block text-xs text-muted-foreground">{deviceContactLine(c)}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {found.length > shown.length && (
            <p className="text-sm text-muted-foreground">
              Showing the first {SHOWN} of {found.length}. Search to narrow the list.
            </p>
          )}
        </>
      )}
      <div className="flex gap-2">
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
