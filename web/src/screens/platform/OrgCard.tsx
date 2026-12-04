import { useState, type FormEvent } from 'react';
import { parseEmailList, type InviteStatus } from '@/admin';
import { canPromote, creatorInviteActions, type CreatorInvite, type PlatformAdmin, type PlatformOrg } from '@/platform';
import { Button } from '@/components/ui/button';
import { InviteLinkBox } from '../admin/InviteLinkBox';
import { Badge, ConfirmBar, Field, fieldClass, shortDate } from '../admin/parts';
import { usePlatformAction } from './usePlatformAction';

const STATUS_STYLE: Record<InviteStatus, string> = {
  pending: 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200',
  accepted: 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200',
  declined: 'border-border text-foreground/80',
  expired: 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200',
  revoked: 'border-border text-foreground/80',
};

/** One org in the console: its owners and admins (promote), creator invites (resend, revoke) and a creator invite form. */
export function OrgCard({ org, online, onChanged }: { org: PlatformOrg; online: boolean; onChanged: () => void }) {
  const titleId = `org-${org.id}`;
  // The latest link per invite, shown on its row while it is pending; a resend replaces it.
  const [links, setLinks] = useState<Record<string, string>>({});
  const setLink = (inviteId: string, token: string) => setLinks((l) => ({ ...l, [inviteId]: token }));
  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <div>
        <h3 id={titleId} className="break-words font-semibold">
          {org.name}
        </h3>
        {org.createdAt && <p className="text-xs text-muted-foreground">Created {shortDate(org.createdAt)}</p>}
      </div>
      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-medium">Owners and admins</h4>
        {org.admins.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one yet. The creator becomes owner on accepting the invite.</p>
        ) : (
          <ul aria-label={`Owners and admins of ${org.name}`} className="divide-y divide-border rounded-xl border border-border bg-card">
            {org.admins.map((a) => (
              <AdminRow key={a.userId} org={org} admin={a} online={online} onChanged={onChanged} />
            ))}
          </ul>
        )}
      </div>
      {org.creatorInvites.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className="text-sm font-medium">Creator invites</h4>
          <ul aria-label={`Creator invites of ${org.name}`} className="divide-y divide-border rounded-xl border border-border bg-card">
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
    <li className="flex flex-col gap-1 p-2 text-sm" aria-label={admin.email}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all">{admin.email || 'Unknown email'}</span>
        <Badge>{admin.role}</Badge>
        {canPromote(admin) && !confirming && (
          <Button size="sm" variant="outline" className="ml-auto" disabled={!online || busy} onClick={() => setConfirming(true)}>
            Make owner
          </Button>
        )}
      </div>
      {confirming && (
        <ConfirmBar
          question={`Make ${admin.email} an owner of ${org.name}?`}
          detail="Owners can manage everything in the organisation, including other owners."
          confirm="Make owner"
          busy={busy || !online}
          onConfirm={() => void promote()}
          onCancel={() => setConfirming(false)}
        />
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
    <li className="flex flex-col gap-1 p-2 text-sm" aria-label={`Creator invite for ${invite.email}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all">{invite.email}</span>
        <Badge className={STATUS_STYLE[invite.status]}>{invite.status}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {invite.createdAt && `Invited ${shortDate(invite.createdAt)}`}
        {invite.status === 'pending' && invite.expiresAt && ` · expires ${shortDate(invite.expiresAt)}`}
      </p>
      {link && invite.status === 'pending' && <InviteLinkBox email={invite.email} token={link} />}
      {confirming ? (
        <ConfirmBar
          question={`Revoke the invite for ${invite.email}?`}
          detail="The link stops working. You can invite this email again later."
          confirm="Revoke"
          busy={busy}
          onConfirm={() => void revoke()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        (actions.resend || actions.revoke) && (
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
        )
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
    <div className="flex flex-col gap-2">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2 sm:flex-row sm:items-end" aria-label={`Invite creator of ${org.name}`}>
        <div className="flex-1">
          <Field label="Invite creator (becomes owner)">
            {(fid) => (
              <input
                id={fid}
                type="email"
                className={fieldClass}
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
          Invite
        </Button>
      </form>
      {problem && <p className="text-sm text-red-700 dark:text-red-300">{problem}</p>}
    </div>
  );
}
