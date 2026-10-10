import { useEffect, useState } from 'react';
import { initialsOf } from '@/contacts';
import { useSession } from '@/shell';

/** The contact photo when it can be fetched (needs a connection), initials otherwise. */
export function ContactPhoto({ name, path }: { name: string; path: string | null }) {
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
    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xl font-semibold text-neutral-700">
      {url ? (
        <img src={url} alt={`Photo of ${name}`} className="size-full object-cover" onError={() => setFailed(path)} />
      ) : (
        <span aria-hidden>{initialsOf(name)}</span>
      )}
    </div>
  );
}
