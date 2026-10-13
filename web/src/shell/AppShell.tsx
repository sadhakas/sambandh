import { Navigate, useLocation } from 'react-router-dom';
import { useApp, useSessionState } from './context';
import { Layout } from './Layout';
import { NoticeRegion } from './NoticeRegion';
import {
  FailedScreen,
  LeaseLockedScreen,
  LoadingScreen,
  OtherTabScreen,
  AppUpdateBanner,
  UpdateBanner,
  UpdateRequiredScreen,
} from './screens';
import { SyncIndicator } from './SyncIndicator';

function Body() {
  const { gate, session } = useApp();
  const state = useSessionState(session);
  const { pathname, search } = useLocation();
  if (gate.status === 'update_required') return <UpdateRequiredScreen />;
  if (!session || !state) return <Navigate to="/signin" replace state={{ from: pathname + search }} />;
  if (state.status === 'busy') return <OtherTabScreen email={session.account.email} />;
  if (state.status === 'failed') return <FailedScreen />;
  if (state.status === 'starting') return <LoadingScreen />;
  if (state.locked) return <LeaseLockedScreen status={<SyncIndicator />} />;
  return <Layout />;
}

/** Decides what the app can show: update, sign-in, another tab, lease lock, or the screens. */
export function AppShell() {
  const { updateAvailable, appUpdate, gate } = useApp();
  const blocked = gate.status === 'update_required';
  return (
    <>
      {updateAvailable && !blocked && <UpdateBanner />}
      {appUpdate && !updateAvailable && !blocked && <AppUpdateBanner app={appUpdate} />}
      <Body />
      <NoticeRegion />
    </>
  );
}
