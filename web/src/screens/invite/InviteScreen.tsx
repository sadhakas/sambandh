import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { invitePath, inviteToken, takeJoin, type InviteDetails } from '@/invites';
import { AuthFrame, errorClass } from '@/screens/auth/AuthFrame';
import { linkClass } from '@/screens/auth/forms';
import { useApp, useRuntime } from '@/shell';
import { UpdateRequiredScreen } from '@/shell/screens';
import type { InviteController, InviteView } from './controller';
import { CLOSED_TITLE, closedText, ROLE_TEXT } from './messages';
import { JoinPanel } from './JoinPanel';
import { useInvite } from './useInvite';

const TITLES: Record<Exclude<InviteView['kind'], 'closed'>, string> = {
  loading: 'Invite',
  signed_out: 'Invite',
  open: "You're invited",
  wrong_email: 'Invite for another email',
  accepted: 'Joined',
  declined: 'Invite declined',
  failed: 'Invite',
};

const waitClass = 'flex items-center gap-2.5 text-sm text-muted-foreground';

const titleOf = (view: InviteView) => (view.kind === 'closed' ? CLOSED_TITLE[view.reason] : TITLES[view.kind]);

function Summary({ invite }: { invite: InviteDetails }) {
  const by = invite.inviterName ?? invite.inviterEmail ?? 'Someone';
  return (
    <div className="flex flex-col gap-3.5 rounded-xl border border-border bg-muted/50 p-4 text-sm" data-testid="invite-summary">
      <p className="flex items-start gap-3 leading-relaxed">
        <Avatar name={by} className="size-9 text-[13px]" />
        <span className="min-w-0 self-center">
          <strong className="font-semibold">{by}</strong> invited you to{' '}
          {invite.createsOrg ? 'be the first owner of' : 'join'} <strong className="font-semibold">{invite.orgName}</strong>.
        </span>
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-t border-border pt-3.5">
        <dt className="text-muted-foreground">Organisation</dt>
        <dd className="font-medium break-words" data-testid="invite-org">
          {invite.orgName}
        </dd>
        <dt className="text-muted-foreground">Role</dt>
        <dd className="font-medium" data-testid="invite-role">
          {ROLE_TEXT[invite.role]}
        </dd>
        <dt className="text-muted-foreground">Invited by</dt>
        <dd className="font-medium break-words" data-testid="invite-inviter">
          {by}
        </dd>
        <dt className="text-muted-foreground">For</dt>
        <dd className="font-medium wrap-anywhere">{invite.invitedEmail}</dd>
      </dl>
    </div>
  );
}

function OpenInvite({ controller, view, busy }: { controller: InviteController; view: Extract<InviteView, { kind: 'open' }>; busy: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <>
        <Summary invite={view.invite} />
        <p className="text-sm leading-relaxed">
          Decline the invite to {view.invite.orgName}? You will need a new invite to join later.
        </p>
        <div className="flex gap-2">
          <Button size="lg" className="flex-1" variant="danger-outline" disabled={busy} onClick={() => void controller.decline()}>
            Decline invite
          </Button>
          <Button size="lg" className="flex-1" disabled={busy} onClick={() => setConfirming(false)} autoFocus>
            Keep it
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <Summary invite={view.invite} />
      <p className="text-sm text-muted-foreground">
        Signed in as{' '}
        <span className="font-medium wrap-anywhere text-foreground" data-testid="invite-account">
          {view.account.email}
        </span>
      </p>
      <div className="flex gap-2">
        <Button size="lg" className="flex-[2]" loading={busy} onClick={() => void controller.accept()}>
          {busy ? 'Joining…' : 'Accept'}
        </Button>
        <Button size="lg" className="flex-1" variant="outline" disabled={busy} onClick={() => setConfirming(true)}>
          Decline
        </Button>
      </div>
    </>
  );
}

function WrongEmail({ controller, view, path }: { controller: InviteController; view: Extract<InviteView, { kind: 'wrong_email' }>; path: string }) {
  const navigate = useNavigate();
  const { match, invitedEmail } = view;
  return (
    <>
      <p className="text-sm leading-relaxed">
        This invite is for{' '}
        <strong className="font-semibold wrap-anywhere" data-testid="invite-email">
          {invitedEmail}
        </strong>
        , but you are signed in as{' '}
        <strong className="font-semibold wrap-anywhere" data-testid="invite-account">
          {view.account.email}
        </strong>
        . It can only be accepted by that email's account.
      </p>
      {match ? (
        <Button size="lg" className="h-auto min-h-12 w-full py-2 whitespace-normal mouse:h-auto mouse:min-h-10" onClick={() => controller.switchTo(match.id)}>
          Switch to {match.email}
        </Button>
      ) : (
        <Button
          size="lg"
          className="h-auto min-h-12 w-full py-2 whitespace-normal mouse:h-auto mouse:min-h-10"
          onClick={() => navigate('/signin', { state: { from: path, email: invitedEmail } })}
        >
          Add account {invitedEmail}
        </Button>
      )}
    </>
  );
}

/** Answers an invite link (§1.8): shows inviter, org and role; the token is used only on Accept or Decline. */
export function InviteScreen() {
  const { hash } = useLocation();
  const token = inviteToken(hash);
  return <InviteBody key={token ?? ''} token={token} />;
}

function InviteBody({ token }: { token: string | null }) {
  const runtime = useRuntime();
  const { gate, accounts } = useApp();
  const navigate = useNavigate();
  const { controller, state } = useInvite(token);
  const { view, busy, error } = state;
  const path = token ? invitePath(token) : '/invite';

  // Join was tapped before signing in (§1.8): that was the accept, so finish it without asking again.
  const [joining, setJoining] = useState(false);
  const openFor = view.kind === 'open' ? view.account.id : null;
  useEffect(() => {
    if (!openFor || !token) return;
    const join = takeJoin(token);
    if (!join) return;
    void (async () => {
      setJoining(true);
      if (join.fullName) {
        // A name that fails to save can be set later in Settings; joining goes ahead.
        await Promise.resolve(runtime.manager.client(openFor).rpc('set_my_profile', { p_full_name: join.fullName })).catch(() => undefined);
      }
      await controller.accept();
      setJoining(false);
    })();
  }, [openFor, token, controller, runtime]);

  useEffect(() => {
    if (view.kind !== 'accepted') return;
    runtime.notices.push({ kind: 'info', text: `You joined ${view.invite.orgName}.` });
    navigate('/contacts', { replace: true });
  }, [view, runtime, navigate]);

  if (gate.status === 'update_required') return <UpdateRequiredScreen />;
  if (view.kind === 'signed_out' && token) return <JoinPanel token={token} path={path} />;

  const home = accounts.length > 0 && view.kind !== 'loading' && (
    <Link to="/contacts" className={linkClass}>
      {view.kind === 'open' ? 'Not now' : 'Go to Sambandh'}
    </Link>
  );

  return (
    <AuthFrame title={titleOf(view)} state={{ notice: null, error }} footer={home}>
      {view.kind === 'loading' && (
        <p role="status" className={waitClass}>
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Checking the invite…
        </p>
      )}
      {view.kind === 'open' &&
        (joining ? (
          <p role="status" className={waitClass}>
            <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
            Joining {view.invite.orgName}…
          </p>
        ) : (
          <OpenInvite controller={controller} view={view} busy={busy} />
        ))}
      {view.kind === 'wrong_email' && <WrongEmail controller={controller} view={view} path={path} />}
      {view.kind === 'closed' && (
        <p role="status" data-testid="invite-closed" className="text-sm leading-relaxed text-muted-foreground">
          {closedText(view.reason, view.invite?.orgName ?? null)}
        </p>
      )}
      {view.kind === 'declined' && (
        <p role="status" className="text-sm leading-relaxed text-muted-foreground">
          You declined the invite to {view.invite.orgName}.
        </p>
      )}
      {view.kind === 'accepted' && (
        <p role="status" className={waitClass}>
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Opening {view.invite.orgName}…
        </p>
      )}
      {view.kind === 'failed' && (
        <>
          <p role="alert" className={errorClass}>
            {view.code === 'offline'
              ? 'Cannot reach the server. Opening an invite needs a connection.'
              : 'The invite could not be loaded.'}
          </p>
          <Button size="lg" className="w-full" onClick={() => void controller.load()}>
            Try again
          </Button>
        </>
      )}
    </AuthFrame>
  );
}
