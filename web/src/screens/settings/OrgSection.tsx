import { useCallback, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { countryChoices, loadOrgProfile, type OrgProfile } from '@/admin';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Field, OfflineNote, selectClass } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { bodyClass, rowClass, rowHelpClass, SettingsSection } from './parts';

const NONE = '';

/** The org's default country for phone numbers (§3.8): owners and admins set it online, everyone sees it. */
export function OrgSection() {
  const { session } = useSession();
  const { org } = useScope();
  const orgId = org?.id ?? null;
  const query = useCallback(
    (db: LocalDb) => (orgId ? loadOrgProfile(db, orgId, session.accountId) : Promise.resolve(null)),
    [orgId, session.accountId],
  );
  const { data } = useLocalQuery(query);
  if (!data) return null;
  return <CountryForm key={`${data.id}:${data.country ?? NONE}`} profile={data} />;
}

function CountryForm({ profile }: { profile: OrgProfile }) {
  const online = useOnline();
  const { busy, run } = useAdminAction();
  const [choice, setChoice] = useState(profile.country ?? NONE);
  const choices = countryChoices();
  const current = choices.find((c) => c.iso === profile.country)?.label ?? profile.country;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run(
      'Saving the country',
      (api) => api.setDefaultCountry(profile.id, choice || null),
      choice ? `Phone numbers in ${profile.name} now default to ${choices.find((c) => c.iso === choice)?.label ?? choice}.` : `${profile.name} has no default country now.`,
    );
  };
  return (
    <SettingsSection titleId="org-title" title={profile.name}>
      <p data-testid="org-country" className={`${rowClass} ${bodyClass}`}>
        {current
          ? `Phone numbers without a country code are read as ${current} numbers when matching contacts.`
          : 'No default country: only numbers written with a country code (+…) match across contacts.'}
      </p>
      {profile.manage && (
        <div className={`${rowClass} flex flex-col gap-3`}>
          <form onSubmit={(e) => void submit(e)} aria-label="Default country" className="flex flex-col gap-2.5 @lg:flex-row @lg:items-end">
            <div className="min-w-0 flex-1">
              <Field label="Default country for phone numbers">
                {(id) => (
                  <select id={id} className={`${selectClass} w-full`} value={choice} disabled={!online || busy} onChange={(e) => setChoice(e.target.value)}>
                    <option value={NONE}>None</option>
                    {choices.map((c) => (
                      <option key={c.iso} value={c.iso}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <Button type="submit" disabled={!online || busy || choice === (profile.country ?? NONE)}>
              Save country
            </Button>
          </form>
          {!online && <OfflineNote>Changing the country needs a connection.</OfflineNote>}
          <p className={rowHelpClass}>Changing it re-reads every phone number of the org, on the server and then on each device as it syncs.</p>
        </div>
      )}
    </SettingsSection>
  );
}
