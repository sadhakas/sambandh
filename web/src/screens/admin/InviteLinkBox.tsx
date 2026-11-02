import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { inviteLink, invitePath } from '@/invites';
import { appPublicOrigin } from '@/lib/origin';
import { useRuntime } from '@/shell';

/**
 * The app does not email invites: the admin hands each person their link (copy, or open a
 * prefilled mail). The token is shown only here; the server keeps only its hash.
 */
export function InviteLinkBox({ email, token }: { email: string; token: string }) {
  const { notices } = useRuntime();
  const input = useRef<HTMLInputElement>(null);
  const origin = appPublicOrigin();
  // Without the website's address the token is still shown once, as a path to open on the website.
  const link = origin ? inviteLink(origin, token) : invitePath(token);
  const mail = `mailto:${encodeURIComponent(email)}?${new URLSearchParams({
    subject: 'Your invite to Sambandh',
    body: `Open this link to join: ${link}\n\nSign in with this email address (${email}). The link works once and expires in 7 days.`,
  })
    .toString()
    .replace(/\+/g, '%20')}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      notices.push({ kind: 'info', text: `Link for ${email} copied.` });
    } catch {
      input.current?.select();
      notices.push({ kind: 'info', text: 'Copy the selected link.' });
    }
  };

  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center">
      <input
        ref={input}
        readOnly
        aria-label={`Invite link for ${email}`}
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        className="h-9 min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-2 font-mono text-xs"
      />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => void copy()} aria-label={`Copy link for ${email}`}>
          Copy
        </Button>
        <a
          href={mail}
          aria-label={`Email link to ${email}`}
          className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Email
        </a>
      </div>
      {!origin && (
        <p className="text-xs text-muted-foreground sm:basis-full">
          This build does not know the website&apos;s address: put it in front of the link before sending.
        </p>
      )}
    </div>
  );
}
