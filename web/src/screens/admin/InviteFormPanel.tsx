import { useState, type FormEvent } from 'react';
import {
  inviteRoles,
  parseEmailList,
  type InviteForm,
  type InviteResult,
  type InviteRoleChoice,
  type PoolRoleChoice,
  type PoolRoleGrant,
} from '@/admin';
import { Button } from '@/components/ui/button';
import { inviteRefusalText } from '@/runtime';
import { InviteLinkBox } from './InviteLinkBox';
import { Field, PoolRoleSelect, fieldClass, selectClass } from './parts';
import { useAdminAction } from './useAdminAction';

/** Invite by email (one, or a pasted list), with a role and optional pool roles on joining (§1.7). */
export function InviteFormPanel({
  orgId,
  myRole,
  form,
  online,
  onSent,
}: {
  orgId: string;
  myRole: string | null;
  form: InviteForm;
  online: boolean;
  onSent: () => void;
}) {
  const roles = inviteRoles(myRole);
  const [text, setText] = useState('');
  const [role, setRole] = useState<InviteRoleChoice>('member');
  const [poolRoles, setPoolRoles] = useState<Record<string, PoolRoleChoice | ''>>({});
  const [results, setResults] = useState<InviteResult[] | null>(null);
  const { busy, run } = useAdminAction();
  const parsed = parseEmailList(text);
  const count = parsed.emails.length;
  const grants: PoolRoleGrant[] = form.pools.flatMap((p) => {
    const r = poolRoles[p.id];
    return r ? [{ poolId: p.id, role: r }] : [];
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (count === 0 || parsed.invalid.length > 0) return;
    const r = await run('Inviting', (api) => api.invite({ orgId, emails: parsed.emails, role, poolRoles: grants }), undefined, false);
    if (!r) return;
    setResults(r.value);
    // Refused emails stay in the box to fix or retry; invited ones are done.
    setText(r.value.filter((x) => x.error).map((x) => x.email).join('\n'));
    onSent();
  };

  if (roles.length === 0) return null;
  const invited = results?.filter((r) => r.token) ?? [];
  const refused = results?.filter((r) => r.error) ?? [];

  return (
    <section aria-labelledby="invite-form-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <h2 id="invite-form-title" className="text-base font-semibold">
        Invite people
      </h2>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" aria-label="Invite people">
        <Field label="Emails" hint="One email, or paste several separated by commas, spaces or new lines.">
          {(id, hintId) => (
            <textarea
              id={id}
              aria-describedby={hintId}
              className={`${fieldClass} min-h-20`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        {parsed.invalid.length > 0 && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Not an email: {parsed.invalid.join(', ')}. Fix or remove {parsed.invalid.length === 1 ? 'it' : 'them'} to send.
          </p>
        )}
        <Field label="Role">
          {(id) => (
            <select id={id} className={selectClass} value={role} onChange={(e) => setRole(e.target.value as InviteRoleChoice)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r === 'admin' ? 'admin (manages pools, fields and invites)' : 'member'}
                </option>
              ))}
            </select>
          )}
        </Field>
        {form.pools.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Pool roles on joining (optional)</legend>
            {form.pools.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-sm">{p.name}</span>
                <PoolRoleSelect
                  label={`Role in ${p.name}`}
                  none
                  value={poolRoles[p.id] ?? ''}
                  onChange={(v) => setPoolRoles((cur) => ({ ...cur, [p.id]: v as PoolRoleChoice | '' }))}
                />
              </div>
            ))}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!online || busy || count === 0 || parsed.invalid.length > 0}>
            {count > 1 ? `Send ${count} invites` : 'Send invite'}
          </Button>
          {parsed.repeated > 0 && <span className="text-sm text-muted-foreground">Repeated emails are sent once.</span>}
        </div>
      </form>
      {results && (
        <section aria-label="Invite results" className="flex flex-col gap-2 border-t border-border pt-3">
          <p role="status" className="text-sm font-medium">
            {invited.length} invited{refused.length > 0 && `, ${refused.length} not invited`}.
          </p>
          {invited.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Each person was emailed their link. It works once, for that email only, and expires in 7 days. You can also copy a link below.
            </p>
          )}
          <ul className="flex flex-col gap-3">
            {results.map((r) => (
              <li key={r.id} className="flex flex-col gap-1" aria-label={`Result for ${r.email}`}>
                <span className="break-all text-sm font-medium">{r.email}</span>
                {r.token ? (
                  <InviteLinkBox email={r.email} token={r.token} />
                ) : (
                  <span className="text-sm text-red-700 dark:text-red-300">{inviteRefusalText(r.error ?? 'server')}</span>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button size="sm" variant="outline" onClick={() => setResults(null)}>
              Done
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
