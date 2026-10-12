/** A parsed CSV file: the header row and the data rows, every row as long as the header. */
export interface CsvTable {
  headers: string[];
  rows: string[][];
}

const DELIMITERS = [',', ';', '\t'] as const;

/** The delimiter used most in the first line outside quotes (spreadsheets in many locales save `;`). */
export function detectDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let best: string = ',';
  for (const d of DELIMITERS) if ((counts.get(d) ?? 0) > (counts.get(best) ?? 0)) best = d;
  return best;
}

/** RFC 4180 records: quoted fields may hold delimiters, line breaks and doubled quotes. */
export function parseCsvRecords(text: string, delimiter = detectDelimiter(text)): string[][] {
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) endField();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
    } else field += ch;
    i++;
  }
  if (field !== '' || record.length > 0) endRecord();
  return records;
}

/**
 * The first non-blank record is the header; blank lines are dropped; short rows are padded and
 * cells past the header are ignored. Headers and cells are trimmed.
 */
export function parseCsv(text: string): CsvTable {
  const records = parseCsvRecords(text).filter((r) => r.some((c) => c.trim() !== ''));
  const [head, ...body] = records;
  if (!head) return { headers: [], rows: [] };
  const headers = head.map((h) => h.trim());
  return { headers, rows: body.map((r) => headers.map((_, i) => (r[i] ?? '').trim())) };
}
