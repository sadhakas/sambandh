import { LocalDbError, type Params, type Row, type SqlValue, type Statement } from '../types';
import type { WireRow, WireStatement, WireValue } from './plugin';

const NAME_CHAR = /[A-Za-z0-9_]/;
const PREFIXES = ':@$';

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeValue(value: SqlValue): WireValue {
  return value instanceof Uint8Array ? { blob: toBase64(value) } : value;
}

export function decodeValue(value: WireValue): SqlValue {
  return value !== null && typeof value === 'object' ? fromBase64(value.blob) : value;
}

export function decodeRows(rows: readonly WireRow[]): Row[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, decodeValue(v)])));
}

export function encodeStatement(statement: Statement): WireStatement {
  return positional(statement.sql, statement.params);
}

/**
 * Rewrites `:name`, `@name` and `$name` to `?` and lines the values up in statement order,
 * repeating the value of a name used more than once. String literals, quoted identifiers and
 * comments are copied through untouched.
 */
export function positional(sql: string, params: Params | undefined): { sql: string; params: WireValue[] } {
  if (params === undefined) return { sql, params: [] };
  if (Array.isArray(params)) return { sql, params: (params as readonly SqlValue[]).map(encodeValue) };
  const named = params as Record<string, SqlValue>;
  const values: WireValue[] = [];
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] as string;
    const closing = c === "'" || c === '"' || c === '`' ? c : c === '[' ? ']' : '';
    if (closing) {
      const end = endOfQuoted(sql, i, closing);
      out += sql.slice(i, end);
      i = end;
    } else if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      out += sql.slice(i, end === -1 ? sql.length : end);
      i = end === -1 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2);
      const end = close === -1 ? sql.length : close + 2;
      out += sql.slice(i, end);
      i = end;
    } else if (PREFIXES.includes(c) && NAME_CHAR.test(sql[i + 1] ?? '')) {
      let j = i + 1;
      while (j < sql.length && NAME_CHAR.test(sql[j] as string)) j++;
      values.push(encodeValue(valueFor(named, sql.slice(i, j))));
      out += '?';
      i = j;
    } else if (c === '?') {
      throw new LocalDbError(`Named parameters cannot be mixed with ? in: ${sql}`);
    } else {
      out += c;
      i++;
    }
  }
  return { sql: out, params: values };
}

/** Index just past the closing quote; a doubled quote inside the literal escapes it. */
function endOfQuoted(sql: string, start: number, closing: string): number {
  for (let i = start + 1; i < sql.length; i++) {
    if (sql[i] !== closing) continue;
    if (closing !== ']' && sql[i + 1] === closing) {
      i++;
      continue;
    }
    return i + 1;
  }
  return sql.length;
}

function valueFor(named: Record<string, SqlValue>, token: string): SqlValue {
  if (token in named) return named[token] as SqlValue;
  const bare = token.slice(1);
  if (bare in named) return named[bare] as SqlValue;
  throw new LocalDbError(`No value for parameter ${token}`);
}

const WORD = /[A-Za-z_][A-Za-z0-9_]*/y;

/**
 * Splits a script into single statements, because Android's `execSQL` runs one statement per
 * call. Semicolons inside literals, identifiers and comments do not split, and neither do the
 * ones inside a trigger body: `BEGIN`/`CASE` open a block that `END` closes, except for a
 * leading `BEGIN` (a transaction). Comment-only trailing text is dropped.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let depth = 0;
  let i = 0;
  const push = (): void => {
    if (stripComments(current).trim() !== '') statements.push(current.trim());
    current = '';
    depth = 0;
  };
  while (i < sql.length) {
    const c = sql[i] as string;
    const closing = c === "'" || c === '"' || c === '`' ? c : c === '[' ? ']' : '';
    if (closing) {
      const end = endOfQuoted(sql, i, closing);
      current += sql.slice(i, end);
      i = end;
    } else if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      current += sql.slice(i, stop);
      i = stop;
    } else if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2);
      const stop = close === -1 ? sql.length : close + 2;
      current += sql.slice(i, stop);
      i = stop;
    } else if (c === ';') {
      if (depth > 0) {
        current += c;
        i++;
      } else {
        current += c;
        i++;
        push();
      }
    } else {
      WORD.lastIndex = i;
      const word = WORD.exec(sql)?.[0];
      if (!word) {
        current += c;
        i++;
        continue;
      }
      const upper = word.toUpperCase();
      // A leading BEGIN is a transaction, not a block.
      if ((upper === 'BEGIN' && stripComments(current).trim() !== '') || upper === 'CASE') depth++;
      else if (upper === 'END' && depth > 0) depth--;
      current += word;
      i += word.length;
    }
  }
  push();
  return statements;
}

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}
