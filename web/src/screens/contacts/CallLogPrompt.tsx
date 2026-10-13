import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { CALL_OUTCOMES, loadContactDetail } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { logCall, type CallOutcome } from '@/mutations';
import { actionErrorText, type PendingCall } from '@/runtime';
import { useLocalQuery, useRuntime, useSession } from '@/shell';

const fieldClass =
  'w-full rounded-md border border-border bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';

/** No dialer took over the screen (a desktop without a calling app): ask after this anyway. */
const NO_DIALER_MS = 3000;

function CallLogDialog({ call }: { call: PendingCall }) {
  const { session } = useSession();
  const { notices } = useRuntime();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const query = useCallback((db: LocalDb) => loadContactDetail(db, call.contactId), [call.contactId]);
  const { data: contact } = useLocalQuery(query);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [body, setBody] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [title, setTitle] = useState('');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  const name = contact?.fullName ?? '';
  const canShare = contact?.canEdit ?? false;
  const followUpTitle = title.trim() || `Follow up with ${name}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ctx = session.mutationContext();
    if (!ctx || !outcome) return;
    setBusy(true);
    try {
      await logCall(ctx, call.contactId, {
        outcome,
        body,
        occurredAt: new Date(call.startedAt),
        ...(dueDate && {
          followUp: {
            title: followUpTitle,
            dueDate,
            dueTime: dueTime || null,
            visibility: shared && canShare ? 'shared' : 'private',
          },
        }),
      });
      session.endCall();
      notices.push({ kind: 'info', text: dueDate ? 'Call logged with a follow-up reminder.' : 'Call logged.' });
    } catch (err) {
      notices.push({ kind: 'error', text: actionErrorText('log_call', err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border bg-background p-0 backdrop:bg-black/40"
      // The prompt stays until the user logs the call or says not to (§6.3).
      onCancel={(e) => e.preventDefault()}
      onClose={() => {
        const d = dialog.current;
        if (d && !d.open) d.showModal();
      }}
    >
      {contact === null ? (
        <div className="flex flex-col gap-3 p-4">
          <h2 id={`${id}-title`} className="text-lg font-semibold">
            Log this call?
          </h2>
          <p className="text-sm">This contact is no longer on this device, so the call to {call.phone} cannot be logged.</p>
          <div>
            <Button onClick={() => session.endCall()}>Close</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-4">
          <h2 id={`${id}-title`} className="text-lg font-semibold">
            Log this call?
          </h2>
          <p className="text-sm text-neutral-600">
            {name ? `${name} · ` : ''}
            {call.phone}
          </p>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Outcome</legend>
            <div className="flex flex-wrap gap-2">
              {CALL_OUTCOMES.map((o) => (
                <label
                  key={o.value}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-muted has-[:focus-visible]:outline-2"
                >
                  <input
                    type="radio"
                    name={`${id}-outcome`}
                    value={o.value}
                    checked={outcome === o.value}
                    onChange={() => setOutcome(o.value)}
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-note`} className="text-sm font-medium">
              Note
            </label>
            <textarea id={`${id}-note`} rows={3} className={fieldClass} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Follow-up (optional)</legend>
            <div className="flex flex-wrap gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor={`${id}-date`} className="text-xs text-neutral-600">
                  Follow-up date
                </label>
                <input
                  id={`${id}-date`}
                  type="date"
                  className={`${fieldClass} h-10 py-1`}
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              {dueDate && (
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-time`} className="text-xs text-neutral-600">
                    Time (optional)
                  </label>
                  <input
                    id={`${id}-time`}
                    type="time"
                    className={`${fieldClass} h-10 py-1`}
                    value={dueTime}
                    onChange={(e) => setDueTime(e.target.value)}
                  />
                </div>
              )}
            </div>
            {dueDate && (
              <>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-reminder`} className="text-xs text-neutral-600">
                    Reminder
                  </label>
                  <input
                    id={`${id}-reminder`}
                    className={`${fieldClass} h-10 py-1`}
                    placeholder={followUpTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                {canShare && (
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                    Shared with everyone who can see this contact
                  </label>
                )}
              </>
            )}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !outcome || contact === undefined}>
              Save call
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => session.endCall()}>
              Don't log
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/**
 * §6.3: after Call, on return to the app, asks "Log this call?". The pending call is stored per
 * account, so the prompt also appears when the app was killed during the call. Every role gets it.
 * The foreground signal comes from the runtime: the document in the PWA, the document and the
 * Android activity's state in the app, where the dialer opening over it is a resume, not a
 * visibility change (§0.2).
 */
export function CallLogPrompt() {
  const { session, state } = useSession();
  const foreground = useRuntime().foreground ?? document;
  const call = state.pendingCall;
  const waiting = call?.waiting ?? false;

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
  return <CallLogDialog key={call.startedAt} call={call} />;
}
