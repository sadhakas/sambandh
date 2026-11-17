import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import type { AppRuntime } from '@/runtime';
import {
  AdminScreen,
  FieldScreen,
  FieldsTab,
  GroupScreen,
  GroupsTab,
  InvitesTab,
  LevelsTab,
  MembersTab,
  PoolScreen,
  PoolsTab,
} from '@/screens/admin';
import { AuthCallbackScreen, SignInScreen } from '@/screens/auth';
import { InviteScreen } from '@/screens/invite';
import {
  ArchivedPoolScreen,
  ArchiveScreen,
  CallBar,
  ContactDetailScreen,
  ContactEditScreen,
  ContactListScreen,
  ContactNewScreen,
  ImportScreen,
  PhoneImportScreen,
} from '@/screens/contacts';
import { LevelsScreen } from '@/screens/levels';
import { AppLockGate } from '@/screens/lock';
import { PlatformScreen } from '@/screens/platform';
import { RemindersScreen } from '@/screens/reminders';
import { SettingsScreen } from '@/screens/settings';
import { AppShell, NamePrompt, NotFoundScreen, RuntimeProvider, useDocumentTitle } from '@/shell';

const LocalDbPage = import.meta.env.DEV
  ? lazy(() => import('@/dev/LocalDbPage').then((m) => ({ default: m.LocalDbPage })))
  : null;

/** Screens of a signed-in account, with the call outcome bar over whichever is open (§6.3). */
function AccountScreens() {
  return (
    <>
      <Outlet />
      <CallBar />
      <NamePrompt />
    </>
  );
}

/** A new emailed link arriving while the callback screen is open (in the app) starts it over. */
function AuthCallbackRoute() {
  const { search, hash } = useLocation();
  return <AuthCallbackScreen key={search + hash} />;
}

export function App({ runtime }: { runtime: AppRuntime }) {
  useDocumentTitle();
  return (
    <RuntimeProvider runtime={runtime}>
      <BrowserRouter>
        <AppLockGate>
          <Suspense>
            <Routes>
              {LocalDbPage && <Route path="/dev/localdb" element={<LocalDbPage />} />}
              <Route path="/signin" element={<SignInScreen />} />
              <Route path="/auth/callback" element={<AuthCallbackRoute />} />
              <Route path="/invite" element={<InviteScreen />} />
              <Route element={<AppShell />}>
                <Route element={<AccountScreens />}>
                  <Route index element={<Navigate to="/contacts" replace />} />
                  <Route path="contacts" element={<ContactListScreen />} />
                  <Route path="contacts/new" element={<ContactNewScreen />} />
                  <Route path="contacts/import" element={<ImportScreen />} />
                  <Route path="contacts/from-phone" element={<PhoneImportScreen />} />
                  <Route path="contacts/archive" element={<ArchiveScreen />} />
                  <Route path="contacts/archive/pools/:poolId" element={<ArchivedPoolScreen />} />
                  <Route path="contacts/:contactId" element={<ContactDetailScreen />} />
                  <Route path="contacts/:contactId/edit" element={<ContactEditScreen />} />
                  <Route path="reminders" element={<RemindersScreen />} />
                  <Route path="levels" element={<LevelsScreen />} />
                  <Route path="platform" element={<PlatformScreen />} />
                  <Route path="settings" element={<SettingsScreen />} />
                  <Route path="org" element={<AdminScreen />}>
                    <Route index element={<Navigate to="members" replace />} />
                    <Route path="members" element={<MembersTab />} />
                    <Route path="invites" element={<InvitesTab />} />
                    <Route path="pools" element={<PoolsTab />} />
                    <Route path="pools/:poolId" element={<PoolScreen />} />
                    <Route path="fields" element={<FieldsTab />} />
                    <Route path="fields/:fieldId" element={<FieldScreen />} />
                    <Route path="groups" element={<GroupsTab />} />
                    <Route path="groups/:groupId" element={<GroupScreen />} />
                    <Route path="levels" element={<LevelsTab />} />
                  </Route>
                  <Route path="*" element={<NotFoundScreen />} />
                </Route>
              </Route>
            </Routes>
          </Suspense>
        </AppLockGate>
      </BrowserRouter>
    </RuntimeProvider>
  );
}
