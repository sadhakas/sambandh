import { useCallback } from 'react';
import { Bell, Building2, Globe, Layers, Users, type LucideIcon } from 'lucide-react';
import type { LocalDb } from '@/db/local';
import { loadReminders } from '@/reminders';
import { useLocalQuery, useScope, useSession } from './context';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

export const NAV: NavItem[] = [
  { to: '/contacts', label: 'Contacts', icon: Users },
  { to: '/reminders', label: 'Reminders', icon: Bell },
  { to: '/levels', label: 'Levels', icon: Layers },
  { to: '/org', label: 'Organisation', icon: Building2 },
];

/** Shown only to the account the server named global admin (§1.10); the database guards the calls. */
export const PLATFORM: NavItem = { to: '/platform', label: 'Platform', icon: Globe };

/** This account's overdue reminders in the organisation being worked in, for the mark on the Reminders tab. */
export function useOverdueCount(): number {
  const { session } = useSession();
  const { org } = useScope();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback(
    async (db: LocalDb) => (orgId ? (await loadReminders(db, { userId, orgId, who: 'mine', view: 'overdue', now: new Date() })).counts.overdue : 0),
    [orgId, userId],
  );
  return useLocalQuery(query).data ?? 0;
}
