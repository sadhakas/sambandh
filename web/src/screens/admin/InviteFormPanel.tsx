import { useState, type FormEvent } from 'react';
import { CircleCheck } from 'lucide-react';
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
import { Card } from '@/components/ui/card';
import { Select, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { inviteRefusalText } from '@/runtime';
import { InviteLinkBox } from './InviteLinkBox';
import { footerClass, gutter, SectionHead } from './layout';
import { ErrorText, Field, PoolRoleSelect } from './parts';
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
    <Card aria-labelledby="invite-form-title" className="overflow-hidden">
      <SectionHead title="Invite people" titleId="invite-form-title" />
      <form onSubmit={(e) => void submit(e)} aria-label="Invite people">
        <div className={cn(gutter, 'grid gap-4 pb-4 lg:grid-cols-2 lg:gap-6')}>
          <div className="flex flex-col gap-2">
            <Field label="Emails" hint="One email, or paste several separated by commas, spaces or new lines.">
              {(id, hintId) => (
                <Textarea
                  id={id}
                  aria-describedby={hintId}
                  className="min-h-28 lg:min-h-36"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </Field>
            {parsed.invalid.length > 0 && (
              <ErrorText>
                Not an email: {parsed.invalid.join(', ')}. Fix or remove {parsed.invalid.length === 1 ? 'it' : 'them'} to send.
              </ErrorText>
            )}
          </div>
          <div className="flex flex-col gap-4">
            <Field label="Role">
              {(id) => (
                <Select id={id} value={role} onChange={(e) => setRole(e.target.value as InviteRoleChoice)}>
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {r === 'admin' ? 'admin (manages pools, fields and invites)' : 'member'}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {form.pools.length > 0 && (
              <fieldset className="flex min-w-0 flex-col">
                <legend className="mb-1.5 text-sm font-medium mouse:text-[13px]">Pool roles on joining (optional)</legend>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {form.pools.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 py-1.5 pr-1.5 pl-3">
                      <span className="min-w-0 text-[15px] wrap-anywhere mouse:text-sm">{p.name}</span>
                      <PoolRoleSelect
                        label={`Role in ${p.name}`}
                        none
                        className="shrink-0 border-transparent shadow-none hover:border-border-strong mouse:h-8"
                        value={poolRoles[p.id] ?? ''}
                        onChange={(v) => setPoolRoles((cur) => ({ ...cur, [p.id]: v as PoolRoleChoice | '' }))}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
        </div>
        <div className={footerClass}>
          {parsed.repeated > 0 && <span className="text-sm text-muted-foreground sm:mr-auto">Repeated emails are sent once.</span>}
          <Button type="submit" disabled={!online || busy || count === 0 || parsed.invalid.length > 0}>
            {count > 1 ? `Send ${count} invites` : 'Send invite'}
          </Button>
        </div>
      </form>
      {results && (
        <section aria-label="Invite results" className={cn(gutter, 'flex flex-col gap-3 border-t border-border py-4')}>
          <div className="flex items-start gap-2.5">
            <CircleCheck aria-hidden className={cn('mt-0.5 size-[18px] shrink-0', invited.length > 0 ? 'text-success' : 'text-subtle')} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <p role="status" className="text-[15px] font-semibold mouse:text-sm">
                {invited.length} invited{refused.length > 0 && `, ${refused.length} not invited`}.
              </p>
              {invited.length > 0 && (
                <p className="text-sm leading-relaxed text-muted-foreground mouse:text-[13px]">
                  Each person was emailed their link. It works once, for that email only, and expires in 7 days. You can also copy a link below.
                </p>
              )}
            </div>
          </div>
          <ul className="flex flex-col gap-3">
            {results.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5" aria-label={`Result for ${r.email}`}>
                <span className="text-sm font-medium wrap-anywhere">{r.email}</span>
                {r.token ? <InviteLinkBox email={r.email} token={r.token} /> : <ErrorText alert={false}>{inviteRefusalText(r.error ?? 'server')}</ErrorText>}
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
    </Card>
  );
}
