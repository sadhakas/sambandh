import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { inviteLink, invitePath } from '@/invites';
import { appPublicOrigin } from '@/lib/origin';
import { useRuntime } from '@/shell';

/**
 * The server emails each invite (§1.6). The link is also shown once here, to copy as a fallback
 * when the mail does not arrive; the server keeps only its hash.
 */
export function InviteLinkBox({ email, token }: { email: string; token: string }) {
  const { notices } = useRuntime();
  const input = useRef<HTMLInputElement>(null);
  const origin = appPublicOrigin();
  // Without the website's address the token is still shown once, as a path to open on the website.
  const link = origin ? inviteLink(origin, token) : invitePath(token);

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
      </div>
      {!origin && (
        <p className="text-xs text-muted-foreground sm:basis-full">
          This build does not know the website&apos;s address: put it in front of the link before sending.
        </p>
      )}
    </div>
  );
}
