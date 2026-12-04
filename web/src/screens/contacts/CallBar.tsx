import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Check, NotebookPen, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DayChips } from '@/components/DayChips';
import { Sheet } from '@/components/Sheet';
import { CALL_OUTCOMES, loadContactDetail } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { createReminder, editTimelineEntry, type CallOutcome } from '@/mutations';
import type { PendingCall } from '@/runtime';
import { useLocalQuery, useRuntime, useSession } from '@/shell';
import { useAction } from '../useAction';
import { useFlushDeferredOnLeave } from '../usePendingKeys';

const fieldClass =
  'w-full rounded-xl border border-border bg-card shadow-xs px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';

/** No dialer took over the screen (a desktop without a calling app): offer the outcome after this anyway. */
const NO_DIALER_MS = 3000;
/** The bar goes away by itself; the attempt is already on the timeline. */
const BAR_MS = 30_000;
const DONE_MS = 1_800;

function OutcomeBar({ call }: { call: PendingCall }) {
  const { session } = useSession();
  const id = useId();
  const query = useCallback((db: LocalDb) => loadContactDetail(db, call.contactId), [call.contactId]);
  const { data: contact } = useLocalQuery(query);
  const { busy, run } = useAction();
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [noting, setNoting] = useState(false);
  const [body, setBody] = useState('');
  const [dueDate, setDueDate] = useState('');

  // Left alone, the bar closes; while a note is being written it stays.
  useEffect(() => {
    if (noting) return;
    const timer = setTimeout(() => session.endCall(), outcome ? DONE_MS : BAR_MS);
    return () => clearTimeout(timer);
  }, [noting, outcome, session]);

  const name = contact?.fullName ?? call.phone;
  const via = call.channel === 'whatsapp' ? 'WhatsApp call' : 'Call';

  const choose = (o: CallOutcome) => {
    setOutcome(o);
    void run('edit_timeline_entry', (ctx) => editTimelineEntry(ctx, call.entryId, { outcome: o }));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      'edit_timeline_entry',
      async (ctx) => {
        if (body.trim()) await editTimelineEntry(ctx, call.entryId, { body: body.trim(), ...(outcome && { outcome }) });
        if (dueDate) {
          await createReminder(ctx, { contactId: call.contactId, title: `Follow up with ${name}`, dueDate });
        }
      },
      dueDate ? 'Note saved with a follow-up reminder' : 'Note saved',
    );
    if (ok) session.endCall();
  };

  if (contact === null) return null;
  return (
    <>
      <section
        aria-label="Call logged"
        className="toast fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex w-[calc(100%-1.5rem)] max-w-md flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-xl md:bottom-4"
      >
        <div className="flex items-center gap-2">
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-emerald-600 text-white">
            <Check aria-hidden className="size-3.5" />
          </span>
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="font-medium">{via} logged</span>
            <span className="text-muted-foreground"> · {name}</span>
          </p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => session.endCall()}
            className="inline-flex size-8 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
        <div role="group" aria-label="Outcome" className="flex flex-wrap gap-1.5">
          {CALL_OUTCOMES.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={outcome === o.value}
              onClick={() => choose(o.value)}
              className={cn(
                'h-9 rounded-full border px-3 text-sm transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none',
                outcome === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-muted',
              )}
            >
              {o.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setNoting(true)}
            className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <NotebookPen aria-hidden className="size-4" />
            Add note
          </button>
        </div>
      </section>
      <Sheet title={`Note on the call with ${name}`} open={noting} onClose={() => setNoting(false)}>
        <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3">
          <label htmlFor={`${id}-note`} className="sr-only">
            Note
          </label>
          <textarea
            id={`${id}-note`}
            rows={3}
            autoFocus
            className={fieldClass}
            placeholder="What was said"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Follow up</span>
            <DayChips label="Follow-up date" value={dueDate} onChange={setDueDate} />
            <label htmlFor={`${id}-date`} className="sr-only">
              Follow-up date
            </label>
            <input
              id={`${id}-date`}
              type="date"
              className={cn(fieldClass, 'h-10 w-auto self-start py-1')}
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <Button type="submit" loading={busy} disabled={!body.trim() && !dueDate}>
            Save
          </Button>
        </form>
      </Sheet>
    </>
  );
}

/**
 * §6.3: a call is on the timeline the moment it is started. On return to the app this bar offers
 * an outcome and a note; ignoring it leaves the bare attempt. The pending call is stored per
 * account, so the bar also appears when the app was killed during the call. The foreground signal
 * comes from the runtime: the document in the PWA, the document and the Android activity's state
 * in the app, where the dialer opening over it is a resume, not a visibility change (§0.2).
 */
export function CallBar() {
  const { session, state } = useSession();
  const foreground = useRuntime().foreground ?? document;
  const call = state.pendingCall;
  const waiting = call?.waiting ?? false;
  useFlushDeferredOnLeave();

  useEffect(() => {
    if (!waiting) return;
    let left = foreground.visibilityState === 'hidden';
    const back = () => {
      if (left) session.callReturned();
    };
    const onVisibility = () => {
      if (foreground.visibilityState === 'hidden') left = true;
      else back();
    };
    const onBlur = () => {
      left = true;
    };
    const timer = setTimeout(() => {
      if (!left) session.callReturned();
    }, NO_DIALER_MS);
    foreground.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', back);
    return () => {
      clearTimeout(timer);
      foreground.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', back);
    };
  }, [waiting, session, foreground]);

  if (!call || call.waiting || state.status !== 'ready') return null;
  return <OutcomeBar key={call.entryId} call={call} />;
}
