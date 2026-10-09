import type { LocalDbOps } from '@/db/local';

export const orgStream = (org: string) => `org:${org}`;
export const MARKS_STREAM = 'marks';

export async function readCursor(db: LocalDbOps, stream: string): Promise<number> {
  const rows = await db.query<{ cursor: number }>('SELECT cursor FROM sync_cursor WHERE stream = ?', [stream]);
  return rows[0]?.cursor ?? 0;
}

export async function writeCursor(db: LocalDbOps, stream: string, cursor: number): Promise<void> {
  await db.run(
    `INSERT INTO sync_cursor (stream, cursor, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (stream) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
    [stream, cursor, new Date().toISOString()],
  );
}
