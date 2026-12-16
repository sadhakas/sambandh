import { useRef } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { inputClass } from '@/components/ui/input';
import { inviteLink, invitePath } from '@/invites';
import { appPublicOrigin } from '@/lib/origin';
import { cn } from '@/lib/utils';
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
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={input}
        readOnly
        aria-label={`Invite link for ${email}`}
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        className={cn(inputClass, 'w-auto flex-1 basis-48 bg-muted/60 font-mono text-xs shadow-none mouse:text-xs')}
      />
      <Button variant="outline" onClick={() => void copy()} aria-label={`Copy link for ${email}`}>
        <Copy aria-hidden className="size-4" />
        Copy
      </Button>
      {!origin && (
        <p className="basis-full text-[13px] leading-snug text-muted-foreground">
          This build does not know the website&apos;s address: put it in front of the link before sending.
        </p>
      )}
    </div>
  );
}
