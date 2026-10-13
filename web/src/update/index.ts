export { BundleUpdates, type BundleUpdatesOptions, type UpdateProblem } from './bundle';
export { fakeUpdater, type FakeUpdater } from './fake';
export type { BundleSlots, UpdaterErrorCode, UpdaterPlugin } from './plugin';
export {
  ReleaseError,
  compareVersions,
  planUpdate,
  verifyRelease,
  type PlanInput,
  type ReleaseErrorCode,
  type ReleaseManifest,
  type UpdatePlan,
} from './release';
export { dropServiceWorkers, nativeBuildUpdates, type NativeUpdatesOptions } from './select';
