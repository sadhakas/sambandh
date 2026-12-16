import { useEffect, useState } from 'react';
import { initialsOf } from '@/contacts';
import { avatarTone } from '@/components/Avatar';
import { cn } from '@/lib/utils';
import { useSession } from '@/shell';

/** The contact photo when it can be fetched (needs a connection), initials otherwise. */
export function ContactPhoto({ name, path, className }: { name: string; path: string | null; className?: string }) {
  const { session } = useSession();
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!path) return;
    let current = true;
    void session.photoUrl(path).then((url) => current && url && setLoaded({ path, url }));
    return () => {
      current = false;
    };
  }, [session, path]);

  const url = path && loaded?.path === path && failed !== path ? loaded.url : null;
  return (
    <div
      className={cn(
        'flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full text-xl font-semibold ring-1 ring-black/5 ring-inset dark:ring-white/10',
        url ? 'bg-muted' : avatarTone(name),
        className,
      )}
    >
      {url ? (
        <img src={url} alt={`Photo of ${name}`} className="size-full object-cover" onError={() => setFailed(path)} />
      ) : (
        <span aria-hidden>{initialsOf(name)}</span>
      )}
    </div>
  );
}
