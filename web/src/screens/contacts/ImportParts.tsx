import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { ImportPreview, ImportReport, PreparedRow } from '@/bulk';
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

/** The §5.1 and §5.3 notice: importing uploads other people's details. */
export function UploadNotice() {
  return (
    <p role="note" className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-900 dark:text-amber-200">
      Importing uploads other people&apos;s details to the organisation. A contact with the phone or email of a contact already in the
      organisation is skipped; existing contacts are never changed.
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
        <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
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
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Add contacts that already exist to {poolName} (their details stay as they are)</span>
    </label>
  );
}

function matchText(row: PreparedRow, w: RowWording): string {
  if (row.match?.kind === 'existing') return `Same phone or email as ${row.match.name}`;
  if (row.match?.kind === 'file') return `Same phone or email as ${w.earlier(row.match.row)}`;
  return '';
}

export function PreviewPanel({ preview, wording: w }: { preview: ImportPreview; wording: RowWording }) {
  const problems = preview.rows.filter((r) => r.problems.length > 0);
  const matches = preview.rows.filter((r) => r.problems.length === 0 && r.match);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} className="text-base font-semibold">
        Preview
      </h2>
      <p role="status" data-testid="import-counts" className="text-sm">
        {plural(preview.rows.length, w.noun)}: {preview.ready} ready, {plural(preview.withProblems, w.noun)} with problems
        {preview.withProblems > 0 ? ' (left out)' : ''}, {preview.matches} likely already in the organisation.
      </p>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">First {w.noun}s as they will be imported</caption>
          <thead className="bg-muted/50 text-xs">
            <tr>
              <th className="px-2 py-1">{w.column}</th>
              <th className="px-2 py-1">Name</th>
              <th className="px-2 py-1">Phones</th>
              <th className="px-2 py-1">Emails</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.slice(0, 5).map((r) => (
              <tr key={r.row} className="border-t border-border">
                <td className="px-2 py-1">{r.row}</td>
                <td className="px-2 py-1">{r.values.fullName}</td>
                <td className="px-2 py-1">{r.values.phones.join(', ')}</td>
                <td className="px-2 py-1">{r.values.emails.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {problems.length > 0 && (
        <RowList title={`${title(w)} with problems`} total={problems.length}>
          {problems.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">{w.label(r.row, r.values.fullName)}</span>: {r.problems.join('; ')}.
            </li>
          ))}
        </RowList>
      )}
      {matches.length > 0 && (
        <RowList title="Likely already in the organisation" total={matches.length}>
          {matches.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">{w.label(r.row, r.values.fullName)}</span>: {matchText(r, w)}.
            </li>
          ))}
        </RowList>
      )}
    </section>
  );
}

function RowList({ title, total, children }: { title: string; total: number; children: ReactNode }) {
  const id = useId();
  return (
    <div>
      <h3 id={id} className="text-sm font-medium">
        {title} ({total})
      </h3>
      <ul aria-labelledby={id} className="mt-1 flex flex-col gap-1 text-sm text-foreground/80">
        {children}
      </ul>
      {total > SHOWN && <p className="mt-1 text-xs text-muted-foreground">and {total - SHOWN} more</p>}
    </div>
  );
}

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
    <section aria-label="Import summary" className="flex flex-col gap-3">
      <ul role="status" data-testid="import-summary" className="flex flex-col gap-1 text-sm">
        <li>Imported into {poolName}: {plural(report.created, 'contact')}.</li>
        <li>
          Skipped as already in the organisation: {report.skipped}
          {report.addedToPool > 0 ? ` (${report.addedToPool} of them added to ${poolName})` : ''}.
        </li>
        {report.invalid > 0 && <li>Refused by the server: {plural(report.invalid, w.noun)}.</li>}
        {preview.withProblems > 0 && <li>Left out with problems: {plural(preview.withProblems, w.noun)}.</li>}
      </ul>
      {skipped.length > 0 && (
        <RowList title={`Skipped ${w.noun}s`} total={skipped.length}>
          {skipped.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">{w.label(r.row, r.name)}</span>: {importReasonText(r.reason)}
              {r.addedToPool ? `, added to ${poolName}` : ''}.{' '}
              {r.matchedContactId && (
                <Link className="underline" to={`/contacts/${r.matchedContactId}`}>
                  Open the existing contact
                </Link>
              )}
            </li>
          ))}
        </RowList>
      )}
      {refused.length > 0 && (
        <RowList title={`Refused ${w.noun}s`} total={refused.length}>
          {refused.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">{w.label(r.row, r.name)}</span>: {importReasonText(r.reason)}.
            </li>
          ))}
        </RowList>
      )}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/contacts"
          className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Done
        </Link>
        <Button variant="outline" onClick={onAgain}>
          {againLabel}
        </Button>
      </div>
    </section>
  );
}
