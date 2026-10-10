import { BlankState } from '@/components/BlankState';
import { noOrgBlank } from '@/runtime';
import { useDownload } from './useDownload';

/** Shown by org-scoped screens while the account has no org on this device. */
export function NoOrgState({ className }: { className?: string }) {
  return <BlankState blank={noOrgBlank(useDownload())} className={className} />;
}
