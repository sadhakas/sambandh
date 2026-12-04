import type { ReactNode } from 'react';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `section-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="border-t border-border px-4 py-3">
      <h2 id={id} className="mb-2 text-sm font-semibold text-foreground/80">
        {title}
      </h2>
      {children}
    </section>
  );
}
