import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, CircleCheck, TriangleAlert } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import type { ImportPreview, ImportReport, PreparedRow } from '@/bulk';
import { cn } from '@/lib/utils';
import { importReasonText } from '@/runtime';
import { Field, selectClass } from '../admin/parts';

/** Rows listed per section of the preview and the summary; the counts cover them all. */
const SHOWN = 100;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How a preview names its rows: file rows for CSV, picked contacts for the phone. */
export interface RowWording {
  /** `row` or `contact`. */
  noun: string;
  /** Header of the numbering column in the preview table. */
  column: string;
  /** One row in lists, e.g. "Row 4 (Mira)". */
  label: (row: number, name: string) => string;
  /** An earlier row this one repeats, e.g. "row 2". */
  earlier: (row: number) => string;
}

export const fileRows: RowWording = {
  noun: 'row',
  column: 'Row',
  label: (row, name) => `Row ${row}${name ? ` (${name})` : ''}`,
  earlier: (row) => `row ${row}`,
};

const title = (w: RowWording) => `${w.noun[0]!.toUpperCase()}${w.noun.slice(1)}s`;

/** The inside margin shared by the parts of an import card. */
export const padClass = 'px-4 md:px-5';
/** The bar at the foot of a card that holds its buttons: side by side on a desk, full width on a phone. */
export const footerClass =
  'flex flex-col-reverse gap-2 rounded-b-2xl border-t border-border bg-muted/40 px-4 py-3 sm:flex-row sm:justify-end md:px-5 max-sm:*:w-full';
export const problemClass = 'flex items-start gap-2 text-sm leading-relaxed font-medium text-danger-foreground';
export const inlineLink = 'font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2';

/** Punctuation that is read out and kept in the text, but drawn as space between badges. */
function Quiet({ children }: { children: string }) {
  return <span className="sr-only">{children}</span>;
}

/** Where the import stands: the steps in order, the one in hand marked. */
export function ImportSteps({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol aria-label="Steps" className="flex items-center gap-2 px-1 text-sm mouse:text-[13px]">
      {steps.map((step, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li key={step} aria-current={now ? 'step' : undefined} className={cn('flex min-w-0 items-center gap-2', i > 0 && 'flex-1')}>
            {i > 0 && <span aria-hidden className={cn('h-px min-w-3 flex-1 transition-colors', done || now ? 'bg-primary/50' : 'bg-border-strong')} />}
            <span
              aria-hidden
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors',
                done ? 'bg-primary text-primary-foreground' : now ? 'bg-accent text-accent-foreground ring-1 ring-primary/40' : 'bg-muted text-muted-foreground',
              )}
            >
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={cn('truncate font-medium', now ? 'text-foreground' : 'text-muted-foreground', !now && 'max-sm:sr-only')}>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The §5.1 and §5.3 notice: importing uploads other people's details. */
export function UploadNotice() {
  return (
    <p role="note" className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm leading-relaxed text-warning-foreground">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        Importing uploads other people&apos;s details to the organisation. A contact with the phone or email of a contact already in the
        organisation is skipped; existing contacts are never changed.
      </span>
    </p>
  );
}

export function PoolPicker({
  pools,
  value,
  onChange,
}: {
  pools: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Field label="Import into pool">
      {(id) => (
        <select id={id} className={cn(selectClass, 'w-full sm:w-72')} value={value} onChange={(e) => onChange(e.target.value)}>
          {pools.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function AddExistingChoice({ poolName, checked, onChange }: { poolName: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border px-3.5 py-3 text-sm leading-relaxed transition-colors hover:bg-hover has-checked:border-primary/40 has-checked:bg-accent/50">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Add contacts that already exist to {poolName} (their details stay as they are)</span>
    </label>
  );
}

function matchText(row: PreparedRow, w: RowWording): string {
  if (row.match?.kind === 'existing') return `Same phone or email as ${row.match.name}`;
  if (row.match?.kind === 'file') return `Same phone or email as ${w.earlier(row.match.row)}`;
  return '';
}

const cellClass = 'px-3 py-2 first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5';

/** What will be imported, counted and shown, with the rows that need a look; `children` are the choice and the buttons. */
export function PreviewPanel({ preview, wording: w, children }: { preview: ImportPreview; wording: RowWording; children?: ReactNode }) {
  const problems = preview.rows.filter((r) => r.problems.length > 0);
  const matches = preview.rows.filter((r) => r.problems.length === 0 && r.match);
  const titleId = useId();
  return (
    <Card aria-labelledby={titleId} className="flex flex-col">
      <CardHeader titleId={titleId} title="Preview" />
      <div className={cn(padClass, 'flex flex-col gap-4 pb-4')}>
        <p role="status" data-testid="import-counts" className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="mr-1 font-medium tabular-nums">
            {plural(preview.rows.length, w.noun)}
            <Quiet>: </Quiet>
          </span>
          <Badge tone="success">{preview.ready} ready</Badge>
          <Quiet>, </Quiet>
          <Badge tone={preview.withProblems > 0 ? 'warning' : 'neutral'}>
            {plural(preview.withProblems, w.noun)} with problems
            {preview.withProblems > 0 ? ' (left out)' : ''}
          </Badge>
          <Quiet>, </Quiet>
          <Badge tone={preview.matches > 0 ? 'info' : 'neutral'}>{preview.matches} likely already in the organisation</Badge>
          <Quiet>.</Quiet>
        </p>
        <div className="-mx-4 overflow-x-auto border-y border-border md:-mx-5">
          <table className="w-full text-left text-sm mouse:text-[13px]">
            <caption className="sr-only">First {w.noun}s as they will be imported</caption>
            <thead className="bg-muted/50 text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className={cn(cellClass, 'w-14 font-medium')}>
                  {w.column}
                </th>
                <th scope="col" className={cn(cellClass, 'font-medium')}>
                  Name
                </th>
                <th scope="col" className={cn(cellClass, 'font-medium')}>
                  Phones
                </th>
                <th scope="col" className={cn(cellClass, 'font-medium')}>
                  Emails
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {preview.rows.slice(0, 5).map((r) => (
                <tr key={r.row}>
                  <td className={cn(cellClass, 'text-muted-foreground tabular-nums')}>{r.row}</td>
                  <td className={cn(cellClass, 'font-medium whitespace-nowrap')}>{r.values.fullName}</td>
                  <td className={cn(cellClass, 'whitespace-nowrap tabular-nums')}>{r.values.phones.join(', ')}</td>
                  <td className={cn(cellClass, 'text-muted-foreground')}>{r.values.emails.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {problems.length > 0 && (
          <RowList title={`${title(w)} with problems`} total={problems.length} tone="warning">
            {problems.slice(0, SHOWN).map((r) => (
              <li key={r.row}>
                <span className="font-medium text-foreground">{w.label(r.row, r.values.fullName)}</span>: {r.problems.join('; ')}.
              </li>
            ))}
          </RowList>
        )}
        {matches.length > 0 && (
          <RowList title="Likely already in the organisation" total={matches.length} tone="info">
            {matches.slice(0, SHOWN).map((r) => (
              <li key={r.row}>
                <span className="font-medium text-foreground">{w.label(r.row, r.values.fullName)}</span>: {matchText(r, w)}.
              </li>
            ))}
          </RowList>
        )}
      </div>
      {children}
    </Card>
  );
}

function RowList({ title, total, tone, children }: { title: string; total: number; tone: BadgeTone; children: ReactNode }) {
  const id = useId();
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <h3 id={id} className="flex items-center gap-2 bg-muted/50 px-3.5 py-2 text-sm font-semibold mouse:text-[13px]">
        {title}{' '}
        <Badge tone={tone} className="tabular-nums">
          <Quiet>(</Quiet>
          {total}
          <Quiet>)</Quiet>
        </Badge>
      </h3>
      <ul
        aria-labelledby={id}
        className="flex max-h-64 flex-col divide-y divide-border overflow-y-auto overscroll-contain border-t border-border text-sm leading-relaxed text-muted-foreground mouse:text-[13px] [&>li]:px-3.5 [&>li]:py-2"
      >
        {children}
      </ul>
      {total > SHOWN && <p className="border-t border-border px-3.5 py-2 text-xs text-muted-foreground">and {total - SHOWN} more</p>}
    </div>
  );
}

const lineClass = 'flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0';

export function ImportSummary({
  report,
  preview,
  poolName,
  wording: w,
  againLabel,
  onAgain,
}: {
  report: ImportReport;
  preview: ImportPreview;
  poolName: string;
  wording: RowWording;
  againLabel: string;
  onAgain: () => void;
}) {
  const skipped = report.rows.filter((r) => r.status === 'skipped');
  const refused = report.rows.filter((r) => r.status === 'invalid');
  return (
    <Card aria-label="Import summary" className="flex flex-col">
      <div className={cn(padClass, 'flex items-center gap-3 pt-5 pb-1')}>
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-foreground">
          <CircleCheck className="size-5" />
        </span>
        <h2 className="text-[17px] leading-6 font-semibold">
          Import summary
        </h2>
      </div>
      <div className={cn(padClass, 'flex flex-col gap-4 py-4')}>
        <ul role="status" data-testid="import-summary" className="flex flex-col divide-y divide-border text-sm">
          <li className={lineClass}>
            <span className="min-w-0 flex-1">
              Imported into {poolName}
              <Quiet>: </Quiet>
            </span>
            <Badge tone="success" className="tabular-nums">
              {plural(report.created, 'contact')}
            </Badge>
            <Quiet>.</Quiet>
          </li>
          <li className={lineClass}>
            <span className="min-w-0 flex-1">
              Skipped as already in the organisation
              <Quiet>: </Quiet>
            </span>
            <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
              <Badge tone={report.skipped > 0 ? 'info' : 'neutral'} className="tabular-nums">
                {report.skipped}
              </Badge>
              {report.addedToPool > 0 && <span className="text-muted-foreground">{` (${report.addedToPool} of them added to ${poolName})`}</span>}
            </span>
            <Quiet>.</Quiet>
          </li>
          {report.invalid > 0 && (
            <li className={lineClass}>
              <span className="min-w-0 flex-1">
                Refused by the server
                <Quiet>: </Quiet>
              </span>
              <Badge tone="danger" className="tabular-nums">
                {plural(report.invalid, w.noun)}
              </Badge>
              <Quiet>.</Quiet>
            </li>
          )}
          {preview.withProblems > 0 && (
            <li className={lineClass}>
              <span className="min-w-0 flex-1">
                Left out with problems
                <Quiet>: </Quiet>
              </span>
              <Badge tone="warning" className="tabular-nums">
                {plural(preview.withProblems, w.noun)}
              </Badge>
              <Quiet>.</Quiet>
            </li>
          )}
        </ul>
        {skipped.length > 0 && (
          <RowList title={`Skipped ${w.noun}s`} total={skipped.length} tone="info">
            {skipped.slice(0, SHOWN).map((r) => (
              <li key={r.row}>
                <span className="font-medium text-foreground">{w.label(r.row, r.name)}</span>: {importReasonText(r.reason)}
                {r.addedToPool ? `, added to ${poolName}` : ''}.{' '}
                {r.matchedContactId && (
                  <Link className={inlineLink} to={`/contacts/${r.matchedContactId}`}>
                    Open the existing contact
                  </Link>
                )}
              </li>
            ))}
          </RowList>
        )}
        {refused.length > 0 && (
          <RowList title={`Refused ${w.noun}s`} total={refused.length} tone="danger">
            {refused.slice(0, SHOWN).map((r) => (
              <li key={r.row}>
                <span className="font-medium text-foreground">{w.label(r.row, r.name)}</span>: {importReasonText(r.reason)}.
              </li>
            ))}
          </RowList>
        )}
      </div>
      <div className={footerClass}>
        <Button variant="outline" onClick={onAgain}>
          {againLabel}
        </Button>
        <Link to="/contacts" className={buttonVariants()}>
          Done
        </Link>
      </div>
    </Card>
  );
}
