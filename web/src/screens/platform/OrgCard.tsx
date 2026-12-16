import { useState, type FormEvent } from 'react';
import { Building2, UserPlus } from 'lucide-react';
import { parseEmailList } from '@/admin';
import { canPromote, creatorInviteActions, type CreatorInvite, type PlatformAdmin, type PlatformOrg } from '@/platform';
import { Button } from '@/components/ui/button';
import { inputClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { InviteLinkBox } from '../admin/InviteLinkBox';
import { gutter, InviteStatusBadge, RoleBadge, rowClass, rowText, rowTitle, Who } from '../admin/layout';
import { ConfirmBar, ErrorText, Field, shortDate } from '../admin/parts';
import { usePlatformAction } from './usePlatformAction';

const subhead = cn(gutter, 'border-y border-border bg-muted/40 py-2 text-xs font-medium text-muted-foreground');

/** One org in the console: its owners and admins (promote), creator invites (resend, revoke) and a creator invite form. */
export function OrgCard({ org, online, onChanged }: { org: PlatformOrg; online: boolean; onChanged: () => void }) {
  const titleId = `org-${org.id}`;
  // The latest link per invite, shown on its row while it is pending; a resend replaces it.
  const [links, setLinks] = useState<Record<string, string>>({});
  const setLink = (inviteId: string, token: string) => setLinks((l) => ({ ...l, [inviteId]: token }));
  return (
    <li aria-labelledby={titleId} className="surface flex flex-col overflow-hidden">
      <div className={cn(gutter, 'flex items-center gap-3 py-4')}>
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground ring-1 ring-border ring-inset">
          <Building2 className="size-5" />
        </span>
        <div className="min-w-0">
          <h3 id={titleId} className="text-base leading-6 font-semibold wrap-anywhere">
            {org.name}
          </h3>
          {org.createdAt && <p className="text-[13px] text-muted-foreground tabular-nums mouse:text-xs">Created {shortDate(org.createdAt)}</p>}
        </div>
      </div>
      <div className="flex flex-col">
        <h4 className={subhead}>Owners and admins</h4>
        {org.admins.length === 0 ? (
          <p className={cn(gutter, rowText, 'py-3')}>No one yet. The creator becomes owner on accepting the invite.</p>
        ) : (
          <ul aria-label={`Owners and admins of ${org.name}`} className="divide-y divide-border">
            {org.admins.map((a) => (
              <AdminRow key={a.userId} org={org} admin={a} online={online} onChanged={onChanged} />
            ))}
          </ul>
        )}
      </div>
      {org.creatorInvites.length > 0 && (
        <div className="flex flex-col">
          <h4 className={subhead}>Creator invites</h4>
          <ul aria-label={`Creator invites of ${org.name}`} className="divide-y divide-border">
            {org.creatorInvites.map((i) => (
              <CreatorInviteRow
                key={i.id}
                invite={i}
                link={links[i.id] ?? null}
                onLink={(token) => setLink(i.id, token)}
                online={online}
                onChanged={onChanged}
              />
            ))}
          </ul>
        </div>
      )}
      <CreatorInviteForm
        org={org}
        online={online}
        onSent={(inviteId, token) => {
          setLink(inviteId, token);
          onChanged();
        }}
      />
    </li>
  );
}

function AdminRow({ org, admin, online, onChanged }: { org: PlatformOrg; admin: PlatformAdmin; online: boolean; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = usePlatformAction();
  const promote = async () => {
    const r = await run('Making the owner', (api) => api.promoteOwner(org.id, admin.userId), `${admin.email} is now an owner of ${org.name}.`);
    setConfirming(false);
    if (r) onChanged();
  };
  return (
    <li className={cn(rowClass, 'grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_5.5rem_8rem]')} aria-label={admin.email}>
      <Who who={admin.email || 'Unknown email'} />
      <span className="flex">
        <RoleBadge role={admin.role} />
      </span>
      {canPromote(admin) && !confirming && (
        <div className="col-span-full pl-12 sm:col-span-1 sm:col-start-3 sm:justify-self-end sm:pl-0">
          <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => setConfirming(true)}>
            Make owner
          </Button>
        </div>
      )}
      {confirming && (
        <div className="col-span-full sm:pl-12">
          <ConfirmBar
            question={`Make ${admin.email} an owner of ${org.name}?`}
            detail="Owners can manage everything in the organisation, including other owners."
            confirm="Make owner"
            busy={busy || !online}
            onConfirm={() => void promote()}
            onCancel={() => setConfirming(false)}
          />
        </div>
      )}
    </li>
  );
}

function CreatorInviteRow({
  invite,
  link,
  onLink,
  online,
  onChanged,
}: {
  invite: CreatorInvite;
  link: string | null;
  onLink: (token: string) => void;
  online: boolean;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = usePlatformAction();
  const actions = creatorInviteActions(invite);

  const resend = async () => {
    const r = await run('Resending the invite', (api) => api.resendInvite(invite.id), `New link for ${invite.email}. The old link no longer works.`);
    if (r) {
      onLink(r.value);
      onChanged();
    }
  };
  const revoke = async () => {
    const r = await run('Revoking the invite', (api) => api.revokeInvite(invite.id), `The invite for ${invite.email} was revoked.`);
    if (r) {
      setConfirming(false);
      onChanged();
    }
  };

  return (
    <li className={cn(gutter, 'flex flex-col gap-2 py-3')} aria-label={`Creator invite for ${invite.email}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={rowTitle}>{invite.email}</span>
            <InviteStatusBadge status={invite.status} />
          </div>
          <p className="text-[13px] text-muted-foreground tabular-nums mouse:text-xs">
            {invite.createdAt && `Invited ${shortDate(invite.createdAt)}`}
            {invite.status === 'pending' && invite.expiresAt && ` · expires ${shortDate(invite.expiresAt)}`}
          </p>
        </div>
        {!confirming && (actions.resend || actions.revoke) && (
          <div className="flex flex-wrap gap-2">
            {actions.resend && (
              <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => void resend()} aria-label={`Resend invite to ${invite.email}`}>
                Resend
              </Button>
            )}
            {actions.revoke && (
              <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => setConfirming(true)} aria-label={`Revoke invite to ${invite.email}`}>
                Revoke
              </Button>
            )}
          </div>
        )}
      </div>
      {link && invite.status === 'pending' && <InviteLinkBox email={invite.email} token={link} />}
      {confirming && (
        <ConfirmBar
          question={`Revoke the invite for ${invite.email}?`}
          detail="The link stops working. You can invite this email again later."
          confirm="Revoke"
          danger
          busy={busy}
          onConfirm={() => void revoke()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </li>
  );
}

function CreatorInviteForm({
  org,
  online,
  onSent,
}: {
  org: PlatformOrg;
  online: boolean;
  onSent: (inviteId: string, token: string) => void;
}) {
  const [text, setText] = useState('');
  // Kept until the invite is made, so a retry after a lost answer reuses it.
  const [id, setId] = useState(() => crypto.randomUUID());
  const { busy, run } = usePlatformAction();
  const parsed = parseEmailList(text);
  const email = parsed.emails.length === 1 && parsed.invalid.length === 0 ? parsed.emails[0]! : null;
  const problem = text.trim() && !email ? 'Enter one email address.' : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email) return;
    const r = await run(
      'Inviting the creator',
      (api) => api.inviteCreator(id, org.id, email),
      `Invited ${email}. Hand them the link below; it works once and expires in 7 days.`,
    );
    if (!r) return;
    setText('');
    setId(crypto.randomUUID());
    onSent(id, r.value);
  };

  return (
    <div className={cn(gutter, 'flex flex-col gap-2 border-t border-border bg-muted/40 py-3')}>
      <form onSubmit={(e) => void submit(e)} className="flex max-w-2xl flex-col gap-2 sm:flex-row sm:items-end" aria-label={`Invite creator of ${org.name}`}>
        <div className="flex-1">
          <Field label="Invite creator (becomes owner)">
            {(fid) => (
              <input
                id={fid}
                type="email"
                className={inputClass}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setId(crypto.randomUUID());
                }}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={problem ? true : undefined}
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={busy || !online || !email}>
          <UserPlus aria-hidden className="size-4" />
          Invite
        </Button>
      </form>
      {problem && <ErrorText alert={false}>{problem}</ErrorText>}
    </div>
  );
}
