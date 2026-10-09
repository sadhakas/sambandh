import { adminClient } from './clients';

const PAGE = 1000;

/**
 * Every row of `select_due_reminder_notifications` at `now` (service role, scheduler view).
 * PostgREST caps each response at `max_rows` (1000) and rows from earlier runs accumulate,
 * so this pages through the whole result.
 */
export async function selectDueNotifications<T>(now: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await adminClient()
      .rpc('select_due_reminder_notifications', { p_now: now, p_limit: 1_000_000 })
      .order('due_at')
      .order('kind')
      .order('reminder_id')
      .order('recipient_id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}
