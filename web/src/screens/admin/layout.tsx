import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import type { InviteStatus } from '@/admin';
import { Avatar } from '@/components/Avatar';
import { Badge, CountBadge, type BadgeTone } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/** The side margins every row and heading inside a card shares. */
export const gutter = 'px-4 md:px-5';
/** A row of a list in a card; give it `lg:grid-cols-[…]` to line its cells up as table columns. */
export const rowClass = cn('grid items-center gap-x-4 gap-y-2 py-3 lg:py-2.5', gutter);
export const rowTitle = 'text-[15px] font-medium wrap-anywhere mouse:text-sm';
export const rowText = 'text-sm text-muted-foreground wrap-anywhere mouse:text-[13px]';
/** A whole row that is a link. */
export const rowLink = 'transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2';
/** The bar under a form in a card, holding its buttons: full width on a phone, at the right from there up. */
export const footerClass = cn('flex flex-col gap-2 border-t border-border bg-muted/40 py-3 sm:flex-row sm:items-center sm:justify-end', gutter);
/** A plain icon button in a row: quiet until pointed at, a full touch target on a phone. */
export const rowIcon = 'text-muted-foreground hover:text-foreground mouse:size-8';

const HEADINGS = { 2: 'h2', 3: 'h3', 4: 'h4' } as const;

/** A card's heading row at the heading level the page needs: title, a count, a line about it, one action. */
export function SectionHead({
  title,
  titleId,
  level = 2,
  count,
  description,
  action,
  className,
}: {
  title: ReactNode;
  titleId?: string;
  level?: keyof typeof HEADINGS;
  count?: number;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const Heading = HEADINGS[level];
  return (
    <div className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 pt-4 pb-3', gutter, className)}>
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex items-center gap-2">
          <Heading id={titleId} className="text-[15px] leading-6 font-semibold">
            {title}
          </Heading>
          {count !== undefined && <CountBadge aria-hidden>{count}</CountBadge>}
        </div>
        {description && <p className="mt-0.5 text-sm leading-relaxed text-pretty text-muted-foreground mouse:text-[13px]">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

/** Column names over a list that reads as a table from `lg` up; the rows say the same in words, so it is for the eye only. */
export function TableHead({ cols, children }: { cols: string; children: ReactNode }) {
  return (
    <div aria-hidden className={cn('hidden items-center gap-x-4 border-y border-border bg-muted/40 py-2 text-xs font-medium text-muted-foreground lg:grid', gutter, cols)}>
      {children}
    </div>
  );
}

/** Up one level, from a pool, field or group to its list. */
export function BackLink({ children }: { children: ReactNode }) {
  return (
    <Link
      to=".."
      relative="path"
      className="-ml-1.5 inline-flex h-9 items-center gap-0.5 self-start rounded-lg pr-2 pl-1 text-sm font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:h-7 mouse:text-[13px]"
    >
      <ChevronLeft aria-hidden className="size-4" />
      {children}
    </Link>
  );
}

/** The top of a pool, field or group page: the way back, what it is, and a line about it. */
export function DetailHead({ back, mark, title, badges, description }: { back: ReactNode; mark?: ReactNode; title: string; badges?: ReactNode; description?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {back}
      <div className="flex items-center gap-3">
        {mark}
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xl leading-7 font-semibold">
            <span className="wrap-anywhere">{title}</span>
            {badges}
          </h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground wrap-anywhere">{description}</p>}
        </div>
      </div>
    </div>
  );
}

/** A pool's colour as a soft tile with its dot: easier to find in a list than a dot alone. */
export function PoolMark({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-foreground/5 ring-inset', className)}
      style={{ backgroundColor: `color-mix(in oklch, ${color} 16%, transparent)` }}
    >
      <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
    </span>
  );
}

/** Lists name a member as "Full name (email)", or the email alone: the two parts, to show on two lines. */
export function splitWho(text: string): { name: string; email: string | null } {
  const found = /^(.+) \(([^()\s]+@[^()\s]+)\)$/.exec(text);
  return found ? { name: found[1]!, email: found[2]! } : { name: text, email: null };
}

/** Who a row is about: a face, the name, and the email under it. */
export function Who({ who, note, className }: { who: string; note?: ReactNode; className?: string }) {
  const { name, email } = splitWho(who);
  return (
    <span className={cn('flex min-w-0 items-center gap-3', className)}>
      <Avatar name={name} />
      <span className="flex min-w-0 flex-col leading-snug">
        <span className={rowTitle}>
          {name}
          {note}
        </span>
        {email && <span className={rowText}>{email}</span>}
      </span>
    </span>
  );
}

const ROLE_TONES: Record<string, BadgeTone> = { owner: 'primary', admin: 'info' };

/** An org or pool role; the roles that manage things stand out. */
export function RoleBadge({ role, children, className }: { role: string; children?: ReactNode; className?: string }) {
  return (
    <Badge tone={ROLE_TONES[role] ?? 'neutral'} className={className}>
      {children ?? role}
    </Badge>
  );
}

const STATUS_TONES: Record<InviteStatus, BadgeTone> = {
  pending: 'info',
  accepted: 'success',
  declined: 'neutral',
  expired: 'warning',
  revoked: 'neutral',
};

export function InviteStatusBadge({ status, className }: { status: InviteStatus; className?: string }) {
  return (
    <Badge tone={STATUS_TONES[status]} className={className}>
      {status}
    </Badge>
  );
}
